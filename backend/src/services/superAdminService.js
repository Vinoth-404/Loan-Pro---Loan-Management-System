const env = require('../config/env');
const { pool } = require('../config/db');
const superAdminModel = require('../models/superAdminModel');
const { AppError, normalizeIndianMobile } = require('../utils/validation');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ALLOWED_STATUS_FILTERS = new Set(['all', 'Active', 'Suspended', 'Archived']);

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
  const stats = await superAdminModel.getPlatformDashboardStats();
  return {
    ...stats,
    recoveryPeriodDays: env.companyArchiveRecoveryDays,
  };
}

async function listCompanies(query = {}) {
  const status = String(query.status || 'all').trim();
  if (!ALLOWED_STATUS_FILTERS.has(status)) {
    throw new AppError('Invalid company status filter.', 400);
  }

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 100);
  const search = String(query.search || '').trim();

  const data = await superAdminModel.listRegisteredCompanies({
    search,
    status,
    page,
    limit,
  });

  return {
    ...data,
    recoveryPeriodDays: env.companyArchiveRecoveryDays,
  };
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
    recoveryPeriodDays: env.companyArchiveRecoveryDays,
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
        'Archived companies cannot be edited. Restore the company first.',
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
        'Archived companies cannot be activated or suspended directly. Restore the company first.',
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

async function archiveCompany({
  companyId: rawCompanyId,
  reason,
  superAdmin,
  ipAddress,
  userAgent,
}) {
  const companyId = parseCompanyId(rawCompanyId);
  const cleanReason = String(reason || '').trim().slice(0, 255) || null;
  const recoveryDays = env.companyArchiveRecoveryDays;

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
      throw new AppError('Company is already archived.', 409);
    }

    await conn.query(
      `UPDATE companies
       SET status = 'Archived',
           archived_at = NOW(),
           archive_recovery_until = DATE_ADD(NOW(), INTERVAL ? DAY),
           status_reason = ?
       WHERE id = ?`,
      [recoveryDays, cleanReason, companyId]
    );

    await superAdminModel.revokeCompanyUserRefreshTokens(companyId, conn);

    await superAdminModel.insertSuperAdminAuditLog(
      {
        superAdminId: superAdmin.id,
        companyId,
        eventType: 'COMPANY_ARCHIVED',
        summary: `Archived company "${current.companyName}" (${recoveryDays}-day recovery window).`,
        details: {
          previousStatus: current.status,
          nextStatus: 'Archived',
          recoveryPeriodDays: recoveryDays,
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

async function restoreCompany({
  companyId: rawCompanyId,
  superAdmin,
  ipAddress,
  userAgent,
}) {
  const companyId = parseCompanyId(rawCompanyId);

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

    if (current.status !== 'Archived') {
      throw new AppError('Only archived companies can be restored.', 409);
    }

    if (!current.canRestore || current.recoveryExpired) {
      throw new AppError(
        'Archive recovery period has expired. This company can no longer be restored via standard recovery.',
        409
      );
    }

    await conn.query(
      `UPDATE companies
       SET status = 'Active',
           suspended_at = NULL,
           archived_at = NULL,
           archive_recovery_until = NULL,
           status_reason = NULL
       WHERE id = ?`,
      [companyId]
    );

    await superAdminModel.insertSuperAdminAuditLog(
      {
        superAdminId: superAdmin.id,
        companyId,
        eventType: 'COMPANY_RESTORED',
        summary: `Restored archived company "${current.companyName}" to Active status.`,
        details: {
          previousStatus: 'Archived',
          nextStatus: 'Active',
          archivedAt: current.archivedAt,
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

module.exports = {
  getDashboard,
  listCompanies,
  getCompanyDetail,
  editCompany,
  updateCompanyStatus,
  archiveCompany,
  restoreCompany,
};
