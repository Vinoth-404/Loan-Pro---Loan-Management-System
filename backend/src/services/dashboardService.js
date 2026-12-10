const { pool } = require('../config/db');
const companyModel = require('../models/companyModel');

async function getAdminDashboardSummary() {
  const [company, [customerRows]] = await Promise.all([
    companyModel.findPrimaryCompany(),
    pool.query(
      `SELECT COUNT(*) AS totalCustomers
       FROM users
       WHERE role = 'Customer'`
    ),
  ]);

  const totalCustomers = Number(customerRows[0]?.totalCustomers || 0);

  let activeLoans = 0;
  let totalOutstanding = 0;
  let todaysCollection = 0;

  const now = new Date();
  const todayYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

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
      try {
        const [fallbackLoanRows] = await pool.query(
          `SELECT
             COUNT(DISTINCT id) AS activeLoans,
             COALESCE(SUM(outstanding_amount), 0) AS totalOutstanding
           FROM loans
           WHERE status = 'Active'`
        );
        activeLoans = Number(fallbackLoanRows[0]?.activeLoans || 0);
        totalOutstanding = Number(fallbackLoanRows[0]?.totalOutstanding || 0);
      } catch (innerError) {
        if (innerError?.code !== 'ER_NO_SUCH_TABLE') throw innerError;
      }
    } else {
      throw error;
    }
  }

  try {
    const [todayRows] = await pool.query(
      `SELECT COALESCE(SUM(amount_paid), 0) AS todaysCollection
       FROM collections
       WHERE payment_date = ?`,
      [todayYmd]
    );
    todaysCollection = Number(todayRows[0]?.todaysCollection || 0);
  } catch (error) {
    if (error?.code !== 'ER_NO_SUCH_TABLE') throw error;
  }

  // Real recent system activity from MySQL users table
  const [activityRows] = await pool.query(
    `SELECT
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
  );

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
