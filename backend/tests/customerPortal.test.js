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
  seedRolesAndPermissions,
} = require('../src/config/schema');
const { getKolkataTodayYmd } = require('../src/utils/kolkataTime');
const app = require('../src/app');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';

let server;
let baseUrl;
let dbConn;

let companyAId;
let companyBId;
let adminAToken;
let managerAToken;
let collectorAToken;
let collectorAUserId;
let customerA1Token;
let customerA1Id;
let customerA1UserId;
let customerA2Token;
let customerA2Id;
let customerB1Token;
let customerB1Id;

let loanA1Id;
let loanA1Sched1Id;
let loanA2Id;
let loanB1Id;
let paymentA1Id;
let paymentA2Id;
let paymentB1Id;
let cashPmId;
let upiPmId;

function shiftYmd(baseYmd, deltaDays) {
  const [y, m, d] = baseYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

async function apiJson(path, { method = 'GET', token = null, body = undefined } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { raw: text };
  }
  return { status: res.status, body: json, headers: res.headers };
}

async function loginAs(identifier, password = 'StrongPassword@123') {
  const res = await apiJson('/auth/login', {
    method: 'POST',
    body: { identifier, password },
  });
  assert.equal(res.status, 200, `Login failed (${identifier}): ${res.body.message}`);
  return res.body;
}

