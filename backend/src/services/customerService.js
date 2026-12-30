const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const aadhaarKycService = require('./aadhaarKycService');
const companyModel = require('../models/companyModel');
const customerModel = require('../models/customerModel');
const refreshTokenModel = require('../models/refreshTokenModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const userModel = require('../models/userModel');
const {
  decryptCustomerTemporaryPassword,
  encryptCustomerTemporaryPassword,
} = require('../utils/customerCredentialCrypto');
const {
  getDocumentTypeRule,
  validateAndNormalizeDocumentNumber,
} = require('../utils/kycCrypto');
const {
  AppError,
  normalizeIndianMobile,
  validateStrongPassword,
  validateUsername,
} = require('../utils/validation');
const { assertSameCompany, normalizeCompanyId } = require('../utils/tenantScope');

const BCRYPT_SALT_ROUNDS = 12;
const TEMP_PWD_UPPER = 'ABCDEFGHIJKLMNPQRSTUVWXYZ';
const TEMP_PWD_LOWER = 'abcdefghijkmnopqrstuvwxyz';
const TEMP_PWD_DIGITS = '23456789';
const TEMP_PWD_SPECIAL = '!@#$%^&*-_=+';
const TEMP_PWD_ALL =
  TEMP_PWD_UPPER + TEMP_PWD_LOWER + TEMP_PWD_DIGITS + TEMP_PWD_SPECIAL;

function generateSecureTemporaryPassword(length = 14) {
  const chars = [
    TEMP_PWD_UPPER[crypto.randomInt(TEMP_PWD_UPPER.length)],
    TEMP_PWD_LOWER[crypto.randomInt(TEMP_PWD_LOWER.length)],
    TEMP_PWD_DIGITS[crypto.randomInt(TEMP_PWD_DIGITS.length)],
    TEMP_PWD_SPECIAL[crypto.randomInt(TEMP_PWD_SPECIAL.length)],
  ];
  while (chars.length < length) {
    chars.push(TEMP_PWD_ALL[crypto.randomInt(TEMP_PWD_ALL.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  const candidate = chars.join('');
  if (validateStrongPassword(candidate)) {
    throw new AppError('Failed to generate a valid temporary password.', 500);
  }
  return candidate;
}
const MAX_KYC_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_GENDERS = new Set([
  'Male',
  'Female',
  'Other',
  'Prefer not to say',
]);

const KYC_STORAGE_ROOT = path.resolve(__dirname, '../../storage/kyc');

const ALLOWED_KYC_MIME = {
  'image/jpeg': { ext: '.jpg', label: 'JPEG image' },
  'image/png': { ext: '.png', label: 'PNG image' },
  'image/webp': { ext: '.webp', label: 'WEBP image' },
  'application/pdf': { ext: '.pdf', label: 'PDF document' },
};

function parsePositiveId(rawId, label = 'ID') {
  const num = Number(rawId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}.`, 400);
  }
  return num;
}

function trimOptional(val, maxLen = 255) {
  if (val === undefined || val === null) return '';
  return String(val).trim().slice(0, maxLen);
}

async function getActorCustomerPermissions(auth) {
  if (!auth) {
    return {
      canCreate: false,
      canEdit: false,
      canToggleStatus: false,
      canAssignCollector: false,
      canUploadKyc: false,
      canVerifyKyc: false,
      canManageCredentials: false,
      canViewCredentials: false,
      canGenerateCredentials: false,
      canResetCredentials: false,
    };
  }
  if (auth.role === 'Admin') {
    return {
      canCreate: true,
      canEdit: true,
      canToggleStatus: true,
      canAssignCollector: true,
      canUploadKyc: true,
      canVerifyKyc: true,
      canManageCredentials: true,
      canViewCredentials: true,
      canGenerateCredentials: true,
      canResetCredentials: true,
    };
  }
  if (auth.role === 'Customer' || auth.role === 'Collector') {
    const cid = normalizeCompanyId(auth?.companyId);
    const [canCreate, canEdit, canToggleStatus] = await Promise.all([
      auth.role === 'Collector'
        ? rolePermissionModel.hasRolePermission(auth.role, 'customers.create', undefined, cid)
        : false,
      auth.role === 'Collector'
        ? rolePermissionModel.hasRolePermission(auth.role, 'customers.edit', undefined, cid)
        : false,
      auth.role === 'Collector'
        ? rolePermissionModel.hasRolePermission(auth.role, 'customers.toggle_status', undefined, cid)
        : false,
    ]);
    return {
      canCreate,
      canEdit,
      canToggleStatus,
      canAssignCollector: false,
      canUploadKyc: canCreate || canEdit,
      canVerifyKyc: false,
      canManageCredentials: false,
      canViewCredentials: false,
      canGenerateCredentials: false,
      canResetCredentials: false,
    };
  }

  const cid = normalizeCompanyId(auth?.companyId);
  const isManager = auth.role === 'Manager';
  const [canView, canCreate, canEdit, canToggleStatus] = await Promise.all([
    isManager
      ? rolePermissionModel.hasRolePermission(auth.role, 'customers.view', undefined, cid)
      : false,
    rolePermissionModel.hasRolePermission(auth.role, 'customers.create', undefined, cid),
    rolePermissionModel.hasRolePermission(auth.role, 'customers.edit', undefined, cid),
    rolePermissionModel.hasRolePermission(auth.role, 'customers.toggle_status', undefined, cid),
  ]);
  return {
    canCreate,
    canEdit,
    canToggleStatus,
    canAssignCollector: canEdit,
    canUploadKyc: canCreate || canEdit,
    canVerifyKyc: false,
    canManageCredentials: isManager && (canView || canCreate || canEdit),
    canViewCredentials: isManager && canView,
    canGenerateCredentials: isManager && (canCreate || canEdit),
    canResetCredentials: isManager && canEdit,
  };
}

async function validateActiveCollector(collectorId, conn = pool, companyId = undefined) {
  const parsedCollectorId = parsePositiveId(collectorId, 'Collector ID');
  const collector = await customerModel.findCollectorById(
    parsedCollectorId,
    conn,
    companyId
  );
  if (!collector || collector.role !== 'Collector') {
    throw new AppError('Selected user is not a Collector account.', 400);
  }
  if (collector.status !== 'Active') {
    throw new AppError(
      `Collector "${collector.full_name}" is ${collector.status.toLowerCase()} and cannot be assigned.`,
      400
    );
  }
  return collector;
}

function validateCustomerInput(payload, { requireUsername = false } = {}) {
  const fullName = String(payload?.fullName || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!fullName || fullName.length < 2 || fullName.length > 120) {
    throw new AppError(
      'Full name is required and must be between 2 and 120 characters.',
      400
    );
  }

  const mobileNumber = normalizeIndianMobile(payload?.mobileNumber);
  if (!mobileNumber) {
    throw new AppError(
      'Enter a valid 10-digit Indian mobile number starting with 6–9.',
      400
    );
  }

  let username = null;
  const rawUsername = trimOptional(payload?.username, 50);
  if (requireUsername || rawUsername) {
    const usernameCheck = validateUsername(rawUsername);
    if (!usernameCheck.valid) {
      throw new AppError(usernameCheck.message, 400);
    }
    username = usernameCheck.value;
  }

  const email = trimOptional(payload?.email, 150);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError('Enter a valid email address.', 400);
  }

  let dateOfBirth = trimOptional(payload?.dateOfBirth, 20);
  if (dateOfBirth) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) {
      throw new AppError('Date of birth must be in YYYY-MM-DD format.', 400);
    }
    const parsedDob = new Date(`${dateOfBirth}T00:00:00Z`);
    if (Number.isNaN(parsedDob.getTime()) || parsedDob > new Date()) {
      throw new AppError('Enter a valid past date of birth.', 400);
    }
  } else {
    dateOfBirth = null;
  }

  const genderRaw = trimOptional(payload?.gender, 30);
  if (genderRaw && !ALLOWED_GENDERS.has(genderRaw)) {
    throw new AppError('Select a valid gender option.', 400);
  }

  const pinCode = trimOptional(payload?.pinCode, 10);
  if (pinCode && !/^[1-9]\d{5}$/.test(pinCode)) {
    throw new AppError('PIN code must be a valid 6-digit Indian PIN code.', 400);
  }

  let monthlyIncome = null;
  if (
    payload?.monthlyIncome !== undefined &&
    payload?.monthlyIncome !== null &&
    String(payload.monthlyIncome).trim() !== ''
  ) {
    const parsedIncome = Number(payload.monthlyIncome);
    if (!Number.isFinite(parsedIncome) || parsedIncome < 0) {
      throw new AppError(
        'Monthly income must be a valid non-negative number.',
        400
      );
    }
    monthlyIncome = Number(parsedIncome.toFixed(2));
  }

  return {
    personal: {
      fullName,
      mobileNumber,
      username,
      email: email || null,
      dateOfBirth,
      gender: genderRaw || null,
    },
    address: {
      doorNumber: trimOptional(payload?.doorNumber, 60) || null,
      street: trimOptional(payload?.street, 150) || null,
      areaVillage: trimOptional(payload?.areaVillage, 150) || null,
      city: trimOptional(payload?.city, 100) || null,
      district: trimOptional(payload?.district, 100) || null,
      state: trimOptional(payload?.state, 100) || null,
      pinCode: pinCode || null,
    },
    additional: {
      occupation: trimOptional(payload?.occupation, 120) || null,
      monthlyIncome,
      notes:
        payload && Object.prototype.hasOwnProperty.call(payload, 'notes')
          ? trimOptional(payload.notes, 1000) || null
          : undefined,
    },
  };
}

function assertDuplicateFree(duplicateRow, username, mobileNumber) {
  if (!duplicateRow) return;
  if (duplicateRow.mobile_number === mobileNumber) {
    throw new AppError(
      'A user or customer with this mobile number already exists.',
      409
    );
  }
  if (
    String(duplicateRow.username).toLowerCase() ===
    String(username).toLowerCase()
  ) {
    throw new AppError('This username is already taken.', 409);
  }
  throw new AppError('Duplicate username or mobile number.', 409);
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
  if (mimeType === 'image/webp') {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    );
  }
  return false;
}

function isAadhaarDocumentType(docType) {
  return getDocumentTypeRule(docType).key === 'aadhaar';
}

function validateAndDecodeKycPayload({
  fileName,
  mimeType,
  fileDataBase64,
  isAadhaar = false,
}) {
  const cleanName = path.basename(String(fileName || '').trim()).slice(0, 200);
  if (!cleanName) {
    throw new AppError('Document file name is required.', 400);
  }

  let resolvedMime = String(mimeType || '').trim().toLowerCase();
  let base64Body = String(fileDataBase64 || '').trim();

  const dataUrlMatch = base64Body.match(
    /^data:([a-z0-9/+-]+);base64,([A-Za-z0-9+/=]+)$/i
  );
  if (dataUrlMatch) {
    resolvedMime = resolvedMime || dataUrlMatch[1].toLowerCase();
    base64Body = dataUrlMatch[2];
  }

  if (resolvedMime === 'image/jpg') {
    resolvedMime = 'image/jpeg';
  }

  if (
    isAadhaar &&
    !['application/pdf', 'image/jpeg', 'image/png'].includes(resolvedMime)
  ) {
    throw new AppError(
      'Aadhaar front-side document must be a PDF, JPG, JPEG, or PNG file.',
      400
    );
  }

  const mimeMeta = ALLOWED_KYC_MIME[resolvedMime];
  if (!mimeMeta) {
    throw new AppError(
      'Unsupported file type. Upload a JPG, PNG, WEBP, or PDF document.',
      400
    );
  }

  if (!base64Body || !/^[A-Za-z0-9+/=]+$/.test(base64Body)) {
    throw new AppError('Invalid document file payload.', 400);
  }

  const buffer = Buffer.from(base64Body, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_KYC_FILE_BYTES) {
    throw new AppError(
      'Document file size must be greater than 0 and at most 5 MB.',
      400
    );
  }

  if (!verifyMagicBytes(buffer, resolvedMime)) {
    throw new AppError(
      `File content does not match the declared ${mimeMeta.label} format.`,
      400
    );
  }

  return {
    fileName: cleanName,
    mimeType: resolvedMime,
    fileExt: mimeMeta.ext,
    fileSize: buffer.length,
    buffer,
  };
}

function resolveContainedStoragePath(storageKey) {
  const normalized = path.normalize(String(storageKey || ''));
  const targetPath = path.resolve(KYC_STORAGE_ROOT, normalized);
  if (
    targetPath !== KYC_STORAGE_ROOT &&
    !targetPath.startsWith(KYC_STORAGE_ROOT + path.sep)
  ) {
    throw new AppError('Invalid document storage path.', 400);
  }
  return targetPath;
}

async function assertCustomerAccessScope(customer, auth, conn = pool) {
  if (!auth) {
    throw new AppError('Authentication required.', 401);
  }
  if (auth.companyId !== undefined) {
    assertSameCompany(customer.companyId, auth.companyId, 'Customer not found.');
  }
  if (auth.role === 'Admin') return;

  if (auth.role === 'Customer') {
    if (customer.userId !== auth.userId) {
      throw new AppError(
        'Access denied. You can only access your own customer profile.',
        403
      );
    }
    return;
  }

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
        'Access denied. Collectors can only access customers assigned to them.',
        403
      );
    }
  }
}

async function resolveAutoCustomerUsername(mobileNumber, conn) {
  const baseUsername = `cust_${mobileNumber}`;
  let candidate = baseUsername;
  let suffix = 2;

  while (await customerModel.usernameExists(candidate, conn)) {
    candidate = `${baseUsername}_${suffix}`.slice(0, 50);
    suffix += 1;
  }

  return candidate;
}

async function registerPublicCustomer({
  fullName,
  username,
  mobile,
  password,
  ipAddress,
  userAgent,
}) {
  const passwordError = validateStrongPassword(password);
  if (passwordError) {
    throw new AppError(passwordError, 400);
  }

  const validated = validateCustomerInput(
    {
      fullName,
      username,
      mobileNumber: mobile,
    },
    { requireUsername: true }
  );

  const passwordHash = await bcrypt.hash(String(password), BCRYPT_SALT_ROUNDS);
  const company = await companyModel.findPrimaryCompany();

  const conn = await pool.getConnection();
  let customerId;
  let customerCode;
  let aadhaarSubmission = null;
  try {
    await conn.beginTransaction();

    const duplicate = await customerModel.findDuplicateUserFields(
      {
        username: validated.personal.username,
        mobileNumber: validated.personal.mobileNumber,
      },
      conn
    );
    assertDuplicateFree(
      duplicate,
      validated.personal.username,
      validated.personal.mobileNumber
    );

    const userId = await userModel.createUser(
      {
        companyId: company?.id || null,
        fullName: validated.personal.fullName,
        username: validated.personal.username,
        mobileNumber: validated.personal.mobileNumber,
        passwordHash,
        role: 'Customer',
        status: 'Active',
      },
      conn
    );

    const createdProfile = await customerModel.createCustomerProfile(
      {
        userId,
        personal: validated.personal,
        address: validated.address,
        additional: validated.additional,
        actorId: userId,
      },
      conn
    );
    customerId = createdProfile.customerId;
    customerCode = createdProfile.customerCode;

    await customerModel.createCustomerAuditLog(
      {
        customerId,
        actorUserId: userId,
        eventType: 'CUSTOMER_REGISTERED',
        summary: `Customer self-registered (${customerCode}).`,
        details: {
          source: 'public_registration',
          customerCode,
          username: validated.personal.username,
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

  const customer = await customerModel.findCustomerById(customerId);
  return { customer };
}

async function getCustomerList({ query, auth }) {
  const cid = normalizeCompanyId(auth?.companyId);
  const collectorScopeUserId =
    auth.role === 'Collector' ? auth.userId : null;

  const [summary, listData, collectors, documentTypes, actorPermissions] =
    await Promise.all([
      customerModel.getCustomerSummary({ collectorScopeUserId, companyId: cid }),
      customerModel.listCustomers({
        search: query.search || '',
        kycStatus: query.kycStatus || 'all',
        accountStatus: query.accountStatus || 'all',
        assignedCollectorId: query.assignedCollectorId || 'all',
        assignmentStatus: query.assignmentStatus || 'all',
        collectorScopeUserId,
        companyId: cid,
        page: query.page || 1,
        limit: query.limit || 15,
      }),
      collectorScopeUserId ? [] : customerModel.listActiveCollectors(pool, cid),
      customerModel.listActiveDocumentTypes(pool, cid),
      getActorCustomerPermissions(auth),
    ]);

  return {
    summary,
    ...listData,
    collectors,
    documentTypes,
    actorPermissions,
  };
}

async function buildFullProfileResponse(customer, auth = null) {
  const cid = normalizeCompanyId(auth?.companyId ?? customer?.companyId);
  const [
    kycDocuments,
    kycHistory,
    aadhaarVerifications,
    collectorHistory,
    auditLogs,
    collectors,
    documentTypes,
    futureData,
    actorPermissions,
  ] = await Promise.all([
    customerModel.listKycDocuments(customer.id, {
      includeDecrypted: auth?.role === 'Admin',
    }),
    customerModel.listKycHistory(customer.id),
    customerModel.listAadhaarKycVerifications(customer.id),
    customerModel.listCollectorAssignments(customer.id),
    customerModel.listCustomerAuditLogs(customer.id),
    auth?.role === 'Collector' || auth?.role === 'Customer'
      ? []
      : customerModel.listActiveCollectors(pool, cid),
    customerModel.listActiveDocumentTypes(pool, cid),
    customerModel.listFutureModulePlaceholders(customer.id),
    getActorCustomerPermissions(auth),
  ]);

  return {
    customer,
    kycDocuments,
    kycHistory,
    aadhaarVerifications,
    collectorHistory,
    auditLogs,
    loanHistory: futureData.loanHistory,
    repaymentHistory: futureData.repaymentHistory,
    collaterals: futureData.collaterals,
    financialSummary: futureData.financialSummary,
    collectors,
    documentTypes,
    actorPermissions,
  };
}

async function getCustomerProfile({ customerId, auth }) {
  const parsedId = parsePositiveId(customerId, 'Customer ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const customer = await customerModel.findCustomerById(parsedId, pool, {
    companyId: cid,
  });
  if (!customer) {
    throw new AppError('Customer not found.', 404);
  }
  await assertCustomerAccessScope(customer, auth);
  return buildFullProfileResponse(customer, auth);
}

async function getCustomerOwnProfile({ userId, auth = null }) {
  const cid = normalizeCompanyId(auth?.companyId);
  const customer = await customerModel.findCustomerByUserId(userId, pool, {
    companyId: cid,
  });
  if (!customer) {
    throw new AppError('Customer profile not found.', 404);
  }
  return buildFullProfileResponse(
    customer,
    auth || { role: 'Customer', userId, companyId: customer.companyId }
  );
}

async function updateCustomerOwnProfile({
  userId,
  payload = {},
  auth = null,
  ipAddress = null,
  userAgent = null,
}) {
  if (!auth || auth.role !== 'Customer') {
    throw new AppError('Access denied. Only customers can use self-service profile updates.', 403);
  }
  const cid = normalizeCompanyId(auth.companyId);

  const email = trimOptional(payload?.email, 150);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new AppError('Enter a valid email address.', 400);
  }

  const pinCode = trimOptional(payload?.pinCode, 10);
  if (pinCode && !/^[1-9]\d{5}$/.test(pinCode)) {
    throw new AppError('PIN code must be a valid 6-digit Indian PIN code.', 400);
  }

  const address = {
    doorNumber: trimOptional(payload?.doorNumber, 60) || null,
    street: trimOptional(payload?.street, 150) || null,
    areaVillage: trimOptional(payload?.areaVillage, 150) || null,
    city: trimOptional(payload?.city, 100) || null,
    district: trimOptional(payload?.district, 100) || null,
    state: trimOptional(payload?.state, 100) || null,
    pinCode: pinCode || null,
  };

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const existing = await customerModel.findCustomerByUserId(userId, conn, {
      companyId: cid,
    });
    if (!existing) {
      throw new AppError('Customer profile not found.', 404);
    }

    await customerModel.updateCustomerOwnContactAddress(
      {
        customerId: existing.id,
        email: email || null,
        address,
        actorId: userId,
      },
      conn
    );

    await customerModel.createCustomerAuditLog(
      {
        customerId: existing.id,
        actorUserId: userId,
        eventType: 'CUSTOMER_SELF_PROFILE_UPDATED',
        summary: 'Customer updated own contact email and/or address details.',
        details: {
          emailUpdated: email !== existing.email,
          city: address.city,
          state: address.state,
          pinCode: address.pinCode,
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

  const refreshed = await customerModel.findCustomerByUserId(userId, pool, {
    companyId: cid,
  });
  return buildFullProfileResponse(refreshed, auth);
}

function validateKycSubmissionList(rawDocs, activeDocTypes) {
  if (!Array.isArray(rawDocs) || rawDocs.length === 0) {
    throw new AppError(
      'At least one KYC identity document is required to create a customer.',
      400
    );
  }

  if (activeDocTypes.length === 0) {
    throw new AppError(
      'No active Document Types are configured in Master Data.',
      400
    );
  }

  const activeById = new Map(activeDocTypes.map((dt) => [Number(dt.id), dt]));
  const seenDocTypeIds = new Set();
  const validatedEntries = [];

  for (let i = 0; i < rawDocs.length; i += 1) {
    const entry = rawDocs[i] || {};
    const docTypeId = parsePositiveId(
      entry.documentTypeId,
      `Document Type (row ${i + 1})`
    );
    const docType = activeById.get(docTypeId);
    if (!docType) {
      throw new AppError(
        'Selected Document Type does not exist or is inactive in Master Data.',
        400
      );
    }

    if (seenDocTypeIds.has(docTypeId)) {
      throw new AppError(
        `Duplicate document type "${docType.name}" is not allowed in the same submission.`,
        400
      );
    }
    seenDocTypeIds.add(docTypeId);

    const docNumberInfo = validateAndNormalizeDocumentNumber(
      entry.documentNumber,
      docType
    );

    const frontFile = validateAndDecodeKycPayload({
      fileName: entry.fileName,
      mimeType: entry.mimeType,
      fileDataBase64: entry.fileDataBase64,
      isAadhaar: isAadhaarDocumentType(docType),
    });

    let backFile = null;
    if (entry.backFileDataBase64) {
      backFile = validateAndDecodeKycPayload({
        fileName: entry.backFileName,
        mimeType: entry.backMimeType,
        fileDataBase64: entry.backFileDataBase64,
      });
    }

    validatedEntries.push({
      docType,
      docNumberInfo,
      frontFile,
      backFile,
    });
  }

  // Also ensure any Master Data document type marked is_mandatory = 1 is present
  const missingMandatory = activeDocTypes.filter(
    (dt) => dt.isMandatory && !seenDocTypeIds.has(Number(dt.id))
  );
  if (missingMandatory.length > 0) {
    throw new AppError(
      `Missing mandatory KYC document(s): ${missingMandatory.map((d) => d.name).join(', ')}.`,
      400
    );
  }

  return validatedEntries;
}

async function writeKycFileSet({ customerId, frontFile, backFile, writtenPaths }) {
  const storageKey = path.posix.join(
    String(customerId),
    `${crypto.randomUUID()}${frontFile.fileExt}`
  );
  const frontPath = resolveContainedStoragePath(storageKey);
  await fs.mkdir(path.dirname(frontPath), { recursive: true });
  await fs.writeFile(frontPath, frontFile.buffer);
  writtenPaths.push(frontPath);

  let backMeta = null;
  if (backFile) {
    const backStorageKey = path.posix.join(
      String(customerId),
      `${crypto.randomUUID()}${backFile.fileExt}`
    );
    const backPath = resolveContainedStoragePath(backStorageKey);
    await fs.writeFile(backPath, backFile.buffer);
    writtenPaths.push(backPath);
    backMeta = {
      backFileName: backFile.fileName,
      backMimeType: backFile.mimeType,
      backFileSize: backFile.fileSize,
      backStorageKey,
    };
  }

  return { storageKey, backMeta };
}

async function createCustomer({ payload, auth, ipAddress, userAgent }) {
  const validated = validateCustomerInput(payload, { requireUsername: false });
  const validatedCustomerPhoto = payload?.customerPhoto
    ? aadhaarKycService.validateCustomerPhotoPayload(payload.customerPhoto)
    : null;
  if (validatedCustomerPhoto && payload?.aadhaarConsentAccepted !== true) {
    throw new AppError(
      'Customer consent is required before submitting Aadhaar KYC documents.',
      400
    );
  }
  let resolvedCompanyId = normalizeCompanyId(auth?.companyId);
  if (!resolvedCompanyId) {
    const company = await companyModel.findPrimaryCompany();
    resolvedCompanyId = company?.id || null;
  }

  // Admin/staff-created customer accounts get a cryptographically random temporary password
  // with mandatory password change on first login.
  const temporaryPassword = generateSecureTemporaryPassword();
  const passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_SALT_ROUNDS);

  const conn = await pool.getConnection();
  const writtenPaths = [];
  let customerId;
  let customerCode;
  let resolvedUsername;
  let aadhaarSubmission = null;
  try {
    await conn.beginTransaction();

    const activeDocTypes = await customerModel.listActiveDocumentTypes(
      conn,
      resolvedCompanyId
    );
    const kycSubmissions = validateKycSubmissionList(
      payload?.kycDocuments,
      activeDocTypes
    );
    aadhaarSubmission =
      kycSubmissions.find((item) => isAadhaarDocumentType(item.docType)) || null;

    resolvedUsername =
      validated.personal.username || validated.personal.mobileNumber;

    const duplicate = await customerModel.findDuplicateUserFields(
      {
        username: resolvedUsername,
        mobileNumber: validated.personal.mobileNumber,
      },
      conn
    );
    assertDuplicateFree(
      duplicate,
      resolvedUsername,
      validated.personal.mobileNumber
    );

    let assignedCollectorId = null;
    if (auth.role === 'Collector') {
      assignedCollectorId = auth.userId;
    } else if (
      payload?.assignedCollectorId !== undefined &&
      payload?.assignedCollectorId !== null &&
      String(payload.assignedCollectorId).trim() !== ''
    ) {
      const selectedCollector = await validateActiveCollector(
        payload.assignedCollectorId,
        conn,
        resolvedCompanyId
      );
      assignedCollectorId = selectedCollector.id;
    }

    const userId = await userModel.createUser(
      {
        companyId: resolvedCompanyId,
        fullName: validated.personal.fullName,
        username: resolvedUsername,
        mobileNumber: validated.personal.mobileNumber,
        passwordHash,
        role: 'Customer',
        status: 'Active',
        forcePasswordChange: true,
      },
      conn
    );

    const createdProfile = await customerModel.createCustomerProfile(
      {
        userId,
        companyId: resolvedCompanyId,
        personal: { ...validated.personal, username: resolvedUsername },
        address: validated.address,
        additional: validated.additional,
        assignedCollectorId,
        actorId: auth.userId,
      },
      conn
    );
    customerId = createdProfile.customerId;
    customerCode = createdProfile.customerCode;

    const encryptedTempPassword = encryptCustomerTemporaryPassword(
      temporaryPassword,
      { customerId, userId }
    );
    await customerModel.upsertPendingCredential(
      {
        customerId,
        userId,
        encryptedPassword: encryptedTempPassword,
        actorUserId: auth.userId,
      },
      conn
    );

    const uploadedDocSummaries = [];
    for (const item of kycSubmissions) {
      const { storageKey, backMeta } = await writeKycFileSet({
        customerId,
        frontFile: item.frontFile,
        backFile: item.backFile,
        writtenPaths,
      });

      const docId = await customerModel.insertKycDocument(
        {
          customerId,
          documentTypeId: item.docType.id,
          documentNumberEncrypted: item.docNumberInfo.encrypted,
          documentNumberMasked: item.docNumberInfo.masked,
          fileName: item.frontFile.fileName,
          mimeType: item.frontFile.mimeType,
          fileSize: item.frontFile.fileSize,
          storageKey,
          ...(backMeta || {}),
          actorId: auth.userId,
        },
        conn
      );

      await customerModel.recordKycHistory(
        {
          customerId,
          kycDocumentId: docId,
          action: 'UPLOADED',
          previousStatus: 'Not Submitted',
          nextStatus: 'Pending Verification',
          remarks: `Submitted during customer creation (${item.frontFile.fileName}${
            item.backFile ? `, ${item.backFile.fileName}` : ''
          })`,
          actorId: auth.userId,
        },
        conn
      );

      uploadedDocSummaries.push({
        documentId: docId,
        documentTypeName: item.docType.name,
        documentNumberMasked: item.docNumberInfo.masked,
      });
    }

    const kycStatus = await customerModel.recalculateCustomerKycStatus(
      customerId,
      auth.userId,
      conn
    );

    if (assignedCollectorId) {
      await customerModel.assignCollectorToCustomer(
        {
          customerId,
          collectorId: assignedCollectorId,
          previousCollectorId: null,
          reason: 'Auto-assigned to creating Collector',
          actorId: auth.userId,
        },
        conn
      );
    }

    await customerModel.createCustomerAuditLog(
      {
        customerId,
        actorUserId: auth.userId,
        eventType: 'CUSTOMER_CREATED',
        summary: `Customer profile created (${customerCode}) with ${uploadedDocSummaries.length} KYC document(s) pending verification.`,
        details: {
          source: 'admin_console',
          customerCode,
          username: resolvedUsername,
          kycStatus,
          documents: uploadedDocSummaries,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    for (const filePath of writtenPaths) {
      await fs.unlink(filePath).catch(() => {});
    }
    throw error;
  } finally {
    conn.release();
  }

  if (aadhaarSubmission && (validatedCustomerPhoto || payload?.aadhaarConsentAccepted === true)) {
    await aadhaarKycService.executeVerificationPipeline({
      parsedCustomerId: customerId,
      customerFullName: validated.personal.fullName,
      customerDob: validated.personal.dateOfBirth,
      aadhaarUpload: aadhaarSubmission.frontFile,
      customerPhotoUpload: validatedCustomerPhoto || null,
      auth,
      ipAddress,
      userAgent,
      recordUploadHistory: false,
    });
  }

  const customer = await customerModel.findCustomerById(customerId);
  if (auth?.role === 'Admin' || auth?.role === 'Manager') {
    return {
      customer,
      loginCredentials: {
        username: resolvedUsername,
        temporaryPassword,
        forcePasswordChange: true,
      },
    };
  }
  return { customer };
}

async function updateCustomer({
  customerId,
  payload,
  auth,
  ipAddress,
  userAgent,
}) {
  const parsedId = parsePositiveId(customerId, 'Customer ID');
  const validated = validateCustomerInput(payload, { requireUsername: false });
  const cid = normalizeCompanyId(auth?.companyId);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await customerModel.findCustomerById(parsedId, conn, {
      companyId: cid,
    });
    if (!existing) {
      throw new AppError('Customer not found.', 404);
    }
    await assertCustomerAccessScope(existing, auth, conn);

    const mobileChanged =
      validated.personal.mobileNumber !== existing.mobileNumber;
    const shouldSyncUsernameToMobile =
      !validated.personal.username &&
      (mobileChanged ||
        existing.username === existing.mobileNumber ||
        String(existing.username || '').startsWith('cust_'));
    const effectiveUsername = validated.personal.username
      ? validated.personal.username
      : shouldSyncUsernameToMobile
        ? validated.personal.mobileNumber
        : existing.username;

    const duplicate = await customerModel.findDuplicateUserFields(
      {
        username: effectiveUsername,
        mobileNumber: validated.personal.mobileNumber,
        excludeUserId: existing.userId,
      },
      conn
    );
    assertDuplicateFree(
      duplicate,
      effectiveUsername,
      validated.personal.mobileNumber
    );

    await customerModel.updateCustomerRecord(
      {
        customerId: existing.id,
        userId: existing.userId,
        personal: { ...validated.personal, username: effectiveUsername },
        address: validated.address,
        additional: validated.additional,
        actorId: auth.userId,
      },
      conn
    );

    if (
      auth.role !== 'Collector' &&
      auth.role !== 'Customer' &&
      Object.prototype.hasOwnProperty.call(payload || {}, 'assignedCollectorId')
    ) {
      const rawNext = payload.assignedCollectorId;
      const nextCollectorId =
        rawNext === null || rawNext === undefined || String(rawNext).trim() === ''
          ? null
          : parsePositiveId(rawNext, 'Collector ID');

      if (Number(nextCollectorId || 0) !== Number(existing.assignedCollectorId || 0)) {
        let nextCollector = null;
        if (nextCollectorId !== null) {
          nextCollector = await validateActiveCollector(nextCollectorId, conn, cid);
        }

        const isUnassign = nextCollectorId === null;
        const isReassign = Boolean(existing.assignedCollectorId) && !isUnassign;

        await customerModel.assignCollectorToCustomer(
          {
            customerId: existing.id,
            collectorId: nextCollectorId,
            previousCollectorId: existing.assignedCollectorId,
            reason: isUnassign
              ? 'Removed collector via customer edit'
              : isReassign
                ? 'Reassigned collector via customer edit'
                : 'Assigned collector via customer edit',
            actorId: auth.userId,
          },
          conn
        );

        await customerModel.createCustomerAuditLog(
          {
            customerId: existing.id,
            actorUserId: auth.userId,
            eventType: isUnassign
              ? 'COLLECTOR_UNASSIGNED'
              : isReassign
                ? 'COLLECTOR_REASSIGNED'
                : 'COLLECTOR_ASSIGNED',
            summary: isUnassign
              ? `Removed assigned collector (${existing.assignedCollectorName || 'Previous collector'})`
              : `${isReassign ? 'Reassigned' : 'Assigned'} collector ${nextCollector.full_name} (@${nextCollector.username})`,
            details: {
              collectorId: nextCollectorId,
              collectorName: nextCollector ? nextCollector.full_name : null,
              previousCollectorId: existing.assignedCollectorId || null,
            },
            ipAddress,
            userAgent,
          },
          conn
        );
      }
    }

    await customerModel.createCustomerAuditLog(
      {
        customerId: existing.id,
        actorUserId: auth.userId,
        eventType: 'CUSTOMER_UPDATED',
        summary: `Updated customer details for ${validated.personal.fullName} (${existing.customerCode}).`,
        details: {
          username: effectiveUsername,
          mobileNumber: validated.personal.mobileNumber,
          city: validated.address.city,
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

  const customer = await customerModel.findCustomerById(parsedId);
  return { customer };
}

async function updateCustomerStatus({
  customerId,
  isActive,
  auth,
  ipAddress,
  userAgent,
}) {
  if (typeof isActive !== 'boolean') {
    throw new AppError('isActive boolean value is required.', 400);
  }
  const parsedId = parsePositiveId(customerId, 'Customer ID');
  const nextStatus = isActive ? 'Active' : 'Inactive';
  const cid = normalizeCompanyId(auth?.companyId);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await customerModel.findCustomerById(parsedId, conn, {
      companyId: cid,
    });
    if (!existing) {
      throw new AppError('Customer not found.', 404);
    }
    await assertCustomerAccessScope(existing, auth, conn);

    await customerModel.updateCustomerAccountStatus(
      {
        customerId: existing.id,
        userId: existing.userId,
        status: nextStatus,
        actorId: auth.userId,
      },
      conn
    );

    await customerModel.createCustomerAuditLog(
      {
        customerId: existing.id,
        actorUserId: auth.userId,
        eventType: 'CUSTOMER_STATUS_UPDATED',
        summary: `${isActive ? 'Activated' : 'Deactivated'} customer account (${existing.customerCode}).`,
        details: {
          previousStatus: existing.accountStatus,
          nextStatus,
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

  const customer = await customerModel.findCustomerById(parsedId);
  return { customer };
}

function decodeAndValidateKycDocInput({
  payload,
  docType,
  allowOptionalNumber = false,
}) {
  const decoded = validateAndDecodeKycPayload({
    fileName: payload?.fileName,
    mimeType: payload?.mimeType,
    fileDataBase64: payload?.fileDataBase64,
  });

  const isAadhaar = isAadhaarDocumentType({
    code: docType.code,
    name: docType.name,
  });
  if (
    isAadhaar &&
    !['application/pdf', 'image/jpeg', 'image/png'].includes(decoded.mimeType)
  ) {
    throw new AppError(
      'Aadhaar front-side document must be a PDF, JPG, JPEG, or PNG file.',
      400
    );
  }

  if (
    isAadhaar &&
    payload?.requireAadhaarConsent === true &&
    payload?.aadhaarConsentAccepted !== true
  ) {
    throw new AppError(
      'Customer consent is required for Aadhaar document upload.',
      400
    );
  }

  let backFile = null;
  if (!isAadhaar && payload?.backFileDataBase64) {
    backFile = validateAndDecodeKycPayload({
      fileName: payload?.backFileName,
      mimeType: payload?.backMimeType,
      fileDataBase64: payload?.backFileDataBase64,
    });
  }

  const hasDocNumber =
    payload?.documentNumber !== undefined &&
    payload?.documentNumber !== null &&
    String(payload.documentNumber).trim() !== '';

  let docNumberInfo = null;
  if (hasDocNumber || !allowOptionalNumber) {
    docNumberInfo = validateAndNormalizeDocumentNumber(
      payload?.documentNumber,
      docType
    );
  }

  return { decoded, backFile, docNumberInfo, isAadhaar };
}

async function deleteReplacedStorageKeysQuietly(storageKeys = []) {
  for (const key of storageKeys) {
    if (!key) continue;
    try {
      const target = resolveContainedStoragePath(key);
      await fs.unlink(target).catch(() => {});
    } catch {
      // Ignore invalid or missing legacy path cleanup
    }
  }
}

async function uploadKycDocument({
  customerId,
  payload,
  auth,
  ipAddress,
  userAgent,
}) {
  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const docTypeId = parsePositiveId(payload?.documentTypeId, 'Document Type');
  const submitForVerification = payload?.submitForVerification !== false;
  const cid = normalizeCompanyId(auth?.companyId);

  const conn = await pool.getConnection();
  const writtenPaths = [];
  let newDocId;
  try {
    await conn.beginTransaction();

    const customer = await customerModel.findCustomerById(parsedCustomerId, conn, {
      companyId: cid,
    });
    if (!customer) {
      throw new AppError('Customer not found.', 404);
    }
    await assertCustomerAccessScope(customer, auth, conn);

    if (customer.kycStatus === 'Verified') {
      throw new AppError(
        'Customer KYC is already verified and locked.',
        400
      );
    }

    const docType = await customerModel.findDocumentTypeById(
      docTypeId,
      conn,
      customer.companyId
    );
    if (!docType || !docType.is_active) {
      throw new AppError(
        'Selected Document Type does not exist or is inactive in Master Data.',
        400
      );
    }

    const existingSameType = await customerModel.findKycDocumentByCustomerAndType(
      parsedCustomerId,
      docType.id,
      conn
    );
    if (existingSameType) {
      throw new AppError(
        `A ${docType.name} document already exists for this customer. Use Replace Document to update it.`,
        409
      );
    }

    const { decoded, backFile, docNumberInfo, isAadhaar } =
      decodeAndValidateKycDocInput({
        payload,
        docType,
        allowOptionalNumber: false,
      });

    const { storageKey, backMeta } = await writeKycFileSet({
      customerId: parsedCustomerId,
      frontFile: decoded,
      backFile,
      writtenPaths,
    });

    newDocId = await customerModel.insertKycDocument(
      {
        customerId: parsedCustomerId,
        documentTypeId: docType.id,
        documentNumberEncrypted: docNumberInfo.encrypted,
        documentNumberMasked: docNumberInfo.masked,
        fileName: decoded.fileName,
        mimeType: decoded.mimeType,
        fileSize: decoded.fileSize,
        storageKey,
        ...(backMeta || {}),
        actorId: auth.userId,
      },
      conn
    );

    await customerModel.recordKycHistory(
      {
        customerId: parsedCustomerId,
        kycDocumentId: newDocId,
        action: 'UPLOADED',
        previousStatus: customer.kycStatus,
        nextStatus: 'Pending Verification',
        remarks: `Uploaded ${docType.name} (${decoded.fileName}${
          backFile ? `, ${backFile.fileName}` : ''
        })${isAadhaar && payload?.aadhaarConsentAccepted ? ' [Consent recorded]' : ''}`,
        actorId: auth.userId,
      },
      conn
    );

    const kycStatus =
      !submitForVerification && customer.kycStatus === 'Not Submitted'
        ? customer.kycStatus
        : await customerModel.recalculateCustomerKycStatus(
            parsedCustomerId,
            auth.userId,
            conn
          );

    await customerModel.createCustomerAuditLog(
      {
        customerId: parsedCustomerId,
        actorUserId: auth.userId,
        eventType: 'KYC_DOCUMENT_UPLOADED',
        summary: `Uploaded ${docType.name} KYC document (${docNumberInfo.masked}).`,
        details: {
          documentId: newDocId,
          documentTypeId: docType.id,
          documentTypeName: docType.name,
          documentNumberMasked: docNumberInfo.masked,
          fileName: decoded.fileName,
          backFileName: backFile ? backFile.fileName : null,
          kycStatus,
          aadhaarConsentAccepted: isAadhaar
            ? Boolean(payload?.aadhaarConsentAccepted)
            : undefined,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    for (const filePath of writtenPaths) {
      await fs.unlink(filePath).catch(() => {});
    }
    throw error;
  } finally {
    conn.release();
  }

  const updatedCustomer = await customerModel.findCustomerById(parsedCustomerId);
  return buildFullProfileResponse(updatedCustomer, auth);
}

async function replaceKycDocument({
  customerId,
  docId,
  payload,
  auth,
  ipAddress,
  userAgent,
}) {
  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const parsedDocId = parsePositiveId(docId, 'Document ID');
  const submitForVerification = payload?.submitForVerification !== false;
  const cid = normalizeCompanyId(auth?.companyId);

  const conn = await pool.getConnection();
  const writtenPaths = [];
  const supersededStorageKeys = [];
  try {
    await conn.beginTransaction();

    const customer = await customerModel.findCustomerById(parsedCustomerId, conn, {
      companyId: cid,
    });
    if (!customer) {
      throw new AppError('Customer not found.', 404);
    }
    await assertCustomerAccessScope(customer, auth, conn);

    if (customer.kycStatus === 'Verified') {
      throw new AppError(
        'Customer KYC is already verified and locked.',
        400
      );
    }

    const existingDoc = await customerModel.findKycDocumentById(
      parsedCustomerId,
      parsedDocId,
      conn
    );
    if (!existingDoc) {
      throw new AppError('KYC document not found.', 404);
    }
    if (existingDoc.verification_status === 'Verified') {
      throw new AppError(
        'Verified KYC documents cannot be replaced.',
        400
      );
    }

    const docType = await customerModel.findDocumentTypeById(
      existingDoc.document_type_id,
      conn
    );
    if (!docType) {
      throw new AppError('Document Type configuration was not found.', 404);
    }

    const { decoded, backFile, docNumberInfo, isAadhaar } =
      decodeAndValidateKycDocInput({
        payload,
        docType,
        allowOptionalNumber: true,
      });

    const { storageKey, backMeta } = await writeKycFileSet({
      customerId: parsedCustomerId,
      frontFile: decoded,
      backFile,
      writtenPaths,
    });

    supersededStorageKeys.push(existingDoc.storage_key, existingDoc.back_storage_key);

    await customerModel.replaceKycDocumentFiles(
      {
        docId: parsedDocId,
        documentNumberEncrypted: docNumberInfo?.encrypted,
        documentNumberMasked: docNumberInfo?.masked,
        fileName: decoded.fileName,
        mimeType: decoded.mimeType,
        fileSize: decoded.fileSize,
        storageKey,
        ...(backMeta || {}),
        actorId: auth.userId,
      },
      conn
    );

    const maskedForLog =
      docNumberInfo?.masked || existingDoc.document_number_masked || '';

    await customerModel.recordKycHistory(
      {
        customerId: parsedCustomerId,
        kycDocumentId: parsedDocId,
        action: 'UPLOADED',
        previousStatus: existingDoc.verification_status,
        nextStatus: 'Pending Verification',
        remarks: `Replaced ${docType.name} (${decoded.fileName}${
          backFile ? `, ${backFile.fileName}` : ''
        })${isAadhaar && payload?.aadhaarConsentAccepted ? ' [Consent recorded]' : ''}`,
        actorId: auth.userId,
      },
      conn
    );

    const kycStatus =
      !submitForVerification && customer.kycStatus === 'Not Submitted'
        ? customer.kycStatus
        : await customerModel.recalculateCustomerKycStatus(
            parsedCustomerId,
            auth.userId,
            conn
          );

    await customerModel.createCustomerAuditLog(
      {
        customerId: parsedCustomerId,
        actorUserId: auth.userId,
        eventType: 'KYC_DOCUMENT_REPLACED',
        summary: `Replaced ${docType.name} KYC document (${maskedForLog}).`,
        details: {
          documentId: parsedDocId,
          documentTypeId: docType.id,
          documentTypeName: docType.name,
          documentNumberMasked: maskedForLog,
          previousStatus: existingDoc.verification_status,
          fileName: decoded.fileName,
          backFileName: backFile ? backFile.fileName : null,
          kycStatus,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    for (const filePath of writtenPaths) {
      await fs.unlink(filePath).catch(() => {});
    }
    throw error;
  } finally {
    conn.release();
  }

  await deleteReplacedStorageKeysQuietly(supersededStorageKeys);

  const updatedCustomer = await customerModel.findCustomerById(parsedCustomerId);
  return buildFullProfileResponse(updatedCustomer, auth);
}

async function submitKycForVerification({
  customerId,
  auth,
  ipAddress,
  userAgent,
}) {
  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const cid = normalizeCompanyId(auth?.companyId);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const customer = await customerModel.findCustomerById(parsedCustomerId, conn, {
      companyId: cid,
    });
    if (!customer) {
      throw new AppError('Customer not found.', 404);
    }
    await assertCustomerAccessScope(customer, auth, conn);

    if (customer.kycStatus === 'Verified') {
      throw new AppError('Customer KYC is already verified.', 400);
    }

    const [activeDocTypes, existingDocs] = await Promise.all([
      customerModel.listActiveDocumentTypes(conn, customer.companyId),
      customerModel.listKycDocuments(parsedCustomerId, {}, conn),
    ]);

    const uploadedTypeIds = new Set(
      existingDocs.map((d) => String(d.documentTypeId))
    );
    const mandatoryDocTypes = activeDocTypes.filter((dt) => dt.isMandatory);

    if (mandatoryDocTypes.length > 0) {
      const missingMandatory = mandatoryDocTypes.filter(
        (dt) => !uploadedTypeIds.has(String(dt.id))
      );
      if (missingMandatory.length > 0) {
        throw new AppError(
          `Cannot submit KYC for verification. Missing mandatory document(s): ${missingMandatory
            .map((dt) => dt.name)
            .join(', ')}.`,
          400
        );
      }
    } else if (existingDocs.length === 0) {
      throw new AppError(
        'Cannot submit KYC for verification. Upload at least one KYC document first.',
        400
      );
    }

    const rejectedDocs = existingDocs.filter(
      (d) => d.verificationStatus === 'Rejected'
    );
    if (rejectedDocs.length > 0) {
      throw new AppError(
        `Please replace rejected document(s) before submitting for verification: ${rejectedDocs
          .map((d) => d.documentTypeName)
          .join(', ')}.`,
        400
      );
    }

    const nextStatus = await customerModel.recalculateCustomerKycStatus(
      parsedCustomerId,
      auth.userId,
      conn
    );

    if (existingDocs[0]) {
      await customerModel.recordKycHistory(
        {
          customerId: parsedCustomerId,
          kycDocumentId: existingDocs[0].id,
          action: 'UPLOADED',
          previousStatus: customer.kycStatus,
          nextStatus,
          remarks: `Submitted ${existingDocs.length} KYC document(s) for verification`,
          actorId: auth.userId,
        },
        conn
      );
    }

    await customerModel.createCustomerAuditLog(
      {
        customerId: parsedCustomerId,
        actorUserId: auth.userId,
        eventType: 'KYC_SUBMITTED_FOR_VERIFICATION',
        summary: `Submitted ${existingDocs.length} KYC document(s) for verification (${nextStatus}).`,
        details: {
          previousKycStatus: customer.kycStatus,
          kycStatus: nextStatus,
          documentCount: existingDocs.length,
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

  const updatedCustomer = await customerModel.findCustomerById(parsedCustomerId);
  return buildFullProfileResponse(updatedCustomer, auth);
}

async function getKycDocumentBinary({
  customerId,
  docId,
  side = 'front',
  auth,
}) {
  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const parsedDocId = parsePositiveId(docId, 'Document ID');
  const cid = normalizeCompanyId(auth?.companyId);

  const customer = await customerModel.findCustomerById(parsedCustomerId, pool, {
    companyId: cid,
  });
  if (!customer) {
    throw new AppError('Customer not found.', 404);
  }
  await assertCustomerAccessScope(customer, auth);

  const doc = await customerModel.findKycDocumentById(
    parsedCustomerId,
    parsedDocId
  );
  if (!doc) {
    throw new AppError('KYC document not found.', 404);
  }

  const isBackSide = side === 'back';
  const targetStorageKey = isBackSide ? doc.back_storage_key : doc.storage_key;
  if (!targetStorageKey) {
    throw new AppError(
      isBackSide
        ? 'No back-side file was uploaded for this document.'
        : 'KYC document file not found.',
      404
    );
  }

  const filePath = resolveContainedStoragePath(targetStorageKey);
  let buffer;
  try {
    buffer = await fs.readFile(filePath);
  } catch {
    throw new AppError('KYC document file could not be read from storage.', 404);
  }

  return {
    fileName: isBackSide ? doc.back_file_name : doc.file_name,
    mimeType: isBackSide ? doc.back_mime_type : doc.mime_type,
    buffer,
  };
}

async function reviewKycDocument({
  customerId,
  docId,
  action,
  rejectionReason,
  auth,
  ipAddress,
  userAgent,
}) {
  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const parsedDocId = parsePositiveId(docId, 'Document ID');

  const normalizedReason = trimOptional(rejectionReason, 500);
  if (action === 'reject' && normalizedReason.length < 3) {
    throw new AppError(
      'Rejection reason is required (at least 3 characters).',
      400
    );
  }
  if (action !== 'verify' && action !== 'reject') {
    throw new AppError('Invalid KYC review action.', 400);
  }

  const nextDocStatus = action === 'verify' ? 'Verified' : 'Rejected';
  const cid = normalizeCompanyId(auth?.companyId);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const customer = await customerModel.findCustomerById(parsedCustomerId, conn, {
      companyId: cid,
    });
    if (!customer) {
      throw new AppError('Customer not found.', 404);
    }
    await assertCustomerAccessScope(customer, auth, conn);

    const doc = await customerModel.findKycDocumentById(
      parsedCustomerId,
      parsedDocId,
      conn
    );
    if (!doc) {
      throw new AppError('KYC document not found.', 404);
    }

    await customerModel.updateKycDocumentReview(
      {
        docId: parsedDocId,
        verificationStatus: nextDocStatus,
        rejectionReason: action === 'reject' ? normalizedReason : null,
        actorId: auth.userId,
      },
      conn
    );

    await customerModel.recordKycHistory(
      {
        customerId: parsedCustomerId,
        kycDocumentId: parsedDocId,
        action: action === 'verify' ? 'APPROVED' : 'REJECTED',
        previousStatus: doc.verification_status,
        nextStatus: nextDocStatus,
        remarks:
          action === 'reject' ? normalizedReason : 'KYC document approved',
        actorId: auth.userId,
      },
      conn
    );

    const kycStatus = await customerModel.recalculateCustomerKycStatus(
      parsedCustomerId,
      auth.userId,
      conn
    );

    await customerModel.createCustomerAuditLog(
      {
        customerId: parsedCustomerId,
        actorUserId: auth.userId,
        eventType:
          action === 'verify'
            ? 'KYC_DOCUMENT_VERIFIED'
            : 'KYC_DOCUMENT_REJECTED',
        summary:
          action === 'verify'
            ? `Approved ${doc.document_type_name} (${doc.document_number_masked || doc.file_name}).`
            : `Rejected ${doc.document_type_name} (${doc.document_number_masked || doc.file_name}): ${normalizedReason}`,
        details: {
          documentId: parsedDocId,
          documentTypeName: doc.document_type_name,
          verificationStatus: nextDocStatus,
          rejectionReason: action === 'reject' ? normalizedReason : null,
          kycStatus,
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

  const updatedCustomer = await customerModel.findCustomerById(parsedCustomerId);
  return buildFullProfileResponse(updatedCustomer, auth);
}

async function assignCollector({
  customerId,
  collectorId,
  reason,
  auth,
  ipAddress,
  userAgent,
}) {
  if (auth.role === 'Collector' || auth.role === 'Customer') {
    throw new AppError(
      'Only authorized administrators or managers can assign collectors.',
      403
    );
  }

  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const isUnassign =
    collectorId === null ||
    collectorId === undefined ||
    String(collectorId).trim() === '';
  const parsedCollectorId = isUnassign
    ? null
    : parsePositiveId(collectorId, 'Collector ID');
  const trimmedReason =
    trimOptional(reason, 255) ||
    (isUnassign ? 'Collector assignment removed' : 'Collector assignment updated');

  const cid = normalizeCompanyId(auth?.companyId);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const customer = await customerModel.findCustomerById(parsedCustomerId, conn, {
      companyId: cid,
    });
    if (!customer) {
      throw new AppError('Customer not found.', 404);
    }

    if (isUnassign) {
      if (customer.assignedCollectorId) {
        await customerModel.assignCollectorToCustomer(
          {
            customerId: parsedCustomerId,
            collectorId: null,
            previousCollectorId: customer.assignedCollectorId,
            reason: trimmedReason,
            actorId: auth.userId,
          },
          conn
        );

        await customerModel.createCustomerAuditLog(
          {
            customerId: parsedCustomerId,
            actorUserId: auth.userId,
            eventType: 'COLLECTOR_UNASSIGNED',
            summary: `Removed assigned collector ${customer.assignedCollectorName || ''} — ${trimmedReason}`,
            details: {
              collectorId: null,
              collectorName: null,
              previousCollectorId: customer.assignedCollectorId,
              reason: trimmedReason,
            },
            ipAddress,
            userAgent,
          },
          conn
        );
      }
    } else {
      const collector = await validateActiveCollector(parsedCollectorId, conn, cid);
      const isReassignment = Boolean(customer.assignedCollectorId);

      await customerModel.assignCollectorToCustomer(
        {
          customerId: parsedCustomerId,
          collectorId: parsedCollectorId,
          previousCollectorId: customer.assignedCollectorId,
          reason: trimmedReason,
          actorId: auth.userId,
        },
        conn
      );

      await customerModel.createCustomerAuditLog(
        {
          customerId: parsedCustomerId,
          actorUserId: auth.userId,
          eventType: isReassignment
            ? 'COLLECTOR_REASSIGNED'
            : 'COLLECTOR_ASSIGNED',
          summary: `${isReassignment ? 'Reassigned' : 'Assigned'} collector ${collector.full_name} (@${collector.username}) — ${trimmedReason}`,
          details: {
            collectorId: collector.id,
            collectorName: collector.full_name,
            previousCollectorId: customer.assignedCollectorId || null,
            reason: trimmedReason,
          },
          ipAddress,
          userAgent,
        },
        conn
      );
    }

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  const updatedCustomer = await customerModel.findCustomerById(parsedCustomerId);
  return buildFullProfileResponse(updatedCustomer, auth);
}

async function issueCustomerLoginCredentials({
  customerId,
  actorUserId,
  auth = null,
  ipAddress,
  userAgent,
  onlyIfMissing = false,
}) {
  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const cid = auth ? normalizeCompanyId(auth.companyId) : undefined;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await customerModel.findCustomerForCredentialLock(
      parsedCustomerId,
      conn,
      cid
    );
    if (!existing) {
      throw new AppError('Customer not found.', 404);
    }

    const mobileNumber = normalizeIndianMobile(existing.mobile_number);
    if (!mobileNumber) {
      throw new AppError(
        'Customer must have a valid registered mobile number before generating login credentials.',
        400
      );
    }

    const alreadyConfigured = customerModel.isBcryptHashConfigured(
      existing.password_hash
    );
    if (onlyIfMissing && alreadyConfigured) {
      let sharedPending = null;
      if (existing.force_password_change) {
        const pendingRow =
          await customerModel.findPendingCredentialByCustomerId(
            parsedCustomerId,
            conn
          );
        if (pendingRow?.encrypted_password) {
          const decrypted = decryptCustomerTemporaryPassword(
            pendingRow.encrypted_password,
            { customerId: existing.id, userId: existing.user_id }
          );
          if (decrypted) {
            sharedPending = {
              username: pendingRow.username,
              temporaryPassword: decrypted,
              forcePasswordChange: true,
            };
          }
        }
      }
      await conn.commit();
      const customer = await customerModel.findCustomerById(parsedCustomerId);
      return sharedPending
        ? {
            generated: false,
            customer,
            loginCredentials: sharedPending,
          }
        : {
            generated: false,
            customer,
          };
    }

    const useMobileUsername =
      onlyIfMissing ||
      !existing.username ||
      existing.username === existing.mobile_number ||
      String(existing.username).startsWith('cust_');
    const targetUsername = useMobileUsername ? mobileNumber : existing.username;

    const duplicate = await customerModel.findDuplicateUserFields(
      {
        username: targetUsername,
        mobileNumber,
        excludeUserId: existing.user_id,
      },
      conn
    );
    assertDuplicateFree(duplicate, targetUsername, mobileNumber);

    const temporaryPassword = generateSecureTemporaryPassword();
    const passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_SALT_ROUNDS);
    const encryptedTempPassword = encryptCustomerTemporaryPassword(
      temporaryPassword,
      { customerId: existing.id, userId: existing.user_id }
    );

    await customerModel.updateCustomerLoginCredentials(
      {
        userId: existing.user_id,
        username: targetUsername,
        mobileNumber,
        passwordHash,
        actorUserId,
      },
      conn
    );
    await customerModel.upsertPendingCredential(
      {
        customerId: existing.id,
        userId: existing.user_id,
        encryptedPassword: encryptedTempPassword,
        actorUserId,
      },
      conn
    );
    await refreshTokenModel.revokeAllUserRefreshTokens(existing.user_id, conn);

    await customerModel.createCustomerAuditLog(
      {
        customerId: existing.id,
        actorUserId,
        eventType: onlyIfMissing
          ? 'CUSTOMER_CREDENTIALS_GENERATED'
          : 'CUSTOMER_PASSWORD_RESET',
        summary: onlyIfMissing
          ? `Generated login credentials for customer ${existing.customer_code} (@${targetUsername}).`
          : `Reset temporary password for customer ${existing.customer_code} (@${targetUsername}).`,
        details: {
          customerCode: existing.customer_code,
          username: targetUsername,
          forcePasswordChange: true,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();

    const customer = await customerModel.findCustomerById(parsedCustomerId);
    return {
      generated: true,
      customer,
      loginCredentials: {
        username: targetUsername,
        temporaryPassword,
        forcePasswordChange: true,
      },
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

async function getCustomerPendingCredentials({ customerId, auth }) {
  if (!auth || (auth.role !== 'Admin' && auth.role !== 'Manager')) {
    throw new AppError(
      'Access denied. Only Admin or authorized Manager users can view customer credentials.',
      403
    );
  }

  const parsedCustomerId = parsePositiveId(customerId, 'Customer ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const row = await customerModel.findPendingCredentialByCustomerId(
    parsedCustomerId,
    pool,
    cid
  );
  if (!row) {
    throw new AppError('Customer not found.', 404);
  }

  const [customer, actorPermissions] = await Promise.all([
    customerModel.findCustomerById(parsedCustomerId, pool, { companyId: cid }),
    getActorCustomerPermissions(auth),
  ]);

  if (!customer || !customer.hasLoginCredentials) {
    return {
      hasPendingPassword: false,
      customer,
      actorPermissions,
    };
  }

  if (!row.force_password_change || !row.encrypted_password) {
    if (row.encrypted_password && !row.force_password_change) {
      await customerModel.deletePendingCredentialByUserId(row.user_id);
    }
    return {
      hasPendingPassword: false,
      customer,
      actorPermissions,
    };
  }

  const decrypted = decryptCustomerTemporaryPassword(row.encrypted_password, {
    customerId: row.customer_id,
    userId: row.user_id,
  });
  if (!decrypted) {
    throw new AppError(
      'Unable to decrypt pending temporary password. Verify server encryption key or reset the customer password.',
      500
    );
  }

  return {
    hasPendingPassword: true,
    customer,
    actorPermissions,
    loginCredentials: {
      username: row.username,
      temporaryPassword: decrypted,
      forcePasswordChange: true,
    },
  };
}

function generateCustomerLoginCredentials(params) {
  return issueCustomerLoginCredentials({ ...params, onlyIfMissing: true });
}

function resetCustomerPassword(params) {
  return issueCustomerLoginCredentials({ ...params, onlyIfMissing: false });
}

module.exports = {
  registerPublicCustomer,
  getCustomerList,
  getCustomerProfile,
  getCustomerOwnProfile,
  updateCustomerOwnProfile,
  createCustomer,
  updateCustomer,
  updateCustomerStatus,
  uploadKycDocument,
  replaceKycDocument,
  submitKycForVerification,
  getKycDocumentBinary,
  reviewKycDocument,
  assignCollector,
  getCustomerPendingCredentials,
  generateCustomerLoginCredentials,
  resetCustomerPassword,
};