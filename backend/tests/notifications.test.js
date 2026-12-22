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
const notificationModel = require('../src/models/notificationModel');
const { getKolkataTodayYmd } = require('../src/utils/kolkataTime');
const { signSuperAdminAccessToken } = require('../src/utils/tokens');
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
let adminAUserId;
let managerAToken;
let managerAUserId;
let collector1Token;
let collector1UserId;
let collector2Token;
let customer1Token;
let customer1UserId;
let customer2Token;
let customer2UserId;
let adminBToken;
let superAdminToken;

let cashPmId;
let loan1Id;
let loan1Sched1Id; // Overdue (yesterday)
let loan1Sched2Id; // Due Today
let loan1Sched3Id; // Upcoming (+5 days)
let loan2Id; // Unassigned collector, due today
let cancelledLoanId; // Cancelled loan with due-today schedule (must not notify)
let companyBLoanId;

function shiftYmd(baseYmd, deltaDays) {
  const [y, m, d] = baseYmd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

async function loginAs(identifier, password = 'StrongPassword@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, `Login failed (${identifier}): ${body.message}`);
  return body;
}

async function seedCompanyAndUsers() {
  const setupRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'Alpha Finance Co',
        mobile: '9876543210',
        address: '10 Anna Salai, Chennai',
      },
      admin: {
        fullName: 'Alpha Admin',
        username: 'notif_admin_a',
        mobile: '9876543211',
        password: 'StrongPassword@123',
      },
    }),
  });
  assert.equal(setupRes.status, 201);

  const adminALogin = await loginAs('notif_admin_a');
  adminAToken = adminALogin.accessToken;
  adminAUserId = adminALogin.user.id;
  companyAId = adminALogin.user.companyId;

  const regBRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Beta Finance Co',
      fullName: 'Beta Admin',
      username: 'notif_admin_b',
      mobile: '9876543221',
      password: 'StrongPassword@123',
      confirmPassword: 'StrongPassword@123',
    }),
  });
  assert.equal(regBRes.status, 201);
  const adminBLogin = await loginAs('notif_admin_b');
  adminBToken = adminBLogin.accessToken;
  const adminBUserId = adminBLogin.user.id;
  companyBId = adminBLogin.user.companyId;

  const staffHash = await bcrypt.hash('StrongPassword@123', 10);
  const [mRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Alpha Manager', 'notif_mgr_a', '9876511001', ?, 'Manager', 'Active')`,
    [companyAId, staffHash]
  );
  managerAUserId = mRes.insertId;

  const [col1Res] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Collector One', 'notif_col_1', '9876511002', ?, 'Collector', 'Active')`,
    [companyAId, staffHash]
  );
  collector1UserId = col1Res.insertId;

  await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Collector Two', 'notif_col_2', '9876511003', ?, 'Collector', 'Active')`,
    [companyAId, staffHash]
  );

  const [cu1Res] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Arun Customer', '9876522001', '9876522001', ?, 'Customer', 'Active')`,
    [companyAId, staffHash]
  );
  customer1UserId = cu1Res.insertId;

  const [cu2Res] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Bala Customer', '9876522002', '9876522002', ?, 'Customer', 'Active')`,
    [companyAId, staffHash]
  );
  customer2UserId = cu2Res.insertId;

  const [cuBRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Beta Customer', '9876522099', '9876522099', ?, 'Customer', 'Active')`,
    [companyBId, staffHash]
  );
  const customerBUserId = cuBRes.insertId;

  managerAToken = (await loginAs('notif_mgr_a')).accessToken;
  collector1Token = (await loginAs('notif_col_1')).accessToken;
  collector2Token = (await loginAs('notif_col_2')).accessToken;
  customer1Token = (await loginAs('9876522001')).accessToken;
  customer2Token = (await loginAs('9876522002')).accessToken;

  const saHash = await bcrypt.hash('SuperStrong@123', 10);
  const [saIns] = await dbConn.query(
    `INSERT INTO super_admins (full_name, username, mobile_number, email, password_hash, status)
     VALUES ('Platform Owner', 'notif_sa', '9999900001', 'notif-sa@example.com', ?, 'Active')`,
    [saHash]
  );
  superAdminToken = signSuperAdminAccessToken({
    id: saIns.insertId,
    token_version: 0,
  });

  const [c1] = await dbConn.query(
    `INSERT INTO customers (user_id, company_id, customer_code, kyc_status, assigned_collector_id, created_by)
     VALUES (?, ?, 'CUST-A01', 'Verified', ?, ?)`,
    [customer1UserId, companyAId, collector1UserId, adminAUserId]
  );
  const [c2] = await dbConn.query(
    `INSERT INTO customers (user_id, company_id, customer_code, kyc_status, assigned_collector_id, created_by)
     VALUES (?, ?, 'CUST-A02', 'Verified', NULL, ?)`,
    [customer2UserId, companyAId, adminAUserId]
  );
  const [cB] = await dbConn.query(
    `INSERT INTO customers (user_id, company_id, customer_code, kyc_status, assigned_collector_id, created_by)
     VALUES (?, ?, 'CUST-B01', 'Verified', NULL, ?)`,
    [customerBUserId, companyBId, adminBUserId]
  );

  const [[ltA]] = await dbConn.query(
    `SELECT id FROM master_loan_types WHERE company_id = ? LIMIT 1`,
    [companyAId]
  );
  let loanTypeAId = ltA?.id;
  if (!loanTypeAId) {
    const [insLt] = await dbConn.query(
      `INSERT INTO master_loan_types (company_id, name, code, description, is_active)
       VALUES (?, 'Business Loan', 'BUSINESS_A', 'Notification test product', 1)`,
      [companyAId]
    );
    loanTypeAId = insLt.insertId;
  }

  let [[ltB]] = await dbConn.query(
    `SELECT id FROM master_loan_types WHERE company_id = ? LIMIT 1`,
    [companyBId]
  );
  let loanTypeBId = ltB?.id;
  if (!loanTypeBId) {
    const [insLtB] = await dbConn.query(
      `INSERT INTO master_loan_types (company_id, name, code, description, is_active)
       VALUES (?, 'Business Loan', 'BUSINESS_B', 'Company B test product', 1)`,
      [companyBId]
    );
    loanTypeBId = insLtB.insertId;
  }

  const [[flatA]] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE company_id = ? AND code = 'FLAT' LIMIT 1`,
    [companyAId]
  );
  const [[monthlyA]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE company_id = ? AND code = 'MONTHLY' LIMIT 1`,
    [companyAId]
  );
  const [[cashA]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE company_id = ? AND code = 'CASH' LIMIT 1`,
    [companyAId]
  );
  cashPmId = cashA.id;

  const [[flatB]] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE company_id = ? AND code = 'FLAT' LIMIT 1`,
    [companyBId]
  );
  const [[monthlyB]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE company_id = ? AND code = 'MONTHLY' LIMIT 1`,
    [companyBId]
  );

  const todayYmd = getKolkataTodayYmd();
  const yesterdayYmd = shiftYmd(todayYmd, -1);
  const futureYmd = shiftYmd(todayYmd, 5);

  // Loan 1 (Active, assigned to collector1, Customer 1)
  const [l1] = await dbConn.query(
    `INSERT INTO loans (
       loan_code, company_id, customer_id, loan_type_id, interest_type_id,
       repayment_frequency_id, assigned_collector_id, principal_amount,
       interest_calculation_type, interest_rate, interest_rate_period,
       repayment_frequency_code, loan_tenure, number_of_installments,
       loan_start_date, first_repayment_date, maturity_date,
       total_interest, total_payable, outstanding_amount,
       status, created_by
     ) VALUES (
       'LN-A001', ?, ?, ?, ?, ?, ?, 15000.00,
       'Flat', 0.0000, 'Monthly', 'MONTHLY', 3, 3,
       ?, ?, ?, 0.00, 15000.00, 15000.00, 'Active', ?
     )`,
    [
      companyAId,
      c1.insertId,
      loanTypeAId,
      flatA.id,
      monthlyA.id,
      collector1UserId,
      yesterdayYmd,
      yesterdayYmd,
      futureYmd,
      adminAUserId,
    ]
  );
  loan1Id = l1.insertId;

  const [s1] = await dbConn.query(
    `INSERT INTO loan_repayment_schedules (
       loan_id, installment_number, due_date, principal_due, interest_due,
       total_due, amount_paid, remaining_amount, status
     ) VALUES (?, 1, ?, 5000.00, 0.00, 5000.00, 0.00, 5000.00, 'Overdue')`,
    [loan1Id, yesterdayYmd]
  );
  loan1Sched1Id = s1.insertId;

  const [s2] = await dbConn.query(
    `INSERT INTO loan_repayment_schedules (
       loan_id, installment_number, due_date, principal_due, interest_due,
       total_due, amount_paid, remaining_amount, status
     ) VALUES (?, 2, ?, 5000.00, 0.00, 5000.00, 0.00, 5000.00, 'Due Today')`,
    [loan1Id, todayYmd]
  );
  loan1Sched2Id = s2.insertId;

  const [s3] = await dbConn.query(
    `INSERT INTO loan_repayment_schedules (
       loan_id, installment_number, due_date, principal_due, interest_due,
       total_due, amount_paid, remaining_amount, status
     ) VALUES (?, 3, ?, 5000.00, 0.00, 5000.00, 0.00, 5000.00, 'Upcoming')`,
    [loan1Id, futureYmd]
  );
  loan1Sched3Id = s3.insertId;

  // Loan 2 (Active, unassigned collector, Customer 2) + Paid schedule check
  const [l2] = await dbConn.query(
    `INSERT INTO loans (
       loan_code, company_id, customer_id, loan_type_id, interest_type_id,
       repayment_frequency_id, assigned_collector_id, principal_amount,
       interest_calculation_type, interest_rate, interest_rate_period,
       repayment_frequency_code, loan_tenure, number_of_installments,
       loan_start_date, first_repayment_date, maturity_date,
       total_interest, total_payable, outstanding_amount,
       status, created_by
     ) VALUES (
       'LN-A002', ?, ?, ?, ?, ?, NULL, 8000.00,
       'Flat', 0.0000, 'Monthly', 'MONTHLY', 2, 2,
       ?, ?, ?, 0.00, 8000.00, 4000.00, 'Active', ?
     )`,
    [
      companyAId,
      c2.insertId,
      loanTypeAId,
      flatA.id,
      monthlyA.id,
      yesterdayYmd,
      yesterdayYmd,
      todayYmd,
      adminAUserId,
    ]
  );
  loan2Id = l2.insertId;

  // Installment 1 already Paid -> must NOT generate
  await dbConn.query(
    `INSERT INTO loan_repayment_schedules (
       loan_id, installment_number, due_date, principal_due, interest_due,
       total_due, amount_paid, remaining_amount, status
     ) VALUES (?, 1, ?, 4000.00, 0.00, 4000.00, 4000.00, 0.00, 'Paid')`,
    [loan2Id, yesterdayYmd]
  );
  // Installment 2 Due Today
  await dbConn.query(
    `INSERT INTO loan_repayment_schedules (
       loan_id, installment_number, due_date, principal_due, interest_due,
       total_due, amount_paid, remaining_amount, status
     ) VALUES (?, 2, ?, 4000.00, 0.00, 4000.00, 0.00, 4000.00, 'Due Today')`,
    [loan2Id, todayYmd]
  );

  // Cancelled loan with due-today schedule -> must NOT generate
  const [lCan] = await dbConn.query(
    `INSERT INTO loans (
       loan_code, company_id, customer_id, loan_type_id, interest_type_id,
       repayment_frequency_id, assigned_collector_id, principal_amount,
       interest_calculation_type, interest_rate, interest_rate_period,
       repayment_frequency_code, loan_tenure, number_of_installments,
       loan_start_date, first_repayment_date, maturity_date,
       total_interest, total_payable, outstanding_amount,
       status, created_by
     ) VALUES (
       'LN-ACAN', ?, ?, ?, ?, ?, ?, 3000.00,
       'Flat', 0.0000, 'Monthly', 'MONTHLY', 1, 1,
       ?, ?, ?, 0.00, 3000.00, 0.00, 'Cancelled', ?
     )`,
    [
      companyAId,
      c1.insertId,
      loanTypeAId,
      flatA.id,
      monthlyA.id,
      collector1UserId,
      todayYmd,
      todayYmd,
      todayYmd,
      adminAUserId,
    ]
  );
  cancelledLoanId = lCan.insertId;
  await dbConn.query(
    `INSERT INTO loan_repayment_schedules (
       loan_id, installment_number, due_date, principal_due, interest_due,
       total_due, amount_paid, remaining_amount, status
     ) VALUES (?, 1, ?, 3000.00, 0.00, 3000.00, 0.00, 3000.00, 'Due Today')`,
    [cancelledLoanId, todayYmd]
  );

  // Company B Active loan -> must remain strictly isolated in Company B
  const [lB] = await dbConn.query(
    `INSERT INTO loans (
       loan_code, company_id, customer_id, loan_type_id, interest_type_id,
       repayment_frequency_id, assigned_collector_id, principal_amount,
       interest_calculation_type, interest_rate, interest_rate_period,
       repayment_frequency_code, loan_tenure, number_of_installments,
       loan_start_date, first_repayment_date, maturity_date,
       total_interest, total_payable, outstanding_amount,
       status, created_by
     ) VALUES (
       'LN-B001', ?, ?, ?, ?, ?, NULL, 7000.00,
       'Flat', 0.0000, 'Monthly', 'MONTHLY', 1, 1,
       ?, ?, ?, 0.00, 7000.00, 7000.00, 'Active', ?
     )`,
    [
      companyBId,
      cB.insertId,
      loanTypeBId,
      flatB.id,
      monthlyB.id,
      todayYmd,
      todayYmd,
      todayYmd,
      adminBUserId,
    ]
  );
  companyBLoanId = lB.insertId;
  await dbConn.query(
    `INSERT INTO loan_repayment_schedules (
       loan_id, installment_number, due_date, principal_due, interest_due,
       total_due, amount_paid, remaining_amount, status
     ) VALUES (?, 1, ?, 7000.00, 0.00, 7000.00, 0.00, 7000.00, 'Due Today')`,
    [companyBLoanId, todayYmd]
  );
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'notifications test suite setup');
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
  await dbConn.query('DELETE FROM master_document_types');
  await dbConn.query('DELETE FROM role_permissions');
  await dbConn.query('DELETE FROM roles WHERE is_system = 0');
  await seedRolesAndPermissions(dbConn);

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}/api`;
      resolve();
    });
  });

  await seedCompanyAndUsers();
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (dbConn) {
    await dbConn.end();
  }
  await closeDatabasePool();
});

