const bcrypt = require('bcrypt');
const env = require('../config/env');
const { pool } = require('../config/db');
const { seedCompanyDefaults } = require('../config/schema');
const companyModel = require('../models/companyModel');
const customerModel = require('../models/customerModel');
const refreshTokenModel = require('../models/refreshTokenModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const systemSettingsModel = require('../models/systemSettingsModel');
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
  validateUsername,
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
  let effectiveCompanyId = user.company_id ? Number(user.company_id) : null;
  if (!effectiveCompanyId) {
    const companies = await companyModel.listCompanies(conn);
    if (companies.length === 1) {
      effectiveCompanyId = Number(companies[0].id);
    }
  }
  const rawPermissions = await rolePermissionModel.getGrantedPermissionKeys(
    user.role,
    conn,
    effectiveCompanyId
  );
  const permissions =
    user.role === 'Manager'
      ? rawPermissions.filter((key) => !key.startsWith('master_data.'))
      : rawPermissions;
  return sanitizeUser({ ...user, company_id: effectiveCompanyId }, permissions);
}

async function registerCompany({
  companyName,
  fullName,
  username,
  mobile,
  password,
  confirmPassword,
  ipAddress,
  userAgent,
}) {
  const trimmedCompanyName = String(companyName || '')
    .trim()
    .replace(/\s+/g, ' ');
  const trimmedAdminName = String(fullName || '')
    .trim()
    .replace(/\s+/g, ' ');
  const usernameCheck = validateUsername(username);
  const normalizedMobile = normalizeIndianMobile(mobile);
  const rawPassword = String(password || '');
  const passwordError = validateStrongPassword(rawPassword);

  if (trimmedCompanyName.length < 2 || trimmedCompanyName.length > 150) {
    throw new AppError(
      'Company name must be between 2 and 150 characters.',
      400
    );
  }
  if (trimmedAdminName.length < 2 || trimmedAdminName.length > 120) {
    throw new AppError(
      'Admin full name must be between 2 and 120 characters.',
      400
    );
  }
  if (!usernameCheck.valid) {
    throw new AppError(usernameCheck.message, 400);
  }
  if (!normalizedMobile) {
    throw new AppError(
      'Enter a valid 10-digit Indian mobile number.',
      400
    );
  }
  if (passwordError) {
    throw new AppError(passwordError, 400);
  }
  if (
    confirmPassword !== undefined &&
    String(confirmPassword) !== rawPassword
  ) {
    throw new AppError('Passwords do not match.', 400);
  }

  const passwordHash = await bcrypt.hash(rawPassword, BCRYPT_SALT_ROUNDS);
  const conn = await pool.getConnection();
  let companyId;
  let adminUserId;

  try {
    await conn.beginTransaction();

    const [conflictRows] = await conn.query(
      `SELECT id, username, mobile_number
       FROM users
       WHERE LOWER(username) = LOWER(?) OR mobile_number = ?
       LIMIT 1`,
      [usernameCheck.value, normalizedMobile]
    );
    if (conflictRows[0]) {
      const conflict = conflictRows[0];
      if (
        String(conflict.username || '').toLowerCase() ===
        usernameCheck.value.toLowerCase()
      ) {
        throw new AppError('Username is already registered.', 409);
      }
      throw new AppError('Mobile number is already registered.', 409);
    }

    companyId = await companyModel.createCompany(
      {
        companyName: trimmedCompanyName,
        branchName: '',
        mobileNumber: normalizedMobile,
        address: '',
      },
      conn
    );

    // Always force role = 'Admin' server-side regardless of any client payload
    adminUserId = await userModel.createUser(
      {
        companyId,
        fullName: trimmedAdminName,
        username: usernameCheck.value,
        mobileNumber: normalizedMobile,
        passwordHash,
        role: 'Admin',
        status: 'Active',
        forcePasswordChange: false,
      },
      conn
    );

    await conn.query(
      `UPDATE users
       SET staff_code = CONCAT('STF-', LPAD(id, 5, '0'))
       WHERE id = ?`,
      [adminUserId]
    );

    await companyModel.setPrimaryAdminUserId(companyId, adminUserId, conn);

    await seedCompanyDefaults(companyId, conn);
    await systemSettingsModel.markSystemInitialized(conn);

    await rolePermissionModel.createSecurityAuditLog(
      {
        companyId,
        actorUserId: adminUserId,
        eventType: 'COMPANY_REGISTERED',
        targetRole: 'Admin',
        summary: `Registered company "${trimmedCompanyName}" with owner Admin "${usernameCheck.value}".`,
        details: {
          companyId,
          companyName: trimmedCompanyName,
          adminUserId,
          username: usernameCheck.value,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError(
        'Username or mobile number is already registered.',
        409
      );
    }
    throw error;
  } finally {
    conn.release();
  }

  const createdUser = await userModel.findUserById(adminUserId);
  const safeUser = await buildUserResponse(createdUser);

  return {
    company: {
      id: companyId,
      companyName: trimmedCompanyName,
      mobileNumber: normalizedMobile,
    },
    user: safeUser,
  };
}

function resolveSafeTargetPath(user, rawPath) {
  const candidate = String(rawPath || '').trim();
  if (
    candidate.startsWith('/') &&
    !candidate.startsWith('//') &&
    !/[\r\n]/.test(candidate)
  ) {
    return candidate;
  }
  if (user.role === 'Manager') return '/manager/dashboard';
  if (user.role === 'Collector') return '/dashboard/my-customers';
  return '/dashboard';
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

async function assertCompanyActiveForUser(user, conn = pool) {
  let companyStatus = user.company_status;
  if (user.company_id) {
    if (companyStatus === undefined) {
      const company = await companyModel.findCompanyById(
        Number(user.company_id),
        conn
      );
      companyStatus = company?.status || null;
    }
  } else {
    const companies = await companyModel.listCompanies(conn);
    if (companies.length === 1) {
      companyStatus = companies[0]?.status || null;
    }
  }
  if (!companyStatus) return;
  if (companyStatus === 'Suspended') {
    throw new AppError(
      'Your company account is currently suspended. Please contact platform support.',
      403
    );
  }
  if (companyStatus === 'Archived') {
    throw new AppError(
      'Your company account has been archived and is no longer active.',
      403
    );
  }
  if (companyStatus === 'Closed') {
    throw new AppError(
      'Your company account has been closed. Access to this workspace is disabled.',
      403
    );
  }
  if (companyStatus === 'Permanently Deleted') {
    throw new AppError(
      'Your company account has been permanently deleted.',
      403
    );
  }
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

  await assertCompanyActiveForUser(user);

  if (user.role === 'Customer') {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      if (user.force_password_change) {
        await userModel.clearCustomerForcePasswordChange(user.id, conn);
      }
      await customerModel.deletePendingCredentialByUserId(user.id, conn);
      await userModel.updateLastLogin(user.id, conn);

      const updatedUser = { ...user, force_password_change: 0 };
      const tokens = await issueSessionTokens(
        updatedUser,
        {
          rememberMe: Boolean(rememberMe),
          userAgent,
          ipAddress,
        },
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

  const [, tokens, safeUser] = await Promise.all([
    userModel.updateLastLogin(user.id, pool),
    issueSessionTokens(
      user,
      {
        rememberMe: Boolean(rememberMe),
        userAgent,
        ipAddress,
      },
      pool
    ),
    buildUserResponse(user, pool),
  ]);

  return {
    ...tokens,
    user: safeUser,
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
  if (payload.scope === 'platform') {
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

    if (Number(payload.tokenVersion ?? 0) !== Number(user.token_version || 0)) {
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

    await assertCompanyActiveForUser(user, conn);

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
    if (user.role === 'Customer') {
      await conn.query(
        'DELETE FROM customer_pending_credentials WHERE user_id = ?',
        [user.id]
      );
    }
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

module.exports = {
  buildUserResponse,
  registerCompany,
  loginUser,
  refreshSession,
  logoutSession,
  getCurrentUser,
  changeMandatoryPassword,
};
