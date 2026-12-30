const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');

require('dotenv').config();
process.env.DB_NAME = 'loan_pro_test';

const {
  buildMysqlConnectionOptions,
  pool,
  closeDatabasePool,
} = require('../src/config/db');
const {
  initializeDatabaseSchema,
  seedEssentialMasterData,
  seedRolesAndPermissions,
} = require('../src/config/schema');
const app = require('../src/app');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';

let server;
let baseUrl;
let dbConn;

let adminToken;
let reviewerAdminToken;
let managerToken;
let collectorToken;
let customerToken;

let customerId;
let loanTypeId;
let flatInterestId;
let monthlyFreqId;
let cashMethodId;

function getTodayYmd() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

async function loginAs(identifier, password = 'Strong@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, `Login failed: ${body.message}`);
  return body.accessToken;
}

async function fetchDashboard() {
  const res = await fetch(`${baseUrl}/dashboard/overview?_ts=${Date.now()}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control') || '', /no-store/);
  assert.equal(res.headers.get('pragma'), 'no-cache');
  return res.json();
}

async function createLoanInStatus(targetStatus, { creatorToken = adminToken, principal = '10000' } = {}) {
  const createRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${creatorToken}`,
    },
    body: JSON.stringify({
      customerId,
      loanTypeId,
      principalAmount: principal,
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      interestRate: '12',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 2,
      numberOfInstallments: 2,
      loanStartDate: '2026-08-01',
      firstRepaymentDate: '2026-09-01',
      preferredDisbursementMethodId: cashMethodId,
      submitForApproval: targetStatus !== 'Draft',
    }),
  });
  assert.equal(createRes.status, 201);
  let detail = await createRes.json();
  const loanId = detail.loan.id;

  if (targetStatus === 'Draft' || targetStatus === 'Pending Approval') {
    return detail;
  }

  if (targetStatus === 'Rejected') {
    const rejRes = await fetch(`${baseUrl}/loans/${loanId}/reject`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${reviewerAdminToken}`,
      },
      body: JSON.stringify({ rejectionReason: 'Rejected for test verification' }),
    });
    assert.equal(rejRes.status, 200);
    return rejRes.json();
  }

  const appRes = await fetch(`${baseUrl}/loans/${loanId}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${reviewerAdminToken}`,
    },
    body: JSON.stringify({}),
  });
  assert.equal(appRes.status, 200);
  detail = await appRes.json();
  if (targetStatus === 'Approved') return detail;

  if (targetStatus === 'Cancelled') {
    const canRes = await fetch(`${baseUrl}/loans/${loanId}/cancel`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ cancellationReason: 'Cancelled for test verification' }),
    });
    assert.equal(canRes.status, 200);
    return canRes.json();
  }

  const pendRes = await fetch(`${baseUrl}/loans/${loanId}/disbursement-pending`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(pendRes.status, 200);
  detail = await pendRes.json();
  if (targetStatus === 'Disbursement Pending') return detail;

  const disbRes = await fetch(`${baseUrl}/loans/${loanId}/disburse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      paymentMethodId: cashMethodId,
      disbursementDate: '2026-08-01',
    }),
  });
  assert.equal(disbRes.status, 200);
  detail = await disbRes.json();
  if (targetStatus === 'Disbursed') return detail;

  const actRes = await fetch(`${baseUrl}/loans/${loanId}/activate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(actRes.status, 200);
  return actRes.json();
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'dashboard test suite setup');
  const schemaRes = await initializeDatabaseSchema(pool, {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    name: TEST_DB,
    connectTimeout: 10000,
  });
  assert.equal(schemaRes.initialized, true);

  dbConn = await mysql.createConnection(
    buildMysqlConnectionOptions({ database: TEST_DB })
  );
  await safeResetTestDatabase(dbConn, TEST_DB);
  await dbConn.query('DELETE FROM master_loan_types');
  await seedEssentialMasterData(pool);
  await seedRolesAndPermissions(pool);

  const hash = await bcrypt.hash('Strong@123', 10);
  const [uAdmin] = await dbConn.query(
    `INSERT INTO users (staff_code, full_name, username, mobile_number, email, password_hash, role, status)
     VALUES ('STF-92001', 'Dash Admin', 'dash_admin', '9876590001', 'dashadmin@test.local', ?, 'Admin', 'Active')`,
    [hash]
  );
  const adminUserId = uAdmin.insertId;

  await dbConn.query(
    `INSERT INTO users (staff_code, full_name, username, mobile_number, email, password_hash, role, status)
     VALUES
       ('STF-92002', 'Dash Manager', 'dash_mgr', '9876590002', 'dashmgr@test.local', ?, 'Manager', 'Active'),
       ('STF-92003', 'Dash Collector', 'dash_col', '9876590003', 'dashcol@test.local', ?, 'Collector', 'Active')`,
    [hash, hash]
  );

  const [uCust] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, email, password_hash, role, status)
     VALUES ('Suresh Kumar', 'dash_cust', '9876590004', 'dashcust@test.local', ?, 'Customer', 'Active')`,
    [hash]
  );
  const [cRes] = await dbConn.query(
    `INSERT INTO customers (user_id, customer_code, kyc_status, created_by, updated_by)
     VALUES (?, 'CUS-92001', 'Verified', ?, ?)`,
    [uCust.insertId, adminUserId, adminUserId]
  );
  customerId = cRes.insertId;

  await dbConn.query(
    `INSERT IGNORE INTO master_loan_types (name, code, is_active) VALUES ('Personal Loan', 'PERSONAL_DASH', 1)`
  );
  const [[lt]] = await dbConn.query(
    `SELECT id FROM master_loan_types WHERE is_active = 1 LIMIT 1`
  );
  loanTypeId = lt.id;

  const [[it]] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE code = 'FLAT' LIMIT 1`
  );
  flatInterestId = it.id;

  const [[rf]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE code = 'MONTHLY' LIMIT 1`
  );
  monthlyFreqId = rf.id;

  const [[pm]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE code = 'CASH' LIMIT 1`
  );
  cashMethodId = pm.id;
await dbConn.query(
  `INSERT INTO users (
    staff_code, full_name, username, mobile_number,
    email, password_hash, role, status
  ) VALUES (
    'STF-92004', 'Dash Reviewer', 'dash_admin_2',
    '9876590005', 'dashadmin2@test.local', ?, 'Admin', 'Active'
  )`,
  [hash]
);
  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  adminToken = await loginAs('dash_admin');
  reviewerAdminToken = await loginAs('dash_admin_2');
  managerToken = await loginAs('dash_mgr');
  collectorToken = await loginAs('dash_col');
  customerToken = await loginAs('dash_cust');
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (dbConn) await dbConn.end();
  await closeDatabasePool();
});

test('1. Dashboard overview removes Upcoming Collections, preserves KPIs/RBAC, and sets no-cache headers', async () => {
  const dash = await fetchDashboard();
  assert.equal(dash.upcomingCollections, undefined);
  assert.equal(dash.summary.totalCustomers, 1);
  assert.equal(dash.summary.activeLoans, 0);
  assert.equal(dash.summary.totalOutstanding, 0);
  assert.equal(dash.summary.todaysCollection, 0);
  assert.ok(Array.isArray(dash.recentActivity));
  assert.ok(dash.recentActivity.length >= 1);

  // Manager with default dashboard.view permission can read dashboard overview
  const mgrOk = await fetch(`${baseUrl}/dashboard/overview`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrOk.status, 200);

  // Revoking dashboard.view blocks Manager immediately, while Collector & Customer are always denied
  await fetch(`${baseUrl}/master-data/roles/Manager/permissions`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ grantedKeys: ['customers.view'] }),
  });

  for (const token of [managerToken, collectorToken, customerToken]) {
    const denied = await fetch(`${baseUrl}/dashboard/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(denied.status, 403);
  }

  await fetch(`${baseUrl}/master-data/roles/Manager/permissions/restore`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
});

