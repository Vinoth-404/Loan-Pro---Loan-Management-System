const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { pool } = require('../config/db');
const customerModel = require('../models/customerModel');
const systemSettingsModel = require('../models/systemSettingsModel');
const { matchAadhaarAndCustomerPhotos } = require('../utils/aadhaarFaceMatcher');
const {
  compareAadhaarDob,
  compareAadhaarNames,
  normalizeDobForComparison,
} = require('../utils/aadhaarNameMatcher');
const { verifyUidaiSecureQrDocument } = require('../utils/aadhaarQrVerifier');
const {
  decryptBinaryBuffer,
  encryptBinaryBuffer,
} = require('../utils/kycCrypto');
const { AppError } = require('../utils/validation');

const AADHAAR_STORAGE_ROOT = path.resolve(
  __dirname,
  '../../storage/kyc/aadhaar'
);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const ALLOWED_AADHAAR_MIMES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
]);

const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/png']);

const CONSENT_STATEMENT =
  'I consent to offline verification of my Aadhaar Secure QR Code and photograph against my registered profile details for KYC evaluation.';

function parsePositiveId(rawId, label = 'ID') {
  const num = Number(rawId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}.`, 400);
  }
  return num;
}

async function assertCustomerKycScope(customer, auth, conn = pool) {
  if (!auth) throw new AppError('Authentication required.', 401);
  if (auth.role === 'Admin' || auth.role === 'Manager') return;
  if (auth.role === 'Collector') {
    if (Number(customer.assignedCollectorId) === Number(auth.userId)) {
      return;
    }
    const hasLoanAccess = await customerModel.collectorHasCustomerAccess(
      { customerId: customer.id, collectorUserId: auth.userId },
      conn
    );
    if (!hasLoanAccess) {
      throw new AppError(
        'Access denied. You can only access KYC records of customers assigned to you.',
        403
      );
    }
    return;
  }
  if (auth.role === 'Customer') {
    if (Number(customer.userId) !== Number(auth.userId)) {
      throw new AppError(
        'Access denied. You can only access your own KYC records.',
        403
      );
    }
    return;
  }
  throw new AppError('Access denied.', 403);
}

function verifyMagicBytes(buffer, mimeType) {
  if (!buffer || buffer.length < 4) return false;
  if (mimeType === 'application/pdf') {
    return buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (mimeType === 'image/png') {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  return false;
}

function normalizeDeclaredMime(rawMime, fileName) {
  const lowerMime = String(rawMime || '').trim().toLowerCase();
  if (lowerMime === 'image/jpg') return 'image/jpeg';
  if (lowerMime) return lowerMime;
  const ext = path.extname(String(fileName || '')).toLowerCase();
  if (ext === '.pdf') return 'application/pdf';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  return '';
}

function validateAndDecodeUpload(
  fileObj,
  { allowedMimes, allowedLabel, fieldLabel }
) {
  if (!fileObj || typeof fileObj !== 'object') {
    throw new AppError(`${fieldLabel} file is required.`, 400);
  }

  const fileName = path.basename(String(fileObj.fileName || '').trim()).slice(0, 255);
  const declaredMime = normalizeDeclaredMime(fileObj.mimeType, fileName);
  const rawDataUrl = String(fileObj.dataUrl || '').trim();

  if (!fileName || !rawDataUrl) {
    throw new AppError(`${fieldLabel} file name and contents are required.`, 400);
  }

  if (!allowedMimes.has(declaredMime)) {
    throw new AppError(
      `${fieldLabel} format is unsupported. Allowed: ${allowedLabel}.`,
      400
    );
  }

  const dataUrlMatch = rawDataUrl.match(
    /^data:([a-z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/i
  );
  if (!dataUrlMatch) {
    throw new AppError(`${fieldLabel} upload encoding is invalid.`, 400);
  }

  const embeddedMime = normalizeDeclaredMime(dataUrlMatch[1], fileName);
  if (!allowedMimes.has(embeddedMime) || embeddedMime !== declaredMime) {
    throw new AppError(
      `${fieldLabel} format is unsupported or mismatched. Allowed: ${allowedLabel}.`,
      400
    );
  }

  const buffer = Buffer.from(dataUrlMatch[2], 'base64');
  if (!buffer.length || buffer.length > MAX_UPLOAD_BYTES) {
    throw new AppError(
      `${fieldLabel} size must be greater than 0 and at most 5 MB.`,
      400
    );
  }

  if (!verifyMagicBytes(buffer, declaredMime)) {
    throw new AppError(
      `${fieldLabel} contents do not match the declared file type.`,
      400
    );
  }

  return {
    fileName,
    mimeType: declaredMime,
    fileSize: buffer.length,
    buffer,
  };
}

function resolveEncryptedStoragePath(storageKey) {
  const normalized = path.posix.normalize(String(storageKey || ''));
  if (!normalized || normalized.startsWith('..') || path.isAbsolute(normalized)) {
    throw new AppError('Invalid encrypted KYC storage key.', 400);
  }
  const resolved = path.resolve(AADHAAR_STORAGE_ROOT, normalized);
  if (!resolved.startsWith(AADHAAR_STORAGE_ROOT + path.sep)) {
    throw new AppError('Invalid encrypted KYC storage path.', 400);
  }
  return resolved;
}

async function writeEncryptedFile(customerId, plainBuffer, writtenPaths) {
  const storageKey = path.posix.join(
    String(customerId),
    `${crypto.randomUUID()}.enc`
  );
  const fullPath = resolveEncryptedStoragePath(storageKey);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  const encrypted = encryptBinaryBuffer(plainBuffer);
  await fs.writeFile(fullPath, encrypted);
  writtenPaths.push(fullPath);
  return storageKey;
}

async function deleteStorageKeyQuietly(storageKey) {
  if (!storageKey) return;
  try {
    const fullPath = resolveEncryptedStoragePath(storageKey);
    await fs.unlink(fullPath);
  } catch {
    // Ignore already-deleted files
  }
}

function decideFinalAadhaarKycStatus({
  qrResult,
  nameResult,
  dobResult,
  photoResult,
  hasCustomerPhoto,
}) {
  if (qrResult.authenticityStatus === 'Invalid Signature') {
    return {
      kycStatus: 'Rejected',
      precheckStatus: 'Manual Review',
      uidaiQrStatus: 'Failed',
      precheckSummary:
        qrResult.authenticityMessage ||
        'Aadhaar Secure QR payload failed integrity or signature validation.',
      decisionReason:
        qrResult.authenticityMessage ||
        'Aadhaar Secure QR digital signature validation failed.',
    };
  }

  // Genuine cryptographic UIDAI verification succeeded (valid pinned non-expired official Secure QR cert)
  if (qrResult.signatureVerified) {
    if (nameResult.status === 'Mismatch') {
      return {
        kycStatus: 'Rejected',
        precheckStatus: 'Manual Review',
        uidaiQrStatus: 'Verified',
        precheckSummary: nameResult.reason,
        decisionReason:
          nameResult.reason ||
          'Aadhaar verified name does not match customer registered name.',
      };
    }

    if (dobResult?.status === 'Mismatch') {
      return {
        kycStatus: 'Rejected',
        precheckStatus: 'Manual Review',
        uidaiQrStatus: 'Verified',
        precheckSummary: dobResult.reason,
        decisionReason:
          dobResult.reason ||
          'Aadhaar verified date of birth does not match customer registered date of birth.',
      };
    }

    if (photoResult.status === 'Mismatch') {
      return {
        kycStatus: 'Rejected',
        precheckStatus: 'Manual Review',
        uidaiQrStatus: 'Verified',
        precheckSummary: photoResult.message,
        decisionReason:
          photoResult.message ||
          'Customer photo does not match photograph extracted from Aadhaar.',
      };
    }

    const dobPassed =
      !dobResult ||
      dobResult.status === 'Matched' ||
      dobResult.status === 'Not Evaluated';

    if (
      nameResult.status === 'Matched' &&
      dobPassed &&
      hasCustomerPhoto &&
      photoResult.status === 'Matched'
    ) {
      return {
        kycStatus: 'Verified',
        precheckStatus: 'Pre-check Passed',
        uidaiQrStatus: 'Verified',
        precheckSummary:
          'Cryptographic Secure QR verification and all demographic/photo checks passed.',
        decisionReason:
          'UIDAI Secure QR digital signature, demographic details, and photo match passed automatically.',
      };
    }

    const reasons = [];
    if (nameResult.status !== 'Matched') reasons.push(nameResult.reason);
    if (dobResult && !dobPassed) reasons.push(dobResult.reason);
    if (!hasCustomerPhoto) reasons.push('Customer photo not submitted for comparison.');
    else if (photoResult.status !== 'Matched') reasons.push(photoResult.message);
    const reasonText =
      reasons.filter(Boolean).join(' ') ||
      'Verification result is inconclusive and requires Admin Manual Review.';
    return {
      kycStatus: 'Manual Review',
      precheckStatus: 'Manual Review',
      uidaiQrStatus: 'Verified',
      precheckSummary: reasonText,
      decisionReason: reasonText,
    };
  }

  // Interim free workflow: extract local PDF/QR hints & run optional visual pre-check.
  // Cryptographic authenticity is NOT verified here; Admin MUST verify via UIDAI QR Reader.
  const hasReadableSecureQr =
    Boolean(qrResult.qrDetected) &&
    qrResult.qrVersion !== 'non-secure' &&
    qrResult.qrVersion !== 'malformed';
  const dobPrecheckOk =
    !dobResult ||
    dobResult.status === 'Matched' ||
    dobResult.status === 'Not Evaluated';
  const photoPrecheckOk = hasCustomerPhoto && photoResult.status === 'Matched';

  if (
    hasReadableSecureQr &&
    nameResult.status === 'Matched' &&
    dobPrecheckOk &&
    photoPrecheckOk
  ) {
    const summary =
      'Automatic pre-check passed (readable Secure QR, name match, and visual photo similarity). Pending Admin verification via Official UIDAI QR Code Reader.';
    return {
      kycStatus: 'Pre-check Passed',
      precheckStatus: 'Pre-check Passed',
      uidaiQrStatus: 'Pending',
      precheckSummary: summary,
      decisionReason: summary,
    };
  }

  const manualReasons = [];
  if (!hasReadableSecureQr) {
    manualReasons.push(
      qrResult.authenticityMessage ||
        'Document does not contain a readable UIDAI Secure QR code.'
    );
  }
  if (nameResult.status !== 'Matched') {
    manualReasons.push(
      nameResult.reason ||
        'Holder name could not be confirmed automatically against customer profile.'
    );
  }
  if (dobResult && !dobPrecheckOk) {
    manualReasons.push(dobResult.reason);
  }
  if (!hasCustomerPhoto) {
    manualReasons.push('Customer photo not uploaded for optional visual similarity pre-check.');
  } else if (photoResult.status !== 'Matched') {
    manualReasons.push(
      photoResult.message || 'Visual photo similarity pre-check requires Manual Review.'
    );
  }

  const combinedReason =
    manualReasons.filter(Boolean).join(' ') ||
    'Manual Review required prior to official UIDAI QR verification.';

  return {
    kycStatus: 'Manual Review',
    precheckStatus: 'Manual Review',
    uidaiQrStatus: 'Pending',
    precheckSummary: combinedReason,
    decisionReason: combinedReason,
  };
}

function validateCustomerPhotoPayload(fileObj) {
  return validateAndDecodeUpload(fileObj, {
    allowedMimes: ALLOWED_PHOTO_MIMES,
    allowedLabel: 'JPG, JPEG, or PNG',
    fieldLabel: 'Customer photo',
  });
}

async function executeVerificationPipeline({
  parsedCustomerId,
  customerFullName,
  customerDob = null,
  aadhaarUpload,
  customerPhotoUpload,
  auth,
  ipAddress,
  userAgent,
  uidaiCertsDirOverride,
  trustedSha256List,
}) {
  const kycSettings = await systemSettingsModel.getAadhaarKycSettings();
  const normalizedCustomerDob = normalizeDobForComparison(customerDob).fullDate || null;
  const writtenPaths = [];
  let verificationId;

  const retentionExpiresAt = new Date(
    Date.now() + kycSettings.retentionDays * 24 * 60 * 60 * 1000
  );

  const setupConn = await pool.getConnection();
  try {
    await setupConn.beginTransaction();

    const aadhaarStorageKey = await writeEncryptedFile(
      parsedCustomerId,
      aadhaarUpload.buffer,
      writtenPaths
    );
    const photoStorageKey = customerPhotoUpload
      ? await writeEncryptedFile(
          parsedCustomerId,
          customerPhotoUpload.buffer,
          writtenPaths
        )
      : null;

    verificationId = await customerModel.createAadhaarKycVerification(
      {
        customerId: parsedCustomerId,
        consentGiven: true,
        consentText: CONSENT_STATEMENT,
        consentBy: auth.userId,
        aadhaarFileName: aadhaarUpload.fileName,
        aadhaarMimeType: aadhaarUpload.mimeType,
        aadhaarFileSize: aadhaarUpload.fileSize,
        aadhaarStorageKey,
        photoFileName: customerPhotoUpload?.fileName || null,
        photoMimeType: customerPhotoUpload?.mimeType || null,
        photoFileSize: customerPhotoUpload?.fileSize || null,
        photoStorageKey,
        customerRegisteredName: customerFullName,
        customerRegisteredDob: normalizedCustomerDob,
        kycStatus: 'Processing',
        retentionExpiresAt,
        actorId: auth.userId,
      },
      setupConn
    );

    await customerModel.recalculateCustomerKycStatus(
      parsedCustomerId,
      auth.userId,
      setupConn
    );

    await setupConn.commit();
  } catch (error) {
    await setupConn.rollback().catch(() => {});
    for (const p of writtenPaths) {
      await fs.unlink(p).catch(() => {});
    }
    throw error;
  } finally {
    setupConn.release();
  }

  const qrResult = await verifyUidaiSecureQrDocument(
    aadhaarUpload.buffer,
    aadhaarUpload.mimeType,
    { certsDir: uidaiCertsDirOverride, trustedSha256List }
  );

  let extractedPhotoStorageKey = null;
  if (qrResult.extractedPhotoPngBuffer) {
    try {
      extractedPhotoStorageKey = await writeEncryptedFile(
        parsedCustomerId,
        qrResult.extractedPhotoPngBuffer,
        writtenPaths
      );
    } catch {
      extractedPhotoStorageKey = null;
    }
  }

  let nameResult = {
    aadhaarNormalized: '',
    customerNormalized: '',
    status: 'Not Evaluated',
    score: null,
    reason: '',
  };
  let dobResult = {
    aadhaarDobFormatted: '',
    customerDobFormatted: normalizedCustomerDob || '',
    status: 'Not Evaluated',
    reason: '',
  };
  let photoResult = {
    status: 'Not Evaluated',
    confidence: null,
    thresholdUsed: kycSettings.photoMatchThreshold,
    message: '',
  };

  const extractedCandidateName =
    qrResult.aadhaarVerifiedName ||
    qrResult.precheckName ||
    qrResult.extractedTextName ||
    '';
  const extractedCandidateDob =
    qrResult.aadhaarVerifiedDob ||
    qrResult.precheckDob ||
    qrResult.extractedTextDob ||
    '';

  if (qrResult.authenticityStatus !== 'Invalid Signature') {
    if (extractedCandidateName) {
      nameResult = compareAadhaarNames(
        extractedCandidateName,
        customerFullName
      );
    } else if (qrResult.qrDetected && qrResult.qrVersion !== 'non-secure') {
      nameResult = {
        aadhaarNormalized: '',
        customerNormalized: '',
        status: 'Uncertain',
        score: 0,
        reason: 'Holder name was not found in Aadhaar document for comparison.',
      };
    }

    if (extractedCandidateDob) {
      dobResult = compareAadhaarDob(
        extractedCandidateDob,
        normalizedCustomerDob
      );
    }

    if (qrResult.extractedPhotoPngBuffer && customerPhotoUpload?.buffer) {
      photoResult = await matchAadhaarAndCustomerPhotos(
        qrResult.extractedPhotoPngBuffer,
        customerPhotoUpload.buffer,
        {
          matchThreshold: kycSettings.photoMatchThreshold,
          uncertainLow: kycSettings.photoUncertainLow,
        }
      );
    } else if (qrResult.signatureVerified && !qrResult.extractedPhotoPngBuffer) {
      photoResult = {
        status: 'No Aadhaar Photo',
        confidence: null,
        thresholdUsed: kycSettings.photoMatchThreshold,
        message: 'Aadhaar photograph could not be extracted from the Secure QR.',
      };
    } else if (!customerPhotoUpload) {
      photoResult = {
        status: 'Not Evaluated',
        confidence: null,
        thresholdUsed: kycSettings.photoMatchThreshold,
        message: 'Customer photo not uploaded for optional visual similarity pre-check.',
      };
    }
  }

  const finalDecision = decideFinalAadhaarKycStatus({
    qrResult,
    nameResult,
    dobResult,
    photoResult,
    hasCustomerPhoto: Boolean(customerPhotoUpload),
  });

  const finalConn = await pool.getConnection();
  try {
    await finalConn.beginTransaction();

    await customerModel.updateAadhaarKycVerificationResult(
      verificationId,
      {
        aadhaarNumberMasked: qrResult.aadhaarNumberMasked,
        aadhaarReferenceId: qrResult.aadhaarReferenceId,
        extractedPhotoStorageKey,
        qrDetected: qrResult.qrDetected,
        qrVersion: qrResult.qrVersion,
        signatureVerified: qrResult.signatureVerified,
        authenticityStatus: qrResult.authenticityStatus,
        authenticityMessage: qrResult.authenticityMessage,
        certificateName: qrResult.certificateName,
        certificateIssuer: qrResult.certificateIssuer,
        certificateValidFrom: qrResult.certificateValidFrom,
        certificateValidTo: qrResult.certificateValidTo,
        certificateStatus: qrResult.certificateStatus,
        aadhaarVerifiedName: qrResult.aadhaarVerifiedName,
        nameNormalizedAadhaar: nameResult.aadhaarNormalized,
        nameNormalizedCustomer: nameResult.customerNormalized,
        nameMatchStatus: nameResult.status,
        nameMatchScore: nameResult.score,
        aadhaarVerifiedDob: dobResult.aadhaarDobFormatted || extractedCandidateDob || '',
        customerRegisteredDob: normalizedCustomerDob,
        dobMatchStatus: dobResult.status,
        photoMatchStatus: photoResult.status,
        photoConfidence: photoResult.confidence,
        photoThresholdUsed: photoResult.thresholdUsed,
        pdfTextExtracted: Boolean(qrResult.pdfTextExtracted),
        extractedTextName: extractedCandidateName || null,
        precheckStatus: finalDecision.precheckStatus,
        precheckSummary: finalDecision.precheckSummary,
        uidaiQrStatus: finalDecision.uidaiQrStatus,
        uidaiQrVerifiedBy: qrResult.signatureVerified ? auth.userId : null,
        uidaiQrVerifiedAt: qrResult.signatureVerified ? new Date() : null,
        kycStatus: finalDecision.kycStatus,
        decisionReason: finalDecision.decisionReason,
        actorId: auth.userId,
      },
      finalConn
    );

    if (
      finalDecision.kycStatus === 'Verified' ||
      finalDecision.kycStatus === 'Rejected' ||
      finalDecision.kycStatus === 'Failed'
    ) {
      await customerModel.syncAadhaarLegacyDocumentStatus(
        parsedCustomerId,
        {
          verificationStatus:
            finalDecision.kycStatus === 'Verified' ? 'Verified' : 'Rejected',
          rejectionReason:
            finalDecision.kycStatus === 'Verified'
              ? null
              : finalDecision.decisionReason,
          actorId: auth.userId,
        },
        finalConn
      );
    }

    const nextCustomerKycStatus =
      await customerModel.recalculateCustomerKycStatus(
        parsedCustomerId,
        auth.userId,
        finalConn
      );

    await customerModel.createCustomerAuditLog(
      {
        customerId: parsedCustomerId,
        actorUserId: auth.userId,
        eventType: 'AADHAAR_KYC_EVALUATED',
        summary: `Aadhaar KYC verification #${verificationId} completed with status "${finalDecision.kycStatus}".`,
        details: {
          verificationId,
          aadhaarNumberMasked: qrResult.aadhaarNumberMasked || null,
          authenticityStatus: qrResult.authenticityStatus,
          certificateStatus: qrResult.certificateStatus || 'Not Checked',
          nameMatchStatus: nameResult.status,
          dobMatchStatus: dobResult.status,
          photoMatchStatus: photoResult.status,
          kycStatus: finalDecision.kycStatus,
          customerKycStatus: nextCustomerKycStatus,
        },
        ipAddress,
        userAgent,
      },
      finalConn
    );

    await finalConn.commit();
  } catch (error) {
    await finalConn.rollback().catch(() => {});
    throw error;
  } finally {
    finalConn.release();
  }

  return verificationId;
}