test('1. Computes Asia/Kolkata calendar dates accurately across UTC midnight boundary', () => {
  assert.equal(
    getKolkataTodayYmd(new Date('2026-12-22T18:29:59.000Z')),
    '2026-12-22'
  );
  assert.equal(
    getKolkataTodayYmd(new Date('2026-12-22T18:30:00.000Z')),
    '2026-12-23'
  );
});

test('2. Enforces role distribution, tenant isolation, exclusion of Upcoming/Paid/Cancelled loans, and Super Admin rejection', async () => {
  // Concurrent notification fetches across Admin A must not create duplicate rows
  const concurrentResults = await Promise.all(
    Array.from({ length: 8 }, () =>
      fetch(`${baseUrl}/notifications`, {
        headers: { Authorization: `Bearer ${adminAToken}` },
      }).then((r) => r.json())
    )
  );
  for (const res of concurrentResults) {
    assert.equal(res.items.length, 3);
    assert.equal(res.summary.unreadCount, 3);
  }

  const adminBody = concurrentResults[0];
  assert.ok(adminBody.items.some((n) => n.loanCode === 'LN-A001' && n.notificationType === 'OVERDUE' && n.installmentNumber === 1));
  assert.ok(adminBody.items.some((n) => n.loanCode === 'LN-A001' && n.notificationType === 'DUE_TODAY' && n.installmentNumber === 2));
  assert.ok(adminBody.items.some((n) => n.loanCode === 'LN-A002' && n.notificationType === 'DUE_TODAY' && n.installmentNumber === 2));
  assert.equal(adminBody.items.some((n) => n.repaymentScheduleId === loan1Sched3Id), false);
  assert.equal(adminBody.items.some((n) => n.loanCode === 'LN-ACAN'), false);
  assert.equal(adminBody.items.some((n) => n.loanCode === 'LN-B001'), false);

  // Manager A sees company-wide reminders (3)
  const mgrBody = await (
    await fetch(`${baseUrl}/notifications`, {
      headers: { Authorization: `Bearer ${managerAToken}` },
    })
  ).json();
  assert.equal(mgrBody.items.length, 3);
  assert.equal(mgrBody.items.every((n) => n.recipientUserId === managerAUserId), true);

  // Collector 1 sees ONLY assigned loan LN-A001 (2), NOT unassigned LN-A002
  const col1Body = await (
    await fetch(`${baseUrl}/notifications`, {
      headers: { Authorization: `Bearer ${collector1Token}` },
    })
  ).json();
  assert.equal(col1Body.items.length, 2);
  assert.equal(col1Body.items.every((n) => n.loanCode === 'LN-A001'), true);

  // Collector 2 has no assigned loans -> 0
  const col2Body = await (
    await fetch(`${baseUrl}/notifications`, {
      headers: { Authorization: `Bearer ${collector2Token}` },
    })
  ).json();
  assert.equal(col2Body.items.length, 0);

  // Customer 1 sees ONLY own LN-A001 (2), Customer 2 sees ONLY own LN-A002 (1)
  const cust1Body = await (
    await fetch(`${baseUrl}/notifications`, {
      headers: { Authorization: `Bearer ${customer1Token}` },
    })
  ).json();
  assert.equal(cust1Body.items.length, 2);
  assert.equal(cust1Body.items.every((n) => n.loanCode === 'LN-A001'), true);

  const cust2Body = await (
    await fetch(`${baseUrl}/notifications`, {
      headers: { Authorization: `Bearer ${customer2Token}` },
    })
  ).json();
  assert.equal(cust2Body.items.length, 1);
  assert.equal(cust2Body.items[0].loanCode, 'LN-A002');

  // Company B Admin sees ONLY LN-B001 (1)
  const adminBBody = await (
    await fetch(`${baseUrl}/notifications`, {
      headers: { Authorization: `Bearer ${adminBToken}` },
    })
  ).json();
  assert.equal(adminBBody.items.length, 1);
  assert.equal(adminBBody.items[0].loanCode, 'LN-B001');

  // Super Admin rejected on tenant notification endpoints
  const saListRes = await fetch(`${baseUrl}/notifications`, {
    headers: { Authorization: `Bearer ${superAdminToken}` },
  });
  assert.equal(saListRes.status, 401);

  const saUnreadRes = await fetch(`${baseUrl}/notifications/unread-count`, {
    headers: { Authorization: `Bearer ${superAdminToken}` },
  });
  assert.equal(saUnreadRes.status, 401);
});