test('2. Dashboard Active Loans count excludes Draft/Pending/Rejected/Cancelled and tracks Active lifecycle transitions cleanly', async () => {
  // Non-active statuses must NOT be counted as Active
  await createLoanInStatus('Draft');
  await createLoanInStatus('Pending Approval');
  await createLoanInStatus('Approved');
  await createLoanInStatus('Disbursement Pending');
  await createLoanInStatus('Disbursed');
  await createLoanInStatus('Rejected');
  await createLoanInStatus('Cancelled');

  let dash = await fetchDashboard();
  assert.equal(dash.summary.activeLoans, 0);
  assert.equal(dash.summary.totalOutstanding, 0);

  // Move one loan into Active -> count must become 1 (not duplicated despite 2 schedule installments)
  const activeLoan1 = await createLoanInStatus('Active', { principal: '10000' });
  assert.equal(activeLoan1.loan.status, 'Active');

  dash = await fetchDashboard();
  assert.equal(dash.summary.activeLoans, 1);
  assert.equal(dash.summary.totalOutstanding, 10200);

  // Activate a second loan -> count becomes 2
  const activeLoan2 = await createLoanInStatus('Active', { principal: '20000' });
  dash = await fetchDashboard();
  assert.equal(dash.summary.activeLoans, 2);
  assert.equal(dash.summary.totalOutstanding, 30600);

  // Pay off Active loan 2 completely -> status becomes Closed -> Active Loans count drops back to 1
  const today = getTodayYmd();
  for (const row of activeLoan2.schedule) {
    const payRes = await fetch(`${baseUrl}/collections/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        scheduleId: row.id,
        paymentAmount: String(row.remainingAmount),
        paymentDate: today,
        paymentMethodId: cashMethodId,
      }),
    });
    assert.equal(payRes.status, 201);
  }

  dash = await fetchDashboard();
  assert.equal(dash.summary.activeLoans, 1);
  assert.equal(dash.summary.totalOutstanding, 10200);
  assert.equal(dash.summary.todaysCollection, 20400);
});