async function submitAndVerifyAadhaarKyc({
  customerId,
  payload,
  auth,
  ipAddress,
  userAgent,
  uidaiCertsDirOverride,
}) {
  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');

  if (payload?.consentAccepted !== true) {
    throw new AppError(
      'Explicit customer consent is required before Aadhaar Offline Verification.',
      400
    );
  }

  const aadhaarUpload = validateAndDecodeUpload(payload?.aadhaarFile, {
    allowedMimes: ALLOWED_AADHAAR_MIMES,
    allowedLabel: 'PDF, JPG, JPEG, or PNG',
    fieldLabel: 'Aadhaar document',
  });

  const customerPhotoUpload = payload?.customerPhoto
    ? validateCustomerPhotoPayload(payload.customerPhoto)
    : null;

  const customer = await customerModel.findCustomerById(parsedCustomerId);
  if (!customer) {
    throw new AppError('Customer not found.', 404);
  }
  await assertCustomerKycScope(customer, auth);

  return executeVerificationPipeline({
    parsedCustomerId,
    customerFullName: customer.fullName,
    customerDob: customer.dateOfBirth,
    aadhaarUpload,
    customerPhotoUpload,
    auth,
    ipAddress,
    userAgent,
    uidaiCertsDirOverride,
  });
}

async function getAadhaarKycFileBinary({
  customerId,
  verificationId,
  kind = 'aadhaar',
  auth,
}) {
  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const parsedVerId = parsePositiveId(verificationId, 'Verification ID');

  const customer = await customerModel.findCustomerById(parsedCustomerId);
  if (!customer) throw new AppError('Customer not found.', 404);
  await assertCustomerKycScope(customer, auth);

  const row = await customerModel.findAadhaarKycVerificationById(
    parsedCustomerId,
    parsedVerId
  );
  if (!row) throw new AppError('Aadhaar KYC verification record not found.', 404);

  if (row.documents_deleted_at) {
    throw new AppError(
      'Sensitive KYC files for this verification have been purged.',
      404
    );
  }

  let storageKey;
  let fileName;
  let mimeType;
  if (kind === 'photo') {
    storageKey = row.photo_storage_key;
    fileName = row.photo_file_name;
    mimeType = row.photo_mime_type;
  } else if (kind === 'extracted_photo') {
    storageKey = row.extracted_photo_storage_key;
    fileName = `aadhaar-extracted-${parsedVerId}.png`;
    mimeType = 'image/png';
  } else {
    storageKey = row.aadhaar_storage_key;
    fileName = row.aadhaar_file_name;
    mimeType = row.aadhaar_mime_type;
  }

  if (!storageKey) {
    throw new AppError('Requested KYC document file is not available.', 404);
  }

  const fullPath = resolveEncryptedStoragePath(storageKey);
  let encryptedBuf;
  try {
    encryptedBuf = await fs.readFile(fullPath);
  } catch {
    throw new AppError('KYC document file could not be read from storage.', 404);
  }

  const plainBuffer = decryptBinaryBuffer(encryptedBuf);
  return { fileName, mimeType, buffer: plainBuffer };
}

