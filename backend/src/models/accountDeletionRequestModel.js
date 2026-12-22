const { pool } = require('../config/db');

function mapDeletionRequestRow(row) {
  if (!row) return null;
  const isPrimaryAdmin =
    row.company_primary_admin_user_id !== null &&
    row.company_primary_admin_user_id !== undefined &&
    Number(row.company_primary_admin_user_id) ===
      Number(row.requested_by_user_id);

  return {
    id: row.id,
    requestedByUserId: row.requested_by_user_id,
    companyId: row.company_id,
    requestReason: row.request_reason,
    status: row.status,
    reviewReason: row.review_reason || '',
    replacementPrimaryAdminId: row.replacement_primary_admin_id || null,
    requestedAt: row.requested_at,
    reviewedAt: row.reviewed_at || null,
    cancelledAt: row.cancelled_at || null,
    isPrimaryAdmin,
    requestedAdmin: {
      id: row.requested_by_user_id,
      fullName: row.admin_full_name || '',
      username: row.admin_username || '',
      mobileNumber: row.admin_mobile_number || '',
      email: row.admin_email || '',
      status: row.admin_status || '',
      isPrimaryAdmin,
    },
    company: {
      id: row.company_id,
      companyName: row.company_name || '',
      mobileNumber: row.company_mobile_number || '',
      status: row.company_status || '',
      primaryAdminUserId: row.company_primary_admin_user_id || null,
    },
    reviewedBy: row.reviewed_by_super_admin_id
      ? {
          id: row.reviewed_by_super_admin_id,
          fullName: row.reviewer_full_name || '',
          username: row.reviewer_username || '',
        }
      : null,
    replacementPrimaryAdmin: row.replacement_primary_admin_id
      ? {
          id: row.replacement_primary_admin_id,
          fullName: row.replacement_full_name || '',
          username: row.replacement_username || '',
          mobileNumber: row.replacement_mobile_number || '',
          email: row.replacement_email || '',
        }
      : null,
  };
}

const REQUEST_SELECT_SQL = `
  SELECT
    r.id,
    r.requested_by_user_id,
    r.company_id,
    r.request_reason,
    r.status,
    r.pending_user_id,
    r.reviewed_by_super_admin_id,
    r.review_reason,
    r.replacement_primary_admin_id,
    r.requested_at,
    r.reviewed_at,
    r.cancelled_at,
    u.full_name AS admin_full_name,
    u.username AS admin_username,
    u.mobile_number AS admin_mobile_number,
    u.email AS admin_email,
    u.status AS admin_status,
    c.company_name,
    c.mobile_number AS company_mobile_number,
    c.status AS company_status,
    c.primary_admin_user_id AS company_primary_admin_user_id,
    sa.full_name AS reviewer_full_name,
    sa.username AS reviewer_username,
    ru.full_name AS replacement_full_name,
    ru.username AS replacement_username,
    ru.mobile_number AS replacement_mobile_number,
    ru.email AS replacement_email
  FROM admin_account_deletion_requests r
  INNER JOIN users u ON u.id = r.requested_by_user_id
  INNER JOIN companies c ON c.id = r.company_id
  LEFT JOIN super_admins sa ON sa.id = r.reviewed_by_super_admin_id
  LEFT JOIN users ru ON ru.id = r.replacement_primary_admin_id
`;

async function findById(requestId, conn = pool, { forUpdate = false } = {}) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `${REQUEST_SELECT_SQL}
     WHERE r.id = ?
     LIMIT 1${lockClause}`,
    [requestId]
  );
  return rows[0] ? mapDeletionRequestRow(rows[0]) : null;
}

async function findPendingByUserId(
  userId,
  conn = pool,
  { forUpdate = false } = {}
) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `${REQUEST_SELECT_SQL}
     WHERE r.requested_by_user_id = ? AND r.status = 'Pending'
     LIMIT 1${lockClause}`,
    [userId]
  );
  return rows[0] ? mapDeletionRequestRow(rows[0]) : null;
}

async function findLatestByUserId(userId, companyId, conn = pool) {
  const [rows] = await conn.query(
    `${REQUEST_SELECT_SQL}
     WHERE r.requested_by_user_id = ? AND r.company_id = ?
     ORDER BY r.requested_at DESC, r.id DESC
     LIMIT 1`,
    [userId, companyId]
  );
  return rows[0] ? mapDeletionRequestRow(rows[0]) : null;
}

async function listHistoryByUserId(userId, companyId, limit = 10, conn = pool) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 10), 50);
  const [rows] = await conn.query(
    `${REQUEST_SELECT_SQL}
     WHERE r.requested_by_user_id = ? AND r.company_id = ?
     ORDER BY r.requested_at DESC, r.id DESC
     LIMIT ?`,
    [userId, companyId, safeLimit]
  );
  return rows.map(mapDeletionRequestRow);
}

async function createDeletionRequest(
  { requestedByUserId, companyId, requestReason },
  conn = pool
) {
  const [result] = await conn.query(
    `INSERT INTO admin_account_deletion_requests (
      requested_by_user_id, company_id, request_reason, status, pending_user_id
    ) VALUES (?, ?, ?, 'Pending', ?)`,
    [requestedByUserId, companyId, requestReason, requestedByUserId]
  );
  return result.insertId;
}

