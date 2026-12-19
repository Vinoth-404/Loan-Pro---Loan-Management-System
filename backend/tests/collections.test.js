const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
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
const collectionService = require('../src/services/collectionService');
const app = require('../src/app');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';
const KYC_STORAGE_ROOT = path.resolve(__dirname, '../storage/kyc');

const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function getOffsetYmd(dayDelta = 0) {
  const dt = new Date();
  dt.setDate(dt.getDate() + dayDelta);
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

let server;
let baseUrl;
let dbConn;

let adminToken;
let managerToken;
let collectorAToken;
let collectorBToken;
let customerToken;
let adminUserId;
let collectorAId;
let collectorBId;

let docTypeId;
let loanTypeId;
let flatInterestId;
let dailyFreqId;
let weeklyFreqId;
let monthlyFreqId;
let cashMethodId;
let upiMethodId;

const cleanupCustomerIds = [];

async function loginAs(identifier, password = 'Strong@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, `Login failed: ${body.message}`);
  return { token: body.accessToken, user: body.user };
}

async function createVerifiedCustomerAndActiveLoan({
  name,
  mobile,
  username,
  collectorId = null,
  principalAmount = '12000',
  interestRate = '0',
  numberOfInstallments = 3,
  firstRepaymentDate = getOffsetYmd(0),
  repaymentFrequencyId = null,
}) {
  const custRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: name,
      mobileNumber: mobile,
      username,
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: `${Math.floor(100000000000 + Math.random() * 800000000000)}`,
          fileName: 'front.png',
          mimeType: 'image/png',
          fileDataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        },
      ],
    }),
  });
  const custData = await custRes.json();
  assert.equal(custRes.status, 201, `Customer create failed: ${custData.message}`);
  const cust = custData.customer;
  cleanupCustomerIds.push(cust.id);

  // Verify KYC
  const profRes = await fetch(`${baseUrl}/customers/${cust.id}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const profData = await profRes.json();
  const docId = profData.kycDocuments[0].id;

  const verifyRes = await fetch(`${baseUrl}/customers/${cust.id}/kyc/${docId}/verify`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(verifyRes.status, 200);

  if (collectorId) {
    const assignRes = await fetch(`${baseUrl}/customers/${cust.id}/collector`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ collectorId, reason: 'Collections test setup' }),
    });
    assert.equal(assignRes.status, 200);
  }

  // Manager creates & submits loan, Admin approves -> disburses -> activates
  const createLoanRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      customerId: cust.id,
      loanTypeId,
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      principalAmount,
      interestRate,
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: repaymentFrequencyId || monthlyFreqId,
      loanTenure: numberOfInstallments,
      numberOfInstallments,
      loanStartDate: getOffsetYmd(-30),
      firstRepaymentDate,
      preferredDisbursementMethodId: cashMethodId,
      assignedCollectorId: collectorId || null,
      submitForApproval: true,
    }),
  });
  const loanCreated = await createLoanRes.json();
  assert.equal(createLoanRes.status, 201, `Loan create failed: ${loanCreated.message}`);
  const loanId = loanCreated.loan.id;

  const appRes = await fetch(`${baseUrl}/loans/${loanId}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(appRes.status, 200);

  const pendRes = await fetch(`${baseUrl}/loans/${loanId}/disbursement-pending`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(pendRes.status, 200);

  const disbRes = await fetch(`${baseUrl}/loans/${loanId}/disburse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      paymentMethodId: cashMethodId,
      disbursementDate: getOffsetYmd(0),
    }),
  });
  assert.equal(disbRes.status, 200);

  const actRes = await fetch(`${baseUrl}/loans/${loanId}/activate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(actRes.status, 200);
  const activeDetail = await actRes.json();

  return {
    customer: cust,
    loan: activeDetail.loan,
    schedule: activeDetail.schedule,
  };
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'collections test suite setup');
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

  const setupRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'Loan Pro Management',
        mobile: '9876543210',
        address: '10 Anna Salai, Chennai',
      },
      admin: {
        fullName: 'Collections Admin',
        username: 'col_admin',
        mobile: '9876543211',
        password: 'StrongPassword@123',
      },
    }),
  });
  assert.equal(setupRes.status, 201);

  const adminLogin = await loginAs('col_admin', 'StrongPassword@123');
  adminToken = adminLogin.token;
  adminUserId = adminLogin.user.id;
  const companyId = adminLogin.user.companyId;

  const staffHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES
       (?, 'Manager Rao', 'col_manager', '9876511001', ?, 'Manager', 'Active'),
       (?, 'Collector Arun', 'col_arun', '9876511002', ?, 'Collector', 'Active'),
       (?, 'Collector Bala', 'col_bala', '9876511003', ?, 'Collector', 'Active')`,
    [companyId, staffHash, companyId, staffHash, companyId, staffHash]
  );

  managerToken = (await loginAs('col_manager')).token;
  const colALogin = await loginAs('col_arun');
  collectorAToken = colALogin.token;
  collectorAId = colALogin.user.id;
  const colBLogin = await loginAs('col_bala');
  collectorBToken = colBLogin.token;
  collectorBId = colBLogin.user.id;

  const [[flatRow]] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE code = 'FLAT' LIMIT 1`
  );
  const [[dailyRow]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE code = 'DAILY' LIMIT 1`
  );
  const [[weeklyRow]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE code = 'WEEKLY' LIMIT 1`
  );
  const [[monthlyRow]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE code = 'MONTHLY' LIMIT 1`
  );
  const [[cashRow]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE code = 'CASH' LIMIT 1`
  );
  const [[upiRow]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE code = 'UPI' LIMIT 1`
  );
  flatInterestId = flatRow.id;
  dailyFreqId = dailyRow.id;
  weeklyFreqId = weeklyRow.id;
  monthlyFreqId = monthlyRow.id;
  cashMethodId = cashRow.id;
  upiMethodId = upiRow.id;

  const ltRes = await fetch(`${baseUrl}/master-data/loan-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      name: 'Personal Collection Loan',
      description: 'Collections test loan product',
    }),
  });
  loanTypeId = (await ltRes.json()).item.id;

  const docRes = await fetch(`${baseUrl}/master-data/document-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ name: 'Aadhaar Card', description: 'Identity proof' }),
  });
  docTypeId = (await docRes.json()).item.id;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  for (const cid of cleanupCustomerIds) {
    await fs.rm(path.join(KYC_STORAGE_ROOT, String(cid)), {
      recursive: true,
      force: true,
    });
  }
  if (dbConn) {
    await dbConn.end();
  }
  await closeDatabasePool();
});

test('1. Records partial & full payments accurately, updates dashboard/loan/customer balances, generates unique receipts, and closes fully paid loan', async () => {
  const { customer, loan, schedule } = await createVerifiedCustomerAndActiveLoan({
    name: 'Karthik Borrower',
    mobile: '9876522001',
    username: 'cust_karthik',
    collectorId: collectorAId,
    principalAmount: '9000',
    interestRate: '0',
    numberOfInstallments: 2,
    firstRepaymentDate: getOffsetYmd(0),
  });

  // Reset customer password cleanly so customer RBAC test can log in later
  const custHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `UPDATE users SET password_hash = ?, force_password_change = 0 WHERE username = 'cust_karthik'`,
    [custHash]
  );
  customerToken = (await loginAs('cust_karthik')).token;

  const inst1 = schedule[0];
  const inst2 = schedule[1];
  assert.equal(inst1.totalDue, 4500);
  assert.equal(inst1.status, 'Due Today');

  // Verify initial Collections Dashboard overview
  const ov0 = await fetch(`${baseUrl}/collections?search=${loan.loanCode}`, {
    headers: { Authorization: `Bearer ${collectorAToken}` },
  });
  assert.equal(ov0.status, 200);
  const ov0Data = await ov0.json();
  assert.equal(ov0Data.summary.todaysDue, 4500);
  assert.equal(ov0Data.summary.collectedToday, 0);
  assert.equal(ov0Data.summary.pendingCollection, 4500);
  assert.equal(ov0Data.items[0].assignedCollectorName, 'Collector Arun');

  // 1a. Reject 0 or negative payment & overpayment
  const zeroRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorAToken}`,
    },
    body: JSON.stringify({
      scheduleId: inst1.id,
      paymentAmount: '0',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(zeroRes.status, 400);

  const overRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorAToken}`,
    },
    body: JSON.stringify({
      scheduleId: inst1.id,
      paymentAmount: '5000',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(overRes.status, 400);

  // 1b. Partial payment of 2000 on installment #1 -> stays Partial
  const partRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorAToken}`,
    },
    body: JSON.stringify({
      scheduleId: inst1.id,
      paymentAmount: '2000.00',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
      transactionReference: 'CASH-PART-01',
      idempotencyKey: 'idem-part-1',
    }),
  });
  assert.equal(partRes.status, 201);
  const partData = await partRes.json();
  assert.match(partData.receipt.receiptNumber, /^RCP-\d{5,}$/);
  assert.equal(partData.receipt.companyName, 'Loan Pro Management');
  assert.equal(partData.receipt.paymentAmount, 2000);
  assert.equal(partData.receipt.remainingInstallmentBalance, 2500);
  assert.equal(partData.receipt.remainingLoanBalance, 7000);
  assert.equal(partData.loanClosed, false);

  // Duplicate idempotencyKey must return 409 Conflict cleanly
  const dupRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorAToken}`,
    },
    body: JSON.stringify({
      scheduleId: inst1.id,
      paymentAmount: '500.00',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
      idempotencyKey: 'idem-part-1',
    }),
  });
  assert.equal(dupRes.status, 409);

  // Check Collections summary + status 'Partial'
  const ov1 = await (
    await fetch(`${baseUrl}/collections?search=${loan.loanCode}`, {
      headers: { Authorization: `Bearer ${collectorAToken}` },
    })
  ).json();
  assert.equal(ov1.summary.todaysDue, 4500);
  assert.equal(ov1.summary.collectedToday, 2000);
  assert.equal(ov1.summary.pendingCollection, 2500);
  const row1 = ov1.items.find((r) => r.scheduleId === inst1.id);
  assert.equal(row1.status, 'Partially Paid');
  assert.equal(row1.paidAmount, 2000);
  assert.equal(row1.balanceAmount, 2500);

  // 1c. Concurrent duplicate full payments on remaining 2500 -> exactly ONE succeeds, ONE fails!
  const [raceA, raceB] = await Promise.all([
    fetch(`${baseUrl}/collections/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${collectorAToken}`,
      },
      body: JSON.stringify({
        scheduleId: inst1.id,
        paymentAmount: '2500',
        paymentDate: getOffsetYmd(0),
        paymentMethodId: upiMethodId,
        idempotencyKey: 'race-a',
      }),
    }),
    fetch(`${baseUrl}/collections/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${collectorAToken}`,
      },
      body: JSON.stringify({
        scheduleId: inst1.id,
        paymentAmount: '2500',
        paymentDate: getOffsetYmd(0),
        paymentMethodId: upiMethodId,
        idempotencyKey: 'race-b',
      }),
    }),
  ]);
  const statuses = [raceA.status, raceB.status].sort((a, b) => a - b);
  assert.deepEqual(statuses, [201, 409]);

  // Pay installment #2 in full -> Loan closes automatically
  const full2Res = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      scheduleId: inst2.id,
      paymentAmount: '4500',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: upiMethodId,
    }),
  });
  assert.equal(full2Res.status, 201);
  const full2Data = await full2Res.json();
  assert.equal(full2Data.loanClosed, true);
  assert.equal(full2Data.receipt.remainingInstallmentBalance, 0);
  assert.equal(full2Data.receipt.remainingLoanBalance, 0);

  // Verify Loan, Customer Profile Repayment History, Payment History & Dashboard Overview all reflect real values
  const loanDetail = await (
    await fetch(`${baseUrl}/loans/${loan.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(loanDetail.loan.status, 'Closed');
  assert.equal(loanDetail.loan.totalPaid, 9000);
  assert.equal(loanDetail.loan.outstandingAmount, 0);

  const custProfile = await (
    await fetch(`${baseUrl}/customers/${customer.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(custProfile.financialSummary.totalRepaid, 9000);
  assert.equal(custProfile.repaymentHistory.length, 3);

  const histRes = await (
    await fetch(`${baseUrl}/collections/payments?loanCode=${loan.loanCode}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(histRes.items.length, 3);
  const receipts = new Set(histRes.items.map((r) => r.receiptNumber));
  assert.equal(receipts.size, 3);

  const dashRes = await fetch(`${baseUrl}/dashboard/overview`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(dashRes.status, 200);
  const dashData = await dashRes.json();
  assert.equal(dashData.summary.todaysCollection, 9000);
});

test('2. Rolls back entire transaction atomically if DB update fails mid-payment', async () => {
  const { loan, schedule } = await createVerifiedCustomerAndActiveLoan({
    name: 'Rollback Tester',
    mobile: '9876522002',
    username: 'cust_rollback',
    collectorId: collectorAId,
    principalAmount: '6000',
    interestRate: '0',
    numberOfInstallments: 2,
    firstRepaymentDate: getOffsetYmd(5),
  });

  const targetSchedule = schedule[0];
  const [[compRow]] = await dbConn.query('SELECT id FROM companies ORDER BY id ASC LIMIT 1');
  await assert.rejects(
    () =>
      collectionService.recordPayment({
        payload: {
          scheduleId: targetSchedule.id,
          paymentAmount: '1500.00',
          paymentDate: getOffsetYmd(0),
          paymentMethodId: cashMethodId,
          idempotencyKey: 'rollback-check-1',
        },
        auth: { userId: adminUserId, role: 'Admin', companyId: compRow.id },
        _afterInsertHook: async () => {
          throw new Error('Simulated mid-transaction failure');
        },
      }),
    /Simulated mid-transaction failure/
  );

  const [[colCount]] = await dbConn.query(
    'SELECT COUNT(*) AS cnt FROM collections WHERE loan_id = ?',
    [loan.id]
  );
  assert.equal(Number(colCount.cnt), 0);

  const [[schedRow]] = await dbConn.query(
    'SELECT amount_paid, remaining_amount, status FROM loan_repayment_schedules WHERE id = ?',
    [targetSchedule.id]
  );
  assert.equal(Number(schedRow.amount_paid), 0);
  assert.equal(Number(schedRow.remaining_amount), 3000);
  assert.equal(schedRow.status, 'Upcoming');

  const [[loanRow]] = await dbConn.query(
    'SELECT total_paid, outstanding_amount, status FROM loans WHERE id = ?',
    [loan.id]
  );
  assert.equal(Number(loanRow.total_paid), 0);
  assert.equal(Number(loanRow.outstanding_amount), 6000);
  assert.equal(loanRow.status, 'Active');
});

test('3. Computes overdue installments accurately, enforces collector assignment & RBAC scope', async () => {
  // Past due date (-5 days) -> triggers Overdue
  const { loan: overdueLoan, schedule: overdueSchedule } =
    await createVerifiedCustomerAndActiveLoan({
      name: 'Overdue Borrower',
      mobile: '9876522003',
      username: 'cust_overdue',
      collectorId: collectorAId,
      principalAmount: '4000',
      interestRate: '0',
      numberOfInstallments: 2,
      firstRepaymentDate: getOffsetYmd(-5),
    });

  // Partial payment on overdue installment -> keeps Partial status & still counts remaining 1200 in Overdue Management!
  const partOverdueRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: overdueSchedule[0].id,
      paymentAmount: '800',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(partOverdueRes.status, 201);
  const receiptId = (await partOverdueRes.json()).receipt.id;

  const ovOverdue = await (
    await fetch(`${baseUrl}/collections/overdue?search=${overdueLoan.loanCode}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(ovOverdue.items.length, 1);
  assert.equal(ovOverdue.items[0].daysOverdue, 5);
  assert.equal(ovOverdue.items[0].outstandingAmount, 1200);
  assert.equal(ovOverdue.items[0].status, 'Partially Paid Overdue');
  assert.equal(ovOverdue.items[0].assignedCollectorName, 'Collector Arun');

  // Collector Bala cannot collect or view receipt for Arun's loan (403)
  const unauthColPay = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorBToken}`,
    },
    body: JSON.stringify({
      scheduleId: overdueSchedule[0].id,
      paymentAmount: '200',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(unauthColPay.status, 403);

  const unauthReceipt = await fetch(
    `${baseUrl}/collections/payments/${receiptId}/receipt`,
    { headers: { Authorization: `Bearer ${collectorBToken}` } }
  );
  assert.equal(unauthReceipt.status, 403);

  // Customer cannot record payments (403) and cannot view Overdue Borrower's receipt (403)
  const custPayRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${customerToken}`,
    },
    body: JSON.stringify({
      scheduleId: overdueSchedule[0].id,
      paymentAmount: '200',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(custPayRes.status, 403);

  const custOtherReceipt = await fetch(
    `${baseUrl}/collections/payments/${receiptId}/receipt`,
    { headers: { Authorization: `Bearer ${customerToken}` } }
  );
  assert.equal(custOtherReceipt.status, 403);

  // Collector cannot reassign collector responsibility (403); Admin can reassign to Collector Bala (200)
  const colAssignFail = await fetch(
    `${baseUrl}/collections/loans/${overdueLoan.id}/collector`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${collectorAToken}`,
      },
      body: JSON.stringify({ collectorId: collectorBId }),
    }
  );
  assert.equal(colAssignFail.status, 403);

  const adminAssignOk = await fetch(
    `${baseUrl}/collections/loans/${overdueLoan.id}/collector`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        collectorId: collectorBId,
        reason: 'Transfer overdue follow-up',
      }),
    }
  );
  assert.equal(adminAssignOk.status, 200);

  // Now Collector Bala sees the overdue loan & can collect remaining balance!
  const balaOverdue = await (
    await fetch(`${baseUrl}/collections/overdue?search=${overdueLoan.loanCode}`, {
      headers: { Authorization: `Bearer ${collectorBToken}` },
    })
  ).json();
  assert.equal(balaOverdue.items.length, 1);
  assert.equal(balaOverdue.items[0].assignedCollectorName, 'Collector Bala');
});