test('3. Enforces mark-read ownership, mark-all-read, pagination, and input validation', async () => {
  const adminList = await (
    await fetch(`${baseUrl}/notifications`, {
      headers: { Authorization: `Bearer ${adminAToken}` },
    })
  ).json();
  const targetNotifId = adminList.items[0].id;

  // Another user in same company & another company Admin cannot read Admin A's notification
  const crossUserRead = await fetch(`${baseUrl}/notifications/${targetNotifId}/read`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${collector1Token}` },
  });
  assert.equal(crossUserRead.status, 404);

  const crossTenantRead = await fetch(`${baseUrl}/notifications/${targetNotifId}/read`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminBToken}` },
  });
  assert.equal(crossTenantRead.status, 404);

  // Admin marks one notification as read
  const readOneRes = await fetch(`${baseUrl}/notifications/${targetNotifId}/read`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminAToken}` },
  });
  assert.equal(readOneRes.status, 200);
  const readOneBody = await readOneRes.json();
  assert.equal(readOneBody.notification.isRead, true);
  assert.ok(readOneBody.notification.readAt);
  assert.equal(readOneBody.summary.unreadCount, 2);

  // Mark all remaining notifications read for Admin A
  const readAllRes = await fetch(`${baseUrl}/notifications/read-all`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminAToken}` },
  });
  assert.equal(readAllRes.status, 200);
  const readAllBody = await readAllRes.json();
  assert.equal(readAllBody.summary.unreadCount, 0);

  // Collector 1 unread count unaffected by Admin A mark-all-read
  const colUnread = await (
    await fetch(`${baseUrl}/notifications/unread-count`, {
      headers: { Authorization: `Bearer ${collector1Token}` },
    })
  ).json();
  assert.equal(colUnread.unreadCount, 2);

  // Pagination check
  const page1 = await (
    await fetch(`${baseUrl}/notifications?page=1&limit=2`, {
      headers: { Authorization: `Bearer ${adminAToken}` },
    })
  ).json();
  assert.equal(page1.items.length, 2);
  assert.equal(page1.pagination.totalPages, 2);

  // Validation checks
  const badFilter = await fetch(`${baseUrl}/notifications?filter=invalid_filter`, {
    headers: { Authorization: `Bearer ${adminAToken}` },
  });
  assert.equal(badFilter.status, 400);

  const badId = await fetch(`${baseUrl}/notifications/abc/read`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminAToken}` },
  });
  assert.equal(badId.status, 400);
});

test('4. Synchronizes partial/full collections immediately, preserves resolved history, and generates fresh next-day overdue reminders', async () => {
  const todayYmd = getKolkataTodayYmd();

  // Partial payment of ₹2,000 on LN-A001 Installment #2 (Due Today, 5000 -> 3000)
  const partialRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      scheduleId: loan1Sched2Id,
      paymentAmount: '2000',
      paymentDate: todayYmd,
      paymentMethodId: cashPmId,
      idempotencyKey: 'notif-part-1',
    }),
  });
  assert.equal(partialRes.status, 201);

  const dueTodayAfterPartial = await (
    await fetch(`${baseUrl}/notifications?filter=due_today`, {
      headers: { Authorization: `Bearer ${collector1Token}` },
    })
  ).json();
  const sched2Notif = dueTodayAfterPartial.items.find(
    (n) => n.repaymentScheduleId === loan1Sched2Id
  );
  assert.ok(sched2Notif);
  assert.equal(sched2Notif.status, 'ACTIVE');
  assert.equal(sched2Notif.outstandingAmount, 3000);

  // Full settlement of ₹5,000 on LN-A001 Installment #1 (Overdue) -> active notifications resolved & history preserved
  const fullRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      scheduleId: loan1Sched1Id,
      paymentAmount: '5000',
      paymentDate: todayYmd,
      paymentMethodId: cashPmId,
      idempotencyKey: 'notif-full-1',
    }),
  });
  assert.equal(fullRes.status, 201);

  const colResolved = await (
    await fetch(`${baseUrl}/notifications?filter=resolved`, {
      headers: { Authorization: `Bearer ${collector1Token}` },
    })
  ).json();
  const resolvedSched1 = colResolved.items.find(
    (n) => n.repaymentScheduleId === loan1Sched1Id
  );
  assert.ok(resolvedSched1);
  assert.equal(resolvedSched1.status, 'RESOLVED');
  assert.equal(resolvedSched1.outstandingAmount, 0);
  assert.ok(resolvedSched1.resolvedAt);

  // Collector unread drops from 2 to 1 (Installment #2 partial Due Today still active unread)
  const colUnreadAfter = await (
    await fetch(`${baseUrl}/notifications/unread-count`, {
      headers: { Authorization: `Bearer ${collector1Token}` },
    })
  ).json();
  assert.equal(colUnreadAfter.unreadCount, 1);

  // Simulate next calendar day in Asia/Kolkata:
  // - Settled Installment #1 must NOT generate a new reminder
  // - Partially paid Installment #2 (due yesterday now!) MUST generate a new OVERDUE reminder for tomorrow
  const tomorrowYmd = shiftYmd(todayYmd, 1);
  await notificationModel.syncCompanyNotifications({
    companyId: companyAId,
    todayYmd: tomorrowYmd,
  });

  const [rowsTomorrow] = await dbConn.query(
    `SELECT notification_type, repayment_schedule_id, outstanding_amount, reminder_date
     FROM user_notifications
     WHERE company_id = ? AND recipient_user_id = ? AND reminder_date = ?`,
    [companyAId, collector1UserId, tomorrowYmd]
  );
  assert.equal(rowsTomorrow.length, 1);
  assert.equal(rowsTomorrow[0].repayment_schedule_id, loan1Sched2Id);
  assert.equal(rowsTomorrow[0].notification_type, 'OVERDUE');
  assert.equal(Number(rowsTomorrow[0].outstanding_amount), 3000);
});

test('5. Collector reassignment resolves stale reminders for previous Collector and routes new reminders to new Collector', async () => {
  // Get Collector 2 ID from DB
  const [[col2User]] = await dbConn.query(
    `SELECT id FROM users WHERE username = 'notif_col_2' AND company_id = ? LIMIT 1`,
    [companyAId]
  );

  // Reassign LN-A001 from Collector 1 to Collector 2
  const reassignRes = await fetch(
    `${baseUrl}/collections/loans/${loan1Id}/collector`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAToken}`,
      },
      body: JSON.stringify({
        collectorId: col2User.id,
        reason: 'Route handover test',
      }),
    }
  );
  assert.equal(reassignRes.status, 200);

  // Collector 1 unread count drops to 0 (active reminder resolved cleanly)
  const col1Unread = await (
    await fetch(`${baseUrl}/notifications/unread-count`, {
      headers: { Authorization: `Bearer ${collector1Token}` },
    })
  ).json();
  assert.equal(col1Unread.unreadCount, 0);

  // Collector 2 receives active reminder for LN-A001 Installment #2 (remaining ₹3,000)
  const col2List = await (
    await fetch(`${baseUrl}/notifications?filter=due_today`, {
      headers: { Authorization: `Bearer ${collector2Token}` },
    })
  ).json();
  assert.equal(col2List.items.length, 1);
  assert.equal(col2List.items[0].loanCode, 'LN-A001');
  assert.equal(col2List.items[0].outstandingAmount, 3000);
});
