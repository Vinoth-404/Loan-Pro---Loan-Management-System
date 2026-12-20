const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const superAdminModel = require('../models/superAdminModel');
const {
  AppError,
  normalizeIndianMobile,
  validateStrongPassword,
  validateUsername,
} = require('../utils/validation');

const BCRYPT_SALT_ROUNDS = 12;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_STATUS_FILTERS = new Set(['all', 'Active', 'Suspended']);

function buildSuperAdminProfileResponse(sa) {
  return {
    id: sa.id,
    fullName: sa.full_name,
    username: sa.username,
    mobileNumber: sa.mobile_number || '',
    email: sa.email,
    role: 'Super Admin',
    scope: 'platform',
    status: sa.status,
    lastLoginAt: sa.last_login_at || null,
    createdAt: sa.created_at || null,
    updatedAt: sa.updated_at || null,
  };
}

function normalizeRequiredEmail(rawEmail, label = 'email address') {
  const trimmed = String(rawEmail ?? '').trim().toLowerCase();
  if (!trimmed) {
    throw new AppError(`Enter a valid ${label}.`, 400);
  }
  if (trimmed.length > 150 || !EMAIL_REGEX.test(trimmed)) {
    throw new AppError(`Enter a valid ${label}.`, 400);
  }
  return trimmed;
}

function parseCompanyId(rawId) {
  const num = Number(rawId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError('Invalid company ID.', 400);
  }
  return num;
}

function normalizeOptionalEmail(rawEmail, label) {
  const trimmed = String(rawEmail ?? '').trim().toLowerCase();
  if (!trimmed) return null;
  if (trimmed.length > 150 || !EMAIL_REGEX.test(trimmed)) {
    throw new AppError(`Enter a valid ${label}.`, 400);
  }
  return trimmed;
}

async function getDashboard() {
  return superAdminModel.getPlatformDashboardStats();
}

async function listCompanies(query = {}) {
  const status = String(query.status || 'all').trim();
  if (!ALLOWED_STATUS_FILTERS.has(status)) {
    throw new AppError('Invalid company status filter.', 400);
  }

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 100);
  const search = String(query.search || '').trim();

  return superAdminModel.listRegisteredCompanies({
    search,
    status,
    page,
    limit,
  });
}

async function getCompanyDetail(rawCompanyId) {
  const companyId = parseCompanyId(rawCompanyId);
  const [company, auditLogs] = await Promise.all([
    superAdminModel.findRegisteredCompanyById(companyId),
    superAdminModel.listCompanyAuditLogs(companyId, 25),
  ]);

  if (!company) {
    throw new AppError('Company not found.', 404);
  }

  return {
    company,
    auditLogs,
  };
}

