const bcrypt = require('bcrypt');
const env = require('../config/env');
const { pool } = require('../config/db');
const refreshTokenModel = require('../models/refreshTokenModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const userModel = require('../models/userModel');
const {
  hashToken,
  parseDurationMs,
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} = require('../utils/tokens');
const {
  AppError,
  normalizeIndianMobile,
  validateStrongPassword,
} = require('../utils/validation');

// Constant dummy hash used to equalize response timing when user lookup fails
const DUMMY_BCRYPT_HASH =
  '$2b$12$C6UzMDM.H6dfI/f/IKxGhu6D6p7x8U4Z9x8J7K6L5M4N3O2P1Q0R.';
const BCRYPT_SALT_ROUNDS = 12;

function sanitizeUser(user, permissions = []) {
  return {
    id: user.id,
    companyId: user.company_id || null,
    staffCode: user.staff_code || null,
    fullName: user.full_name,
    username: user.username,
    mobileNumber: user.mobile_number,
    email: user.email || null,
    role: user.role,
    status: user.status,
    forcePasswordChange: Boolean(user.force_password_change),
    lastPasswordResetAt: user.last_password_reset_at || null,
    permissions: Array.isArray(permissions) ? permissions : [],
  };
}

async function buildUserResponse(user, conn = pool) {
  const rawPermissions = await rolePermissionModel.getGrantedPermissionKeys(
    user.role,
    conn
  );
  const permissions =
    user.role === 'Manager'
      ? rawPermissions.filter((key) => !key.startsWith('master_data.'))
      : rawPermissions;
  return sanitizeUser(user, permissions);
}

async function issueSessionTokens(user, { rememberMe, userAgent, ipAddress }, conn = pool) {
  const refreshExpiresIn = rememberMe
    ? env.jwt.refreshRememberExpiresIn
    : env.jwt.refreshExpiresIn;
  const refreshDurationMs = parseDurationMs(refreshExpiresIn);
  const expiresAt = new Date(Date.now() + refreshDurationMs);

  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user, refreshExpiresIn);
  const tokenHash = hashToken(refreshToken);

  await refreshTokenModel.createRefreshToken(
    {
      userId: user.id,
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

async function loginUser({
  identifier,
  password,
  rememberMe = false,
  userAgent,
  ipAddress,
}) {
  const trimmedIdentifier = String(identifier || '').trim();
  const rawPassword = String(password || '');

  if (!trimmedIdentifier) {
    throw new AppError('Username or mobile number is required.', 400);
  }
  if (!rawPassword) {
    throw new AppError('Password is required.', 400);
  }

  const normalizedMobile = normalizeIndianMobile(trimmedIdentifier);
  const user = await userModel.findUserByIdentifier(
    trimmedIdentifier,
    normalizedMobile
  );

  if (!user) {
    await bcrypt.compare(rawPassword, DUMMY_BCRYPT_HASH);
    throw new AppError('Invalid username/mobile number or password.', 401);
  }

  const passwordValid = await bcrypt.compare(rawPassword, user.password_hash);
  if (!passwordValid) {
    throw new AppError('Invalid username/mobile number or password.', 401);
  }

  if (user.status !== 'Active') {
    throw new AppError(
      `Your account is currently ${user.status.toLowerCase()}. Please contact an administrator.`,
      403
    );
  }

  await userModel.updateLastLogin(user.id);
  const tokens = await issueSessionTokens(user, {
    rememberMe: Boolean(rememberMe),
    userAgent,
    ipAddress,
  });

  return {
    ...tokens,
    user: await buildUserResponse(user),
  };
}

async function refreshSession({ rawRefreshToken, userAgent, ipAddress }) {
  if (!rawRefreshToken) {
    throw new AppError('Refresh session is missing.', 401);
  }

  let payload;
  try {
    payload = verifyRefreshToken(rawRefreshToken);
  } catch {
    throw new AppError('Invalid or expired refresh session.', 401);
  }

  const tokenHash = hashToken(rawRefreshToken);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const storedToken = await refreshTokenModel.findRefreshTokenByHash(
      tokenHash,
      conn,
      { forUpdate: true }
    );

    if (
      !storedToken ||
      storedToken.revoked_at !== null ||
      new Date(storedToken.expires_at) <= new Date()
    ) {
      throw new AppError('Refresh session is invalid or expired.', 401);
    }

    const user = await userModel.findUserById(payload.sub, conn);
    if (!user) {
      throw new AppError('User account no longer exists.', 401);
    }

    if (
      payload.tokenVersion !== undefined &&
      Number(payload.tokenVersion) !== Number(user.token_version || 0)
    ) {
      await refreshTokenModel.revokeRefreshTokenByHash(tokenHash, conn);
      await conn.commit();
      throw new AppError('Refresh session is invalid or expired.', 401);
    }

    if (user.status !== 'Active') {
      await refreshTokenModel.revokeRefreshTokenByHash(tokenHash, conn);
      await conn.commit();
      throw new AppError(
        `Your account is currently ${user.status.toLowerCase()}.`,
        403
      );
    }

    await refreshTokenModel.revokeRefreshTokenByHash(tokenHash, conn);

    const remainingMs = new Date(storedToken.expires_at).getTime() - Date.now();
    const isExtended =
      remainingMs > parseDurationMs(env.jwt.refreshExpiresIn) + 60 * 1000;

    const tokens = await issueSessionTokens(
      user,
      { rememberMe: isExtended, userAgent, ipAddress },
      conn
    );

    const safeUser = await buildUserResponse(user, conn);

    await conn.commit();

    return {
      ...tokens,
      user: safeUser,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

async function logoutSession(rawRefreshToken) {
  if (!rawRefreshToken) return;
  const tokenHash = hashToken(rawRefreshToken);
  await refreshTokenModel.revokeRefreshTokenByHash(tokenHash);
}

async function getCurrentUser(userId) {
  const user = await userModel.findUserById(userId);
  if (!user) {
    throw new AppError('User not found.', 404);
  }
  if (user.status !== 'Active') {
    throw new AppError(
      `Your account is currently ${user.status.toLowerCase()}.`,
      403
    );
  }
  return buildUserResponse(user);
}

async function changeMandatoryPassword({
  userId,
  currentPassword,
  newPassword,
  confirmNewPassword,
  userAgent,
  ipAddress,
}) {
  const current = String(currentPassword || '');
  const next = String(newPassword || '');
  const confirm = String(confirmNewPassword ?? next);

  if (!current) {
    throw new AppError('Current password is required.', 400);
  }
  const passwordErr = validateStrongPassword(next);
  if (passwordErr) {
    throw new AppError(passwordErr, 400);
  }
  if (next !== confirm) {
    throw new AppError('New password and confirmation do not match.', 400);
  }
  if (current === next) {
    throw new AppError(
      'New password must be different from your current password.',
      400
    );
  }

  const user = await userModel.findUserAuthById(userId);
  if (!user) {
    throw new AppError('User account not found.', 404);
  }
  if (user.status !== 'Active') {
    throw new AppError(
      `Your account is currently ${user.status.toLowerCase()}.`,
      403
    );
  }

  const matches = await bcrypt.compare(current, user.password_hash);
  if (!matches) {
    throw new AppError('Current password is incorrect.', 401);
  }

  const nextHash = await bcrypt.hash(next, BCRYPT_SALT_ROUNDS);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await userModel.updatePasswordAndClearForce(
      { userId: user.id, passwordHash: nextHash },
      conn
    );
    await refreshTokenModel.revokeAllUserRefreshTokens(user.id, conn);
    const updatedUser = await userModel.findUserById(user.id, conn);
    const tokens = await issueSessionTokens(
      updatedUser,
      { rememberMe: false, userAgent, ipAddress },
      conn
    );
    const safeUser = await buildUserResponse(updatedUser, conn);
    await conn.commit();

    return {
      ...tokens,
      user: safeUser,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

function hasOtpDeliveryProviderConfigured() {
  return Boolean(
    process.env.SMS_PROVIDER_URL ||
      process.env.SMS_API_KEY ||
      process.env.TWILIO_ACCOUNT_SID ||
      process.env.SMTP_HOST
  );
}

async function requestForgotPasswordOtp({ identifier }) {
  const trimmed = String(identifier || '').trim();
  if (!trimmed) {
    throw new AppError('Username or mobile number is required.', 400);
  }

  if (!hasOtpDeliveryProviderConfigured()) {
    throw new AppError(
      'OTP delivery providers (SMS and Email) are not configured on this server. Contact an Admin to reset your password.',
      503
    );
  }

  throw new AppError(
    'Password recovery OTP service is currently unavailable.',
    503
  );
}

module.exports = {
  loginUser,
  refreshSession,
  logoutSession,
  getCurrentUser,
  changeMandatoryPassword,
  requestForgotPasswordOtp,
};
