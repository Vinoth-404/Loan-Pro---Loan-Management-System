const crypto = require('crypto');
const env = require('../config/env');
const { AppError } = require('./validation');

const VERSION_PREFIX = 'v1';

function createCryptoAppError(message, statusCode, errorCode) {
  const err = new AppError(message, statusCode);
  err.errorCode = errorCode;
  return err;
}

function deriveAes256Key() {
  const keyMaterial = String(env.customerCredentialEncryptionKey || '').trim();
  if (!keyMaterial || keyMaterial.length < 32) {
    throw createCryptoAppError(
      'Customer credential encryption key is not configured on the server.',
      500,
      'CREDENTIAL_ENCRYPTION_KEY_MISSING'
    );
  }
  return crypto
    .createHmac('sha256', keyMaterial)
    .update('loan-pro-customer-pending-credential-v1')
    .digest();
}

function buildCredentialAad({ customerId, userId }) {
  const cid = Number(customerId);
  const uid = Number(userId);
  if (!Number.isInteger(cid) || cid <= 0 || !Number.isInteger(uid) || uid <= 0) {
    throw new AppError('Invalid customer or user ID for credential encryption.', 400);
  }
  return Buffer.from(`customer:${cid}:user:${uid}`, 'utf8');
}

function encryptCustomerTemporaryPassword(plainText, { customerId, userId }) {
  const value = String(plainText || '');
  if (!value) {
    throw new AppError('Temporary password is required for encryption.', 400);
  }

  const key = deriveAes256Key();
  const iv = crypto.randomBytes(12);
  const aad = buildCredentialAad({ customerId, userId });

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad);
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${VERSION_PREFIX}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptCustomerTemporaryPassword(encryptedPayload, { customerId, userId }) {
  const raw = String(encryptedPayload || '').trim();
  if (!raw) return null;

  const parts = raw.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    return null;
  }

  try {
    const key = deriveAes256Key();
    const iv = Buffer.from(parts[1], 'hex');
    const authTag = Buffer.from(parts[2], 'hex');
    const ciphertext = Buffer.from(parts[3], 'hex');
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
      return null;
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(buildCredentialAad({ customerId, userId }));
    decipher.setAuthTag(authTag);

    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch (error) {
    if (error?.errorCode === 'CREDENTIAL_ENCRYPTION_KEY_MISSING') {
      throw error;
    }
    return null;
  }
}

module.exports = {
  encryptCustomerTemporaryPassword,
  decryptCustomerTemporaryPassword,
};
