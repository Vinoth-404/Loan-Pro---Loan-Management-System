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
const systemSettingsModel = require('../src/models/systemSettingsModel');
const app = require('../src/app');

function getTodayYmd() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let server;
let baseUrl;
let dbConn;

let adminToken;
let managerToken;
let collectorAToken;
let collectorBToken;
let collectorAId;
let collectorBId;
let customerToken;

let loanTypeId;
let flatInterestId;
let monthlyFreqId;
let cashPmId;
let bankPmId;
let bankAccId;
let cashAccId;
let customer1Id;
let customer2Id;
let activeLoan1Id;
let reportToday;

async function loginAs(identifier, password = 'Strong@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, `Login failed for ${identifier}: ${body.message}`);
  return body;
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'reports test suite setup');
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
  await dbConn.query('DELETE FROM master_document_types');
  await dbConn.query('DELETE FROM security_audit_logs');
  await dbConn.query('DELETE FROM role_permissions');
  await dbConn.query('DELETE FROM permissions');
  await dbConn.query('DELETE FROM roles');
  await seedRolesAndPermissions(pool);

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'Reports Test Finance',
        mobile: '9876540000',
        address: '10 Anna Salai, Chennai',
      },
      admin: {
        fullName: 'Reports Admin',
        username: 'rep_admin',
        mobile: '9876540001',
        password: 'Strong@123',
      },
    }),
  });

  const [[companyRow]] = await dbConn.query(
    'SELECT id FROM companies ORDER BY id ASC LIMIT 1'
  );
  const companyId = companyRow.id;

  adminToken = (await loginAs('rep_admin')).accessToken;

  const hash = await bcrypt.hash('Strong@123', 10);
  const [mgrRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Reports Manager', 'rep_mgr', '9876540002', ?, 'Manager', 'Active')`,
    [companyId, hash]
  );
  assert.ok(mgrRes.insertId);
  managerToken = (await loginAs('rep_mgr')).accessToken;

  const [colARes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Collector Alpha', 'rep_col_a', '9876540003', ?, 'Collector', 'Active')`,
    [companyId, hash]
  );
  collectorAId = colARes.insertId;
  collectorAToken = (await loginAs('rep_col_a')).accessToken;

  const [colBRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Collector Beta', 'rep_col_b', '9876540004', ?, 'Collector', 'Active')`,
    [companyId, hash]
  );
  collectorBId = colBRes.insertId;
  collectorBToken = (await loginAs('rep_col_b')).accessToken;

  await systemSettingsModel.updateLoanConfiguration(
    {
      guarantorMode: 'not_required',
      processingFeeType: 'flat',
      processingFeeValue: '500.00',
      lateFeeType: 'none',
      lateFeeValue: '0.00',
    },
    dbConn,
    companyId
  );

  // Master data lookups
  const [[flatInt]] = await dbConn.query(
    "SELECT id FROM master_interest_types WHERE company_id = ? AND code = 'FLAT' LIMIT 1",
    [companyId]
  );
  const [[monthlyFreq]] = await dbConn.query(
    "SELECT id FROM master_repayment_frequencies WHERE company_id = ? AND code = 'MONTHLY' LIMIT 1",
    [companyId]
  );
  flatInterestId = flatInt.id;
  monthlyFreqId = monthlyFreq.id;
  const [[cashRow]] = await dbConn.query(
    "SELECT id FROM master_payment_methods WHERE company_id = ? AND code = 'CASH' LIMIT 1",
    [companyId]
  );
  const [[bankRow]] = await dbConn.query(
    "SELECT id FROM master_payment_methods WHERE company_id = ? AND code = 'BANK' LIMIT 1",
    [companyId]
  );
  const ltCreate = await (
    await fetch(`${baseUrl}/master-data/loan-types`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'Personal Loan', description: 'Personal' }),
    })
  ).json();
  const docCreate = await (
    await fetch(`${baseUrl}/master-data/document-types`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'PAN Card', description: 'PAN' }),
    })
  ).json();
  let ltId = ltCreate.item?.id;
  if (!ltId) {
    const [[existingLt]] = await dbConn.query(
      'SELECT id FROM master_loan_types ORDER BY id ASC LIMIT 1'
    );
    ltId = existingLt.id;
  }
  let panDocId = docCreate.item?.id;
  if (!panDocId) {
    const [[existingDoc]] = await dbConn.query(
      'SELECT id FROM master_document_types ORDER BY id ASC LIMIT 1'
    );
    panDocId = existingDoc.id;
  }
  const panDoc = { id: panDocId };
  loanTypeId = ltId;
  cashPmId = cashRow.id;
  bankPmId = bankRow.id;

  const overview = await (
    await fetch(`${baseUrl}/accounts/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  bankAccId = overview.accounts.find((a) => a.accountCode === 'BANK').id;
  cashAccId = overview.accounts.find((a) => a.accountCode === 'CASH').id;

  // Deposit initial capital & add manual Income / Expense / Internal Transfer
  const today = getTodayYmd();
  reportToday = today;
  await fetch(`${baseUrl}/accounts/deposit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ accountId: bankAccId, amount: '100000', date: today }),
  });
  await fetch(`${baseUrl}/accounts/income`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      category: 'Other Income',
      amount: '1500',
      date: today,
      paymentMethodId: cashPmId,
      accountId: cashAccId,
    }),
  });
  await fetch(`${baseUrl}/accounts/expenses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      category: 'Office Rent',
      amount: '4000',
      date: today,
      paymentMethodId: bankPmId,
      accountId: bankAccId,
    }),
  });
  await fetch(`${baseUrl}/accounts/transfer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      fromAccountId: bankAccId,
      toAccountId: cashAccId,
      amount: '10000',
      date: today,
    }),
  });

  // Create Customer 1 (Collector A) & Customer 2 (Collector B), verify KYC
  const createCust = async (name, mobile, colId, docNum) => {
    const res = await fetch(`${baseUrl}/customers`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        fullName: name,
        mobileNumber: mobile,
        assignedCollectorId: colId,
        kycDocuments: [
          {
            documentTypeId: panDoc.id,
            documentNumber: docNum,
            fileName: 'id.png',
            mimeType: 'image/png',
            fileDataBase64: SAMPLE_PNG_BASE64,
          },
        ],
      }),
    });
    assert.equal(res.status, 201);
    const body = await res.json();
    const prof = await (
      await fetch(`${baseUrl}/customers/${body.customer.id}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json();
    await fetch(
      `${baseUrl}/customers/${body.customer.id}/kyc/${prof.kycDocuments[0].id}/approve`,
      { method: 'PATCH', headers: { Authorization: `Bearer ${adminToken}` } }
    );
    return body.customer;
  };

  const c1 = await createCust('Alpha Borrower', '9876541001', collectorAId, 'ABCDE1001A');
  const c2 = await createCust('Beta Borrower', '9876541002', collectorBId, 'ABCDE1002B');
  customer1Id = c1.id;
  customer2Id = c2.id;

  await dbConn.query(
    'UPDATE users SET password_hash = ?, force_password_change = 0 WHERE id = ?',
    [
      hash,
      c1.userId,
    ]
  );
  customerToken = (await loginAs('9876541001')).accessToken;

  // Loan 1 (Active, Customer 1 / Collector A): 10000 principal, 2% Monthly Flat for 2 months = 400 interest
  // Backdate installment 1 to past so it's overdue before/after, and installment 2 future
  const [todayY, todayM, todayD] = today.split('-').map(Number);
  const pastDue = new Date(Date.UTC(todayY, todayM - 1, todayD - 5))
    .toISOString()
    .slice(0, 10);

  const l1Res = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${managerToken}` },
    body: JSON.stringify({
      customerId: customer1Id,
      loanTypeId,
      principalAmount: '10000',
      interestType: 'Flat',
      interestTypeId: flatInt.id,
      interestRate: '2',
      interestRatePeriod: 'Monthly',
      repaymentFrequencyId: monthlyFreq.id,
      loanTenure: 2,
      numberOfInstallments: 2,
      loanStartDate: pastDue,
      firstRepaymentDate: pastDue,
      assignedCollectorId: collectorAId,
      submitForApproval: true,
    }),
  });
  assert.equal(l1Res.status, 201);
  activeLoan1Id = (await l1Res.json()).loan.id;

  const apprRes = await fetch(`${baseUrl}/loans/${activeLoan1Id}/approve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({}),
  });
  assert.equal(apprRes.status, 200, JSON.stringify(await apprRes.json()));
  const pendRes = await fetch(`${baseUrl}/loans/${activeLoan1Id}/disbursement-pending`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(pendRes.status, 200, JSON.stringify(await pendRes.json()));
  const disbRes = await fetch(`${baseUrl}/loans/${activeLoan1Id}/disburse`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      paymentMethodId: bankPmId,
      transactionReference: 'REP-DISB-1',
      disbursementDate: today,
    }),
  });
  assert.equal(disbRes.status, 200, JSON.stringify(await disbRes.json()));
  const actRes = await fetch(`${baseUrl}/loans/${activeLoan1Id}/activate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(actRes.status, 200, JSON.stringify(await actRes.json()));

  const [[inst1]] = await dbConn.query(
    'SELECT id FROM loan_repayment_schedules WHERE loan_id = ? ORDER BY installment_number ASC LIMIT 1',
    [activeLoan1Id]
  );

  // Collector A records partial payment of 2200 (covering 200 interest + 2000 principal on inst #1)
  const payRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${collectorAToken}` },
    body: JSON.stringify({
      scheduleId: inst1.id,
      paymentAmount: '2200',
      paymentMethodId: cashPmId,
      paymentDate: today,
      idempotencyKey: 'rep-pay-1',
    }),
  });
  assert.equal(payRes.status, 201, JSON.stringify(await payRes.json()));

  // Loan 2 (Rejected, Customer 2 / Collector B)
  const l2Res = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${managerToken}` },
    body: JSON.stringify({
      customerId: customer2Id,
      loanTypeId,
      principalAmount: '5000',
      interestType: 'Flat',
      interestTypeId: flatInt.id,
      interestRate: '2',
      interestRatePeriod: 'Monthly',
      repaymentFrequencyId: monthlyFreq.id,
      loanTenure: 2,
      numberOfInstallments: 2,
      loanStartDate: today,
      firstRepaymentDate: today,
      assignedCollectorId: collectorBId,
      submitForApproval: true,
    }),
  });
  const l2Id = (await l2Res.json()).loan.id;
  await fetch(`${baseUrl}/loans/${l2Id}/reject`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ rejectionReason: 'Incomplete valuation' }),
  });
});

