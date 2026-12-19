const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const { pool } = require('../config/db');
const customerModel = require('../models/customerModel');
const systemSettingsModel = require('../models/systemSettingsModel');
const {
  decryptBinaryBuffer,
  encryptBinaryBuffer,
} = require('../utils/kycCrypto');
const { assertSameCompany, normalizeCompanyId } = require('../utils/tenantScope');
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
  'I consent to submission and manual review of my Aadhaar document and photograph against my profile details for KYC verification.';

function parsePositiveId(rawId, label = 'ID') {
  const num = Number(rawId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}.`, 400);
  }
  return num;
}

function formatDateOnlyForStorage(rawDob) {
  if (!rawDob) return null;
  if (rawDob instanceof Date && !Number.isNaN(rawDob.getTime())) {
    return rawDob.toISOString().slice(0, 10);
  }
  const str = String(rawDob).trim();
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return isoMatch ? `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}` : null;
}

async function assertCustomerKycScope(customer, auth, conn = pool) {
  if (!auth) throw new AppError('Authentication required.', 401);
  if (auth.companyId !== undefined) {
    assertSameCompany(customer.companyId, auth.companyId, 'Customer not found.');
  }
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

  const fileName = path
    .basename(String(fileObj.fileName || '').trim())
    .slice(0, 255);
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

async function assertStoredFileAccessible(storageKey) {
  if (!storageKey) return false;
  try {
    const fullPath = resolveEncryptedStoragePath(storageKey);
    await fs.access(fullPath);
    return true;
  } catch {
    return false;
  }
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
  recordUploadHistory = true,
}) {
  const kycSettings = await systemSettingsModel.getAadhaarKycSettings(
    pool,
    normalizeCompanyId(auth?.companyId)
  );
  const normalizedCustomerDob = formatDateOnlyForStorage(customerDob);
  const writtenPaths = [];
  let verificationId;

  const retentionExpiresAt = new Date(
    Date.now() + kycSettings.retentionDays * 24 * 60 * 60 * 1000
  );

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existingCustomer = await customerModel.findCustomerById(
      parsedCustomerId,
      conn
    );
    const previousStatus = existingCustomer?.kycStatus || 'Not Submitted';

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

    const decisionReason =
      'Documents uploaded. Pending Admin manual review.';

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
        verificationMethod: 'MANUAL',
        kycStatus: 'Manual Review',
        decisionReason,
        retentionExpiresAt,
        actorId: auth.userId,
      },
      conn
    );

    const nextCustomerKycStatus =
      await customerModel.recalculateCustomerKycStatus(
        parsedCustomerId,
        auth.userId,
        conn
      );

    if (recordUploadHistory) {
      const legacyDocId = await customerModel.findLatestAadhaarLegacyDocId(
        parsedCustomerId,
        conn
      );
      await customerModel.recordKycHistory(
        {
          customerId: parsedCustomerId,
          kycDocumentId: legacyDocId,
          action: 'UPLOADED',
          previousStatus,
          nextStatus: 'Manual Review',
          remarks: `[MANUAL] Submitted Aadhaar document (${aadhaarUpload.fileName})${
            customerPhotoUpload
              ? ` and customer photo (${customerPhotoUpload.fileName})`
              : ''
          } for Admin manual review.`,
          actorId: auth.userId,
        },
        conn
      );
    }

    await customerModel.createCustomerAuditLog(
      {
        customerId: parsedCustomerId,
        actorUserId: auth.userId,
        eventType: 'AADHAAR_KYC_SUBMITTED',
        summary: `Aadhaar KYC documents #${verificationId} submitted for Admin manual review.`,
        details: {
          verificationId,
          verificationMethod: 'MANUAL',
          hasAadhaarFile: true,
          hasCustomerPhoto: Boolean(customerPhotoUpload),
          kycStatus: 'Manual Review',
          customerKycStatus: nextCustomerKycStatus,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    for (const p of writtenPaths) {
      await fs.unlink(p).catch(() => {});
    }
    throw error;
  } finally {
    conn.release();
  }

  return verificationId;
}

