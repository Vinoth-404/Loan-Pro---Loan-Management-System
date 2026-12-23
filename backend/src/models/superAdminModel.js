const { pool } = require('../config/db');

async function findSuperAdminByUsername(username, conn = pool) {
  const [rows] = await conn.query(
    `SELECT id, full_name, username, mobile_number, email, password_hash, status, token_version, last_login_at
     FROM super_admins
     WHERE username = ?
     LIMIT 1`,
    [username]
  );
  return rows[0] || null;
}

async function findSuperAdminByIdentifier(
  identifier,
  normalizedMobile = null,
  conn = pool
) {
  const [rows] = await conn.query(
    `SELECT id, full_name, username, mobile_number, email, password_hash, status, token_version, last_login_at
     FROM super_admins
     WHERE username = ?
        OR (? IS NOT NULL AND mobile_number = ?)
     LIMIT 1`,
    [identifier, normalizedMobile, normalizedMobile]
  );
  return rows[0] || null;
}

async function findSuperAdminById(id, conn = pool, { forUpdate = false } = {}) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT id, full_name, username, mobile_number, email, status, token_version, last_login_at, created_at, updated_at
     FROM super_admins
     WHERE id = ?
     LIMIT 1${lockClause}`,
    [id]
  );
  return rows[0] || null;
}

async function findSuperAdminAuthById(
  id,
  conn = pool,
  { forUpdate = false } = {}
) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT id, full_name, username, mobile_number, email, password_hash, status, token_version, last_login_at, created_at, updated_at
     FROM super_admins
     WHERE id = ?
     LIMIT 1${lockClause}`,
    [id]
  );
  return rows[0] || null;
}

async function findConflictingSuperAdmin(
  { excludeId, username, email, mobileNumber = null },
  conn = pool
) {
  const [rows] = await conn.query(
    `SELECT id, username, email, mobile_number
     FROM super_admins
     WHERE id <> ?
       AND (
         LOWER(username) = LOWER(?)
         OR LOWER(email) = LOWER(?)
         OR (? IS NOT NULL AND mobile_number = ?)
       )
     LIMIT 1`,
    [excludeId, username, email, mobileNumber, mobileNumber]
  );
  return rows[0] || null;
}

async function updateSuperAdminProfile(
  { id, fullName, username, email, mobileNumber = null },
  conn = pool
) {
  const [result] = await conn.query(
    `UPDATE super_admins
     SET full_name = ?, username = ?, email = ?, mobile_number = ?
     WHERE id = ?`,
    [fullName, username, email, mobileNumber, id]
  );
  return result.affectedRows > 0;
}

async function updateSuperAdminPassword({ id, passwordHash }, conn = pool) {
  const [result] = await conn.query(
    `UPDATE super_admins
     SET password_hash = ?,
         token_version = COALESCE(token_version, 0) + 1
     WHERE id = ?`,
    [passwordHash, id]
  );
  return result.affectedRows > 0;
}

async function revokeAllSuperAdminRefreshTokens(superAdminId, conn = pool) {
  await conn.query(
    `UPDATE super_admin_refresh_tokens
     SET revoked_at = NOW()
     WHERE super_admin_id = ? AND revoked_at IS NULL`,
    [superAdminId]
  );
}

async function updateSuperAdminLastLogin(id, conn = pool) {
  await conn.query(
    'UPDATE super_admins SET last_login_at = NOW() WHERE id = ?',
    [id]
  );
}

async function createSuperAdminRefreshToken(
  { superAdminId, tokenHash, expiresAt, userAgent, ipAddress },
  conn = pool
) {
  await conn.query(
    `INSERT INTO super_admin_refresh_tokens (
      super_admin_id, token_hash, expires_at, user_agent, ip_address
    ) VALUES (?, ?, ?, ?, ?)`,
    [superAdminId, tokenHash, expiresAt, userAgent || null, ipAddress || null]
  );
}

