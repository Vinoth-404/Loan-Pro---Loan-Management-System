const crypto = require('crypto');

class AppError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

function normalizeIndianMobile(value) {
  const stripped = String(value || '').replace(/[\s()-]/g, '');
  let normalized = stripped;
  if (stripped.startsWith('+91')) normalized = stripped.slice(3);
  else if (stripped.startsWith('91') && stripped.length === 12)
    normalized = stripped.slice(2);
  else if (stripped.startsWith('0') && stripped.length === 11)
    normalized = stripped.slice(1);

  return /^[6-9]\d{9}$/.test(normalized) ? normalized : null;
}

function validateUsername(value) {
  const trimmed = String(value || '').trim();
  if (!trimmed) return { valid: false, message: 'Username is required.' };
  if (!/^[a-zA-Z0-9._-]{3,50}$/.test(trimmed)) {
    return {
      valid: false,
      message:
        'Username must be 3–50 characters (letters, numbers, ".", "_", or "-").',
    };
  }
  return { valid: true, value: trimmed };
}

function validateStrongPassword(password) {
  const raw = String(password || '');
  if (raw.length < 8) {
    return 'Password must be at least 8 characters.';
  }
  if (!/[A-Z]/.test(raw)) {
    return 'Password must include at least one uppercase letter.';
  }
  if (!/[a-z]/.test(raw)) {
    return 'Password must include at least one lowercase letter.';
  }
  if (!/\d/.test(raw)) {
    return 'Password must include at least one number.';
  }
  if (!/[^A-Za-z0-9]/.test(raw)) {
    return 'Password must include at least one special character.';
  }
  return null;
}

const LOGO_DATA_URL_REGEX =
  /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/;

function validateLogoDataUrl(logoDataUrl) {
  if (!logoDataUrl) return { valid: true, mimeType: null, dataUrl: null };
  const raw = String(logoDataUrl).trim();
  if (raw.length > 3 * 1024 * 1024) {
    return { valid: false, message: 'Logo payload exceeds allowed size.' };
  }
  const match = raw.match(LOGO_DATA_URL_REGEX);
  if (!match) {
    return {
      valid: false,
      message: 'Invalid logo format. Allowed types: PNG, JPG, WEBP, or SVG.',
    };
  }
  return { valid: true, mimeType: match[1], dataUrl: raw };
}

function generateRequestId() {
  return crypto.randomUUID();
}

const TEMP_PASS_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const TEMP_PASS_LOWER = 'abcdefghjkmnpqrstuvwxyz';
const TEMP_PASS_DIGITS = '23456789';
const TEMP_PASS_SPECIAL = '@#$%&*!_-';
const TEMP_PASS_ALL =
  TEMP_PASS_UPPER + TEMP_PASS_LOWER + TEMP_PASS_DIGITS + TEMP_PASS_SPECIAL;

function generateStrongTemporaryPassword(length = 12) {
  const targetLen = Math.max(12, Math.min(32, Number(length) || 12));
  const chars = [
    TEMP_PASS_UPPER[crypto.randomInt(TEMP_PASS_UPPER.length)],
    TEMP_PASS_LOWER[crypto.randomInt(TEMP_PASS_LOWER.length)],
    TEMP_PASS_DIGITS[crypto.randomInt(TEMP_PASS_DIGITS.length)],
    TEMP_PASS_SPECIAL[crypto.randomInt(TEMP_PASS_SPECIAL.length)],
  ];
  while (chars.length < targetLen) {
    chars.push(TEMP_PASS_ALL[crypto.randomInt(TEMP_PASS_ALL.length)]);
  }
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  return chars.join('');
}

module.exports = {
  AppError,
  normalizeIndianMobile,
  validateUsername,
  validateStrongPassword,
  validateLogoDataUrl,
  generateRequestId,
  generateStrongTemporaryPassword,
};
