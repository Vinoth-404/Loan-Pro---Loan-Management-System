const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

const REFRESH_COOKIE_NAME = 'lpm_refresh_token';

function assertJwtSecrets() {
  if (!env.jwt.accessSecret || !env.jwt.refreshSecret) {
    const err = new Error('JWT secrets are not configured on the server.');
    err.statusCode = 500;
    throw err;
  }
}

function signAccessToken(user) {
  assertJwtSecrets();
  return jwt.sign(
    {
      sub: String(user.id),
      role: user.role,
      companyId: user.company_id || null,
      tokenVersion: Number(user.token_version || 0),
      type: 'access',
    },
    env.jwt.accessSecret,
    { expiresIn: env.jwt.accessExpiresIn }
  );
}

function signRefreshToken(user, expiresIn) {
  assertJwtSecrets();
  return jwt.sign(
    {
      sub: String(user.id),
      jti: crypto.randomUUID(),
      tokenVersion: Number(user.token_version || 0),
      type: 'refresh',
    },
    env.jwt.refreshSecret,
    { expiresIn }
  );
}

function verifyAccessToken(token) {
  assertJwtSecrets();
  const payload = jwt.verify(token, env.jwt.accessSecret);
  if (payload.type !== 'access') {
    throw new Error('Invalid access token type');
  }
  return payload;
}

function verifyRefreshToken(token) {
  assertJwtSecrets();
  const payload = jwt.verify(token, env.jwt.refreshSecret);
  if (payload.type !== 'refresh') {
    throw new Error('Invalid refresh token type');
  }
  return payload;
}

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function parseDurationMs(durationStr, fallbackMs = 7 * 24 * 60 * 60 * 1000) {
  const match = String(durationStr || '').match(/^(\d+)([smhd])$/);
  if (!match) return fallbackMs;
  const amount = Number(match[1]);
  const unit = match[2];
  const multipliers = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000,
  };
  return amount * multipliers[unit];
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;

  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) {
      try {
        cookies[key] = decodeURIComponent(value);
      } catch {
        cookies[key] = value;
      }
    }
  }
  return cookies;
}

function getRefreshCookieOptions(maxAgeMs) {
  const options = {
    httpOnly: true,
    sameSite: 'lax',
    secure: env.nodeEnv === 'production',
    path: '/api/auth',
  };
  if (typeof maxAgeMs === 'number' && maxAgeMs > 0) {
    options.maxAge = maxAgeMs;
  }
  return options;
}

module.exports = {
  REFRESH_COOKIE_NAME,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  hashToken,
  parseDurationMs,
  parseCookies,
  getRefreshCookieOptions,
};