async function findSuperAdminRefreshTokenByHash(
  tokenHash,
  conn = pool,
  { forUpdate = false } = {}
) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT id, super_admin_id, token_hash, expires_at, revoked_at
     FROM super_admin_refresh_tokens
     WHERE token_hash = ?
     LIMIT 1${lockClause}`,
    [tokenHash]
  );
  return rows[0] || null;
}

async function revokeSuperAdminRefreshTokenByHash(tokenHash, conn = pool) {
  await conn.query(
    `UPDATE super_admin_refresh_tokens
     SET revoked_at = NOW()
     WHERE token_hash = ? AND revoked_at IS NULL`,
    [tokenHash]
  );
}

function mapCompanySummaryRow(row) {
  const baseStatus = row.status || 'Active';
  const hasPendingClosure = Boolean(row.pending_closure_request_id);
  const effectiveStatus =
    baseStatus === 'Active' && hasPendingClosure
      ? 'Closure Requested'
      : baseStatus;

  return {
    id: row.id,
    companyName: row.company_name,
    branchName: row.branch_name || '',
    mobileNumber: row.mobile_number,
    email: row.email || '',
    address: row.address || '',
    status: baseStatus,
    effectiveStatus,
    hasPendingClosure,
    pendingClosureRequestId: row.pending_closure_request_id || null,
    statusReason: row.status_reason || '',
    suspendedAt: row.suspended_at || null,
    closedAt: row.closed_at || null,
    retentionDays:
      row.retention_days !== null && row.retention_days !== undefined
        ? Number(row.retention_days)
        : null,
    retentionExpiresAt: row.retention_expires_at || null,
    legalHold: Boolean(row.legal_hold),
    legalHoldReason: row.legal_hold_reason || '',
    lastExportVerifiedAt: row.last_export_verified_at || null,
    permanentlyDeletedAt: row.permanently_deleted_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at || null,
    primaryAdmin: row.primary_admin_user_id
      ? {
          id: row.primary_admin_user_id,
          fullName: row.admin_full_name || '',
          username: row.admin_username || '',
          mobileNumber: row.admin_mobile_number || '',
          email: row.admin_email || '',
          status: row.admin_status || '',
        }
      : null,
  };
}

async function getPlatformDashboardStats(conn = pool) {
  const [aggRes, recentRes] = await Promise.all([
    conn.query(
      `SELECT
         COUNT(*) AS totalCompanies,
         COALESCE(SUM(CASE WHEN c.status = 'Active' AND ccr.id IS NULL THEN 1 ELSE 0 END), 0) AS activeCompanies,
         COALESCE(SUM(CASE WHEN c.status = 'Active' AND ccr.id IS NOT NULL THEN 1 ELSE 0 END), 0) AS closureRequestedCompanies,
         COALESCE(SUM(CASE WHEN c.status = 'Suspended' THEN 1 ELSE 0 END), 0) AS suspendedCompanies,
         COALESCE(SUM(CASE WHEN c.status = 'Closed' THEN 1 ELSE 0 END), 0) AS closedCompanies,
         COALESCE(SUM(CASE WHEN c.status = 'Permanently Deleted' THEN 1 ELSE 0 END), 0) AS permanentlyDeletedCompanies,
         COALESCE(
           SUM(
             CASE
               WHEN c.created_at >= DATE_FORMAT(CURDATE(), '%Y-%m-01 00:00:00')
                AND c.created_at < DATE_ADD(DATE_FORMAT(CURDATE(), '%Y-%m-01 00:00:00'), INTERVAL 1 MONTH)
               THEN 1
               ELSE 0
             END
           ),
           0
         ) AS newRegistrations,
         DATE_FORMAT(CURDATE(), '%Y-%m-01') AS periodStart,
         LAST_DAY(CURDATE()) AS periodEnd
       FROM companies c
       LEFT JOIN company_closure_requests ccr
         ON ccr.pending_company_id = c.id AND ccr.status = 'Pending'`
    ),
    conn.query(
      `SELECT
         c.id,
         c.company_name,
         c.branch_name,
         c.mobile_number,
         c.email,
         c.address,
         c.primary_admin_user_id,
         c.status,
         c.status_reason,
         c.suspended_at,
         c.closed_at,
         c.retention_days,
         c.retention_expires_at,
         c.legal_hold,
         c.legal_hold_reason,
         c.last_export_verified_at,
         c.permanently_deleted_at,
         c.created_at,
         c.updated_at,
         ccr.id AS pending_closure_request_id,
         au.full_name AS admin_full_name,
         au.username AS admin_username,
         au.mobile_number AS admin_mobile_number,
         au.email AS admin_email,
         au.status AS admin_status
       FROM companies c
       LEFT JOIN company_closure_requests ccr
         ON ccr.pending_company_id = c.id AND ccr.status = 'Pending'
       LEFT JOIN users au ON au.id = c.primary_admin_user_id
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT 8`
    ),
  ]);

  const aggRow = aggRes[0]?.[0];
  const recentRows = recentRes[0] || [];

  return {
    summary: {
      totalCompanies: Number(aggRow?.totalCompanies || 0),
      activeCompanies: Number(aggRow?.activeCompanies || 0),
      closureRequestedCompanies: Number(aggRow?.closureRequestedCompanies || 0),
      suspendedCompanies: Number(aggRow?.suspendedCompanies || 0),
      closedCompanies: Number(aggRow?.closedCompanies || 0),
      permanentlyDeletedCompanies: Number(aggRow?.permanentlyDeletedCompanies || 0),
      newRegistrations: Number(aggRow?.newRegistrations || 0),
    },
    reportingPeriod: {
      periodStart: aggRow?.periodStart || null,
      periodEnd: aggRow?.periodEnd || null,
      label: 'Current Month',
    },
    recentCompanies: recentRows.map(mapCompanySummaryRow),
  };
}

async function listRegisteredCompanies(
  { search = '', status = 'all', page = 1, limit = 15 } = {},
  conn = pool
) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(Math.max(1, Number(limit) || 15), 100);
  const offset = (safePage - 1) * safeLimit;

  const whereParts = [];
  const params = [];

  if (status && status !== 'all') {
    if (status === 'Closure Requested') {
      whereParts.push("c.status = 'Active' AND ccr.id IS NOT NULL");
    } else if (status === 'Active') {
      whereParts.push("c.status = 'Active' AND ccr.id IS NULL");
    } else {
      whereParts.push('c.status = ?');
      params.push(status);
    }
  }

  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    const like = `%${trimmedSearch}%`;
    whereParts.push(
      '(c.company_name LIKE ? OR c.mobile_number LIKE ? OR au.full_name LIKE ? OR au.mobile_number LIKE ?)'
    );
    params.push(like, like, like, like);
  }

  const whereSql =
    whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const baseFrom = `
    FROM companies c
    LEFT JOIN company_closure_requests ccr
      ON ccr.pending_company_id = c.id AND ccr.status = 'Pending'
    LEFT JOIN users au ON au.id = c.primary_admin_user_id
  `;

  const [countRes, rowsRes] = await Promise.all([
    conn.query(`SELECT COUNT(*) AS total ${baseFrom} ${whereSql}`, params),
    conn.query(
      `SELECT
         c.id,
         c.company_name,
         c.branch_name,
         c.mobile_number,
         c.email,
         c.address,
         c.primary_admin_user_id,
         c.status,
         c.status_reason,
         c.suspended_at,
         c.closed_at,
         c.retention_days,
         c.retention_expires_at,
         c.legal_hold,
         c.legal_hold_reason,
         c.last_export_verified_at,
         c.permanently_deleted_at,
         c.created_at,
         c.updated_at,
         ccr.id AS pending_closure_request_id,
         au.full_name AS admin_full_name,
         au.username AS admin_username,
         au.mobile_number AS admin_mobile_number,
         au.email AS admin_email,
         au.status AS admin_status
       ${baseFrom}
       ${whereSql}
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT ? OFFSET ?`,
      [...params, safeLimit, offset]
    ),
  ]);

  const countRow = countRes[0]?.[0];
  const rows = rowsRes[0] || [];
  const total = Number(countRow?.total || 0);

  return {
    items: rows.map(mapCompanySummaryRow),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function findRegisteredCompanyById(
  companyId,
  { forUpdate = false } = {},
  conn = pool
) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT
       c.id,
       c.company_name,
       c.branch_name,
       c.mobile_number,
       c.email,
       c.address,
       c.primary_admin_user_id,
       c.status,
       c.status_reason,
       c.suspended_at,
       c.closed_at,
       c.retention_days,
       c.retention_expires_at,
       c.legal_hold,
       c.legal_hold_reason,
       c.last_export_verified_at,
       c.permanently_deleted_at,
       c.created_at,
       c.updated_at,
       ccr.id AS pending_closure_request_id,
       au.full_name AS admin_full_name,
       au.username AS admin_username,
       au.mobile_number AS admin_mobile_number,
       au.email AS admin_email,
       au.status AS admin_status
     FROM companies c
     LEFT JOIN company_closure_requests ccr
       ON ccr.pending_company_id = c.id AND ccr.status = 'Pending'
     LEFT JOIN users au ON au.id = c.primary_admin_user_id
     WHERE c.id = ?
     LIMIT 1${lockClause}`,
    [companyId]
  );
  return rows[0] ? mapCompanySummaryRow(rows[0]) : null;
}