async function submitAndVerifyAadhaarKyc({
  customerId,
  payload,
  auth,
  ipAddress,
  userAgent,
}) {
  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');

  if (payload?.consentAccepted !== true) {
    throw new AppError(
      'Explicit customer consent is required before submitting Aadhaar KYC.',
      400
    );
  }

  const aadhaarUpload = validateAndDecodeUpload(payload?.aadhaarFile, {
    allowedMimes: ALLOWED_AADHAAR_MIMES,
    allowedLabel: 'PDF, JPG, JPEG, or PNG',
    fieldLabel: 'Aadhaar document',
  });

  const customerPhotoUpload = validateCustomerPhotoPayload(
    payload?.customerPhoto
  );

  const cid = normalizeCompanyId(auth?.companyId);
  const customer = await customerModel.findCustomerById(parsedCustomerId, pool, {
    companyId: cid,
  });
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
    recordUploadHistory: true,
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

  const cid = normalizeCompanyId(auth?.companyId);
  const customer = await customerModel.findCustomerById(parsedCustomerId, pool, {
    companyId: cid,
  });
  if (!customer) throw new AppError('Customer not found.', 404);
  await assertCustomerKycScope(customer, auth);

  const row = await customerModel.findAadhaarKycVerificationById(
    parsedCustomerId,
    parsedVerId
  );
  if (!row) {
    throw new AppError('Aadhaar KYC verification record not found.', 404);
  }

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
    throw new AppError(
      'KYC document file could not be read from storage.',
      404
    );
  }

  const plainBuffer = decryptBinaryBuffer(encryptedBuf);
  return { fileName, mimeType, buffer: plainBuffer };
}

async function reviewAadhaarKycVerification({
  customerId,
  verificationId,
  action,
  documentsConfirmed,
  remarks,
  auth,
  ipAddress,
  userAgent,
}) {
  if (!auth || auth.role !== 'Admin') {
    throw new AppError(
      'Only authorized Admin users can approve or reject KYC.',
      403
    );
  }

  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const parsedVerId = parsePositiveId(verificationId, 'Verification ID');

  const rawAction = String(action || '').trim().toLowerCase();
  const cleanAction = rawAction === 'verify' ? 'approve' : rawAction;
  if (cleanAction !== 'approve' && cleanAction !== 'reject') {
    throw new AppError('Review action must be approve or reject.', 400);
  }

  const trimmedRemarks = String(remarks || '').trim().slice(0, 500);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const cid = normalizeCompanyId(auth?.companyId);
    const customer = await customerModel.findCustomerById(parsedCustomerId, conn, {
      companyId: cid,
    });
    if (!customer) throw new AppError('Customer not found.', 404);

    const row = await customerModel.findAadhaarKycVerificationById(
      parsedCustomerId,
      parsedVerId,
      conn
    );
    if (!row) {
      throw new AppError('Aadhaar KYC verification record not found.', 404);
    }

    if (cleanAction === 'approve') {
      if (documentsConfirmed !== true) {
        throw new AppError(
          'Please confirm that you have checked the documents.',
          400
        );
      }

      if (
        row.documents_deleted_at ||
        !row.aadhaar_storage_key ||
        !row.photo_storage_key
      ) {
        throw new AppError(
          'Required KYC documents (Aadhaar document and customer photograph) are missing.',
          400
        );
      }

      const [hasAadhaarOnDisk, hasPhotoOnDisk] = await Promise.all([
        assertStoredFileAccessible(row.aadhaar_storage_key),
        assertStoredFileAccessible(row.photo_storage_key),
      ]);
      if (!hasAadhaarOnDisk || !hasPhotoOnDisk) {
        throw new AppError(
          'Required KYC documents could not be found in storage.',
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
    const nextReason =
      trimmedRemarks ||
      (cleanAction === 'approve'
        ? 'Manually verified after Admin document review.'
        : 'Rejected after Admin KYC review.');

    await customerModel.updateAadhaarKycAdminReview(
      parsedVerId,
      {
        kycStatus: nextStatus,
        verificationMethod: 'MANUAL',
        decisionReason: nextReason,
        reviewRemarks: trimmedRemarks || nextReason,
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

    const legacyDocId = await customerModel.findLatestAadhaarLegacyDocId(
      parsedCustomerId,
      conn
    );
    await customerModel.recordKycHistory(
      {
        customerId: parsedCustomerId,
        kycDocumentId: legacyDocId,
        action: cleanAction === 'approve' ? 'APPROVED' : 'REJECTED',
        previousStatus: row.kyc_status,
        nextStatus,
        remarks:
          cleanAction === 'approve' ? `[MANUAL] ${nextReason}` : nextReason,
        actorId: auth.userId,
      },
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
        summary: `Admin ${cleanAction === 'approve' ? 'manually verified' : 'rejected'} Aadhaar KYC #${parsedVerId} (${row.kyc_status} -> ${nextStatus}).`,
        details: {
          verificationId: parsedVerId,
          verificationMethod: 'MANUAL',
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
  const cid = normalizeCompanyId(auth?.companyId);

  const customer = await customerModel.findCustomerById(parsedCustomerId, pool, {
    companyId: cid,
  });
  if (!customer) {
    throw new AppError('Aadhaar KYC verification record not found.', 404);
  }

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
