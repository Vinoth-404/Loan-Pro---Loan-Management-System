const { pool } = require('../config/db');

const RETENTION_POLICY_SETTING_KEY = 'company_closure_retention_days';

function safeParseJson(val) {
  if (!val) return null;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return null;
  }
}

function mapClosureRequestRow(row) {
  if (!row) return null;
  const companyName = row.company_name || `Company #${row.company_id}`;
  return {
    id: row.id,
    companyId: row.company_id,
    requestedByUserId: row.requested_by_user_id || null,
    requestReason: row.request_reason,
    confirmedCompanyName: row.confirmed_company_name,
    status: row.status,
    approvalNote: row.approval_note || '',
    rejectionReason: row.rejection_reason || '',
    requestedAt: row.requested_at,
    reviewedAt: row.reviewed_at || null,
    cancelledAt: row.cancelled_at || null,
    notificationAcknowledgedAt: row.notification_acknowledged_at || null,
    snapshots: {
      activeUsers: Number(row.active_users_snapshot || 0),
      customers: Number(row.customers_count_snapshot || 0),
      loans: Number(row.loans_count_snapshot || 0),
      collections: Number(row.collections_count_snapshot || 0),
      outstandingAmount: Number(row.outstanding_amount_snapshot || 0),
    },
    liveMetrics:
      row.live_active_users !== undefined
        ? {
            activeUsers: Number(row.live_active_users || 0),
            totalCustomers: Number(row.live_customers_count || 0),
            totalLoans: Number(row.live_loans_count || 0),
            outstandingLoanAmount: Number(row.live_outstanding_amount || 0),
          }
        : undefined,
    requestedAdmin: row.requested_by_user_id
      ? {
          id: row.requested_by_user_id,
          fullName: row.admin_full_name || '',
          username: row.admin_username || '',
          mobileNumber: row.admin_mobile_number || '',
          email: row.admin_email || '',
          status: row.admin_status || '',
        }
      : {
          id: null,
          fullName: row.company_status === 'Permanently Deleted' ? 'Removed' : 'N/A',
          username: '',
          mobileNumber: '',
          email: '',
          status: '',
        },
    company: {
      id: row.company_id,
      companyName,
      mobileNumber: row.company_mobile_number || '',
      email: row.company_email || '',
      status: row.company_status || '',
      closedAt: row.company_closed_at || null,
      retentionDays:
        row.company_retention_days !== null &&
        row.company_retention_days !== undefined
          ? Number(row.company_retention_days)
          : null,
      retentionExpiresAt: row.company_retention_expires_at || null,
      legalHold: Boolean(row.company_legal_hold),
      permanentlyDeletedAt: row.company_permanently_deleted_at || null,
    },
    reviewedBy: row.reviewed_by_super_admin_id
      ? {
          id: row.reviewed_by_super_admin_id,
          fullName: row.reviewer_full_name || '',
          username: row.reviewer_username || '',
        }
      : null,
  };
}

const REQUEST_SELECT_SQL = `
  SELECT
    r.id,
    r.company_id,
    r.requested_by_user_id,
    r.request_reason,
    r.confirmed_company_name,
    r.status,
    r.pending_company_id,
    r.reviewed_by_super_admin_id,
    r.approval_note,
    r.rejection_reason,
    r.active_users_snapshot,
    r.customers_count_snapshot,
    r.loans_count_snapshot,
    r.collections_count_snapshot,
    r.outstanding_amount_snapshot,
    r.requested_at,
    r.reviewed_at,
    r.cancelled_at,
    r.notification_acknowledged_at,
    u.full_name AS admin_full_name,
    u.username AS admin_username,
    u.mobile_number AS admin_mobile_number,
    u.email AS admin_email,
    u.status AS admin_status,
    c.company_name,
    c.mobile_number AS company_mobile_number,
    c.email AS company_email,
    c.status AS company_status,
    c.closed_at AS company_closed_at,
    c.retention_days AS company_retention_days,
    c.retention_expires_at AS company_retention_expires_at,
    c.legal_hold AS company_legal_hold,
    c.permanently_deleted_at AS company_permanently_deleted_at,
    sa.full_name AS reviewer_full_name,
    sa.username AS reviewer_username
  FROM company_closure_requests r
  INNER JOIN companies c ON c.id = r.company_id
  LEFT JOIN users u ON u.id = r.requested_by_user_id
  LEFT JOIN super_admins sa ON sa.id = r.reviewed_by_super_admin_id
`;