async function markCancelled(requestId, conn = pool) {
  const [result] = await conn.query(
    `UPDATE admin_account_deletion_requests
     SET status = 'Cancelled',
         pending_user_id = NULL,
         cancelled_at = NOW()
     WHERE id = ? AND status = 'Pending'`,
    [requestId]
  );
  return result.affectedRows > 0;
}

async function markApproved(
  {
    requestId,
    reviewedBySuperAdminId,
    reviewReason = null,
    replacementPrimaryAdminId = null,
  },
  conn = pool
) {
  const [result] = await conn.query(
    `UPDATE admin_account_deletion_requests
     SET status = 'Approved',
         pending_user_id = NULL,
         reviewed_by_super_admin_id = ?,
         review_reason = ?,
         replacement_primary_admin_id = ?,
         reviewed_at = NOW()
     WHERE id = ? AND status = 'Pending'`,
    [
      reviewedBySuperAdminId,
      reviewReason,
      replacementPrimaryAdminId,
      requestId,
    ]
  );
  return result.affectedRows > 0;
}

async function markRejected(
  { requestId, reviewedBySuperAdminId, reviewReason },
  conn = pool
) {
  const [result] = await conn.query(
    `UPDATE admin_account_deletion_requests
     SET status = 'Rejected',
         pending_user_id = NULL,
         reviewed_by_super_admin_id = ?,
         review_reason = ?,
         reviewed_at = NOW()
     WHERE id = ? AND status = 'Pending'`,
    [reviewedBySuperAdminId, reviewReason, requestId]
  );
  return result.affectedRows > 0;
}

async function listRequestsForSuperAdmin(
  { search = '', status = 'all', page = 1, limit = 15 } = {},
  conn = pool
) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(Math.max(1, Number(limit) || 15), 100);
  const offset = (safePage - 1) * safeLimit;

  const whereParts = [];
  const params = [];

  if (status && status !== 'all') {
    whereParts.push('r.status = ?');
    params.push(status);
  }

  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    const like = `%${trimmedSearch}%`;
    whereParts.push(
      '(u.full_name LIKE ? OR u.username LIKE ? OR u.mobile_number LIKE ? OR COALESCE(u.email, \'\') LIKE ? OR c.company_name LIKE ?)'
    );
    params.push(like, like, like, like, like);
  }

  const whereSql =
    whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const baseFrom = `
    FROM admin_account_deletion_requests r
    INNER JOIN users u ON u.id = r.requested_by_user_id
    INNER JOIN companies c ON c.id = r.company_id
    LEFT JOIN super_admins sa ON sa.id = r.reviewed_by_super_admin_id
    LEFT JOIN users ru ON ru.id = r.replacement_primary_admin_id
  `;

  const [[countRow]] = await conn.query(
    `SELECT COUNT(*) AS total ${baseFrom} ${whereSql}`,
    params
  );
  const total = Number(countRow?.total || 0);

  const [[summaryRow]] = await conn.query(
    `SELECT
       COUNT(*) AS totalCount,
       COALESCE(SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END), 0) AS pendingCount,
       COALESCE(SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END), 0) AS approvedCount,
       COALESCE(SUM(CASE WHEN status = 'Rejected' THEN 1 ELSE 0 END), 0) AS rejectedCount,
       COALESCE(SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END), 0) AS cancelledCount
     FROM admin_account_deletion_requests`
  );

  const [rows] = await conn.query(
    `${REQUEST_SELECT_SQL}
     ${whereSql}
     ORDER BY
       CASE WHEN r.status = 'Pending' THEN 0 ELSE 1 END ASC,
       r.requested_at DESC,
       r.id DESC
     LIMIT ? OFFSET ?`,
    [...params, safeLimit, offset]
  );

  return {
    items: rows.map(mapDeletionRequestRow),
    counts: {
      total: Number(summaryRow?.totalCount || 0),
      pending: Number(summaryRow?.pendingCount || 0),
      approved: Number(summaryRow?.approvedCount || 0),
      rejected: Number(summaryRow?.rejectedCount || 0),
      cancelled: Number(summaryRow?.cancelledCount || 0),
    },
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function listEligibleReplacementAdmins(
  companyId,
  excludeUserId,
  conn = pool
) {
  const [rows] = await conn.query(
    `SELECT id, full_name, username, mobile_number, email, status, created_at
     FROM users
     WHERE company_id = ?
       AND role = 'Admin'
       AND status = 'Active'
       AND id <> ?
     ORDER BY id ASC`,
    [companyId, excludeUserId]
  );
  return rows.map((row) => ({
    id: row.id,
    fullName: row.full_name,
    username: row.username,
    mobileNumber: row.mobile_number,
    email: row.email || '',
    status: row.status,
    createdAt: row.created_at,
  }));
}

async function deactivateAdminAccount(userId, companyId, conn = pool) {
  const [result] = await conn.query(
    `UPDATE users
     SET status = 'Inactive',
         token_version = COALESCE(token_version, 0) + 1
     WHERE id = ? AND company_id = ? AND role = 'Admin'`,
    [userId, companyId]
  );
  return result.affectedRows > 0;
}

module.exports = {
  findById,
  findPendingByUserId,
  findLatestByUserId,
  listHistoryByUserId,
  createDeletionRequest,
  markCancelled,
  markApproved,
  markRejected,
  listRequestsForSuperAdmin,
  listEligibleReplacementAdmins,
  deactivateAdminAccount,
};