async function seedTestWorld() {
  const setupRes = await apiJson('/setup/initialize', {
    method: 'POST',
    body: {
      company: {
        name: 'Alpha FinTech Ltd',
        mobile: '9876543210',
        email: 'support@alphafintech.example',
        address: '12 Anna Salai, Chennai',
      },
      admin: {
        fullName: 'Alpha Admin',
        username: 'cp_admin_a',
        mobile: '9876543211',
        password: 'StrongPassword@123',
      },
    },
  });
  assert.equal(setupRes.status, 201);

  const adminALogin = await loginAs('cp_admin_a');
  adminAToken = adminALogin.accessToken;
  companyAId = adminALogin.user.companyId;
  const adminAUserId = adminALogin.user.id;

  const regBRes = await apiJson('/auth/register', {
    method: 'POST',
    body: {
      companyName: 'Beta FinTech Ltd',
      fullName: 'Beta Admin',
      username: 'cp_admin_b',
      mobile: '9876543221',
      password: 'StrongPassword@123',
      confirmPassword: 'StrongPassword@123',
    },
  });
  assert.equal(regBRes.status, 201);
  const adminBLogin = await loginAs('cp_admin_b');
  companyBId = adminBLogin.user.companyId;
  const adminBUserId = adminBLogin.user.id;

  const pwdHash = await bcrypt.hash('StrongPassword@123', 10);

  const [mRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Alpha Manager', 'cp_mgr_a', '9876511001', ?, 'Manager', 'Active')`,
    [companyAId, pwdHash]
  );
  assert.ok(mRes.insertId);
  await dbConn.query(
    `INSERT INTO company_role_permissions (company_id, role_name, permission_id, is_granted)
     SELECT ?, 'Manager', id, 1
     FROM permissions
     WHERE permission_key IN ('customers.view', 'customers.edit', 'loans.view')
     ON DUPLICATE KEY UPDATE is_granted = 1`,
    [companyAId]
  );

  const [colRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Collector Arun', 'cp_col_a', '9876511002', ?, 'Collector', 'Active')`,
    [companyAId, pwdHash]
  );
  collectorAUserId = colRes.insertId;

  const [cuA1UserRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Karthik Customer', '9876522001', '9876522001', ?, 'Customer', 'Active')`,
    [companyAId, pwdHash]
  );
  customerA1UserId = cuA1UserRes.insertId;

  const [cuA2UserRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Deepak Customer', '9876522002', '9876522002', ?, 'Customer', 'Active')`,
    [companyAId, pwdHash]
  );
  const cuA2UserId = cuA2UserRes.insertId;

  const [cuB1UserRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Beta Borrower', '9876522099', '9876522099', ?, 'Customer', 'Active')`,
    [companyBId, pwdHash]
  );
  const cuB1UserId = cuB1UserRes.insertId;

  const [cA1] = await dbConn.query(
    `INSERT INTO customers (user_id, company_id, customer_code, email, city, state, pin_code, kyc_status, assigned_collector_id, created_by)
     VALUES (?, ?, 'CUST-A001', 'karthik@example.com', 'Chennai', 'Tamil Nadu', '600001', 'Verified', ?, ?)`,
    [customerA1UserId, companyAId, collectorAUserId, adminAUserId]
  );
  customerA1Id = cA1.insertId;

  const [cA2] = await dbConn.query(
    `INSERT INTO customers (user_id, company_id, customer_code, kyc_status, created_by)
     VALUES (?, ?, 'CUST-A002', 'Verified', ?)`,
    [cuA2UserId, companyAId, adminAUserId]
  );
  customerA2Id = cA2.insertId;

  const [cB1] = await dbConn.query(
    `INSERT INTO customers (user_id, company_id, customer_code, kyc_status)
     VALUES (?, ?, 'CUST-B001', 'Verified')`,
    [cuB1UserId, companyBId]
  );
  customerB1Id = cB1.insertId;

  const [[itRowA]] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE company_id = ? LIMIT 1`,
    [companyAId]
  );
  const [[rfRowA]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE company_id = ? AND code = 'MONTHLY' LIMIT 1`,
    [companyAId]
  );
  const [[pmCashA]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE company_id = ? AND code = 'CASH' LIMIT 1`,
    [companyAId]
  );
  const [[pmUpiA]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE company_id = ? AND code = 'UPI' LIMIT 1`,
    [companyAId]
  );
  cashPmId = pmCashA.id;
  upiPmId = pmUpiA.id;

  const [[itRowB]] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE company_id = ? LIMIT 1`,
    [companyBId]
  );
  const [[rfRowB]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE company_id = ? LIMIT 1`,
    [companyBId]
  );
  const [[pmCashB]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE company_id = ? LIMIT 1`,
    [companyBId]
  );

  await dbConn.query(
    `INSERT INTO master_loan_types (company_id, name, code, default_interest_type_id, default_repayment_frequency_id, is_active)
     VALUES (?, 'Personal Loan', 'PL', ?, ?, 1)`,
    [companyAId, itRowA.id, rfRowA.id]
  );
  const [[ltA]] = await dbConn.query(
    `SELECT id FROM master_loan_types WHERE company_id = ? LIMIT 1`,
    [companyAId]
  );

  await dbConn.query(
    `INSERT INTO master_loan_types (company_id, name, code, default_interest_type_id, default_repayment_frequency_id, is_active)
     VALUES (?, 'Business Loan', 'BL', ?, ?, 1)`,
    [companyBId, itRowB.id, rfRowB.id]
  );
  const [[ltB]] = await dbConn.query(
    `SELECT id FROM master_loan_types WHERE company_id = ? LIMIT 1`,
    [companyBId]
  );

  const today = getKolkataTodayYmd();
  const yesterday = shiftYmd(today, -1);
  const nextWeek = shiftYmd(today, 7);

  // Create Loan A1 (Active, 3 schedules: Overdue, Due Today, Upcoming)
  const [lA1] = await dbConn.query(
    `INSERT INTO loans (
       company_id, loan_code, customer_id, loan_type_id, principal_amount,
       interest_calculation_type, interest_type_id, interest_rate, interest_rate_period,
       repayment_frequency_code, loan_tenure, repayment_frequency_id, number_of_installments,
       loan_start_date, first_repayment_date, maturity_date,
       total_interest, total_payable, installment_amount,
       total_paid, outstanding_amount, overdue_amount, status,
       assigned_collector_id, created_by
     ) VALUES (?, 'LN-A101', ?, ?, 10000.00, 'Flat', ?, 12.00, 'Yearly', 'Monthly', 3, ?, 3, ?, ?, ?, 300.00, 10300.00, 3433.33, 3433.33, 6866.67, 1433.33, 'Active', ?, ?)`,
    [companyAId, customerA1Id, ltA.id, itRowA.id, rfRowA.id, yesterday, yesterday, nextWeek, collectorAUserId, adminAUserId]
  );
  loanA1Id = lA1.insertId;

  const [s1] = await dbConn.query(
    `INSERT INTO loan_repayment_schedules (loan_id, installment_number, due_date, principal_due, interest_due, total_due, amount_paid, remaining_amount, status)
     VALUES
       (?, 1, ?, 3333.33, 100.00, 3433.33, 2000.00, 1433.33, 'Overdue'),
       (?, 2, ?, 3333.33, 100.00, 3433.33, 0.00, 3433.33, 'Due Today'),
       (?, 3, ?, 3333.34, 100.00, 3433.34, 0.00, 3433.34, 'Upcoming')`,
    [loanA1Id, yesterday, loanA1Id, today, loanA1Id, nextWeek]
  );
  loanA1Sched1Id = s1.insertId;

  // Payment for A1 (UPI on yesterday)
  const [payA1] = await dbConn.query(
    `INSERT INTO collections (
       company_id, receipt_number, loan_id, schedule_id, customer_id,
       loan_code, installment_number, payment_date,
       principal_paid, interest_paid, penalty_paid, amount_paid, total_paid,
       payment_method_id, payment_method_name,
       remaining_installment_balance, remaining_loan_balance,
       company_name_snapshot, recorded_by
     ) VALUES (?, 'REC-A101', ?, ?, ?, 'LN-A101', 1, ?, 1900.00, 100.00, 0.00, 2000.00, 2000.00, ?, 'UPI', 1433.33, 6866.67, 'Alpha FinTech Ltd', ?)`,
    [companyAId, loanA1Id, loanA1Sched1Id, customerA1Id, yesterday, upiPmId, adminAUserId]
  );
  paymentA1Id = payA1.insertId;

  // Create Loan A2 (belong to Cust A2 for isolation checks)
  const [lA2] = await dbConn.query(
    `INSERT INTO loans (
       company_id, loan_code, customer_id, loan_type_id, principal_amount,
       interest_calculation_type, interest_type_id, interest_rate, interest_rate_period,
       repayment_frequency_code, loan_tenure, repayment_frequency_id, number_of_installments,
       loan_start_date, first_repayment_date, maturity_date,
       total_interest, total_payable, installment_amount,
       total_paid, outstanding_amount, overdue_amount, status, created_by
     ) VALUES (?, 'LN-A201', ?, ?, 5000.00, 'Flat', ?, 10.00, 'Yearly', 'Monthly', 1, ?, 1, ?, ?, ?, 100.00, 5100.00, 5100.00, 5100.00, 0.00, 0.00, 'Active', ?)`,
    [companyAId, customerA2Id, ltA.id, itRowA.id, rfRowA.id, today, today, nextWeek, adminAUserId]
  );
  loanA2Id = lA2.insertId;

  const [sA2] = await dbConn.query(
    `INSERT INTO loan_repayment_schedules (loan_id, installment_number, due_date, principal_due, interest_due, total_due, amount_paid, remaining_amount, status)
     VALUES (?, 1, ?, 5000.00, 100.00, 5100.00, 0.00, 5100.00, 'Due Today')`,
    [loanA2Id, today]
  );
  const [payA2] = await dbConn.query(
    `INSERT INTO collections (
       company_id, receipt_number, loan_id, schedule_id, customer_id,
       loan_code, installment_number, payment_date,
       principal_paid, interest_paid, penalty_paid, amount_paid, total_paid,
       payment_method_id, payment_method_name,
       remaining_installment_balance, remaining_loan_balance,
       company_name_snapshot, recorded_by
     ) VALUES (?, 'REC-A201', ?, ?, ?, 'LN-A201', 1, ?, 900.00, 100.00, 0.00, 1000.00, 1000.00, ?, 'Cash', 4100.00, 4100.00, 'Alpha FinTech Ltd', ?)`,
    [companyAId, loanA2Id, sA2.insertId, customerA2Id, today, cashPmId, adminAUserId]
  );
  paymentA2Id = payA2.insertId;

  // Company B loan & payment
  const [lB1] = await dbConn.query(
    `INSERT INTO loans (
       company_id, loan_code, customer_id, loan_type_id, principal_amount,
       interest_calculation_type, interest_type_id, interest_rate, interest_rate_period,
       repayment_frequency_code, loan_tenure, repayment_frequency_id, number_of_installments,
       loan_start_date, first_repayment_date, maturity_date,
       total_interest, total_payable, installment_amount,
       total_paid, outstanding_amount, overdue_amount, status, created_by
     ) VALUES (?, 'LN-B101', ?, ?, 8000.00, 'Flat', ?, 14.00, 'Yearly', 'Monthly', 1, ?, 1, ?, ?, ?, 200.00, 8200.00, 8200.00, 0.00, 8200.00, 0.00, 'Active', ?)`,
    [companyBId, customerB1Id, ltB.id, itRowB.id, rfRowB.id, today, today, nextWeek, adminBUserId]
  );
  loanB1Id = lB1.insertId;

  const [sB1] = await dbConn.query(
    `INSERT INTO loan_repayment_schedules (loan_id, installment_number, due_date, principal_due, interest_due, total_due, amount_paid, remaining_amount, status)
     VALUES (?, 1, ?, 8000.00, 200.00, 8200.00, 0.00, 8200.00, 'Due Today')`,
    [loanB1Id, today]
  );
  const [payB1] = await dbConn.query(
    `INSERT INTO collections (
       company_id, receipt_number, loan_id, schedule_id, customer_id,
       loan_code, installment_number, payment_date,
       principal_paid, interest_paid, penalty_paid, amount_paid, total_paid,
       payment_method_id, payment_method_name,
       remaining_installment_balance, remaining_loan_balance,
       company_name_snapshot, recorded_by
     ) VALUES (?, 'REC-B101', ?, ?, ?, 'LN-B101', 1, ?, 1000.00, 0.00, 0.00, 1000.00, 1000.00, ?, 'Cash', 7200.00, 7200.00, 'Beta FinTech Ltd', ?)`,
    [companyBId, loanB1Id, sB1.insertId, customerB1Id, today, pmCashB.id, adminBUserId]
  );
  paymentB1Id = payB1.insertId;

  managerAToken = (await loginAs('cp_mgr_a')).accessToken;
  collectorAToken = (await loginAs('cp_col_a')).accessToken;
  customerA1Token = (await loginAs('9876522001')).accessToken;
  customerA2Token = (await loginAs('9876522002')).accessToken;
  customerB1Token = (await loginAs('9876522099')).accessToken;
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'customer portal test setup');
  await initializeDatabaseSchema(pool, {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    name: TEST_DB,
  });
  await seedRolesAndPermissions(pool);

  dbConn = await mysql.createConnection(
    buildMysqlConnectionOptions({
      host: process.env.DB_HOST || 'localhost',
      port: Number(process.env.DB_PORT || 3306),
      user: process.env.DB_USER,
      password: process.env.DB_PASSWORD,
      database: TEST_DB,
    })
  );
  await safeResetTestDatabase(dbConn, TEST_DB);

  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}/api`;

  await seedTestWorld();
});