async function getRetentionPolicyDays(conn = pool) {
  const [[row]] = await conn.query(
    `SELECT setting_value
     FROM system_settings
     WHERE setting_key = ?
     LIMIT 1`,
    [RETENTION_POLICY_SETTING_KEY]
  );
  if (!row || row.setting_value === undefined || row.setting_value === null) {
    return null;
  }
  const parsed = Number(row.setting_value);
  if (!Number.isInteger(parsed) || parsed < 1) {
    return null;
  }
  return parsed;
}

async function setRetentionPolicyDays(days, conn = pool) {
  await conn.query(
    `INSERT INTO system_settings (setting_key, setting_value)
     VALUES (?, ?)
     ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
    [RETENTION_POLICY_SETTING_KEY, String(days)]
  );
}

async function getCompanyOperationalSummary(companyId, conn = pool) {
  const [
    [[userAgg]],
    [[custAgg]],
    [[loanAgg]],
    [[schedAgg]],
    [[colAgg]],
    [[accAgg]],
  ] = await Promise.all([
    conn.query(
      `SELECT
         COUNT(*) AS totalUsers,
         COALESCE(SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END), 0) AS activeUsers
       FROM users
       WHERE company_id = ?`,
      [companyId]
    ),
    conn.query(
      `SELECT COUNT(*) AS totalCustomers
       FROM customers
       WHERE company_id = ?`,
      [companyId]
    ),
    conn.query(
      `SELECT
         COUNT(*) AS totalLoans,
         COALESCE(SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END), 0) AS activeLoans,
         COALESCE(SUM(CASE WHEN status IN ('Pending Approval', 'Approved', 'Disbursement Pending', 'Disbursed') THEN 1 ELSE 0 END), 0) AS pendingPipelineLoans,
         COALESCE(SUM(CASE WHEN status = 'Active' THEN outstanding_amount ELSE 0 END), 0) AS outstandingLoanAmount
       FROM loans
       WHERE company_id = ?`,
      [companyId]
    ),
    conn.query(
      `SELECT
         COUNT(*) AS unpaidInstallmentsCount,
         COALESCE(SUM(s.remaining_amount), 0) AS unpaidInstallmentsAmount
       FROM loan_repayment_schedules s
       INNER JOIN loans l ON l.id = s.loan_id
       WHERE l.company_id = ?
         AND l.status = 'Active'
         AND s.remaining_amount > 0
         AND s.status <> 'Waived'`,
      [companyId]
    ),
    conn.query(
      `SELECT COUNT(*) AS totalCollections
       FROM collections
       WHERE company_id = ?`,
      [companyId]
    ),
    conn.query(
      `SELECT COALESCE(SUM(current_balance), 0) AS financialAccountsBalance
       FROM financial_accounts
       WHERE company_id = ? AND is_active = 1`,
      [companyId]
    ),
  ]);

  return {
    activeUsers: Number(userAgg?.activeUsers || 0),
    totalUsers: Number(userAgg?.totalUsers || 0),
    customersCount: Number(custAgg?.totalCustomers || 0),
    loansCount: Number(loanAgg?.totalLoans || 0),
    activeLoansCount: Number(loanAgg?.activeLoans || 0),
    pendingPipelineLoansCount: Number(loanAgg?.pendingPipelineLoans || 0),
    outstandingLoanAmount: Number(loanAgg?.outstandingLoanAmount || 0),
    unpaidInstallmentsCount: Number(schedAgg?.unpaidInstallmentsCount || 0),
    unpaidInstallmentsAmount: Number(schedAgg?.unpaidInstallmentsAmount || 0),
    collectionsCount: Number(colAgg?.totalCollections || 0),
    financialAccountsBalance: Number(accAgg?.financialAccountsBalance || 0),
  };
}

async function findById(requestId, conn = pool, { forUpdate = false } = {}) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `${REQUEST_SELECT_SQL}
     WHERE r.id = ?
     LIMIT 1${lockClause}`,
    [requestId]
  );
  return rows[0] ? mapClosureRequestRow(rows[0]) : null;
}

async function findPendingByCompanyId(
  companyId,
  conn = pool,
  { forUpdate = false } = {}
) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `${REQUEST_SELECT_SQL}
     WHERE r.company_id = ? AND r.status = 'Pending'
     LIMIT 1${lockClause}`,
    [companyId]
  );
  return rows[0] ? mapClosureRequestRow(rows[0]) : null;
}

async function findLatestByCompanyId(companyId, conn = pool) {
  const [rows] = await conn.query(
    `${REQUEST_SELECT_SQL}
     WHERE r.company_id = ?
     ORDER BY r.requested_at DESC, r.id DESC
     LIMIT 1`,
    [companyId]
  );
  return rows[0] ? mapClosureRequestRow(rows[0]) : null;
}

async function listHistoryByCompanyId(companyId, limit = 10, conn = pool) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 10), 50);
  const [rows] = await conn.query(
    `${REQUEST_SELECT_SQL}
     WHERE r.company_id = ?
     ORDER BY r.requested_at DESC, r.id DESC
     LIMIT ?`,
    [companyId, safeLimit]
  );
  return rows.map(mapClosureRequestRow);
}

async function createClosureRequest(
  {
    companyId,
    requestedByUserId,
    requestReason,
    confirmedCompanyName,
    summary,
  },
  conn = pool
) {
  const [res] = await conn.query(
    `INSERT INTO company_closure_requests (
      company_id, requested_by_user_id, request_reason, confirmed_company_name,
      status, pending_company_id, active_users_snapshot, customers_count_snapshot,
      loans_count_snapshot, collections_count_snapshot, outstanding_amount_snapshot
    ) VALUES (?, ?, ?, ?, 'Pending', ?, ?, ?, ?, ?, ?)`,
    [
      companyId,
      requestedByUserId,
      requestReason,
      confirmedCompanyName,
      companyId,
      Number(summary?.activeUsers || 0),
      Number(summary?.customersCount || 0),
      Number(summary?.loansCount || 0),
      Number(summary?.collectionsCount || 0),
      Number(summary?.outstandingLoanAmount || 0).toFixed(2),
    ]
  );
  return res.insertId;
}

async function markWithdrawn(requestId, conn = pool) {
  const [res] = await conn.query(
    `UPDATE company_closure_requests
     SET status = 'Cancelled',
         pending_company_id = NULL,
         cancelled_at = NOW()
     WHERE id = ? AND status = 'Pending'`,
    [requestId]
  );
  return res.affectedRows > 0;
}

async function acknowledgeRejection(requestId, companyId, conn = pool) {
  const [res] = await conn.query(
    `UPDATE company_closure_requests
     SET notification_acknowledged_at = COALESCE(notification_acknowledged_at, NOW())
     WHERE id = ? AND company_id = ? AND status = 'Rejected'`,
    [requestId, companyId]
  );
  return res.affectedRows > 0;
}

async function markRejected(
  { requestId, reviewedBySuperAdminId, rejectionReason },
  conn = pool
) {
  const [res] = await conn.query(
    `UPDATE company_closure_requests
     SET status = 'Rejected',
         pending_company_id = NULL,
         reviewed_by_super_admin_id = ?,
         rejection_reason = ?,
         reviewed_at = NOW()
     WHERE id = ? AND status = 'Pending'`,
    [reviewedBySuperAdminId, rejectionReason, requestId]
  );
  return res.affectedRows > 0;
}

async function markApproved(
  { requestId, reviewedBySuperAdminId, approvalNote },
  conn = pool
) {
  const [res] = await conn.query(
    `UPDATE company_closure_requests
     SET status = 'Approved',
         pending_company_id = NULL,
         reviewed_by_super_admin_id = ?,
         approval_note = ?,
         reviewed_at = NOW()
     WHERE id = ? AND status = 'Pending'`,
    [reviewedBySuperAdminId, approvalNote, requestId]
  );
  return res.affectedRows > 0;
}

async function listForSuperAdmin(
  { status = 'all', search = '', page = 1, limit = 15 } = {},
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
      '(c.company_name LIKE ? OR CAST(r.company_id AS CHAR) LIKE ? OR u.full_name LIKE ? OR u.username LIKE ? OR r.request_reason LIKE ?)'
    );
    params.push(like, like, like, like, like);
  }

  const whereSql =
    whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';
  const baseFrom = `
    FROM company_closure_requests r
    INNER JOIN companies c ON c.id = r.company_id
    LEFT JOIN users u ON u.id = r.requested_by_user_id
    LEFT JOIN super_admins sa ON sa.id = r.reviewed_by_super_admin_id
  `;

  const [countRes, rowsRes, statusCountsRes] = await Promise.all([
    conn.query(`SELECT COUNT(*) AS total ${baseFrom} ${whereSql}`, params),
    conn.query(
      `SELECT
         r.id,
         r.company_id,
         r.requested_by_user_id,
         r.request_reason,
         r.confirmed_company_name,
         r.status,
         r.pending_company_id,
         r.reviewed_by_super_admin_id,
         r.approval_note,
         r.rejection_reason,
         r.active_users_snapshot,
         r.customers_count_snapshot,
         r.loans_count_snapshot,
         r.collections_count_snapshot,
         r.outstanding_amount_snapshot,
         r.requested_at,
         r.reviewed_at,
         r.cancelled_at,
         r.notification_acknowledged_at,
         u.full_name AS admin_full_name,
         u.username AS admin_username,
         u.mobile_number AS admin_mobile_number,
         u.email AS admin_email,
         u.status AS admin_status,
         c.company_name,
         c.mobile_number AS company_mobile_number,
         c.email AS company_email,
         c.status AS company_status,
         c.closed_at AS company_closed_at,
         c.retention_days AS company_retention_days,
         c.retention_expires_at AS company_retention_expires_at,
         c.legal_hold AS company_legal_hold,
         c.permanently_deleted_at AS company_permanently_deleted_at,
         sa.full_name AS reviewer_full_name,
         sa.username AS reviewer_username,
         (SELECT COUNT(*) FROM users lu WHERE lu.company_id = r.company_id AND lu.status = 'Active') AS live_active_users,
         (SELECT COUNT(*) FROM customers lc WHERE lc.company_id = r.company_id) AS live_customers_count,
         (SELECT COUNT(*) FROM loans ll WHERE ll.company_id = r.company_id) AS live_loans_count,
         (SELECT COALESCE(SUM(CASE WHEN ll.status = 'Active' THEN ll.outstanding_amount ELSE 0 END), 0) FROM loans ll WHERE ll.company_id = r.company_id) AS live_outstanding_amount
       ${baseFrom}
       ${whereSql}
       ORDER BY (r.status = 'Pending') DESC, r.requested_at DESC, r.id DESC
       LIMIT ? OFFSET ?`,
      [...params, safeLimit, offset]
    ),
    conn.query(
      `SELECT
         COUNT(*) AS allCount,
         COALESCE(SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END), 0) AS pendingCount,
         COALESCE(SUM(CASE WHEN status = 'Approved' THEN 1 ELSE 0 END), 0) AS approvedCount,
         COALESCE(SUM(CASE WHEN status = 'Rejected' THEN 1 ELSE 0 END), 0) AS rejectedCount,
         COALESCE(SUM(CASE WHEN status = 'Cancelled' THEN 1 ELSE 0 END), 0) AS cancelledCount
       FROM company_closure_requests`
    ),
  ]);

  const total = Number(countRes[0]?.[0]?.total || 0);
  const scRow = statusCountsRes[0]?.[0] || {};

  return {
    items: (rowsRes[0] || []).map(mapClosureRequestRow),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
    counts: {
      all: Number(scRow.allCount || 0),
      Pending: Number(scRow.pendingCount || 0),
      Approved: Number(scRow.approvedCount || 0),
      Rejected: Number(scRow.rejectedCount || 0),
      Cancelled: Number(scRow.cancelledCount || 0),
    },
  };
}

async function insertClosureAuditLog(
  {
    companyId,
    action,
    actorUserId = null,
    actorSuperAdminId = null,
    actorRole,
    previousStatus = null,
    nextStatus = null,
    summary,
    details = null,
    ipAddress = null,
    userAgent = null,
  },
  conn = pool
) {
  await conn.query(
    `INSERT INTO company_closure_audit_logs (
      company_id, action, actor_user_id, actor_super_admin_id, actor_role,
      previous_status, next_status, summary, details_json, ip_address, user_agent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      companyId,
      String(action).slice(0, 64),
      actorUserId || null,
      actorSuperAdminId || null,
      String(actorRole).slice(0, 40),
      previousStatus ? String(previousStatus).slice(0, 40) : null,
      nextStatus ? String(nextStatus).slice(0, 40) : null,
      String(summary).slice(0, 255),
      details ? JSON.stringify(details) : null,
      ipAddress ? String(ipAddress).slice(0, 45) : null,
      userAgent ? String(userAgent).slice(0, 255) : null,
    ]
  );
}

