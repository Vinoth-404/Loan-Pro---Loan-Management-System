const env = require('../config/env');
const { pool } = require('../config/db');
const companyModel = require('../models/companyModel');
const rolePermissionModel = require('../models/rolePermissionModel');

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
  const canViewStaffActivity =
    !auth ||
    auth.role === 'Admin' ||
    (await rolePermissionModel.hasRolePermission(auth.role, 'staff.view'));

  const [company, [customerRows], existingTables] = await Promise.all([
    companyModel.findPrimaryCompany(),
    pool.query(
      `SELECT COUNT(*) AS totalCustomers
       FROM users
       WHERE role = 'Customer'`
    ),
    getExistingTableSet(),
  ]);

  const totalCustomers = Number(customerRows[0]?.totalCustomers || 0);

  let activeLoans = 0;
  let totalOutstanding = 0;
  let todaysCollection = 0;
  let upcomingCollections = [];

  const now = new Date();
  const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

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
           GROUP BY loan_id
         ) col_paid ON l.id = col_paid.loan_id
         WHERE l.status = 'Active'`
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
           WHERE status = 'Active'`
        );

        activeLoans = Number(fallbackLoanRows[0]?.activeLoans || 0);
        totalOutstanding = Number(fallbackLoanRows[0]?.totalOutstanding || 0);
      } else {
        throw error;
      }
    }

    try {
      const [upcomingRows] = await pool.query(
        `SELECT
           s.id,
           cu.full_name AS customer_name,
           l.loan_code AS loan_number,
           s.due_date,
           s.remaining_amount AS amount_due,
           CASE
             WHEN s.amount_paid > 0 THEN 'Partial'
             WHEN s.due_date = ? THEN 'Due Today'
             ELSE 'Upcoming'
           END AS status
         FROM loan_repayment_schedules s
         INNER JOIN loans l ON s.loan_id = l.id
         INNER JOIN customers c ON l.customer_id = c.id
         INNER JOIN users cu ON c.user_id = cu.id
         WHERE l.status = 'Active'
           AND s.remaining_amount > 0
           AND s.due_date >= ?
         ORDER BY s.due_date ASC, s.id ASC
         LIMIT 10`,
        [todayYmd, todayYmd]
      );

      upcomingCollections = upcomingRows.map((row) => ({
        id: row.id,
        customerName: row.customer_name,
        loanReference: row.loan_number,
        dueDate: row.due_date,
        amountDue: Number(row.amount_due || 0),
        status: row.status,
      }));
    } catch (error) {
      if (error?.code !== 'ER_NO_SUCH_TABLE') throw error;
    }
  }

  if (existingTables.has('collections')) {
    const [todayRows] = await pool.query(
      `SELECT COALESCE(SUM(amount_paid), 0) AS todaysCollection
       FROM collections
       WHERE payment_date = ?`,
      [todayYmd]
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
       WHERE role = 'Customer' OR id = ?
       ORDER BY COALESCE(last_login_at, created_at) DESC
       LIMIT 10`;

  const [activityRows] = canViewStaffActivity
    ? await pool.query(activitySql)
    : await pool.query(activitySql, [auth.userId]);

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
    upcomingCollections,
  };
}

module.exports = { getAdminDashboardSummary };