const crypto = require('crypto');
const env = require('../config/env');

const CREDENTIAL_VERSION = 'v1';

function getConfiguredEncryptionSecret() {
  return String(
    process.env.STAFF_CREDENTIAL_ENCRYPTION_KEY ||
      env.staffCredentialEncryptionKey ||
      ''
  ).trim();
}

/**
 * Staff password reveal is strictly restricted to non-production
 * development/testing environments with a dedicated encryption key (>= 32 chars).
 */
function isStaffCredentialRevealEnabled() {
  if (
    process.env.NODE_ENV === 'production' ||
    String(env.nodeEnv || '').toLowerCase() === 'production'
  ) {
    return false;
  }
  const secret = getConfiguredEncryptionSecret();
  return secret.length >= 32;
}

function deriveAes256Key() {
  const secret = getConfiguredEncryptionSecret();
  if (!secret || secret.length < 32) {
    return null;
  }
  return crypto
    .createHash('sha256')
    .update(`loan-pro-staff-testing-cred-v1:${secret}`)
    .digest();
}

function encryptStaffCredential(plainPassword) {
  if (!isStaffCredentialRevealEnabled()) {
    return null;
  }
  const value = String(plainPassword || '');
  if (!value) return null;

  const key = deriveAes256Key();
  if (!key) return null;

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([
    cipher.update(value, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${CREDENTIAL_VERSION}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptStaffCredential(encryptedPayload) {
  if (!isStaffCredentialRevealEnabled()) {
    return null;
  }
  const raw = String(encryptedPayload || '').trim();
  if (!raw) return null;

  const parts = raw.split(':');
  if (parts.length !== 4 || parts[0] !== CREDENTIAL_VERSION) {
    return null;
  }

  try {
    const key = deriveAes256Key();
    if (!key) return null;

    const iv = Buffer.from(parts[1], 'hex');
    const authTag = Buffer.from(parts[2], 'hex');
    const ciphertext = Buffer.from(parts[3], 'hex');
    if (iv.length !== 12 || authTag.length !== 16 || ciphertext.length === 0) {
      return null;
    }

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  } catch {
    return null;
  }
}

module.exports = {
  isStaffCredentialRevealEnabled,
  encryptStaffCredential,
  decryptStaffCredential,
};