async function listClosureAuditLogs(companyId, limit = 25, conn = pool) {
  const safeLimit = Math.min(Math.max(1, Number(limit) || 25), 100);
  const [rows] = await conn.query(
    `SELECT
       l.id,
       l.company_id,
       l.action,
       l.actor_user_id,
       l.actor_super_admin_id,
       l.actor_role,
       l.previous_status,
       l.next_status,
       l.summary,
       l.details_json,
       l.created_at,
       u.full_name AS user_actor_name,
       sa.full_name AS sa_actor_name
     FROM company_closure_audit_logs l
     LEFT JOIN users u ON u.id = l.actor_user_id
     LEFT JOIN super_admins sa ON sa.id = l.actor_super_admin_id
     WHERE l.company_id = ?
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT ?`,
    [companyId, safeLimit]
  );

  return rows.map((row) => ({
    id: row.id,
    companyId: row.company_id,
    action: row.action,
    actorRole: row.actor_role,
    actorName: row.sa_actor_name || row.user_actor_name || row.actor_role,
    previousStatus: row.previous_status || null,
    nextStatus: row.next_status || null,
    summary: row.summary,
    details: safeParseJson(row.details_json),
    createdAt: row.created_at,
  }));
}

/**
 * Collects sanitized company-owned business records without any secrets,
 * password hashes, tokens, or encrypted credential blobs.
 */
