const env = require('../config/env');
const { pool } = require('../config/db');
const companyModel = require('../models/companyModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const { buildCompanyWhereClause, normalizeCompanyId } = require('../utils/tenantScope');

async function getExistingTableSet() {
  const [rows] = await pool.query(
    `SELECT TABLE_NAME
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ?
       AND TABLE_NAME IN ('loans', 'collections')`,
    [env.db.name]
  );
  return new Set(rows.map((row) => row.TABLE_NAME));
}

async function getAdminDashboardSummary({ auth = null } = {}) {
  const companyId = normalizeCompanyId(auth?.companyId);
  const canViewStaffActivity =
    !auth ||
    auth.role === 'Admin' ||
    (await rolePermissionModel.hasRolePermission(
      auth.role,
      'staff.view',
      pool,
      companyId
    ));

  const userScope = buildCompanyWhereClause('company_id', companyId);
  const [company, [customerRows], existingTables] = await Promise.all([
    companyId
      ? companyModel.findCompanyById(companyId)
      : companyModel.findPrimaryCompany(),
    pool.query(
      `SELECT COUNT(*) AS totalCustomers
       FROM users
       WHERE role = 'Customer' AND ${userScope.clause}`,
      userScope.params
    ),
    getExistingTableSet(),
  ]);

  const totalCustomers = Number(customerRows[0]?.totalCustomers || 0);

  let activeLoans = 0;
  let totalOutstanding = 0;
  let todaysCollection = 0;

  const now = new Date();
  const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const loanScope = buildCompanyWhereClause('l.company_id', companyId);
  const loanPlainScope = buildCompanyWhereClause('company_id', companyId);
  const colScope = buildCompanyWhereClause('company_id', companyId);

  if (existingTables.has('loans')) {
    try {
      const [loanAggRows] = await pool.query(
        `SELECT
           COUNT(DISTINCT l.id) AS activeLoans,
           COALESCE(
             SUM(
               GREATEST(
                 COALESCE(NULLIF(l.total_payable, 0), l.principal_amount, 0) -
                 COALESCE(col_paid.collected_paid_amount, l.total_paid, 0),
                 0
               )
             ),
             0
           ) AS totalOutstanding
         FROM loans l
         LEFT JOIN (
           SELECT loan_id, COALESCE(SUM(amount_paid), 0) AS collected_paid_amount
           FROM collections
           WHERE ${colScope.clause}
           GROUP BY loan_id
         ) col_paid ON l.id = col_paid.loan_id
         WHERE l.status = 'Active' AND ${loanScope.clause}`,
        [...colScope.params, ...loanScope.params]
      );

      activeLoans = Number(loanAggRows[0]?.activeLoans || 0);
      totalOutstanding = Number(loanAggRows[0]?.totalOutstanding || 0);
    } catch (error) {
      if (error?.code === 'ER_NO_SUCH_TABLE') {
        const [fallbackLoanRows] = await pool.query(
          `SELECT
             COUNT(DISTINCT id) AS activeLoans,
             COALESCE(SUM(outstanding_amount), 0) AS totalOutstanding
           FROM loans
           WHERE status = 'Active' AND ${loanPlainScope.clause}`,
          loanPlainScope.params
        );

        activeLoans = Number(fallbackLoanRows[0]?.activeLoans || 0);
        totalOutstanding = Number(fallbackLoanRows[0]?.totalOutstanding || 0);
      } else {
        throw error;
      }
    }
  }

  if (existingTables.has('collections')) {
    const [todayRows] = await pool.query(
      `SELECT COALESCE(SUM(amount_paid), 0) AS todaysCollection
       FROM collections
       WHERE payment_date = ? AND ${colScope.clause}`,
      [todayYmd, ...colScope.params]
    );

    todaysCollection = Number(todayRows[0]?.todaysCollection || 0);
  }

  const activitySql = canViewStaffActivity
    ? `SELECT
         id,
         full_name,
         username,
         role,
         status,
         created_at,
         last_login_at
       FROM users
       WHERE ${userScope.clause}
       ORDER BY COALESCE(last_login_at, created_at) DESC
       LIMIT 10`
    : `SELECT
         id,
         full_name,
         username,
         role,
         status,
         created_at,
         last_login_at
       FROM users
       WHERE ${userScope.clause} AND (role = 'Customer' OR id = ?)
       ORDER BY COALESCE(last_login_at, created_at) DESC
       LIMIT 10`;

  const [activityRows] = canViewStaffActivity
    ? await pool.query(activitySql, userScope.params)
    : await pool.query(activitySql, [...userScope.params, auth.userId]);

  const recentActivity = activityRows.map((row) => {
    const hasLoggedIn = Boolean(row.last_login_at);

    return {
      id: `user-${row.id}`,
      activity: hasLoggedIn ? 'User Sign In' : 'Account Created',
      actorName: row.full_name,
      actorUsername: row.username,
      role: row.role,
      status: row.status,
      timestamp: hasLoggedIn ? row.last_login_at : row.created_at,
    };
  });

  return {
    company: company
      ? {
          id: company.id,
          name: company.company_name,
          branchName: company.branch_name || '',
        }
      : null,
    summary: {
      totalCustomers,
      activeLoans,
      totalOutstanding,
      todaysCollection,
    },
    recentActivity,
  };
}

module.exports = { getAdminDashboardSummary };