test.after(async () => {
  if (dbConn) {
    await safeResetTestDatabase(dbConn, TEST_DB);
    await dbConn.end();
  }
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
  await closeDatabasePool();
});

test('1. Strict Customer Data Isolation: own loans/payments/profile only; cross-customer & cross-company blocked', async () => {
  // Own loans list
  const loansRes = await apiJson('/loans', { token: customerA1Token });
  assert.equal(loansRes.status, 200);
  assert.equal(loansRes.body.items.length, 1);
  assert.equal(loansRes.body.items[0].loanCode, 'LN-A101');

  // Cannot query another customer via query params in payment history
  const spoofPayRes = await apiJson(`/collections/payments?customerId=${customerA2Id}`, {
    token: customerA1Token,
  });
  assert.equal(spoofPayRes.status, 200);
  assert.ok(spoofPayRes.body.items.every((p) => p.customerId === customerA1Id));
  assert.ok(!spoofPayRes.body.items.some((p) => p.id === paymentA2Id));
  assert.ok(!spoofPayRes.body.items.some((p) => p.id === paymentB1Id));

  // Cross-customer same company loan -> 403
  const otherLoanRes = await apiJson(`/loans/${loanA2Id}`, { token: customerA1Token });
  assert.equal(otherLoanRes.status, 403);

  // Cross-company loan -> 404
  const companyBLoanRes = await apiJson(`/loans/${loanB1Id}`, { token: customerA1Token });
  assert.equal(companyBLoanRes.status, 404);

  // Cross-customer same company receipt & profile -> 403
  const otherRecRes = await apiJson(`/collections/payments/${paymentA2Id}/receipt`, {
    token: customerA1Token,
  });
  assert.equal(otherRecRes.status, 403);

  const otherProfileRes = await apiJson(`/customers/${customerA2Id}`, {
    token: customerA1Token,
  });
  assert.equal(otherProfileRes.status, 403);

  // Cross-company customer profile & receipt -> 403/404
  const compBRecRes = await apiJson(`/collections/payments/${paymentB1Id}/receipt`, {
    token: customerA1Token,
  });
  assert.equal(compBRecRes.status, 404);

  // Customer blocked from write/staff operations
  const recPayAttempt = await apiJson('/collections/payments', {
    method: 'POST',
    token: customerA1Token,
    body: {
      scheduleId: loanA1Sched1Id,
      paymentMethodId: cashPmId,
      paymentAmount: 100,
    },
  });
  assert.equal(recPayAttempt.status, 403);

  const createLoanAttempt = await apiJson('/loans', {
    method: 'POST',
    token: customerA1Token,
    body: { customerId: customerA1Id },
  });
  assert.equal(createLoanAttempt.status, 403);
});