async function listCompanyAuditLogs(companyId, limit = 25, conn = pool) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 25), 100);
  const [rows] = await conn.query(
    `SELECT
       sal.id,
       sal.event_type,
       sal.summary,
       sal.details_json,
       sal.created_at,
       sa.full_name AS actor_name,
       sa.username AS actor_username
     FROM super_admin_audit_logs sal
     INNER JOIN super_admins sa ON sa.id = sal.super_admin_id
     WHERE sal.company_id = ?
     ORDER BY sal.created_at DESC, sal.id DESC
     LIMIT ?`,
    [companyId, safeLimit]
  );

  return rows.map((row) => ({
    id: row.id,
    eventType: row.event_type,
    summary: row.summary,
    details: row.details_json
      ? typeof row.details_json === 'string'
        ? JSON.parse(row.details_json)
        : row.details_json
      : null,
    actorName: row.actor_name,
    actorUsername: row.actor_username,
    createdAt: row.created_at,
  }));
}

async function insertSuperAdminAuditLog(
  {
    superAdminId,
    companyId,
    eventType,
    summary,
    details = null,
    ipAddress = null,
    userAgent = null,
  },
  conn = pool
) {
  await conn.query(
    `INSERT INTO super_admin_audit_logs (
      super_admin_id, company_id, event_type, summary, details_json, ip_address, user_agent
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      superAdminId,
      companyId,
      eventType,
      String(summary).slice(0, 255),
      details ? JSON.stringify(details) : null,
      ipAddress ? String(ipAddress).slice(0, 45) : null,
      userAgent ? String(userAgent).slice(0, 255) : null,
    ]
  );
}

async function revokeCompanyUserRefreshTokens(companyId, conn = pool) {
  await conn.query(
    `UPDATE refresh_tokens rt
     INNER JOIN users u ON rt.user_id = u.id
     SET rt.revoked_at = NOW()
     WHERE u.company_id = ? AND rt.revoked_at IS NULL`,
    [companyId]
  );
}

module.exports = {
  findSuperAdminByUsername,
  findSuperAdminByIdentifier,
  findSuperAdminById,
  findSuperAdminAuthById,
  findConflictingSuperAdmin,
  updateSuperAdminProfile,
  updateSuperAdminPassword,
  updateSuperAdminLastLogin,
  createSuperAdminRefreshToken,
  findSuperAdminRefreshTokenByHash,
  revokeSuperAdminRefreshTokenByHash,
  revokeAllSuperAdminRefreshTokens,
  getPlatformDashboardStats,
  listRegisteredCompanies,
  findRegisteredCompanyById,
  listCompanyAuditLogs,
  insertSuperAdminAuditLog,
  revokeCompanyUserRefreshTokens,
};