test('4. Separates Daily, Weekly, and Monthly loans cleanly into their respective frequency tabs with period-accurate summaries', async () => {
  const { loan: dailyLoan, schedule: dailySched } =
    await createVerifiedCustomerAndActiveLoan({
      name: 'Daily Loan Borrower',
      mobile: '9876599001',
      username: 'cust_freq_daily',
      collectorId: collectorAId,
      principalAmount: '2000',
      interestRate: '0',
      numberOfInstallments: 2,
      firstRepaymentDate: getOffsetYmd(0),
      repaymentFrequencyId: dailyFreqId,
    });

  // Weekly loan: Inst #1 due 7 days ago (Overdue), Inst #2 due today (within current week)
  const { loan: weeklyLoan, schedule: weeklySched } =
    await createVerifiedCustomerAndActiveLoan({
      name: 'Weekly Loan Borrower',
      mobile: '9876599002',
      username: 'cust_freq_weekly',
      collectorId: collectorAId,
      principalAmount: '3000',
      interestRate: '0',
      numberOfInstallments: 2,
      firstRepaymentDate: getOffsetYmd(-7),
      repaymentFrequencyId: weeklyFreqId,
    });

  const { loan: monthlyLoan } =
    await createVerifiedCustomerAndActiveLoan({
      name: 'Monthly Loan Borrower',
      mobile: '9876599003',
      username: 'cust_freq_monthly',
      collectorId: collectorAId,
      principalAmount: '8000',
      interestRate: '0',
      numberOfInstallments: 2,
      firstRepaymentDate: getOffsetYmd(0),
      repaymentFrequencyId: monthlyFreqId,
    });

  const badFreqRes = await fetch(`${baseUrl}/collections?frequency=quarterly`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(badFreqRes.status, 400);

  const [dailyData, weeklyData, monthlyData] = await Promise.all([
    fetch(`${baseUrl}/collections?frequency=DAILY`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    }).then((r) => r.json()),
    fetch(`${baseUrl}/collections?frequency=WEEKLY`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    }).then((r) => r.json()),
    fetch(`${baseUrl}/collections?frequency=MONTHLY`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    }).then((r) => r.json()),
  ]);

  assert.ok(dailyData.items.every((i) => i.repaymentFrequencyCode === 'DAILY'));
  assert.ok(dailyData.items.some((i) => i.loanCode === dailyLoan.loanCode));
  assert.equal(
    dailyData.items.some(
      (i) => i.loanCode === weeklyLoan.loanCode || i.loanCode === monthlyLoan.loanCode
    ),
    false
  );
  assert.equal(dailyData.summary.periodDue, 1000);
  assert.equal(dailyData.summary.collectedInPeriod, 0);
  assert.equal(dailyData.summary.pendingCollection, 1000);

  assert.ok(weeklyData.items.every((i) => i.repaymentFrequencyCode === 'WEEKLY'));
  assert.ok(weeklyData.items.some((i) => i.loanCode === weeklyLoan.loanCode));
  assert.equal(
    weeklyData.items.some(
      (i) => i.loanCode === dailyLoan.loanCode || i.loanCode === monthlyLoan.loanCode
    ),
    false
  );
  // Weekly Inst #1 (-7 days) is overdue 1500, Inst #2 (today) is in this week 1500
  assert.equal(weeklyData.summary.periodDue, 1500);
  assert.equal(weeklyData.summary.pendingCollection, 1500);
  assert.equal(weeklyData.summary.overdueAmount, 1500);

  assert.ok(monthlyData.items.every((i) => i.repaymentFrequencyCode === 'MONTHLY'));
  assert.ok(monthlyData.items.some((i) => i.loanCode === monthlyLoan.loanCode));
  assert.equal(
    monthlyData.items.some(
      (i) => i.loanCode === dailyLoan.loanCode || i.loanCode === weeklyLoan.loanCode
    ),
    false
  );

  // Pay Weekly overdue installment #1 partially (500) + Daily inst #1 in full (1000)
  const wPayRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: weeklySched[0].id,
      paymentAmount: '500',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(wPayRes.status, 201);

  const dPayRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: dailySched[0].id,
      paymentAmount: '1000',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(dPayRes.status, 201);

  const weeklyAfter = await fetch(`${baseUrl}/collections?frequency=WEEKLY`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  }).then((r) => r.json());
  assert.equal(weeklyAfter.summary.collectedInPeriod, 500);
  assert.equal(weeklyAfter.summary.overdueAmount, 1000);

  const weeklyHist = await fetch(`${baseUrl}/collections/payments?frequency=WEEKLY`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  }).then((r) => r.json());
  assert.equal(weeklyHist.items.length, 1);
  assert.equal(weeklyHist.items[0].loanCode, weeklyLoan.loanCode);

  const dailyHist = await fetch(`${baseUrl}/collections/payments?frequency=DAILY`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  }).then((r) => r.json());
  assert.equal(dailyHist.items.length, 1);
  assert.equal(dailyHist.items[0].loanCode, dailyLoan.loanCode);
});