async function editCompany({
  companyId: rawCompanyId,
  payload = {},
  superAdmin,
  ipAddress,
  userAgent,
}) {
  const companyId = parseCompanyId(rawCompanyId);

  const companyName = String(payload.companyName ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  const companyMobile = normalizeIndianMobile(payload.companyMobileNumber);
  const companyEmail = normalizeOptionalEmail(
    payload.companyEmail,
    'company email address'
  );

  const adminFullName = String(payload.adminFullName ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  const adminMobile = normalizeIndianMobile(payload.adminMobileNumber);
  const adminEmail = normalizeOptionalEmail(
    payload.adminEmail,
    'registered Admin email address'
  );

  if (companyName.length < 2 || companyName.length > 150) {
    throw new AppError(
      'Company Name must be between 2 and 150 characters.',
      400
    );
  }
  if (!companyMobile) {
    throw new AppError(
      'Enter a valid 10-digit Indian contact number for the company.',
      400
    );
  }
  if (adminFullName.length < 2 || adminFullName.length > 120) {
    throw new AppError(
      'Registered Admin Full Name must be between 2 and 120 characters.',
      400
    );
  }
  if (!adminMobile) {
    throw new AppError(
      'Enter a valid 10-digit Indian mobile number for the registered Admin.',
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const current = await superAdminModel.findRegisteredCompanyById(
      companyId,
      { forUpdate: true },
      conn
    );
    if (!current) {
      throw new AppError('Company not found.', 404);
    }

    if (current.status === 'Archived') {
      throw new AppError(
        'Archived companies cannot be edited.',
        409
      );
    }

    if (!current.primaryAdmin?.id) {
      throw new AppError(
        'Primary registered Admin account reference is missing for this company.',
        409
      );
    }

    const adminUserId = current.primaryAdmin.id;

    // Lock the explicit primary registered Admin row and verify uniqueness
    await conn.query('SELECT id FROM users WHERE id = ? LIMIT 1 FOR UPDATE', [
      adminUserId,
    ]);

    const [[mobileConflict]] = await conn.query(
      'SELECT id FROM users WHERE mobile_number = ? AND id <> ? LIMIT 1',
      [adminMobile, adminUserId]
    );
    if (mobileConflict) {
      throw new AppError(
        'Registered Admin mobile number is already assigned to another user account.',
        409
      );
    }

    if (adminEmail) {
      const [[emailConflict]] = await conn.query(
        'SELECT id FROM users WHERE LOWER(email) = LOWER(?) AND id <> ? LIMIT 1',
        [adminEmail, adminUserId]
      );
      if (emailConflict) {
        throw new AppError(
          'Registered Admin email is already assigned to another user account.',
          409
        );
      }
    }

    await conn.query(
      `UPDATE companies
       SET company_name = ?,
           mobile_number = ?,
           email = ?
       WHERE id = ?`,
      [companyName, companyMobile, companyEmail, companyId]
    );

    await conn.query(
      `UPDATE users
       SET full_name = ?,
           mobile_number = ?,
           email = ?
       WHERE id = ? AND company_id = ?`,
      [adminFullName, adminMobile, adminEmail, adminUserId, companyId]
    );

    await superAdminModel.insertSuperAdminAuditLog(
      {
        superAdminId: superAdmin.id,
        companyId,
        eventType: 'COMPANY_EDITED',
        summary: `Updated details for "${companyName}" (Company #${companyId}).`,
        details: {
          previous: {
            companyName: current.companyName,
            companyMobileNumber: current.mobileNumber,
            companyEmail: current.email || null,
            adminFullName: current.primaryAdmin.fullName,
            adminMobileNumber: current.primaryAdmin.mobileNumber,
            adminEmail: current.primaryAdmin.email || null,
          },
          next: {
            companyName,
            companyMobileNumber: companyMobile,
            companyEmail,
            adminFullName,
            adminMobileNumber: adminMobile,
            adminEmail,
          },
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();

    const updated = await superAdminModel.findRegisteredCompanyById(companyId);
    const auditLogs = await superAdminModel.listCompanyAuditLogs(companyId, 25);
    return {
      company: updated,
      auditLogs,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError(
        'Mobile number or email conflicts with an existing account.',
        409
      );
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function updateCompanyStatus({
  companyId: rawCompanyId,
  status,
  reason,
  superAdmin,
  ipAddress,
  userAgent,
}) {
  const companyId = parseCompanyId(rawCompanyId);
  const nextStatus = String(status || '').trim();
  if (nextStatus !== 'Active' && nextStatus !== 'Suspended') {
    throw new AppError('Status must be Active or Suspended.', 400);
  }
  const cleanReason = String(reason || '').trim().slice(0, 255) || null;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const current = await superAdminModel.findRegisteredCompanyById(
      companyId,
      { forUpdate: true },
      conn
    );
    if (!current) {
      throw new AppError('Company not found.', 404);
    }

    if (current.status === 'Archived') {
      throw new AppError(
        'Archived companies cannot be activated or suspended.',
        409
      );
    }

    if (current.status === nextStatus) {
      throw new AppError(`Company is already ${nextStatus}.`, 400);
    }

    if (nextStatus === 'Suspended') {
      await conn.query(
        `UPDATE companies
         SET status = 'Suspended',
             suspended_at = NOW(),
             status_reason = ?
         WHERE id = ?`,
        [cleanReason, companyId]
      );
      await superAdminModel.revokeCompanyUserRefreshTokens(companyId, conn);
    } else {
      await conn.query(
        `UPDATE companies
         SET status = 'Active',
             suspended_at = NULL,
             status_reason = NULL
         WHERE id = ?`,
        [companyId]
      );
    }

    await superAdminModel.insertSuperAdminAuditLog(
      {
        superAdminId: superAdmin.id,
        companyId,
        eventType:
          nextStatus === 'Suspended'
            ? 'COMPANY_SUSPENDED'
            : 'COMPANY_ACTIVATED',
        summary:
          nextStatus === 'Suspended'
            ? `Suspended company "${current.companyName}".`
            : `Activated company "${current.companyName}".`,
        details: {
          previousStatus: current.status,
          nextStatus,
          reason: cleanReason,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();

    const updated = await superAdminModel.findRegisteredCompanyById(companyId);
    const auditLogs = await superAdminModel.listCompanyAuditLogs(companyId, 25);
    return {
      company: updated,
      auditLogs,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

async function getProfile(superAdminId) {
  const sa = await superAdminModel.findSuperAdminById(superAdminId);
  if (!sa) {
    throw new AppError('Super Admin account not found.', 404);
  }
  if (sa.status !== 'Active') {
    throw new AppError('Super Admin account is inactive.', 403);
  }
  return {
    profile: buildSuperAdminProfileResponse(sa),
  };
}

async function updateProfile({ superAdminId, payload = {} }) {
  const fullName = String(payload.fullName ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  if (fullName.length < 2 || fullName.length > 120) {
    throw new AppError(
      'Full Name must be between 2 and 120 characters.',
      400
    );
  }

  const rawNormalizedUsername = String(payload.username ?? '')
    .trim()
    .toLowerCase();
  const usernameCheck = validateUsername(rawNormalizedUsername);
  if (!usernameCheck.valid) {
    throw new AppError(usernameCheck.message, 400);
  }
  const normalizedUsername = usernameCheck.value;
  const normalizedEmail = normalizeRequiredEmail(payload.email, 'email address');

  const hasMobileField = payload.mobileNumber !== undefined;
  let normalizedMobile;
  if (hasMobileField) {
    const rawMobile = String(payload.mobileNumber ?? '').trim();
    if (!rawMobile) {
      normalizedMobile = null;
    } else {
      normalizedMobile = normalizeIndianMobile(rawMobile);
      if (!normalizedMobile) {
        throw new AppError(
          'Enter a valid 10-digit Indian mobile number (starts with 6–9).',
          400
        );
      }
    }
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const current = await superAdminModel.findSuperAdminById(
      superAdminId,
      conn,
      { forUpdate: true }
    );
    if (!current) {
      throw new AppError('Super Admin account not found.', 404);
    }
    if (current.status !== 'Active') {
      throw new AppError('Super Admin account is inactive.', 403);
    }

    const nextMobile = hasMobileField
      ? normalizedMobile
      : current.mobile_number || null;

    const conflict = await superAdminModel.findConflictingSuperAdmin(
      {
        excludeId: current.id,
        username: normalizedUsername,
        email: normalizedEmail,
        mobileNumber: nextMobile,
      },
      conn
    );
    if (conflict) {
      if (
        String(conflict.username || '').toLowerCase() === normalizedUsername
      ) {
        throw new AppError('Username is already in use.', 409);
      }
      if (nextMobile && conflict.mobile_number === nextMobile) {
        throw new AppError('Mobile number is already in use.', 409);
      }
      throw new AppError('Email address is already in use.', 409);
    }

    await superAdminModel.updateSuperAdminProfile(
      {
        id: current.id,
        fullName,
        username: normalizedUsername,
        email: normalizedEmail,
        mobileNumber: nextMobile,
      },
      conn
    );

    const updated = await superAdminModel.findSuperAdminById(current.id, conn);
    await conn.commit();

    return {
      message: 'Profile details updated successfully.',
      profile: buildSuperAdminProfileResponse(updated),
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      const msg = String(error.message || '');
      if (msg.includes('uq_super_admins_username')) {
        throw new AppError('Username is already in use.', 409);
      }
      if (msg.includes('uq_super_admins_mobile_number')) {
        throw new AppError('Mobile number is already in use.', 409);
      }
      if (msg.includes('uq_super_admins_email')) {
        throw new AppError('Email address is already in use.', 409);
      }
      throw new AppError(
        'Username, mobile number, or email address is already in use.',
        409
      );
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function changePassword({
  superAdminId,
  currentPassword,
  newPassword,
  confirmNewPassword,
}) {
  const current = String(currentPassword || '');
  const next = String(newPassword || '');
  const confirm = String(confirmNewPassword ?? '');

  if (!current) {
    throw new AppError('Current password is required.', 400);
  }
  const passwordError = validateStrongPassword(next);
  if (passwordError) {
    throw new AppError(passwordError, 400);
  }
  if (!confirm) {
    throw new AppError('Confirm new password is required.', 400);
  }
  if (next !== confirm) {
    throw new AppError(
      'New password and confirm new password do not match.',
      400
    );
  }
  if (current === next) {
    throw new AppError(
      'New password must be different from your current password.',
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const sa = await superAdminModel.findSuperAdminAuthById(
      superAdminId,
      conn,
      { forUpdate: true }
    );
    if (!sa) {
      throw new AppError('Super Admin account not found.', 404);
    }
    if (sa.status !== 'Active') {
      throw new AppError('Super Admin account is inactive.', 403);
    }

    const matches = await bcrypt.compare(current, sa.password_hash);
    if (!matches) {
      throw new AppError('Current password is incorrect.', 401);
    }

    const nextHash = await bcrypt.hash(next, BCRYPT_SALT_ROUNDS);
    await superAdminModel.updateSuperAdminPassword(
      { id: sa.id, passwordHash: nextHash },
      conn
    );
    await superAdminModel.revokeAllSuperAdminRefreshTokens(sa.id, conn);

    await conn.commit();

    return {
      message:
        'Password updated successfully. Please sign in with your new password.',
      requireRelogin: true,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  getProfile,
  updateProfile,
  changePassword,
  getDashboard,
  listCompanies,
  getCompanyDetail,
  editCompany,
  updateCompanyStatus,
};