async function reviewAadhaarKycVerification({
  customerId,
  verificationId,
  action,
  uidaiQrStatus,
  remarks,
  auth,
  ipAddress,
  userAgent,
}) {
  if (!auth || auth.role !== 'Admin') {
    throw new AppError(
      'Only authorized Admin users can review or record UIDAI QR verification results.',
      403
    );
  }

  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const parsedVerId = parsePositiveId(verificationId, 'Verification ID');

  const rawAction = String(action || '').trim().toLowerCase();
  const cleanAction = rawAction === 'verify' ? 'approve' : rawAction;
  if (
    cleanAction !== 'approve' &&
    cleanAction !== 'reject' &&
    cleanAction !== 'record_qr'
  ) {
    throw new AppError(
      'Review action must be approve, reject, or record_qr.',
      400
    );
  }

  const allowedQrStatuses = new Map([
    ['pending', 'Pending'],
    ['verified', 'Verified'],
    ['failed', 'Failed'],
  ]);
  const requestedQrKey = String(uidaiQrStatus || '').trim().toLowerCase();
  const normalizedUidaiQr = requestedQrKey
    ? allowedQrStatuses.get(requestedQrKey) || ''
    : '';
  if (requestedQrKey && !normalizedUidaiQr) {
    throw new AppError(
      'UIDAI QR verification result must be Pending, Verified, or Failed.',
      400
    );
  }

  const trimmedRemarks = String(remarks || '').trim().slice(0, 500);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const customer = await customerModel.findCustomerById(parsedCustomerId, conn);
    if (!customer) throw new AppError('Customer not found.', 404);

    const row = await customerModel.findAadhaarKycVerificationById(
      parsedCustomerId,
      parsedVerId,
      conn
    );
    if (!row) {
      throw new AppError('Aadhaar KYC verification record not found.', 404);
    }

    const effectiveUidaiQrStatus =
      normalizedUidaiQr || row.uidai_qr_status || 'Pending';

    if (cleanAction === 'record_qr') {
      if (!normalizedUidaiQr) {
        throw new AppError(
          'Specify UIDAI QR verification result (Pending, Verified, or Failed).',
          400
        );
      }
      if (normalizedUidaiQr === 'Failed' && trimmedRemarks.length < 3) {
        throw new AppError(
          'Enter a clear failure/rejection reason (at least 3 characters) when UIDAI QR verification failed.',
          400
        );
      }

      const nextStatus =
        normalizedUidaiQr === 'Failed'
          ? 'Rejected'
          : row.precheck_status === 'Pre-check Passed'
            ? 'Pre-check Passed'
            : 'Manual Review';
      const nextReason =
        normalizedUidaiQr === 'Failed'
          ? trimmedRemarks
          : row.decision_reason ||
            'Official UIDAI QR Code Reader result recorded; ready for final Admin verification.';

      await customerModel.updateAadhaarKycAdminReview(
        parsedVerId,
        {
          kycStatus: nextStatus,
          decisionReason: nextReason,
          uidaiQrStatus: normalizedUidaiQr,
          uidaiQrRemarks: trimmedRemarks || null,
          recordUidaiQrStamp: true,
          updateAdminReview: false,
          actorId: auth.userId,
        },
        conn
      );

      if (nextStatus === 'Rejected') {
        await customerModel.syncAadhaarLegacyDocumentStatus(
          parsedCustomerId,
          {
            verificationStatus: 'Rejected',
            rejectionReason: trimmedRemarks,
            actorId: auth.userId,
          },
          conn
        );
      }

      const customerKycStatus = await customerModel.recalculateCustomerKycStatus(
        parsedCustomerId,
        auth.userId,
        conn
      );

      await customerModel.createCustomerAuditLog(
        {
          customerId: parsedCustomerId,
          actorUserId: auth.userId,
          eventType: 'AADHAAR_UIDAI_QR_RECORDED',
          summary: `Admin recorded Official UIDAI QR Reader result "${normalizedUidaiQr}" for Aadhaar KYC #${parsedVerId}.`,
          details: {
            verificationId: parsedVerId,
            uidaiQrStatus: normalizedUidaiQr,
            previousStatus: row.kyc_status,
            nextStatus,
            customerKycStatus,
            remarks: trimmedRemarks || null,
          },
          ipAddress,
          userAgent,
        },
        conn
      );

      await conn.commit();
      return;
    }

    if (cleanAction === 'approve') {
      const hasGenuineEvidence =
        Boolean(row.signature_verified) || effectiveUidaiQrStatus === 'Verified';
      if (!hasGenuineEvidence) {
        throw new AppError(
          'Additional verification is required before approval.',
          400
        );
      }
    } else if (trimmedRemarks.length < 3) {
      throw new AppError(
        'A clear rejection reason (at least 3 characters) is required.',
        400
      );
    }

    const nextStatus = cleanAction === 'approve' ? 'Verified' : 'Rejected';
    const nextQrStatus =
      cleanAction === 'approve'
        ? 'Verified'
        : normalizedUidaiQr ||
          (row.uidai_qr_status === 'Verified' ? 'Verified' : 'Failed');
    const nextReason =
      trimmedRemarks ||
      (cleanAction === 'approve'
        ? 'Verified after Official UIDAI QR Code Reader confirmation and Admin review.'
        : 'Rejected after Admin KYC review.');

    await customerModel.updateAadhaarKycAdminReview(
      parsedVerId,
      {
        kycStatus: nextStatus,
        decisionReason: nextReason,
        reviewRemarks: trimmedRemarks || nextReason,
        uidaiQrStatus: nextQrStatus,
        uidaiQrRemarks: trimmedRemarks || null,
        recordUidaiQrStamp:
          Boolean(normalizedUidaiQr) ||
          (cleanAction === 'approve' && row.uidai_qr_status !== 'Verified'),
        updateAdminReview: true,
        actorId: auth.userId,
      },
      conn
    );

    await customerModel.syncAadhaarLegacyDocumentStatus(
      parsedCustomerId,
      {
        verificationStatus: nextStatus === 'Verified' ? 'Verified' : 'Rejected',
        rejectionReason: nextStatus === 'Rejected' ? nextReason : null,
        actorId: auth.userId,
      },
      conn
    );

    const customerKycStatus = await customerModel.recalculateCustomerKycStatus(
      parsedCustomerId,
      auth.userId,
      conn
    );

    await customerModel.createCustomerAuditLog(
      {
        customerId: parsedCustomerId,
        actorUserId: auth.userId,
        eventType:
          cleanAction === 'approve'
            ? 'AADHAAR_KYC_APPROVED'
            : 'AADHAAR_KYC_REJECTED',
        summary: `Admin ${cleanAction === 'approve' ? 'verified' : 'rejected'} Aadhaar KYC #${parsedVerId} (${row.kyc_status} -> ${nextStatus}, UIDAI QR: ${nextQrStatus}).`,
        details: {
          verificationId: parsedVerId,
          uidaiQrStatus: nextQrStatus,
          previousStatus: row.kyc_status,
          nextStatus,
          customerKycStatus,
          remarks: trimmedRemarks || nextReason,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

async function purgeAadhaarKycDocuments({
  customerId,
  verificationId,
  auth,
  ipAddress,
  userAgent,
}) {
  if (!auth || auth.role !== 'Admin') {
    throw new AppError(
      'Only authorized Admin users can purge stored KYC files.',
      403
    );
  }

  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const parsedVerId = parsePositiveId(verificationId, 'Verification ID');

  const row = await customerModel.findAadhaarKycVerificationById(
    parsedCustomerId,
    parsedVerId
  );
  if (!row) {
    throw new AppError('Aadhaar KYC verification record not found.', 404);
  }

  await deleteStorageKeyQuietly(row.aadhaar_storage_key);
  await deleteStorageKeyQuietly(row.photo_storage_key);
  await deleteStorageKeyQuietly(row.extracted_photo_storage_key);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await customerModel.markAadhaarKycDocumentsDeleted(
      parsedVerId,
      auth.userId,
      conn
    );
    await customerModel.createCustomerAuditLog(
      {
        customerId: parsedCustomerId,
        actorUserId: auth.userId,
        eventType: 'AADHAAR_KYC_DOCS_PURGED',
        summary: `Admin purged sensitive stored files for Aadhaar KYC verification #${parsedVerId}.`,
        details: { verificationId: parsedVerId },
        ipAddress,
        userAgent,
      },
      conn
    );
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  validateCustomerPhotoPayload,
  executeVerificationPipeline,
  submitAndVerifyAadhaarKyc,
  getAadhaarKycFileBinary,
  reviewAadhaarKycVerification,
  purgeAadhaarKycDocuments,
  CONSENT_STATEMENT,
};