test('5. Enforces loan-level assignment without customer fallback, snapshots loan collector_id, and preserves historical snapshots on reassignment', async () => {
  // Create customer with legacy customers.assigned_collector_id = collectorAId, but create an UNASSIGNED loan
  const custEmail = 'legacy_fallback@test.local';
  const custRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Fallback Guard Borrower',
      mobileNumber: '9876599099',
      email: custEmail,
      assignedCollectorId: collectorAId,
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '887766554433',
          fileName: 'kyc.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(custRes.status, 201);
  const cust = (await custRes.json()).customer;
  cleanupCustomerIds.push(cust.id);
  const prof = await (
    await fetch(`${baseUrl}/customers/${cust.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  await fetch(`${baseUrl}/customers/${cust.id}/kyc/${prof.kycDocuments[0].id}/verify`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminToken}` },
  });

  // Active Unassigned loan (assignedCollectorId: null)
  const createUnassignedRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      customerId: cust.id,
      loanTypeId,
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      principalAmount: '4000',
      interestRate: '0',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 2,
      numberOfInstallments: 2,
      loanStartDate: getOffsetYmd(-30),
      firstRepaymentDate: getOffsetYmd(-2),
      preferredDisbursementMethodId: cashMethodId,
      assignedCollectorId: null,
      submitForApproval: true,
    }),
  });
  assert.equal(createUnassignedRes.status, 201);
  const loanId = (await createUnassignedRes.json()).loan.id;
  await fetch(`${baseUrl}/loans/${loanId}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  await fetch(`${baseUrl}/loans/${loanId}/disbursement-pending`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  await fetch(`${baseUrl}/loans/${loanId}/disburse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      paymentMethodId: cashMethodId,
      disbursementDate: getOffsetYmd(0),
    }),
  });
  const actData = await (
    await fetch(`${baseUrl}/loans/${loanId}/activate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  const sched1Id = actData.schedule[0].id;
  const sched2Id = actData.schedule[1].id;

  // Collector A MUST NOT see or collect the unassigned loan despite customer.assigned_collector_id === collectorAId
  const colTryPay = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorAToken}`,
    },
    body: JSON.stringify({
      scheduleId: sched1Id,
      paymentAmount: '500',
      paymentMethodId: cashMethodId,
      paymentDate: getOffsetYmd(0),
    }),
  });
  assert.equal(colTryPay.status, 403);

  // Admin records payment on unassigned loan -> collector_id_snapshot MUST be NULL
  const adminUnassignedPay = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: sched1Id,
      paymentAmount: '500',
      paymentMethodId: cashMethodId,
      paymentDate: getOffsetYmd(0),
    }),
  });
  assert.equal(adminUnassignedPay.status, 201);
  const unassignedColId = (await adminUnassignedPay.json()).receipt.id;
  const [[unassignedSnap]] = await dbConn.query(
    'SELECT collector_id_snapshot FROM collections WHERE id = ?',
    [unassignedColId]
  );
  assert.equal(unassignedSnap.collector_id_snapshot, null);

  // Assign loan to Collector A via /collections/loans/:loanId/collector (also check non-Collector staff rejected -> 400)
  const invalidStaffAssign = await fetch(
    `${baseUrl}/collections/loans/${loanId}/collector`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ collectorId: adminUserId }),
    }
  );
  assert.equal(invalidStaffAssign.status, 400);

  const assignARes = await fetch(
    `${baseUrl}/collections/loans/${loanId}/collector`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        collectorId: collectorAId,
        reason: 'Assign to Arun for follow-up',
      }),
    }
  );
  assert.equal(assignARes.status, 200);

  // Collector A records payment on schedule 1 -> snapshot captures collectorAId
  const payARes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorAToken}`,
    },
    body: JSON.stringify({
      scheduleId: sched1Id,
      paymentAmount: '500',
      paymentMethodId: cashMethodId,
      paymentDate: getOffsetYmd(0),
    }),
  });
  assert.equal(payARes.status, 201);
  const payAColId = (await payARes.json()).receipt.id;
  const [[snapA]] = await dbConn.query(
    'SELECT collector_id_snapshot FROM collections WHERE id = ?',
    [payAColId]
  );
  assert.equal(Number(snapA.collector_id_snapshot), collectorAId);

  // Reassign loan to Collector B -> historical snapshots (NULL & collectorAId) MUST NOT change
  const assignBRes = await fetch(
    `${baseUrl}/collections/loans/${loanId}/collector`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        collectorId: collectorBId,
        reason: 'Transfer to Bala',
      }),
    }
  );
  assert.equal(assignBRes.status, 200);

  const [[snapUnassignedAfter]] = await dbConn.query(
    'SELECT collector_id_snapshot FROM collections WHERE id = ?',
    [unassignedColId]
  );
  const [[snapAAfter]] = await dbConn.query(
    'SELECT collector_id_snapshot FROM collections WHERE id = ?',
    [payAColId]
  );
  assert.equal(snapUnassignedAfter.collector_id_snapshot, null);
  assert.equal(Number(snapAAfter.collector_id_snapshot), collectorAId);

  // Collector B collects schedule 2 -> snapshot captures collectorBId
  const payBRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorBToken}`,
    },
    body: JSON.stringify({
      scheduleId: sched2Id,
      paymentAmount: '500',
      paymentMethodId: cashMethodId,
      paymentDate: getOffsetYmd(0),
    }),
  });
  assert.equal(payBRes.status, 201);
  const payBColId = (await payBRes.json()).receipt.id;
  const [[snapB]] = await dbConn.query(
    'SELECT collector_id_snapshot FROM collections WHERE id = ?',
    [payBColId]
  );
  assert.equal(Number(snapB.collector_id_snapshot), collectorBId);

  // Unassign via Collections endpoint too -> 200
  const unassignRes = await fetch(
    `${baseUrl}/collections/loans/${loanId}/collector`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ collectorId: null, reason: 'Clear assignment' }),
    }
  );
  assert.equal(unassignRes.status, 200);
  assert.equal((await unassignRes.json()).assignedCollectorId, null);
});

