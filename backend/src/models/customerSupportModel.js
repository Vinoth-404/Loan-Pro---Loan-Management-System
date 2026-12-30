const { pool } = require('../config/db');
const { buildCompanyWhereClause } = require('../utils/tenantScope');

const SUPPORT_CATEGORIES = [
  'Payment Issue',
  'Loan Information',
  'EMI / Repayment Issue',
  'Receipt Request',
  'Profile / KYC Issue',
  'Other',
];

const SUPPORT_STATUSES = ['Open', 'In Progress', 'Resolved', 'Closed'];

function mapSupportRow(row) {
  return {
    id: row.id,
    companyId: row.company_id,
    customerId: row.customer_id,
    userId: row.user_id,
    ticketCode: row.ticket_code,
    category: row.category,
    subject: row.subject,
    description: row.description,
    status: row.status,
    staffResponse: row.staff_response || '',
    respondedById: row.responded_by || null,
    respondedByName: row.responded_by_name || '',
    respondedAt: row.responded_at || null,
    customerCode: row.customer_code || '',
    customerName: row.customer_name || '',
    customerMobile: row.customer_mobile || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function createSupportRequest(
  { companyId, customerId, userId, ticketCode, category, subject, description },
  conn = pool
) {
  const [res] = await conn.query(
    `INSERT INTO customer_support_requests (
       company_id, customer_id, user_id, ticket_code, category,
       subject, description, status
     ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Open')`,
    [companyId, customerId, userId, ticketCode, category, subject, description]
  );

  return findSupportRequestById(res.insertId, { companyId }, conn);
}

async function findSupportRequestById(
  requestId,
  { companyId = undefined, customerId = undefined, forUpdate = false } = {},
  conn = pool
) {
  const conditions = ['r.id = ?'];
  const params = [requestId];

  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('r.company_id', companyId);
    conditions.push(scope.clause);
    params.push(...scope.params);
  }
  if (customerId !== undefined) {
    conditions.push('r.customer_id = ?');
    params.push(Number(customerId));
  }

  const lockSql = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT
       r.*,
       c.customer_code,
       cu.full_name AS customer_name,
       cu.mobile_number AS customer_mobile,
       resp.full_name AS responded_by_name
     FROM customer_support_requests r
     INNER JOIN customers c ON r.customer_id = c.id
     INNER JOIN users cu ON r.user_id = cu.id
     LEFT JOIN users resp ON r.responded_by = resp.id
     WHERE ${conditions.join(' AND ')}
     LIMIT 1${lockSql}`,
    params
  );

  return rows[0] ? mapSupportRow(rows[0]) : null;
}

async function listSupportRequests(
  {
    companyId,
    customerId = undefined,
    status = 'all',
    category = 'all',
    search = '',
    page = 1,
    limit = 20,
  },
  conn = pool
) {
  const conditions = [];
  const params = [];

  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('r.company_id', companyId);
    conditions.push(scope.clause);
    params.push(...scope.params);
  }
  if (customerId !== undefined) {
    conditions.push('r.customer_id = ?');
    params.push(Number(customerId));
  }
  if (status && status !== 'all') {
    conditions.push('r.status = ?');
    params.push(status);
  }
  if (category && category !== 'all') {
    conditions.push('r.category = ?');
    params.push(category);
  }
  if (search) {
    const like = `%${search}%`;
    conditions.push(
      '(r.ticket_code LIKE ? OR r.subject LIKE ? OR cu.full_name LIKE ? OR c.customer_code LIKE ? OR cu.mobile_number LIKE ?)'
    );
    params.push(like, like, like, like, like);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const summaryConditions = [];
  const summaryParams = [];
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('r.company_id', companyId);
    summaryConditions.push(scope.clause);
    summaryParams.push(...scope.params);
  }
  if (customerId !== undefined) {
    summaryConditions.push('r.customer_id = ?');
    summaryParams.push(Number(customerId));
  }
  const summaryWhereSql =
    summaryConditions.length > 0 ? `WHERE ${summaryConditions.join(' AND ')}` : '';

  const baseFrom = `
    FROM customer_support_requests r
    INNER JOIN customers c ON r.customer_id = c.id
    INNER JOIN users cu ON r.user_id = cu.id
    LEFT JOIN users resp ON r.responded_by = resp.id
  `;

  const [[[countRow]], [[summaryRow]], [rows]] = await Promise.all([
    conn.query(`SELECT COUNT(*) AS total ${baseFrom} ${whereSql}`, params),
    conn.query(
      `SELECT
         COUNT(*) AS total_count,
         COALESCE(SUM(CASE WHEN r.status = 'Open' THEN 1 ELSE 0 END), 0) AS open_count,
         COALESCE(SUM(CASE WHEN r.status = 'In Progress' THEN 1 ELSE 0 END), 0) AS in_progress_count,
         COALESCE(SUM(CASE WHEN r.status = 'Resolved' THEN 1 ELSE 0 END), 0) AS resolved_count,
         COALESCE(SUM(CASE WHEN r.status = 'Closed' THEN 1 ELSE 0 END), 0) AS closed_count
       ${baseFrom}
       ${summaryWhereSql}`,
      summaryParams
    ),
    conn.query(
      `SELECT
         r.*,
         c.customer_code,
         cu.full_name AS customer_name,
         cu.mobile_number AS customer_mobile,
         resp.full_name AS responded_by_name
       ${baseFrom}
       ${whereSql}
       ORDER BY FIELD(r.status, 'Open', 'In Progress', 'Resolved', 'Closed'), r.created_at DESC, r.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    ),
  ]);

  const total = Number(countRow?.total || 0);
  return {
    items: rows.map(mapSupportRow),
    summary: {
      totalCount: Number(summaryRow?.total_count || 0),
      openCount: Number(summaryRow?.open_count || 0),
      inProgressCount: Number(summaryRow?.in_progress_count || 0),
      resolvedCount: Number(summaryRow?.resolved_count || 0),
      closedCount: Number(summaryRow?.closed_count || 0),
    },
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

async function updateSupportRequestInTx(
  { requestId, companyId, status, staffResponse, respondedBy },
  conn
) {
  await conn.query(
    `UPDATE customer_support_requests
     SET status = ?,
         staff_response = ?,
         responded_by = ?,
         responded_at = NOW()
     WHERE id = ? AND company_id = ?`,
    [status, staffResponse || null, respondedBy, requestId, companyId]
  );

  return findSupportRequestById(requestId, { companyId }, conn);
}

module.exports = {
  SUPPORT_CATEGORIES,
  SUPPORT_STATUSES,
  createSupportRequest,
  findSupportRequestById,
  listSupportRequests,
  updateSupportRequestInTx,
};