test.after(async () => {
  await systemSettingsModel
    .updateLoanConfiguration(systemSettingsModel.DEFAULT_LOAN_CONFIG, dbConn)
    .catch(() => {});
  if (server) await new Promise((resolve) => server.close(resolve));
  if (dbConn) await dbConn.end();
  await closeDatabasePool();
});

test('1. Verifies accuracy across all 8 financial & operational reports without mixing principal or transfers into P&L', async () => {
  // Loan Report
  const loanRep = await (
    await fetch(`${baseUrl}/reports/loans`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(loanRep.summary.totalLoans, 2);
  assert.equal(loanRep.summary.activeLoans, 1);
  assert.equal(loanRep.summary.rejectedLoans, 1);
  assert.equal(loanRep.summary.disbursedAmount, 10000);
  assert.equal(loanRep.summary.outstandingPrincipal, 8000);

  // Collection Report (Daily / Today)
  const colRep = await (
    await fetch(`${baseUrl}/reports/collections?viewType=daily&preset=today`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(colRep.summary.collectionCount, 1);
  assert.equal(colRep.summary.totalCollected, 2200);
  assert.equal(colRep.items[0].loanCode.startsWith('LN-'), true);

  // Pending & Overdue Report (Inst #1 past due = Overdue, Inst #2 future = Pending)
  const poRep = await (
    await fetch(`${baseUrl}/reports/pending-overdue`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(poRep.summary.overdueInstallments, 1);
  assert.equal(poRep.summary.pendingInstallments, 1);
  assert.equal(poRep.summary.totalOverdueAmount, 3000);
  assert.equal(poRep.summary.totalPendingAmount, 5200);
  assert.equal(
    poRep.items.some((r) => r.statusKind === 'Overdue' && r.daysOverdue >= 5),
    true
  );
  assert.equal(
    poRep.items.some((r) => r.statusKind === 'Pending' && r.daysOverdue === 0),
    true
  );

  // Income Report (200 interest + 500 processing fee + 1500 other = 2200; principal 2000 MUST NOT be income)
  const incRep = await (
    await fetch(`${baseUrl}/reports/income`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(incRep.summary.interestIncome, 200);
  assert.equal(incRep.summary.processingFeeIncome, 500);
  assert.equal(incRep.summary.otherIncome, 1500);
  assert.equal(incRep.summary.totalIncome, 2200);

  // Expense Report (4000 Office Rent only; 10000 loan disbursement & 10000 transfer excluded)
  const expRep = await (
    await fetch(`${baseUrl}/reports/expenses`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(expRep.summary.totalExpenses, 4000);
  assert.equal(expRep.categoryBreakdown[0].category, 'Office Rent');
  assert.equal(expRep.categoryBreakdown[0].amount, 4000);

  // Profit & Loss Report (2200 total income - 4000 expenses = -1800 net profit/loss + monthly breakdown)
  const plRep = await (
    await fetch(`${baseUrl}/reports/profit-loss`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(plRep.summary.totalInterestIncome, 200);
  assert.equal(plRep.summary.processingFeeIncome, 500);
  assert.equal(plRep.summary.otherIncome, 1500);
  assert.equal(plRep.summary.totalExpenses, 4000);
  assert.equal(plRep.summary.netProfitLoss, -1800);
  assert.equal(plRep.items.length, 1);

  // Customer Report
  const custRep = await (
    await fetch(`${baseUrl}/reports/customers`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(custRep.summary.totalCustomers, 2);
  assert.equal(custRep.summary.customersWithActiveLoans, 1);
  const alphaRow = custRep.items.find((r) => r.customerName === 'Alpha Borrower');
  assert.equal(alphaRow.totalLoans, 1);
  assert.equal(alphaRow.totalBorrowed, 10000);
  assert.equal(alphaRow.outstandingBalance, 8200);

  // Collector Performance Report (selected collector A details)
  const perfRep = await (
    await fetch(
      `${baseUrl}/reports/collector-performance?collectorId=${collectorAId}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    )
  ).json();
  assert.equal(perfRep.items.length, 1);
  assert.equal(perfRep.items[0].assignedCustomers, 1);
  assert.equal(perfRep.items[0].assignedActiveLoans, 1);
  assert.equal(perfRep.items[0].totalAmountCollected, 2200);
  assert.equal(perfRep.detailRecords.length, 1);
});

test('2. Enforces RBAC, Collector scope boundaries, date presets, and Excel/PDF export endpoints', async () => {
  // Invalid date range rejected
  const badDateRes = await fetch(
    `${baseUrl}/reports/loans?preset=custom&dateFrom=2026-12-10&dateTo=2026-12-01`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(badDateRes.status, 400);

  // Customer blocked completely
  const custDenied = await fetch(`${baseUrl}/reports`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(custDenied.status, 403);

  // Collector catalog exposes only permitted reports & blocks financial/loan-wide reports
  const colCatalog = await (
    await fetch(`${baseUrl}/reports`, {
      headers: { Authorization: `Bearer ${collectorAToken}` },
    })
  ).json();
  assert.deepEqual(
    colCatalog.reports.map((r) => r.key),
    ['collections', 'pending-overdue', 'customers', 'collector-performance']
  );

  for (const blockedKey of ['loans', 'income', 'expenses', 'profit-loss']) {
    const res = await fetch(`${baseUrl}/reports/${blockedKey}`, {
      headers: { Authorization: `Bearer ${collectorAToken}` },
    });
    assert.equal(res.status, 403);
  }

  // Collector B cannot view Collector A's collections or customers by passing collectorId override
  const colBPerf = await (
    await fetch(
      `${baseUrl}/reports/collector-performance?collectorId=${collectorAId}`,
      { headers: { Authorization: `Bearer ${collectorBToken}` } }
    )
  ).json();
  assert.equal(colBPerf.items.length, 1);
  assert.equal(colBPerf.items[0].collectorId, collectorBId);
  assert.equal(colBPerf.items[0].totalAmountCollected, 0);

  const colBCusts = await (
    await fetch(`${baseUrl}/reports/customers`, {
      headers: { Authorization: `Bearer ${collectorBToken}` },
    })
  ).json();
  assert.equal(colBCusts.items.length, 1);
  assert.equal(colBCusts.items[0].id, customer2Id);

  // Collector lacks reports.export by default -> 403
  const colExportDenied = await fetch(
    `${baseUrl}/reports/collections/export?format=excel`,
    { headers: { Authorization: `Bearer ${collectorAToken}` } }
  );
  assert.equal(colExportDenied.status, 403);

  // Manager has reports.view & reports.export by default -> Excel & PDF succeed
  const excelRes = await fetch(
    `${baseUrl}/reports/profit-loss/export?format=excel`,
    { headers: { Authorization: `Bearer ${managerToken}` } }
  );
  assert.equal(excelRes.status, 200);
  assert.match(excelRes.headers.get('content-type'), /application\/vnd\.ms-excel/);
  const excelText = await excelRes.text();
  assert.ok(excelText.includes('<Workbook'));
  assert.ok(excelText.includes('Profit &amp; Loss Reports'));

  const pdfRes = await fetch(
    `${baseUrl}/reports/loans/export?format=pdf&status=Active`,
    { headers: { Authorization: `Bearer ${managerToken}` } }
  );
  assert.equal(pdfRes.status, 200);
  assert.equal(pdfRes.headers.get('content-type'), 'application/pdf');
  const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
  assert.equal(pdfBuf.subarray(0, 8).toString('ascii'), '%PDF-1.4');
  assert.ok(pdfBuf.toString('latin1').includes('%%EOF'));

  // Revoking reports.view from Manager immediately blocks /api/reports/*
  await fetch(`${baseUrl}/master-data/roles/Manager/permissions`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ grantedKeys: ['dashboard.view'] }),
  });
  const mgrRevoked = await fetch(`${baseUrl}/reports/loans`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrRevoked.status, 403);

  await fetch(`${baseUrl}/master-data/roles/Manager/permissions/restore`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
});

test('3. Reports enforce loan-level assignment, preserve historical snapshots on reassignment, keep NULL snapshots Unassigned, and count distinct customers', async () => {
  const today = reportToday;
  const [todayY, todayM, todayD] = today.split('-').map(Number);
  const pastDue = new Date(Date.UTC(todayY, todayM - 1, todayD - 2))
    .toISOString()
    .slice(0, 10);

  // Create a second loan for Customer 1 assigned to Collector A (same customer, two loans for A)
  const l3Res = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      customerId: customer1Id,
      loanTypeId,
      principalAmount: '2000',
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      interestRate: '0',
      interestRatePeriod: 'Monthly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 2,
      numberOfInstallments: 2,
      loanStartDate: pastDue,
      firstRepaymentDate: pastDue,
      assignedCollectorId: collectorAId,
      submitForApproval: true,
    }),
  });
  assert.equal(l3Res.status, 201);
  const loan3Id = (await l3Res.json()).loan.id;
  await fetch(`${baseUrl}/loans/${loan3Id}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  await fetch(`${baseUrl}/loans/${loan3Id}/disbursement-pending`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  await fetch(`${baseUrl}/loans/${loan3Id}/disburse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      paymentMethodId: bankPmId,
      transactionReference: 'REP-DISB-3',
      disbursementDate: today,
    }),
  });
  await fetch(`${baseUrl}/loans/${loan3Id}/activate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });

  // Assigned Customers metric must count DISTINCT customers (1 customer with 2 loans -> 1, not 2)
  const perfDistinct = await (
    await fetch(
      `${baseUrl}/reports/collector-performance?collectorId=${collectorAId}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    )
  ).json();
  assert.equal(perfDistinct.items[0].assignedCustomers, 1);
  assert.equal(perfDistinct.items[0].assignedActiveLoans, 2);

  // Create an Unassigned loan on Customer 1 (despite legacy customer collector A), record a payment (NULL snapshot), then assign to Collector B
  const l4Res = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      customerId: customer1Id,
      loanTypeId,
      principalAmount: '1000',
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      interestRate: '0',
      interestRatePeriod: 'Monthly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 1,
      numberOfInstallments: 1,
      loanStartDate: pastDue,
      firstRepaymentDate: today,
      assignedCollectorId: null,
      submitForApproval: true,
    }),
  });
  assert.equal(l4Res.status, 201);
  const loan4Id = (await l4Res.json()).loan.id;
  await fetch(`${baseUrl}/loans/${loan4Id}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  await fetch(`${baseUrl}/loans/${loan4Id}/disbursement-pending`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  await fetch(`${baseUrl}/loans/${loan4Id}/disburse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      paymentMethodId: bankPmId,
      transactionReference: 'REP-DISB-4',
      disbursementDate: today,
    }),
  });
  const loan4Active = await (
    await fetch(`${baseUrl}/loans/${loan4Id}/activate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  const loan4Code = loan4Active.loan.loanCode;

  // Admin records payment while Loan 4 is Unassigned -> collector_id_snapshot = NULL
  const payUnassigned = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: loan4Active.schedule[0].id,
      paymentAmount: '300',
      paymentMethodId: cashPmId,
      paymentDate: today,
    }),
  });
  assert.equal(payUnassigned.status, 201);

  // Reassign Loan 1 from Collector A -> Collector B, AND assign Loan 4 -> Collector B
  await fetch(`${baseUrl}/loans/${activeLoan1Id}/collector`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ assignedCollectorId: collectorBId }),
  });
  await fetch(`${baseUrl}/loans/${loan4Id}/collector`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ assignedCollectorId: collectorBId }),
  });

  // Historical collection report keeps Loan 4's NULL snapshot as 'Unassigned' (no fallback to Loan 4's new Collector B)
  const colRepAfter = await (
    await fetch(`${baseUrl}/reports/collections?preset=today`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  const nullSnapRow = colRepAfter.items.find((r) => r.loanCode === loan4Code);
  assert.ok(nullSnapRow);
  assert.equal(nullSnapRow.collectorName, 'Unassigned');

  // Historical performance keeps Loan 1's earlier 2200 payment under Collector A, and Collector B has 0 collected
  const perfAAfter = await (
    await fetch(
      `${baseUrl}/reports/collector-performance?collectorId=${collectorAId}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    )
  ).json();
  assert.equal(perfAAfter.items[0].totalAmountCollected, 2200);
  assert.equal(perfAAfter.items[0].assignedActiveLoans, 1);

  const perfBAfter = await (
    await fetch(
      `${baseUrl}/reports/collector-performance?collectorId=${collectorBId}`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    )
  ).json();
  assert.equal(perfBAfter.items[0].totalAmountCollected, 0);
  assert.equal(perfBAfter.items[0].assignedCustomers, 2); // Customer 1 (via Loan 1 & Loan 4 -> distinct 1) + Customer 2 (via Loan 2) = 2

  // Loan Report collector filter uses loans.assigned_collector_id
  const loanRepColB = await (
    await fetch(`${baseUrl}/reports/loans?collectorId=${collectorBId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(loanRepColB.summary.totalLoans, 3);
  assert.ok(loanRepColB.items.some((r) => r.loanCode === loan4Code));
});