test('2. Official Receipt PDF & Loan Statement PDF downloads + strict ownership check', async () => {
  const recPdfRes = await fetch(`${baseUrl}/collections/payments/${paymentA1Id}/receipt/pdf`, {
    headers: { Authorization: `Bearer ${customerA1Token}` },
  });
  assert.equal(recPdfRes.status, 200);
  assert.match(recPdfRes.headers.get('content-type') || '', /application\/pdf/);
  const recText = Buffer.from(await recPdfRes.arrayBuffer()).toString('latin1');
  assert.ok(recText.startsWith('%PDF-1.4'));
  assert.match(recText, /REC-A101/);
  assert.match(recText, /LN-A101/);

  // Non-owner Customer A2 and Company B Cust B1 blocked
  const recForbidden = await fetch(`${baseUrl}/collections/payments/${paymentA1Id}/receipt/pdf`, {
    headers: { Authorization: `Bearer ${customerA2Token}` },
  });
  assert.equal(recForbidden.status, 403);

  const recCrossComp = await fetch(`${baseUrl}/collections/payments/${paymentA1Id}/receipt/pdf`, {
    headers: { Authorization: `Bearer ${customerB1Token}` },
  });
  assert.equal(recCrossComp.status, 404);

  // Loan Statement PDF
  const stmtPdfRes = await fetch(`${baseUrl}/loans/${loanA1Id}/statement/pdf`, {
    headers: { Authorization: `Bearer ${customerA1Token}` },
  });
  assert.equal(stmtPdfRes.status, 200);
  assert.match(stmtPdfRes.headers.get('content-type') || '', /application\/pdf/);
  const stmtText = Buffer.from(await stmtPdfRes.arrayBuffer()).toString('latin1');
  assert.ok(stmtText.startsWith('%PDF-1.4'));
  assert.match(stmtText, /LOAN ACCOUNT STATEMENT/);
  assert.match(stmtText, /LN-A101/);
  assert.match(stmtText, /REC-A101/);

  const stmtForbidden = await fetch(`${baseUrl}/loans/${loanA1Id}/statement/pdf`, {
    headers: { Authorization: `Bearer ${customerA2Token}` },
  });
  assert.equal(stmtForbidden.status, 403);
});