async function collectSanitizedCompanyExportData(companyId, conn = pool) {
  const [
    [companyRows],
    [users],
    [customers],
    [kycDocs],
    [kycHistory],
    [collectorAssignments],
    [customerAudits],
    [loans],
    [schedules],
    [guarantors],
    [collaterals],
    [disbursements],
    [loanAudits],
    [collections],
    [financialAccounts],
    [accountTransactions],
    [accountAudits],
    [notifications],
    [customerSupportRequests],
    [collectorFieldVisits],
    [collectorPromisesToPay],
    [collectorDailyTargets],
    [collectorDailySettlements],
    [collectorSettlementAuditLogs],
    [companySettings],
    [interestTypes],
    [repaymentFrequencies],
    [loanTypes],
    [paymentMethods],
    [documentTypes],
    [expenseCategories],
    [securityAudits],
  ] = await Promise.all([
    conn.query(
      `SELECT id, company_name, branch_name, mobile_number, email, address,
              status, closed_at, created_at, updated_at
       FROM companies
       WHERE id = ?
       LIMIT 1`,
      [companyId]
    ),
    conn.query(
      `SELECT id, staff_code, full_name, username, mobile_number, email,
              role, status, last_login_at, created_at, updated_at
       FROM users
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT c.id, c.user_id, c.customer_code, u.full_name, u.mobile_number,
              c.email, c.date_of_birth, c.gender, c.door_number, c.street,
              c.area_village, c.city, c.district, c.state, c.pin_code,
              c.occupation, c.monthly_income, c.notes, c.kyc_status,
              c.assigned_collector_id, c.assigned_at, c.created_at, c.updated_at
       FROM customers c
       INNER JOIN users u ON u.id = c.user_id
       WHERE c.company_id = ?
       ORDER BY c.id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT d.id, d.customer_id, d.document_type_id, d.document_number_masked,
              d.file_name, d.mime_type, d.file_size, d.back_file_name,
              d.verification_status, d.rejection_reason, d.verified_at, d.created_at
       FROM customer_kyc_documents d
       INNER JOIN customers c ON c.id = d.customer_id
       WHERE c.company_id = ?
       ORDER BY d.id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT h.*
       FROM customer_kyc_history h
       INNER JOIN customers c ON c.id = h.customer_id
       WHERE c.company_id = ?
       ORDER BY h.id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT a.*
       FROM customer_collector_assignments a
       INNER JOIN customers c ON c.id = a.customer_id
       WHERE c.company_id = ?
       ORDER BY a.id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT a.*
       FROM customer_audit_logs a
       INNER JOIN customers c ON c.id = a.customer_id
       WHERE c.company_id = ?
       ORDER BY a.id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT *
       FROM loans
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT s.*
       FROM loan_repayment_schedules s
       INNER JOIN loans l ON l.id = s.loan_id
       WHERE l.company_id = ?
       ORDER BY s.loan_id ASC, s.installment_number ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT g.id, g.loan_id, g.full_name, g.mobile_number, g.relationship,
              g.address, g.occupation, g.monthly_income, g.id_document_type_id,
              g.id_number_masked, g.created_at
       FROM loan_guarantors g
       INNER JOIN loans l ON l.id = g.loan_id
       WHERE l.company_id = ?
       ORDER BY g.id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT col.id, col.loan_id, col.customer_id, col.security_type, col.description,
              col.estimated_value, col.document_name, col.mime_type, col.file_size,
              col.verification_status, col.verified_at, col.created_at
       FROM loan_collaterals col
       INNER JOIN loans l ON l.id = col.loan_id
       WHERE l.company_id = ?
       ORDER BY col.id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT d.id, d.loan_id, l.customer_id, d.payment_method_id, d.disbursed_amount,
              d.processing_fee_deducted, d.net_disbursed_amount, d.disbursement_date,
              d.transaction_reference, d.remarks, d.proof_file_name, d.disbursed_by,
              d.created_at, d.updated_at
       FROM loan_disbursements d
       INNER JOIN loans l ON l.id = d.loan_id
       WHERE d.company_id = ?
       ORDER BY d.id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT la.*
       FROM loan_audit_logs la
       INNER JOIN loans l ON l.id = la.loan_id
       WHERE l.company_id = ?
       ORDER BY la.id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT *
       FROM collections
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT *
       FROM financial_accounts
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT *
       FROM account_transactions
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT *
       FROM account_audit_logs
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT *
       FROM user_notifications
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, customer_id, user_id, ticket_code, category, subject, description,
              status, staff_response, responded_by, responded_at, created_at, updated_at
       FROM customer_support_requests
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, collector_id, customer_id, loan_id, schedule_id, visit_at,
              visit_date, outcome, notes, next_follow_up_date, follow_up_completed,
              follow_up_completed_at, location_consented, latitude, longitude,
              location_accuracy_m, location_label, created_by, created_at, updated_at
       FROM collector_field_visits
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, customer_id, loan_id, schedule_id, collector_id, visit_id,
              promised_amount, promised_date, amount_paid, status, notes,
              fulfilled_at, last_collection_id, cancelled_by, cancelled_at,
              cancel_reason, created_by, created_at, updated_at
       FROM collector_promises_to_pay
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, collector_id, effective_date, target_amount,
              target_collections_count, notes, configured_by, created_at, updated_at
       FROM collector_daily_targets
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, collector_id, business_date, expected_total_amount,
              expected_cash_amount, expected_non_cash_amount, expected_collections_count,
              method_breakdown_json, actual_cash_handed_over, actual_non_cash_reconciled,
              actual_total_submitted, cash_discrepancy, non_cash_discrepancy,
              total_discrepancy, discrepancy_reason, collector_notes, status,
              submitted_at, reviewed_by, reviewed_at, review_notes,
              adjustment_count, last_adjusted_by, last_adjusted_at, adjustment_reason,
              created_by, created_at, updated_at
       FROM collector_daily_settlements
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, settlement_id, action, actor_user_id, actor_role,
              previous_status, next_status, summary, details_json, created_at
       FROM collector_settlement_audit_logs
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT setting_key, setting_value, created_at, updated_at
       FROM company_settings
       WHERE company_id = ?
       ORDER BY setting_key ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, name, code, description, is_active
       FROM master_interest_types
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, name, code, interval_days, description, is_active
       FROM master_repayment_frequencies
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, name, code, description, is_active
       FROM master_loan_types
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, name, code, description, is_active
       FROM master_payment_methods
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, name, code, description, is_active
       FROM master_document_types
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, name, code, description, is_active
       FROM master_expense_categories
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
    conn.query(
      `SELECT id, actor_user_id, event_type, target_role, summary, details_json, created_at
       FROM security_audit_logs
       WHERE company_id = ?
       ORDER BY id ASC`,
      [companyId]
    ),
  ]);

  const financialSummary = {
    totalPrincipalDisbursed: loans.reduce(
      (sum, l) => sum + Number(l.principal_amount || 0),
      0
    ),
    totalCollectedAmount: collections.reduce(
      (sum, c) => sum + Number(c.total_paid || 0),
      0
    ),
    totalOutstandingAmount: loans
      .filter((l) => l.status === 'Active')
      .reduce((sum, l) => sum + Number(l.outstanding_amount || 0), 0),
    totalIncomeRecorded: accountTransactions
      .filter((t) => t.transaction_type === 'Income')
      .reduce((sum, t) => sum + Number(t.amount || 0), 0),
    totalExpensesRecorded: accountTransactions
      .filter((t) => t.transaction_type === 'Expense')
      .reduce((sum, t) => sum + Number(t.amount || 0), 0),
  };

  return {
    exportVersion: '1.0',
    exportedAt: new Date().toISOString(),
    company: companyRows[0] || null,
    financialSummary,
    records: {
      users,
      customers,
      customerKycDocuments: kycDocs,
      customerKycHistory: kycHistory,
      customerCollectorAssignments: collectorAssignments,
      customerAuditLogs: customerAudits,
      loans,
      loanRepaymentSchedules: schedules,
      loanGuarantors: guarantors,
      loanCollaterals: collaterals,
      loanDisbursements: disbursements,
      loanAuditLogs: loanAudits,
      collections,
      financialAccounts,
      accountTransactions,
      accountAuditLogs: accountAudits,
      notifications,
      customerSupportRequests,
      collectorFieldVisits,
      collectorPromisesToPay,
      collectorDailyTargets,
      collectorDailySettlements,
      collectorSettlementAuditLogs,
      companySettings,
      masterData: {
        interestTypes,
        repaymentFrequencies,
        loanTypes,
        paymentMethods,
        documentTypes,
        expenseCategories,
      },
      securityAuditLogs: securityAudits,
    },
  };
}

/**
 * Collects all physical document storage keys belonging strictly to one company
 * prior to deleting database rows.
 */
async function collectCompanyStorageTargets(companyId, conn = pool) {
  const [[kycRows], [aadhaarRows], [collatRows], [disbRows]] =
    await Promise.all([
      conn.query(
        `SELECT d.storage_key, d.back_storage_key
         FROM customer_kyc_documents d
         INNER JOIN customers c ON c.id = d.customer_id
         WHERE c.company_id = ?`,
        [companyId]
      ),
      conn.query(
        `SELECT a.aadhaar_storage_key, a.photo_storage_key, a.extracted_photo_storage_key
         FROM aadhaar_kyc_verifications a
         INNER JOIN customers c ON c.id = a.customer_id
         WHERE c.company_id = ?`,
        [companyId]
      ),
      conn.query(
        `SELECT col.storage_key
         FROM loan_collaterals col
         INNER JOIN loans l ON l.id = col.loan_id
         WHERE l.company_id = ?`,
        [companyId]
      ),
      conn.query(
        `SELECT proof_storage_key
         FROM loan_disbursements
         WHERE company_id = ?`,
        [companyId]
      ),
    ]);

  return {
    kycKeys: kycRows
      .flatMap((r) => [r.storage_key, r.back_storage_key])
      .filter(Boolean),
    aadhaarKeys: aadhaarRows
      .flatMap((r) => [
        r.aadhaar_storage_key,
        r.photo_storage_key,
        r.extracted_photo_storage_key,
      ])
      .filter(Boolean),
    collateralKeys: collatRows.map((r) => r.storage_key).filter(Boolean),
    disbursementKeys: disbRows
      .map((r) => r.proof_storage_key)
      .filter(Boolean),
  };
}

/**
 * Deletes every tenant-owned row belonging strictly to `companyId` in strict
 * foreign-key leaf-to-parent dependency order inside the caller's active
 * transaction without disabling FOREIGN_KEY_CHECKS and without touching global
 * or other-company records. Leaves only a scrubbed non-PII tombstone row in `companies`.
 */
async function permanentlyDeleteCompanyDataInTx(
  { companyId, superAdminId, testAfterSqlHook = null },
  conn
) {
  const counts = {};

  const execDelete = async (key, sql, params) => {
    const [res] = await conn.query(sql, params);
    counts[key] = Number(res?.affectedRows || 0);
  };

  // 1. Notifications & Collector field operations leaves
  await execDelete(
    'userNotifications',
    'DELETE FROM user_notifications WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'customerSupportRequests',
    'DELETE FROM customer_support_requests WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'collectorSettlementAuditLogs',
    'DELETE FROM collector_settlement_audit_logs WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'collectorDailySettlements',
    'DELETE FROM collector_daily_settlements WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'collectorDailyTargets',
    'DELETE FROM collector_daily_targets WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'collectorPromisesToPay',
    'DELETE FROM collector_promises_to_pay WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'collectorFieldVisits',
    'DELETE FROM collector_field_visits WHERE company_id = ?',
    [companyId]
  );

  // 2. Accounts & ledger
  await execDelete(
    'accountAuditLogs',
    'DELETE FROM account_audit_logs WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'accountTransactions',
    'DELETE FROM account_transactions WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'financialAccounts',
    'DELETE FROM financial_accounts WHERE company_id = ?',
    [companyId]
  );

  // 3. Collections & Loan child tables -> Loans
  await execDelete(
    'collections',
    'DELETE FROM collections WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'loanAuditLogs',
    'DELETE t FROM loan_audit_logs t INNER JOIN loans l ON t.loan_id = l.id WHERE l.company_id = ?',
    [companyId]
  );
  await execDelete(
    'loanDisbursements',
    'DELETE FROM loan_disbursements WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'loanCollaterals',
    'DELETE t FROM loan_collaterals t INNER JOIN loans l ON t.loan_id = l.id WHERE l.company_id = ?',
    [companyId]
  );
  await execDelete(
    'loanGuarantors',
    'DELETE t FROM loan_guarantors t INNER JOIN loans l ON t.loan_id = l.id WHERE l.company_id = ?',
    [companyId]
  );
  await execDelete(
    'loanRepaymentSchedules',
    'DELETE t FROM loan_repayment_schedules t INNER JOIN loans l ON t.loan_id = l.id WHERE l.company_id = ?',
    [companyId]
  );
  await execDelete('loans', 'DELETE FROM loans WHERE company_id = ?', [companyId]);

  // 4. Customer child tables -> Customers
  await execDelete(
    'customerPendingCredentials',
    'DELETE t FROM customer_pending_credentials t INNER JOIN customers c ON t.customer_id = c.id WHERE c.company_id = ?',
    [companyId]
  );
  await execDelete(
    'customerKycHistory',
    'DELETE t FROM customer_kyc_history t INNER JOIN customers c ON t.customer_id = c.id WHERE c.company_id = ?',
    [companyId]
  );
  await execDelete(
    'customerKycDocuments',
    'DELETE t FROM customer_kyc_documents t INNER JOIN customers c ON t.customer_id = c.id WHERE c.company_id = ?',
    [companyId]
  );
  await execDelete(
    'customerCollectorAssignments',
    'DELETE t FROM customer_collector_assignments t INNER JOIN customers c ON t.customer_id = c.id WHERE c.company_id = ?',
    [companyId]
  );
  await execDelete(
    'customerAuditLogs',
    'DELETE t FROM customer_audit_logs t INNER JOIN customers c ON t.customer_id = c.id WHERE c.company_id = ?',
    [companyId]
  );
  await execDelete(
    'aadhaarKycVerifications',
    'DELETE t FROM aadhaar_kyc_verifications t INNER JOIN customers c ON t.customer_id = c.id WHERE c.company_id = ?',
    [companyId]
  );
  await execDelete(
    'customers',
    'DELETE FROM customers WHERE company_id = ?',
    [companyId]
  );

  // 5. Clear user FK dependencies before removing users
  await execDelete(
    'adminAccountDeletionRequests',
    'DELETE FROM admin_account_deletion_requests WHERE company_id = ?',
    [companyId]
  );
  await conn.query(
    `UPDATE company_closure_requests
     SET requested_by_user_id = NULL,
         request_reason = '[Redacted upon permanent deletion]',
         confirmed_company_name = '[Redacted]',
         pending_company_id = NULL
     WHERE company_id = ?`,
    [companyId]
  );
  await conn.query(
    `UPDATE company_closure_audit_logs
     SET actor_user_id = NULL,
         details_json = NULL
     WHERE company_id = ?`,
    [companyId]
  );
  await conn.query(
    'UPDATE companies SET primary_admin_user_id = NULL WHERE id = ?',
    [companyId]
  );

  await execDelete(
    'refreshTokens',
    'DELETE t FROM refresh_tokens t INNER JOIN users u ON t.user_id = u.id WHERE u.company_id = ?',
    [companyId]
  );
  await execDelete(
    'securityAuditLogs',
    'DELETE FROM security_audit_logs WHERE company_id = ?',
    [companyId]
  );

  // 6. Company-owned master data (strictly WHERE company_id = ?; never NULL globals)
  await execDelete(
    'masterExpenseCategories',
    'DELETE FROM master_expense_categories WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'masterDocumentTypes',
    'DELETE FROM master_document_types WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'masterPaymentMethods',
    'DELETE FROM master_payment_methods WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'masterLoanTypes',
    'DELETE FROM master_loan_types WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'masterRepaymentFrequencies',
    'DELETE FROM master_repayment_frequencies WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'masterInterestTypes',
    'DELETE FROM master_interest_types WHERE company_id = ?',
    [companyId]
  );

  // Test hook allowing atomic rollback verification mid-deletion
  if (typeof testAfterSqlHook === 'function') {
    await testAfterSqlHook(conn);
  }

  // 7. Users, permissions, settings, custom roles, and scrubbed tombstone
  await execDelete('users', 'DELETE FROM users WHERE company_id = ?', [
    companyId,
  ]);
  await execDelete(
    'companyRolePermissions',
    'DELETE FROM company_role_permissions WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'companySettings',
    'DELETE FROM company_settings WHERE company_id = ?',
    [companyId]
  );
  await execDelete(
    'customRoles',
    'DELETE FROM roles WHERE company_id = ? AND is_system = 0',
    [companyId]
  );

  await conn.query(
    `UPDATE companies
     SET company_name = CONCAT('Deleted Company #', id),
         branch_name = NULL,
         mobile_number = 'DELETED',
         email = NULL,
         address = '',
         logo_data = NULL,
         logo_mime_type = NULL,
         primary_admin_user_id = NULL,
         status = 'Permanently Deleted',
         status_reason = 'Permanently deleted after retention expiry',
         legal_hold = 0,
         legal_hold_reason = NULL,
         permanently_deleted_at = NOW(),
         permanently_deleted_by_super_admin_id = ?
     WHERE id = ?`,
    [superAdminId, companyId]
  );

  return counts;
}

module.exports = {
  RETENTION_POLICY_SETTING_KEY,
  getRetentionPolicyDays,
  setRetentionPolicyDays,
  getCompanyOperationalSummary,
  findById,
  findPendingByCompanyId,
  findLatestByCompanyId,
  listHistoryByCompanyId,
  createClosureRequest,
  markWithdrawn,
  acknowledgeRejection,
  markRejected,
  markApproved,
  listForSuperAdmin,
  insertClosureAuditLog,
  listClosureAuditLogs,
  collectSanitizedCompanyExportData,
  collectCompanyStorageTargets,
  permanentlyDeleteCompanyDataInTx,
};