test('6. Keeps Paid, Paid in Advance, Partially Paid, and Upcoming installments visible chronologically with accurate Advance Payments metrics', async () => {
  const { loan: advLoan, schedule: advSchedule } =
    await createVerifiedCustomerAndActiveLoan({
      name: 'Advance Schedule Borrower',
      mobile: '9876599010',
      username: 'cust_advance_sched',
      collectorId: collectorAId,
      principalAmount: '18000',
      interestRate: '0',
      numberOfInstallments: 18,
      firstRepaymentDate: getOffsetYmd(0),
      repaymentFrequencyId: monthlyFreqId,
    });

  // 1) Pay installment #1 on due date (today) -> Paid
  const pay1Res = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: advSchedule[0].id,
      paymentAmount: '1000',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(pay1Res.status, 201);

  // 2) Pay installment #2 today (before next month's due date) -> Paid in Advance
  const pay2Res = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: advSchedule[1].id,
      paymentAmount: '1000',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: upiMethodId,
    }),
  });
  assert.equal(pay2Res.status, 201);

  // Page 1 must display #1 (Paid), #2 (Paid in Advance), and #3..#15 (Upcoming) in schedule order
  const page1 = await fetch(
    `${baseUrl}/collections?frequency=MONTHLY&search=${advLoan.loanCode}&page=1&limit=15`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  ).then((r) => r.json());

  assert.equal(page1.pagination.total, 18);
  assert.equal(page1.items.length, 15);
  assert.equal(page1.items[0].installmentNumber, 1);
  assert.equal(page1.items[0].status, 'Paid');
  assert.equal(page1.items[0].balanceAmount, 0);
  assert.equal(page1.items[1].installmentNumber, 2);
  assert.equal(page1.items[1].status, 'Paid in Advance');
  assert.equal(page1.items[1].balanceAmount, 0);
  assert.equal(page1.items[1].actualPaymentDate, getOffsetYmd(0));
  assert.equal(page1.items[2].installmentNumber, 3);
  assert.equal(page1.items[2].status, 'Upcoming');

  // Verify status & date filters
  const advOnly = await fetch(
    `${baseUrl}/collections?frequency=MONTHLY&search=${advLoan.loanCode}&status=${encodeURIComponent('Paid in Advance')}`,
    { headers: { Authorization: `Bearer ${managerToken}` } }
  ).then((r) => r.json());
  assert.equal(advOnly.items.length, 1);
  assert.equal(advOnly.items[0].installmentNumber, 2);
  assert.equal(advOnly.items[0].status, 'Paid in Advance');

  const dueDateFiltered = await fetch(
    `${baseUrl}/collections?frequency=MONTHLY&search=${advLoan.loanCode}&dueDate=${advSchedule[1].dueDate}`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  ).then((r) => r.json());
  assert.equal(dueDateFiltered.items.length, 1);
  assert.equal(dueDateFiltered.items[0].status, 'Paid in Advance');

  // Check summary metrics for this customer via customer-scoped or overall MONTHLY advancePayments >= 1000
  assert.ok(page1.summary.advancePayments >= 1000);

  // 3) Multi-installment advance allocation starting at #3 covering #3 (1000) + half of #4 (500) = 1500
  const overLimitRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: advSchedule[2].id,
      paymentAmount: '17000',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: cashMethodId,
      allowAdvanceAllocation: true,
    }),
  });
  assert.equal(overLimitRes.status, 400);

  const multiRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: advSchedule[2].id,
      paymentAmount: '1500',
      paymentDate: getOffsetYmd(0),
      paymentMethodId: upiMethodId,
      allowAdvanceAllocation: true,
    }),
  });
  assert.equal(multiRes.status, 201);
  const multiData = await multiRes.json();
  assert.equal(multiData.allocatedInstallmentsCount, 2);

  const afterMulti = await fetch(
    `${baseUrl}/collections?frequency=MONTHLY&search=${advLoan.loanCode}&page=1&limit=15`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  ).then((r) => r.json());
  assert.equal(afterMulti.items[2].installmentNumber, 3);
  assert.equal(afterMulti.items[2].status, 'Paid in Advance');
  assert.equal(afterMulti.items[3].installmentNumber, 4);
  assert.equal(afterMulti.items[3].paidAmount, 500);
  assert.equal(afterMulti.items[3].balanceAmount, 500);
  assert.equal(afterMulti.items[3].status, 'Partially Paid');
});