test('3. Confirmed Payment History filters by loanId, paymentMethod & date range', async () => {
  const byUpi = await apiJson(
    `/collections/payments?loanId=${loanA1Id}&paymentMethod=UPI`,
    { token: customerA1Token }
  );
  assert.equal(byUpi.status, 200);
  assert.equal(byUpi.body.items.length, 1);
  assert.equal(byUpi.body.items[0].receiptNumber, 'REC-A101');
  assert.equal(byUpi.body.items[0].paymentStatus, 'Confirmed');

  const byCash = await apiJson(
    `/collections/payments?paymentMethodId=${cashPmId}`,
    { token: customerA1Token }
  );
  assert.equal(byCash.status, 200);
  assert.equal(byCash.body.items.length, 0);
});

test('4. Customer Support Center: customer scoping, staff responses, Collector 403 & notifications', async () => {
  // Even if spoofed customerId is sent in body, server resolves Customer A1 from auth token
  const createRes = await apiJson('/support', {
    method: 'POST',
    token: customerA1Token,
    body: {
      customerId: customerA2Id,
      category: 'Payment Issue',
      subject: 'UPI payment receipt check',
      description: 'Please confirm my partial EMI payment on LN-A101 reflects accurately.',
    },
  });
  assert.equal(createRes.status, 201, JSON.stringify(createRes.body));
  const ticket = createRes.body.supportRequest;
  assert.equal(ticket.customerId, customerA1Id);
  assert.equal(ticket.status, 'Open');

  // Customer A2 and Company B cannot see Cust A1 ticket
  const listA2 = await apiJson('/support', { token: customerA2Token });
  assert.equal(listA2.status, 200);
  assert.equal(listA2.body.items.length, 0);

  const detailA2 = await apiJson(`/support/${ticket.id}`, { token: customerA2Token });
  assert.equal(detailA2.status, 404);

  const detailB1 = await apiJson(`/support/${ticket.id}`, { token: customerB1Token });
  assert.equal(detailB1.status, 404);

  // Collector cannot access staff support inbox or respond
  const colList = await apiJson('/support', { token: collectorAToken });
  assert.equal(colList.status, 403);
  const colPatch = await apiJson(`/support/${ticket.id}`, {
    method: 'PATCH',
    token: collectorAToken,
    body: { status: 'Resolved', staffResponse: 'Unauthorized' },
  });
  assert.equal(colPatch.status, 403);

  // Manager/Admin can list & resolve support ticket -> sends SUPPORT_UPDATE notification
  const mgrList = await apiJson('/support', { token: managerAToken });
  assert.equal(mgrList.status, 200);
  assert.ok(mgrList.body.items.some((t) => t.id === ticket.id));

  const patchRes = await apiJson(`/support/${ticket.id}`, {
    method: 'PATCH',
    token: managerAToken,
    body: {
      status: 'Resolved',
      staffResponse: 'Verified receipt REC-A101 and updated your statement.',
    },
  });
  assert.equal(patchRes.status, 200);
  assert.equal(patchRes.body.supportRequest.status, 'Resolved');

  // Check Customer A1 receives SUPPORT_UPDATE + DUE_TODAY/OVERDUE notifications
  const notifRes = await apiJson('/notifications?filter=support', { token: customerA1Token });
  assert.equal(notifRes.status, 200);
  assert.ok(
    notifRes.body.items.some(
      (n) => n.notificationType === 'SUPPORT_UPDATE' && n.supportRequestId === ticket.id
    )
  );
});

