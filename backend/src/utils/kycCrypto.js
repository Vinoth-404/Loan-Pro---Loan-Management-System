const crypto = require('crypto');
const env = require('../config/env');
const { AppError } = require('./validation');

function deriveAesKey() {
  const secretMaterial =
    env.kycEncryptionKey || env.jwt.accessSecret || env.jwt.refreshSecret;
  if (!secretMaterial) {
    throw new AppError(
      'KYC document encryption secret is not configured on the server.',
      500
    );
  }
  return crypto
    .createHash('sha256')
    .update(`loan-pro-kyc-v1:${secretMaterial}`)
    .digest();
}

function encryptDocumentNumber(plainText) {
  const value = String(plainText || '').trim();
  if (!value) return null;

  const key = deriveAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `v1:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptDocumentNumber(encryptedPayload) {
  const raw = String(encryptedPayload || '').trim();
  if (!raw) return '';

  const parts = raw.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    return '';
  }

  try {
    const key = deriveAesKey();
    const iv = Buffer.from(parts[1], 'hex');
    const authTag = Buffer.from(parts[2], 'hex');
    const ciphertext = Buffer.from(parts[3], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return '';
  }
}

function maskDocumentNumber(plainText) {
  const clean = String(plainText || '').replace(/\s+/g, '');
  if (!clean) return '';
  if (clean.length <= 4) {
    return '*'.repeat(clean.length);
  }
  return `${'*'.repeat(clean.length - 4)}${clean.slice(-4)}`;
}

/**
 * Derive validation & UI guidance rules dynamically from Master Data document
 * type metadata without hardcoding document IDs or limiting custom types.
 */
function getDocumentTypeRule(docType) {
  const token = `${docType?.code || ''} ${docType?.name || ''}`.toUpperCase();

  if (
    token.includes('AADHAAR') ||
    token.includes('AADHAR') ||
    token.includes('ADHAR') ||
    /\b(UID|UIDAI)\b/.test(token)
  ) {
    return {
      key: 'aadhaar',
      regex: /^\d{12}$/,
      normalizeMode: 'digits',
      formatHint: '12-digit Aadhaar number (e.g., 1234 5678 9012)',
      errorMessage: 'Aadhaar number must be exactly 12 digits.',
      supportsBackSide: false,
      backSideRecommended: false,
    };
  }

  if (/\bPAN\b/.test(token)) {
    return {
      key: 'pan',
      regex: /^[A-Z]{5}\d{4}[A-Z]$/,
      normalizeMode: 'upper_alnum',
      formatHint: '10-character PAN (e.g., ABCDE1234F)',
      errorMessage: 'PAN number must follow the 10-character format (e.g., ABCDE1234F).',
      supportsBackSide: false,
      backSideRecommended: false,
    };
  }

  if (token.includes('PASSPORT')) {
    return {
      key: 'passport',
      regex: /^[A-Z0-9]{6,12}$/,
      normalizeMode: 'upper_alnum',
      formatHint: '6–12 alphanumeric characters (e.g., A1234567)',
      errorMessage: 'Passport number must be 6–12 alphanumeric characters.',
      supportsBackSide: true,
      backSideRecommended: false,
    };
  }

  if (
    token.includes('DRIVING') ||
    token.includes('LICEN') ||
    /\bDL\b/.test(token)
  ) {
    return {
      key: 'driving_license',
      regex: /^[A-Z0-9-]{8,20}$/,
      normalizeMode: 'upper_keep_dash',
      formatHint: '8–20 alphanumeric characters (e.g., TN0120200012345)',
      errorMessage: 'Driving License number must be 8–20 alphanumeric characters.',
      supportsBackSide: true,
      backSideRecommended: true,
    };
  }

  if (token.includes('VOTER') || token.includes('EPIC')) {
    return {
      key: 'voter_id',
      regex: /^[A-Z0-9]{8,15}$/,
      normalizeMode: 'upper_alnum',
      formatHint: '8–15 alphanumeric characters (e.g., ABC1234567)',
      errorMessage: 'Voter ID number must be 8–15 alphanumeric characters.',
      supportsBackSide: true,
      backSideRecommended: true,
    };
  }

  return {
    key: 'custom',
    regex: /^[A-Za-z0-9\-/ ]{3,50}$/,
    normalizeMode: 'trim',
    formatHint: '3–50 characters (letters, numbers, "-", "/")',
    errorMessage:
      'Document number must be 3–50 characters (letters, numbers, "-", or "/").',
    supportsBackSide: true,
    backSideRecommended: false,
  };
}

function validateAndNormalizeDocumentNumber(rawNumber, docType) {
  const raw = String(rawNumber || '').trim();
  if (!raw) {
    throw new AppError(
      `Document number is required for ${docType?.name || 'KYC document'}.`,
      400
    );
  }

  const rule = getDocumentTypeRule(docType);
  let normalized = raw;
  if (rule.normalizeMode === 'digits') {
    normalized = raw.replace(/[\s-]/g, '');
  } else if (rule.normalizeMode === 'upper_alnum') {
    normalized = raw.replace(/[\s-]/g, '').toUpperCase();
  } else if (rule.normalizeMode === 'upper_keep_dash') {
    normalized = raw.replace(/\s+/g, '').toUpperCase();
  } else {
    normalized = raw.replace(/\s+/g, ' ');
  }

  if (!rule.regex.test(normalized)) {
    throw new AppError(rule.errorMessage, 400);
  }

  return {
    normalized,
    masked: maskDocumentNumber(normalized),
    encrypted: encryptDocumentNumber(normalized),
  };
}

const BINARY_MAGIC = Buffer.from('LPMENC1');

function encryptBinaryBuffer(plainBuffer) {
  if (!Buffer.isBuffer(plainBuffer) || plainBuffer.length === 0) {
    throw new AppError('Cannot encrypt empty file buffer.', 400);
  }
  const key = deriveAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainBuffer), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([BINARY_MAGIC, iv, authTag, encrypted]);
}

function decryptBinaryBuffer(payloadBuffer) {
  if (!Buffer.isBuffer(payloadBuffer) || payloadBuffer.length < BINARY_MAGIC.length + 28) {
    throw new AppError('Encrypted document payload is corrupted or invalid.', 500);
  }
  const header = payloadBuffer.subarray(0, BINARY_MAGIC.length);
  if (!header.equals(BINARY_MAGIC)) {
    throw new AppError('Unrecognized encrypted document header.', 500);
  }
  const offset = BINARY_MAGIC.length;
  const iv = payloadBuffer.subarray(offset, offset + 12);
  const authTag = payloadBuffer.subarray(offset + 12, offset + 28);
  const ciphertext = payloadBuffer.subarray(offset + 28);

  const key = deriveAesKey();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}

module.exports = {
  encryptDocumentNumber,
  decryptDocumentNumber,
  encryptBinaryBuffer,
  decryptBinaryBuffer,
  maskDocumentNumber,
  getDocumentTypeRule,
  validateAndNormalizeDocumentNumber,
};