test('7. Enforces Manager collections.edit RBAC for collector assignment and supports unassignment without crashing on rolePermissionModel', async () => {
  const { loan } = await createVerifiedCustomerAndActiveLoan({
    name: 'Manager Collection RBAC Borrower',
    mobile: '9876599020',
    username: 'cust_mgr_col_rbac',
    collectorId: collectorAId,
    principalAmount: '2000',
    interestRate: '0',
    numberOfInstallments: 2,
    firstRepaymentDate: getOffsetYmd(0),
  });

  // 1) Permitted Manager (default Manager role has collections.edit) can reassign and unassign via API
  const mgrAssignRes = await fetch(
    `${baseUrl}/collections/loans/${loan.id}/collector`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({
        collectorId: collectorBId,
        reason: 'Manager reassign to Bala',
      }),
    }
  );
  assert.equal(mgrAssignRes.status, 200);
  const mgrAssignData = await mgrAssignRes.json();
  assert.equal(mgrAssignData.assignedCollectorId, collectorBId);

  const mgrUnassignRes = await fetch(
    `${baseUrl}/collections/loans/${loan.id}/collector`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({
        collectorId: null,
        reason: 'Manager unassign collector',
      }),
    }
  );
  assert.equal(mgrUnassignRes.status, 200);
  const mgrUnassignData = await mgrUnassignRes.json();
  assert.equal(mgrUnassignData.assignedCollectorId, null);

  // 2) Revoke Manager collections.edit permission and verify both HTTP and direct service call enforce 403
  const revokeRes = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        grantedKeys: ['collections.view', 'collections.create'],
      }),
    }
  );
  assert.equal(revokeRes.status, 200);

  try {
    const deniedHttpRes = await fetch(
      `${baseUrl}/collections/loans/${loan.id}/collector`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${managerToken}`,
        },
        body: JSON.stringify({ collectorId: collectorAId }),
      }
    );
    assert.equal(deniedHttpRes.status, 403);

    const [[mgrUserRow]] = await dbConn.query(
      `SELECT id, company_id FROM users WHERE username = 'col_manager' LIMIT 1`
    );
    const [[compRow]] = await dbConn.query('SELECT id FROM companies ORDER BY id ASC LIMIT 1');
    await assert.rejects(
      () =>
        collectionService.assignLoanCollector({
          loanId: loan.id,
          collectorId: collectorAId,
          reason: 'Direct service bypass attempt',
          auth: {
            userId: mgrUserRow.id,
            role: 'Manager',
            companyId: mgrUserRow.company_id || compRow.id,
          },
        }),
      (err) => err && err.statusCode === 403
    );
  } finally {
    const restoreRes = await fetch(
      `${baseUrl}/master-data/roles/Manager/permissions/restore`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    assert.equal(restoreRes.status, 200);
  }
});