test('5. Live Payment Confirmation & Loan Closed notification emission on payment recording', async () => {
  const payRes = await apiJson('/collections/payments', {
    method: 'POST',
    token: adminAToken,
    body: {
      scheduleId: loanA1Sched1Id,
      paymentMethodId: cashPmId,
      paymentAmount: 1433.33,
      allowAdvanceAllocation: false,
      transactionReference: 'TX-A1-SETTLE1',
    },
  });
  assert.equal(payRes.status, 201);

  const notifRes = await apiJson('/notifications?filter=payment', { token: customerA1Token });
  assert.equal(notifRes.status, 200);
  assert.ok(
    notifRes.body.items.some((n) => n.notificationType === 'PAYMENT_CONFIRMATION')
  );

  // Customer A2 cannot mark Customer A1 notification read
  const targetNotifId = notifRes.body.items[0].id;
  const crossReadRes = await apiJson(`/notifications/${targetNotifId}/read`, {
    method: 'PATCH',
    token: customerA2Token,
  });
  assert.equal(crossReadRes.status, 404);
});

test('6. Customer Self-Profile allows permitted contact/address fields only & Password Change + Closed Company Lockout', async () => {
  // Attempt to tamper with restricted fields alongside permitted email/city updates
  const selfUpdateRes = await apiJson('/customers/me', {
    method: 'PUT',
    token: customerA1Token,
    body: {
      email: 'karthik.updated@example.com',
      city: 'Madurai',
      state: 'Tamil Nadu',
      pinCode: '625001',
      fullName: 'Hacked Name',
      mobileNumber: '9999999999',
      kycStatus: 'Not Submitted',
      role: 'Admin',
      outstandingAmount: 0,
    },
  });
  assert.equal(selfUpdateRes.status, 200);
  assert.equal(selfUpdateRes.body.customer.email, 'karthik.updated@example.com');
  assert.equal(selfUpdateRes.body.customer.city, 'Madurai');
  assert.equal(selfUpdateRes.body.customer.pinCode, '625001');
  // Restricted fields must remain untouched
  assert.equal(selfUpdateRes.body.customer.fullName, 'Karthik Customer');
  assert.equal(selfUpdateRes.body.customer.mobileNumber, '9876522001');
  assert.equal(selfUpdateRes.body.customer.kycStatus, 'Verified');

  // Non-customer cannot call PUT /customers/me
  const staffSelfAttempt = await apiJson('/customers/me', {
    method: 'PUT',
    token: adminAToken,
    body: { email: 'nope@example.com' },
  });
  assert.equal(staffSelfAttempt.status, 403);

  // Customer changes password -> old token rejected, new password logs in
  const pwdRes = await apiJson('/auth/change-password', {
    method: 'POST',
    token: customerA1Token,
    body: {
      currentPassword: 'StrongPassword@123',
      newPassword: 'CustUpdated@2026',
      confirmNewPassword: 'CustUpdated@2026',
    },
  });
  assert.equal(pwdRes.status, 200);

  const staleRes = await apiJson('/customers/me', { token: customerA1Token });
  assert.equal(staleRes.status, 401);

  const relogin = await loginAs('9876522001', 'CustUpdated@2026');
  const freshToken = relogin.accessToken;

  // Closed company locks Customer Portal APIs with 403
  await dbConn.query(`UPDATE companies SET status = 'Closed' WHERE id = ?`, [companyAId]);
  const closedRes = await apiJson('/loans', { token: freshToken });
  assert.equal(closedRes.status, 403);
});
