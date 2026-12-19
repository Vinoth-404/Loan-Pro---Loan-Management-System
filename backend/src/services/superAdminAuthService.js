const bcrypt = require('bcrypt');
const env = require('../config/env');
const { pool } = require('../config/db');
const superAdminModel = require('../models/superAdminModel');
const {
  hashToken,
  parseDurationMs,
  signSuperAdminAccessToken,
  signSuperAdminRefreshToken,
  verifyRefreshToken,
} = require('../utils/tokens');
const { AppError } = require('../utils/validation');

const DUMMY_BCRYPT_HASH =
  '$2b$12$C6UzMDM.H6dfI/f/IKcEeO2kF4x0fL8rN7L5xQ1xJQz1m8vE2S8rK';

function buildSuperAdminUserResponse(sa) {
  return {
    id: sa.id,
    fullName: sa.full_name,
    username: sa.username,
    email: sa.email,
    role: 'Super Admin',
    scope: 'platform',
    status: sa.status,
  };
}

async function issueSuperAdminTokens(
  superAdmin,
  { rememberMe = false, userAgent, ipAddress },
  conn = pool
) {
  const refreshExpiresIn = rememberMe
    ? env.jwt.refreshRememberExpiresIn
    : env.jwt.refreshExpiresIn;
  const refreshDurationMs = parseDurationMs(refreshExpiresIn);
  const expiresAt = new Date(Date.now() + refreshDurationMs);

  const accessToken = signSuperAdminAccessToken(superAdmin);
  const refreshToken = signSuperAdminRefreshToken(superAdmin, refreshExpiresIn);
  const tokenHash = hashToken(refreshToken);

  await superAdminModel.createSuperAdminRefreshToken(
    {
      superAdminId: superAdmin.id,
      tokenHash,
      expiresAt,
      userAgent: userAgent ? String(userAgent).slice(0, 255) : null,
      ipAddress: ipAddress ? String(ipAddress).slice(0, 45) : null,
    },
    conn
  );

  return {
    accessToken,
    expiresIn: env.jwt.accessExpiresIn,
    refreshToken,
    refreshCookieMaxAgeMs: rememberMe ? refreshDurationMs : null,
  };
}

async function loginSuperAdmin({
  username,
  password,
  rememberMe = false,
  userAgent,
  ipAddress,
}) {
  const trimmedUsername = String(username || '').trim();
  const rawPassword = String(password || '');

  if (!trimmedUsername) {
    throw new AppError('Username is required.', 400);
  }
  if (!rawPassword) {
    throw new AppError('Password is required.', 400);
  }

  const sa = await superAdminModel.findSuperAdminByUsername(trimmedUsername);
  if (!sa) {
    await bcrypt.compare(rawPassword, DUMMY_BCRYPT_HASH);
    throw new AppError('Invalid Super Admin username or password.', 401);
  }

  const valid = await bcrypt.compare(rawPassword, sa.password_hash);
  if (!valid) {
    throw new AppError('Invalid Super Admin username or password.', 401);
  }

  if (sa.status !== 'Active') {
    throw new AppError('Super Admin account is inactive.', 403);
  }

  await superAdminModel.updateSuperAdminLastLogin(sa.id);
  const tokens = await issueSuperAdminTokens(sa, {
    rememberMe: Boolean(rememberMe),
    userAgent,
    ipAddress,
  });

  return {
    ...tokens,
    user: buildSuperAdminUserResponse(sa),
  };
}

async function refreshSuperAdminSession({
  rawRefreshToken,
  userAgent,
  ipAddress,
}) {
  if (!rawRefreshToken) {
    throw new AppError('Super Admin refresh session is missing.', 401);
  }

  let payload;
  try {
    payload = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new AppError('Invalid or expired Super Admin refresh session.', 401);
  }

  if (payload.scope !== 'platform') {
    throw new AppError('Invalid or expired Super Admin refresh session.', 401);
  }

  const tokenHash = hashToken(rawRefreshToken);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const stored = await superAdminModel.findSuperAdminRefreshTokenByHash(
      tokenHash,
      conn,
      { forUpdate: true }
    );
    if (
      !stored ||
      stored.revoked_at !== null ||
      new Date(stored.expires_at) <= new Date()
    ) {
      throw new AppError(
        'Invalid or expired Super Admin refresh session.',
        401
      );
    }

    const sa = await superAdminModel.findSuperAdminById(
      Number(payload.sub),
      conn
    );
    if (!sa) {
      throw new AppError('Super Admin account no longer exists.', 401);
    }
    if (
      Number(payload.tokenVersion ?? 0) !== Number(sa.token_version || 0)
    ) {
      await superAdminModel.revokeSuperAdminRefreshTokenByHash(tokenHash, conn);
      await conn.commit();
      throw new AppError(
        'Invalid or expired Super Admin refresh session.',
        401
      );
    }
    if (sa.status !== 'Active') {
      await superAdminModel.revokeSuperAdminRefreshTokenByHash(tokenHash, conn);
      await conn.commit();
      throw new AppError('Super Admin account is inactive.', 403);
    }

    await superAdminModel.revokeSuperAdminRefreshTokenByHash(tokenHash, conn);

    const remainingMs = new Date(stored.expires_at).getTime() - Date.now();
    const isExtended =
      remainingMs > parseDurationMs(env.jwt.refreshExpiresIn) + 60 * 1000;

    const tokens = await issueSuperAdminTokens(
      sa,
      { rememberMe: isExtended, userAgent, ipAddress },
      conn
    );

    await conn.commit();

    return {
      ...tokens,
      user: buildSuperAdminUserResponse(sa),
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

async function logoutSuperAdminSession(rawRefreshToken) {
  if (!rawRefreshToken) return;
  const tokenHash = hashToken(rawRefreshToken);
  await superAdminModel.revokeSuperAdminRefreshTokenByHash(tokenHash);
}

async function getCurrentSuperAdmin(superAdminId) {
  const sa = await superAdminModel.findSuperAdminById(superAdminId);
  if (!sa) {
    throw new AppError('Super Admin account not found.', 404);
  }
  if (sa.status !== 'Active') {
    throw new AppError('Super Admin account is inactive.', 403);
  }
  return buildSuperAdminUserResponse(sa);
}

module.exports = {
  buildSuperAdminUserResponse,
  loginSuperAdmin,
  refreshSuperAdminSession,
  logoutSuperAdminSession,
  getCurrentSuperAdmin,
};
