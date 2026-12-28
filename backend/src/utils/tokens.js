const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../config/env');

const REFRESH_COOKIE_NAME = 'lpm_refresh_token';
const SA_REFRESH_COOKIE_NAME = 'lpm_sa_refresh_token';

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
      scope: 'tenant',
      companyId: user.company_id || null,
      tokenVersion: Number(user.token_version || 0),
      type: 'access',
    },
    env.jwt.accessSecret,
    { expiresIn: env.jwt.accessExpiresIn }
  );
}

function signSuperAdminAccessToken(superAdmin) {
  assertJwtSecrets();
  return jwt.sign(
    {
      sub: String(superAdmin.id),
      role: 'Super Admin',
      scope: 'platform',
      tokenVersion: Number(superAdmin.token_version || 0),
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
      scope: 'tenant',
      tokenVersion: Number(user.token_version || 0),
      type: 'refresh',
    },
    env.jwt.refreshSecret,
    { expiresIn }
  );
}

function signSuperAdminRefreshToken(superAdmin, expiresIn) {
  assertJwtSecrets();
  return jwt.sign(
    {
      sub: String(superAdmin.id),
      jti: crypto.randomUUID(),
      scope: 'platform',
      tokenVersion: Number(superAdmin.token_version || 0),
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

function resolveCookieSecuritySettings() {
  const isProd = env.nodeEnv === 'production';
  const configuredSameSite = env.cookieSameSite || 'lax';
  // Browsers reject SameSite=None unless Secure=true
  const sameSite =
    configuredSameSite === 'none' && isProd ? 'none' : configuredSameSite === 'strict' ? 'strict' : 'lax';
  return {
    sameSite,
    secure: isProd,
  };
}

function getRefreshCookieOptions(maxAgeMs) {
  const { sameSite, secure } = resolveCookieSecuritySettings();
  const options = {
    httpOnly: true,
    sameSite,
    secure,
    path: '/api/auth',
  };
  if (typeof maxAgeMs === 'number' && maxAgeMs > 0) {
    options.maxAge = maxAgeMs;
  }
  return options;
}

function getSuperAdminRefreshCookieOptions(maxAgeMs) {
  const { sameSite, secure } = resolveCookieSecuritySettings();
  const options = {
    httpOnly: true,
    sameSite,
    secure,
    path: '/api/super-admin/auth',
  };
  if (typeof maxAgeMs === 'number' && maxAgeMs > 0) {
    options.maxAge = maxAgeMs;
  }
  return options;
}

module.exports = {
  REFRESH_COOKIE_NAME,
  SA_REFRESH_COOKIE_NAME,
  signAccessToken,
  signSuperAdminAccessToken,
  signRefreshToken,
  signSuperAdminRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
  hashToken,
  parseDurationMs,
  parseCookies,
  getRefreshCookieOptions,
  getSuperAdminRefreshCookieOptions,
};
