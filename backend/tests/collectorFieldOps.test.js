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
const companyClosureModel = require('../src/models/companyClosureModel');
const { getKolkataTodayYmd } = require('../src/utils/kolkataTime');
const app = require('../src/app');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';
const KYC_STORAGE_ROOT = path.resolve(__dirname, '../storage/kyc');
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function getKolkataOffsetYmd(dayDelta = 0) {
  const [y, m, d] = getKolkataTodayYmd().split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + dayDelta));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

let server;
let baseUrl;
let dbConn;

let companyAId;
let adminAToken;
let managerAToken;
let collectorA1Token;
let collectorA2Token;
let collectorA1Id;
let collectorA2Id;

let adminBToken;

let docTypeAId;
let loanTypeAId;
let flatInterestId;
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
  assert.equal(res.status, 200, `Login failed for ${identifier}: ${body.message}`);
  return { token: body.accessToken, user: body.user };
}

async function createVerifiedCustomerAndActiveLoan({
  name,
  mobile,
  username,
  collectorId,
  principalAmount = '12000',
  numberOfInstallments = 3,
  firstRepaymentDate = getKolkataOffsetYmd(0),
}) {
  const custRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      fullName: name,
      mobileNumber: mobile,
      username,
      doorNumber: '12B',
      street: 'MG Road',
      city: 'Chennai',
      state: 'Tamil Nadu',
      pinCode: '600001',
      kycDocuments: [
        {
          documentTypeId: docTypeAId,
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

  const profRes = await fetch(`${baseUrl}/customers/${cust.id}`, {
    headers: { Authorization: `Bearer ${adminAToken}` },
  });
  const profData = await profRes.json();
  const docId = profData.kycDocuments[0].id;

  const verifyRes = await fetch(`${baseUrl}/customers/${cust.id}/kyc/${docId}/verify`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminAToken}` },
  });
  assert.equal(verifyRes.status, 200);

  if (collectorId) {
    const assignRes = await fetch(`${baseUrl}/customers/${cust.id}/collector`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAToken}`,
      },
      body: JSON.stringify({ collectorId, reason: 'Field ops test setup' }),
    });
    assert.equal(assignRes.status, 200);
  }

  const createLoanRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerAToken}`,
    },
    body: JSON.stringify({
      customerId: cust.id,
      loanTypeId: loanTypeAId,
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      principalAmount,
      interestRate: '0',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: numberOfInstallments,
      numberOfInstallments,
      loanStartDate: getKolkataOffsetYmd(-30),
      firstRepaymentDate,
      preferredDisbursementMethodId: cashMethodId,
      assignedCollectorId: collectorId || null,
      submitForApproval: true,
    }),
  });
  const loanCreated = await createLoanRes.json();
  assert.equal(createLoanRes.status, 201, `Loan create failed: ${loanCreated.message}`);
  const loanId = loanCreated.loan.id;

  for (const step of ['approve', 'disbursement-pending']) {
    const stepRes = await fetch(`${baseUrl}/loans/${loanId}/${step}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminAToken}` },
    });
    assert.equal(stepRes.status, 200);
  }

  const disbRes = await fetch(`${baseUrl}/loans/${loanId}/disburse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      paymentMethodId: cashMethodId,
      disbursementDate: getKolkataOffsetYmd(0),
    }),
  });
  assert.equal(disbRes.status, 200);

  const actRes = await fetch(`${baseUrl}/loans/${loanId}/activate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminAToken}` },
  });
  assert.equal(actRes.status, 200);
  const activeDetail = await actRes.json();

  return {
    customer: cust,
    loan: activeDetail.loan,
    schedule: activeDetail.schedule,
  };
}

let custA1;
let loanA1;
let scheduleA1;
let custA2;
let loanA2;
let customerA1Token;

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'collector field ops test suite');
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

  // Setup Company A
  const setupRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'Alpha Field Finance',
        mobile: '9880011220',
        address: '10 Anna Salai, Chennai',
      },
      admin: {
        fullName: 'Alpha Admin',
        username: 'fops_admin_a',
        mobile: '9880011221',
        password: 'StrongPassword@123',
      },
    }),
  });
  assert.equal(setupRes.status, 201);

  const adminALogin = await loginAs('fops_admin_a', 'StrongPassword@123');
  adminAToken = adminALogin.token;
  companyAId = adminALogin.user.companyId;

  const staffHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES
       (?, 'Alpha Manager', 'fops_mgr_a', '9880011222', ?, 'Manager', 'Active'),
       (?, 'Collector One', 'fops_col_1', '9880011223', ?, 'Collector', 'Active'),
       (?, 'Collector Two', 'fops_col_2', '9880011224', ?, 'Collector', 'Active')`,
    [companyAId, staffHash, companyAId, staffHash, companyAId, staffHash]
  );

  managerAToken = (await loginAs('fops_mgr_a')).token;
  const col1Login = await loginAs('fops_col_1');
  collectorA1Token = col1Login.token;
  collectorA1Id = col1Login.user.id;
  const col2Login = await loginAs('fops_col_2');
  collectorA2Token = col2Login.token;
  collectorA2Id = col2Login.user.id;

  // Register Company B for strict tenant isolation tests
  const regBRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Beta Credit Corp',
      companyMobile: '9770011220',
      fullName: 'Beta Admin',
      username: 'fops_admin_b',
      mobileNumber: '9770011221',
      password: 'StrongPassword@123',
      confirmPassword: 'StrongPassword@123',
    }),
  });
  assert.equal(regBRes.status, 201);
  adminBToken = (await loginAs('fops_admin_b', 'StrongPassword@123')).token;

  const [[flatRow]] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE code = 'FLAT' LIMIT 1`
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
  monthlyFreqId = monthlyRow.id;
  cashMethodId = cashRow.id;
  upiMethodId = upiRow.id;

  const ltRes = await fetch(`${baseUrl}/master-data/loan-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({ name: 'Field Ops Loan', description: 'Field ops product' }),
  });
  loanTypeAId = (await ltRes.json()).item.id;

  const docRes = await fetch(`${baseUrl}/master-data/document-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({ name: 'Aadhaar Field', description: 'KYC proof' }),
  });
  docTypeAId = (await docRes.json()).item.id;

  const bundle1 = await createVerifiedCustomerAndActiveLoan({
    name: 'Ramesh Customer',
    mobile: '9880022001',
    username: 'fops_cust_1',
    collectorId: collectorA1Id,
    principalAmount: '12000',
    numberOfInstallments: 3,
    firstRepaymentDate: getKolkataOffsetYmd(0),
  });
  custA1 = bundle1.customer;
  loanA1 = bundle1.loan;
  scheduleA1 = bundle1.schedule;

  // Set predictable customer password to test Customer role 403 block
  await dbConn.query(
    `UPDATE users SET password_hash = ?, force_password_change = 0 WHERE id = ?`,
    [staffHash, custA1.userId]
  );
  customerA1Token = (await loginAs('9880022001')).token;

  const bundle2 = await createVerifiedCustomerAndActiveLoan({
    name: 'Suresh Other Customer',
    mobile: '9880022002',
    username: 'fops_cust_2',
    collectorId: collectorA2Id,
    principalAmount: '9000',
    numberOfInstallments: 3,
    firstRepaymentDate: getKolkataOffsetYmd(0),
  });
  custA2 = bundle2.customer;
  loanA2 = bundle2.loan;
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

test('1. Field Visit Management enforces scope, validation, GPS consent, and follow-up completion', async () => {
  const today = getKolkataOffsetYmd(0);
  const tomorrow = getKolkataOffsetYmd(1);
  const yesterday = getKolkataOffsetYmd(-1);

  // Reject GPS coordinates when explicit consent is false
  const noConsentRes = await fetch(`${baseUrl}/field-operations/visits`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      customerId: custA1.id,
      loanId: loanA1.id,
      outcome: 'Follow-up Required',
      locationConsented: false,
      latitude: 13.0827,
      longitude: 80.2707,
    }),
  });
  assert.equal(noConsentRes.status, 400);

  // Reject follow-up date earlier than visit date
  const badFollowUpRes = await fetch(`${baseUrl}/field-operations/visits`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      customerId: custA1.id,
      loanId: loanA1.id,
      outcome: 'Follow-up Required',
      nextFollowUpDate: yesterday,
    }),
  });
  assert.equal(badFollowUpRes.status, 400);

  // Reject cross-collector visit creation (Collector 1 cannot visit Collector 2's customer)
  const crossCollectorRes = await fetch(`${baseUrl}/field-operations/visits`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      customerId: custA2.id,
      loanId: loanA2.id,
      outcome: 'Customer Unavailable',
    }),
  });
  assert.equal(crossCollectorRes.status, 403);

  // Create valid visit with explicit GPS consent and next follow-up date
  const createRes = await fetch(`${baseUrl}/field-operations/visits`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      customerId: custA1.id,
      loanId: loanA1.id,
      outcome: 'Payment Promised',
      notes: 'Customer requested evening collection',
      nextFollowUpDate: tomorrow,
      locationConsented: true,
      latitude: 13.0827,
      longitude: 80.2707,
      locationAccuracyM: 18,
    }),
  });
  const createBody = await createRes.json();
  assert.equal(createRes.status, 201, createBody.message);
  assert.equal(createBody.visit.customerAddress.includes('Chennai'), true);
  assert.equal(createBody.visit.locationConsented, true);
  assert.equal(createBody.visit.visitDate, today);
  const visitId = createBody.visit.id;

  // Collector 2 cannot see or complete Collector 1's follow-up
  const listCol2 = await fetch(`${baseUrl}/field-operations/visits`, {
    headers: { Authorization: `Bearer ${collectorA2Token}` },
  });
  assert.equal(listCol2.status, 200);
  const listCol2Body = await listCol2.json();
  assert.equal(listCol2Body.items.some((v) => v.id === visitId), false);

  const toggleForbidden = await fetch(
    `${baseUrl}/field-operations/visits/${visitId}/complete-followup`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${collectorA2Token}`,
      },
      body: JSON.stringify({ completed: true }),
    }
  );
  assert.equal(toggleForbidden.status, 403);

  // Collector 1 completes follow-up; Admin sees company-wide visits
  const toggleOk = await fetch(
    `${baseUrl}/field-operations/visits/${visitId}/complete-followup`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${collectorA1Token}`,
      },
      body: JSON.stringify({ completed: true }),
    }
  );
  assert.equal(toggleOk.status, 200);
  const toggleBody = await toggleOk.json();
  assert.equal(toggleBody.visit.followUpCompleted, true);

  const adminList = await fetch(`${baseUrl}/field-operations/visits?collectorId=${collectorA1Id}`, {
    headers: { Authorization: `Bearer ${adminAToken}` },
  });
  assert.equal(adminList.status, 200);
  const adminListBody = await adminList.json();
  assert.equal(adminListBody.items.length >= 1, true);
});

test('2. Promise-to-Pay enforces pending initialization, no duplicates, confirmed-payment auto-fulfillment, and Missed transitions', async () => {
  const today = getKolkataOffsetYmd(0);
  const yesterday = getKolkataOffsetYmd(-1);

  // Reject pre-setting Fulfilled without confirmed payment
  const preFulfilledRes = await fetch(`${baseUrl}/field-operations/promises`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      customerId: custA1.id,
      loanId: loanA1.id,
      promisedAmount: 4000,
      promisedDate: today,
      status: 'Fulfilled',
    }),
  });
  assert.equal(preFulfilledRes.status, 400);

  // Reject promise amount exceeding outstanding balance
  const exceedRes = await fetch(`${baseUrl}/field-operations/promises`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      customerId: custA1.id,
      loanId: loanA1.id,
      promisedAmount: 999999,
      promisedDate: today,
    }),
  });
  assert.equal(exceedRes.status, 400);

  // Create valid PTP for ₹5,000.00
  const ptpRes = await fetch(`${baseUrl}/field-operations/promises`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      customerId: custA1.id,
      loanId: loanA1.id,
      promisedAmount: 5000,
      promisedDate: today,
      notes: 'Customer committed ₹5000 today',
    }),
  });
  const ptpBody = await ptpRes.json();
  assert.equal(ptpRes.status, 201, ptpBody.message);
  assert.equal(ptpBody.promise.status, 'Pending');
  assert.equal(ptpBody.promise.amountPaid, 0);
  assert.equal(ptpBody.promise.remainingAmount, 5000);
  const promiseId = ptpBody.promise.id;

  // Prevent duplicate active promise on same loan
  const dupPtpRes = await fetch(`${baseUrl}/field-operations/promises`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      customerId: custA1.id,
      loanId: loanA1.id,
      promisedAmount: 1000,
      promisedDate: today,
    }),
  });
  assert.equal(dupPtpRes.status, 409);

  // Confirmed partial payment ₹2,000.00 via Cash -> updates PTP to Partially Fulfilled
  const pay1Res = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      loanId: loanA1.id,
      scheduleId: scheduleA1[0].id,
      paymentAmount: 2000,
      paymentDate: today,
      paymentMethodId: cashMethodId,
      remarks: 'Partial PTP payment',
    }),
  });
  assert.equal(pay1Res.status, 201);

  const listAfterPay1 = await fetch(`${baseUrl}/field-operations/promises`, {
    headers: { Authorization: `Bearer ${collectorA1Token}` },
  });
  const listAfterPay1Body = await listAfterPay1.json();
  const pAfter1 = listAfterPay1Body.items.find((x) => x.id === promiseId);
  assert.equal(pAfter1.status, 'Partially Fulfilled');
  assert.equal(pAfter1.amountPaid, 2000);
  assert.equal(pAfter1.remainingAmount, 3000);

  // Second confirmed payment ₹4,000.00 via UPI (₹2k finishes installment #1 due today + ₹2k advance on installment #2)
  const pay2Res = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      loanId: loanA1.id,
      scheduleId: scheduleA1[0].id,
      paymentAmount: 4000,
      paymentDate: today,
      paymentMethodId: upiMethodId,
      allowAdvanceAllocation: true,
      transactionReference: 'UPI-998877',
      remarks: 'Completes installment #1 + advance onto #2',
    }),
  });
  assert.equal(pay2Res.status, 201);

  const listAfterPay2 = await fetch(`${baseUrl}/field-operations/promises`, {
    headers: { Authorization: `Bearer ${collectorA1Token}` },
  });
  const listAfterPay2Body = await listAfterPay2.json();
  const pAfter2 = listAfterPay2Body.items.find((x) => x.id === promiseId);
  assert.equal(pAfter2.status, 'Fulfilled');
  assert.equal(pAfter2.amountPaid, 5000);
  assert.equal(pAfter2.remainingAmount, 0);

  // Create a second promise and simulate expiry before today -> Missed
  const ptp2Res = await fetch(`${baseUrl}/field-operations/promises`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      customerId: custA1.id,
      loanId: loanA1.id,
      promisedAmount: 2000,
      promisedDate: today,
    }),
  });
  assert.equal(ptp2Res.status, 201);
  const ptp2Id = (await ptp2Res.json()).promise.id;

  await dbConn.query(
    `UPDATE collector_promises_to_pay SET promised_date = ? WHERE id = ?`,
    [yesterday, ptp2Id]
  );

  const missedCheckRes = await fetch(`${baseUrl}/field-operations/promises?status=Missed`, {
    headers: { Authorization: `Bearer ${collectorA1Token}` },
  });
  assert.equal(missedCheckRes.status, 200);
  const missedCheckBody = await missedCheckRes.json();
  assert.equal(missedCheckBody.items.some((x) => x.id === ptp2Id && x.status === 'Missed'), true);
});

test('3. Daily Collection Targets & Performance separate advances from Due Today fulfillment accurately', async () => {
  const today = getKolkataOffsetYmd(0);

  // Collector cannot configure daily targets
  const colForbiddenRes = await fetch(`${baseUrl}/field-operations/targets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      collectorId: collectorA1Id,
      targetAmount: 10000,
    }),
  });
  assert.equal(colForbiddenRes.status, 403);

  // Manager sets Collector 1 daily target to ₹10,000.00
  const setTargetRes = await fetch(`${baseUrl}/field-operations/targets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerAToken}`,
    },
    body: JSON.stringify({
      collectorId: collectorA1Id,
      targetAmount: 10000,
      targetCollectionsCount: 3,
      effectiveDate: today,
      notes: 'Standard daily goal',
    }),
  });
  assert.equal(setTargetRes.status, 200);

  const perfRes = await fetch(`${baseUrl}/field-operations/performance/overview?date=${today}`, {
    headers: { Authorization: `Bearer ${collectorA1Token}` },
  });
  assert.equal(perfRes.status, 200);
  const perfBody = await perfRes.json();
  const m = perfBody.metrics;

  assert.equal(m.assignedCustomersCount, 1);
  assert.equal(m.todaysDueAmount, 4000);
  assert.equal(m.todaysTargetAmount, 10000);
  assert.equal(m.actualCollection, 6000);
  assert.equal(m.dueTodayCollectedOnTime, 4000);
  assert.equal(m.advanceCollected, 2000);
  assert.equal(m.remainingTarget, 4000);
  assert.equal(m.achievementPercentage, 60);
  assert.equal(m.dueFulfillmentPercentage, 100);
  assert.equal(m.successfulCollectionsCount, 3);
  assert.equal(m.missedCollectionsCount, 0);

  // Date-wise and collector-wise performance report
  const repRes = await fetch(
    `${baseUrl}/field-operations/performance/report?dateFrom=${today}&dateTo=${today}`,
    {
      headers: { Authorization: `Bearer ${managerAToken}` },
    }
  );
  assert.equal(repRes.status, 200);
  const repBody = await repRes.json();
  assert.equal(repBody.collectorRows.length >= 1, true);
  const col1Row = repBody.collectorRows.find((r) => r.collectorId === collectorA1Id);
  assert.equal(col1Row.actualCollection, 6000);
  assert.equal(col1Row.advanceCollected, 2000);
});

test('4. Daily Collection Settlement computes method totals, enforces mismatch explanations, prevents duplicates, and handles locked approval + authorized adjustments', async () => {
  const today = getKolkataOffsetYmd(0);

  const previewRes = await fetch(
    `${baseUrl}/field-operations/settlements/preview?businessDate=${today}`,
    {
      headers: { Authorization: `Bearer ${collectorA1Token}` },
    }
  );
  assert.equal(previewRes.status, 200);
  const previewBody = await previewRes.json();

  assert.equal(previewBody.expected.expectedTotalAmount, 6000);
  assert.equal(previewBody.expected.expectedCashAmount, 2000);
  assert.equal(previewBody.expected.expectedNonCashAmount, 4000);
  assert.equal(previewBody.expected.byCategory.Cash, 2000);
  assert.equal(previewBody.expected.byCategory.UPI, 4000);

  // Submitting mismatch without discrepancy reason fails (400)
  const badMismatchRes = await fetch(`${baseUrl}/field-operations/settlements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      businessDate: today,
      action: 'submit',
      actualCashHandedOver: 1900,
      actualNonCashReconciled: 4000,
      discrepancyReason: '',
    }),
  });
  assert.equal(badMismatchRes.status, 400);

  // Submit with valid discrepancy explanation -> Submitted
  const submitRes = await fetch(`${baseUrl}/field-operations/settlements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      businessDate: today,
      action: 'submit',
      actualCashHandedOver: 1900,
      actualNonCashReconciled: 4000,
      discrepancyReason: '₹100 coin bag handed separately to cashier',
      collectorNotes: 'Cash + UPI handed over at EOD',
    }),
  });
  const submitBody = await submitRes.json();
  assert.equal(submitRes.status, 200, submitBody.message);
  assert.equal(submitBody.settlement.status, 'Submitted');
  assert.equal(submitBody.settlement.cashDiscrepancy, -100);
  assert.equal(submitBody.settlement.totalDiscrepancy, -100);
  const settlementId = submitBody.settlement.id;

  // Collector cannot submit duplicate for same business date (409)
  const dupSubmitRes = await fetch(`${baseUrl}/field-operations/settlements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      businessDate: today,
      action: 'submit',
      actualCashHandedOver: 2000,
      actualNonCashReconciled: 4000,
    }),
  });
  assert.equal(dupSubmitRes.status, 409);

  // Collector cannot approve their own settlement (403)
  const colApproveRes = await fetch(
    `${baseUrl}/field-operations/settlements/${settlementId}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${collectorA1Token}`,
      },
      body: JSON.stringify({ status: 'Approved' }),
    }
  );
  assert.equal(colApproveRes.status, 403);

  // Manager approves settlement -> locks it
  const approveRes = await fetch(
    `${baseUrl}/field-operations/settlements/${settlementId}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerAToken}`,
      },
      body: JSON.stringify({
        status: 'Approved',
        reviewNotes: 'Cashier verified ₹1900 + ₹100 coin bag received',
      }),
    }
  );
  assert.equal(approveRes.status, 200);
  assert.equal((await approveRes.json()).settlement.status, 'Approved');

  // Cannot resubmit once Approved (409)
  const lockedRes = await fetch(`${baseUrl}/field-operations/settlements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerAToken}`,
    },
    body: JSON.stringify({
      businessDate: today,
      collectorId: collectorA1Id,
      action: 'submit',
      actualCashHandedOver: 2000,
      actualNonCashReconciled: 4000,
    }),
  });
  assert.equal(lockedRes.status, 409);

  // Authorized Admin adjustment creates audit entry & never alters confirmed `collections`
  const adjustRes = await fetch(
    `${baseUrl}/field-operations/settlements/${settlementId}/adjust`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAToken}`,
      },
      body: JSON.stringify({
        actualCashHandedOver: 2000,
        actualNonCashReconciled: 4000,
        adjustmentReason: 'Reconciled coin bag receipt after audit verification',
      }),
    }
  );
  const adjustBody = await adjustRes.json();
  assert.equal(adjustRes.status, 200, adjustBody.message);
  assert.equal(adjustBody.settlement.totalDiscrepancy, 0);
  assert.equal(adjustBody.settlement.adjustmentCount, 1);

  const detailRes = await fetch(
    `${baseUrl}/field-operations/settlements/${settlementId}`,
    {
      headers: { Authorization: `Bearer ${adminAToken}` },
    }
  );
  assert.equal(detailRes.status, 200);
  const detailBody = await detailRes.json();
  assert.equal(
    detailBody.auditLogs.some((l) => l.action === 'SETTLEMENT_AUTHORIZED_ADJUSTMENT'),
    true
  );

  // Underlying confirmed collections remain completely intact
  const [[colSumRow]] = await dbConn.query(
    `SELECT COALESCE(SUM(total_paid), 0) AS total
     FROM collections
     WHERE company_id = ? AND collector_id_snapshot = ? AND payment_date = ?`,
    [companyAId, collectorA1Id, today]
  );
  assert.equal(Number(colSumRow.total), 6000);
});

test('5. Tenant Isolation & Role Access reject Customers and isolate Companies strictly', async () => {
  // Customer cannot access field operations
  const custRes = await fetch(`${baseUrl}/field-operations/visits`, {
    headers: { Authorization: `Bearer ${customerA1Token}` },
  });
  assert.equal(custRes.status, 403);

  // Company B Admin sees zero visits, zero promises, zero settlements from Company A
  const [visitsB, promisesB, settlementsB] = await Promise.all([
    fetch(`${baseUrl}/field-operations/visits`, {
      headers: { Authorization: `Bearer ${adminBToken}` },
    }).then((r) => r.json()),
    fetch(`${baseUrl}/field-operations/promises`, {
      headers: { Authorization: `Bearer ${adminBToken}` },
    }).then((r) => r.json()),
    fetch(`${baseUrl}/field-operations/settlements`, {
      headers: { Authorization: `Bearer ${adminBToken}` },
    }).then((r) => r.json()),
  ]);

  assert.equal(visitsB.items.length, 0);
  assert.equal(promisesB.items.length, 0);
  assert.equal(settlementsB.items.length, 0);

  // Company B Admin cannot access Company A settlement ID directly (404)
  const listA = await fetch(`${baseUrl}/field-operations/settlements`, {
    headers: { Authorization: `Bearer ${adminAToken}` },
  }).then((r) => r.json());
  const companyASettlementId = listA.items[0].id;

  const crossDetailRes = await fetch(
    `${baseUrl}/field-operations/settlements/${companyASettlementId}`,
    {
      headers: { Authorization: `Bearer ${adminBToken}` },
    }
  );
  assert.equal(crossDetailRes.status, 404);
});

test('6. H1 & L2: Admin/Manager settlements require valid Active Collector ID and reject future business dates', async () => {
  const today = getKolkataOffsetYmd(0);
  const yesterday = getKolkataOffsetYmd(-1);
  const tomorrow = getKolkataOffsetYmd(1);

  for (const token of [collectorA1Token, managerAToken, adminAToken]) {
    const futRes = await fetch(`${baseUrl}/field-operations/settlements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        businessDate: tomorrow,
        collectorId: collectorA1Id,
        action: 'draft',
        actualCashHandedOver: 0,
        actualNonCashReconciled: 0,
      }),
    });
    assert.equal(futRes.status, 400);
  }

  for (const token of [adminAToken, managerAToken]) {
    const missingColRes = await fetch(`${baseUrl}/field-operations/settlements`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        businessDate: yesterday,
        action: 'draft',
        actualCashHandedOver: 0,
        actualNonCashReconciled: 0,
      }),
    });
    assert.equal(missingColRes.status, 400);
  }

  const nonColTargetRes = await fetch(`${baseUrl}/field-operations/settlements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      businessDate: yesterday,
      collectorId: collectorA1Id + 9999,
      action: 'draft',
      actualCashHandedOver: 0,
      actualNonCashReconciled: 0,
    }),
  });
  assert.equal(nonColTargetRes.status, 404);

  await dbConn.query(`UPDATE users SET status = 'Inactive' WHERE id = ?`, [collectorA2Id]);
  const inactiveColRes = await fetch(`${baseUrl}/field-operations/settlements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerAToken}`,
    },
    body: JSON.stringify({
      businessDate: yesterday,
      collectorId: collectorA2Id,
      action: 'draft',
      actualCashHandedOver: 0,
      actualNonCashReconciled: 0,
    }),
  });
  assert.equal(inactiveColRes.status, 400);
  await dbConn.query(`UPDATE users SET status = 'Active' WHERE id = ?`, [collectorA2Id]);

  const histRes = await fetch(`${baseUrl}/field-operations/settlements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerAToken}`,
    },
    body: JSON.stringify({
      businessDate: yesterday,
      collectorId: collectorA2Id,
      action: 'submit',
      actualCashHandedOver: 0,
      actualNonCashReconciled: 0,
    }),
  });
  assert.equal(histRes.status, 200);
  assert.equal((await histRes.json()).settlement.collectorId, collectorA2Id);

  const [[nonCollectorSettlements]] = await dbConn.query(
    `SELECT COUNT(*) AS cnt
     FROM collector_daily_settlements s
     INNER JOIN users u ON u.id = s.collector_id
     WHERE s.company_id = ? AND u.role <> 'Collector'`,
    [companyAId]
  );
  assert.equal(Number(nonCollectorSettlements.cnt), 0);
  assert.ok(today);
});

test('7. M2: Loan reassignment transfers active Pending/Partially Fulfilled PTPs cleanly and revokes previous Collector access', async () => {
  const today = getKolkataOffsetYmd(0);
  const tomorrow = getKolkataOffsetYmd(1);

  const b3 = await createVerifiedCustomerAndActiveLoan({
    name: 'Reassign Customer',
    mobile: '9880022003',
    username: 'fops_cust_3',
    collectorId: collectorA1Id,
    principalAmount: '9000',
    numberOfInstallments: 3,
    firstRepaymentDate: today,
  });

  const createPtpRes = await fetch(`${baseUrl}/field-operations/promises`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({
      customerId: b3.customer.id,
      loanId: b3.loan.id,
      promisedAmount: 3000,
      promisedDate: tomorrow,
    }),
  });
  assert.equal(createPtpRes.status, 201);
  const activePtpId = (await createPtpRes.json()).promise.id;

  const reassignRes = await fetch(`${baseUrl}/collections/loans/${b3.loan.id}/collector`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      collectorId: collectorA2Id,
      reason: 'Territory rotation',
    }),
  });
  assert.equal(reassignRes.status, 200);

  const col1Promises = await (
    await fetch(`${baseUrl}/field-operations/promises`, {
      headers: { Authorization: `Bearer ${collectorA1Token}` },
    })
  ).json();
  assert.equal(col1Promises.items.some((p) => p.id === activePtpId), false);

  const col1Cancel = await fetch(`${baseUrl}/field-operations/promises/${activePtpId}/cancel`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA1Token}`,
    },
    body: JSON.stringify({ reason: 'Old collector attempt' }),
  });
  assert.equal(col1Cancel.status, 403);

  const col2Promises = await (
    await fetch(`${baseUrl}/field-operations/promises?status=Pending`, {
      headers: { Authorization: `Bearer ${collectorA2Token}` },
    })
  ).json();
  assert.equal(col2Promises.items.some((p) => p.id === activePtpId && p.collectorId === collectorA2Id), true);

  const col2Dup = await fetch(`${baseUrl}/field-operations/promises`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA2Token}`,
    },
    body: JSON.stringify({
      customerId: b3.customer.id,
      loanId: b3.loan.id,
      promisedAmount: 1000,
      promisedDate: tomorrow,
    }),
  });
  assert.equal(col2Dup.status, 409);

  const col2Cancel = await fetch(`${baseUrl}/field-operations/promises/${activePtpId}/cancel`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA2Token}`,
    },
    body: JSON.stringify({ reason: 'Customer rescheduled' }),
  });
  assert.equal(col2Cancel.status, 200);

  const col1Historical = await (
    await fetch(`${baseUrl}/field-operations/promises?status=Fulfilled`, {
      headers: { Authorization: `Bearer ${collectorA1Token}` },
    })
  ).json();
  assert.equal(col1Historical.items.some((p) => p.loanId === loanA1.id), true);
});

test('8. M3: Performance distinguishes today pending dues from overdue missed EMIs and includes zero-activity target days', async () => {
  const today = getKolkataOffsetYmd(0);
  const twoDaysAgo = getKolkataOffsetYmd(-2);

  const col2PerfToday = await (
    await fetch(`${baseUrl}/field-operations/performance/overview?date=${today}`, {
      headers: { Authorization: `Bearer ${collectorA2Token}` },
    })
  ).json();
  assert.equal(col2PerfToday.metrics.pendingDueTodayCount, 2);
  assert.equal(col2PerfToday.metrics.missedCollectionsCount, 0);

  await dbConn.query(
    `UPDATE loan_repayment_schedules SET due_date = ? WHERE id = ?`,
    [twoDaysAgo, scheduleA1[2].id]
  );
  const col1PerfWithOverdue = await (
    await fetch(`${baseUrl}/field-operations/performance/overview?date=${today}`, {
      headers: { Authorization: `Bearer ${collectorA1Token}` },
    })
  ).json();
  assert.equal(col1PerfWithOverdue.metrics.missedCollectionsCount, 1);

  const targetPastRes = await fetch(`${baseUrl}/field-operations/targets`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      collectorId: collectorA1Id,
      targetAmount: 10000,
      effectiveDate: twoDaysAgo,
    }),
  });
  assert.equal(targetPastRes.status, 200);

  const reportRes = await fetch(
    `${baseUrl}/field-operations/performance/report?dateFrom=${twoDaysAgo}&dateTo=${today}&collectorId=${collectorA1Id}`,
    { headers: { Authorization: `Bearer ${managerAToken}` } }
  );
  assert.equal(reportRes.status, 200);
  const reportBody = await reportRes.json();

  const col1DailyRows = reportBody.dailyRows.filter((r) => r.collectorId === collectorA1Id);
  assert.equal(col1DailyRows.length, 3);
  const col1Summary = reportBody.collectorRows.find((r) => r.collectorId === collectorA1Id);
  assert.equal(col1Summary.totalTargetAcrossActiveDays, 30000);
  assert.equal(col1Summary.achievementPercentage, 20);
});

test('9. M5, L1 & L4: Custom staff role RBAC, scheduleId validation, and sanitized closure export work accurately', async () => {
  const today = getKolkataOffsetYmd(0);

  const foreignScheduleId = scheduleA1[0].id;
  const badVisitSched = await fetch(`${baseUrl}/field-operations/visits`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA2Token}`,
    },
    body: JSON.stringify({
      customerId: custA2.id,
      loanId: loanA2.id,
      scheduleId: foreignScheduleId,
      outcome: 'Follow-up Required',
    }),
  });
  assert.equal(badVisitSched.status, 400);

  const badPtpSched = await fetch(`${baseUrl}/field-operations/promises`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA2Token}`,
    },
    body: JSON.stringify({
      customerId: custA2.id,
      loanId: loanA2.id,
      scheduleId: foreignScheduleId,
      promisedAmount: 1000,
      promisedDate: today,
    }),
  });
  assert.equal(badPtpSched.status, 400);

  const customRoleRes = await fetch(`${baseUrl}/master-data/roles`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      roleName: 'Field Supervisor',
      description: 'Custom field operations role',
    }),
  });
  assert.equal(customRoleRes.status, 201);

  const grantRes = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Field Supervisor')}/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAToken}`,
      },
      body: JSON.stringify({
        grantedKeys: ['collections.view', 'collections.create', 'collections.edit'],
      }),
    }
  );
  assert.equal(grantRes.status, 200);

  const staffHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Custom Supervisor', 'fops_custom_sup', '9880011299', ?, 'Field Supervisor', 'Active')`,
    [companyAId, staffHash]
  );
  const customSupToken = (await loginAs('fops_custom_sup')).token;

  const customVisitsRes = await fetch(`${baseUrl}/field-operations/visits`, {
    headers: { Authorization: `Bearer ${customSupToken}` },
  });
  assert.equal(customVisitsRes.status, 200);

  const customReportForbidden = await fetch(
    `${baseUrl}/field-operations/performance/report`,
    { headers: { Authorization: `Bearer ${customSupToken}` } }
  );
  assert.equal(customReportForbidden.status, 403);

  const exportData = await companyClosureModel.collectSanitizedCompanyExportData(companyAId, dbConn);
  assert.equal(Array.isArray(exportData.records.collectorFieldVisits), true);
  assert.equal(exportData.records.collectorFieldVisits.length >= 1, true);
  assert.equal(Array.isArray(exportData.records.collectorPromisesToPay), true);
  assert.equal(exportData.records.collectorPromisesToPay.length >= 1, true);
  assert.equal(Array.isArray(exportData.records.collectorDailyTargets), true);
  assert.equal(exportData.records.collectorDailyTargets.length >= 1, true);
  assert.equal(Array.isArray(exportData.records.collectorDailySettlements), true);
  assert.equal(exportData.records.collectorDailySettlements.length >= 1, true);
  assert.equal(Array.isArray(exportData.records.collectorSettlementAuditLogs), true);
  assert.equal(exportData.records.collectorSettlementAuditLogs.length >= 1, true);
});

test('10. Cash-only handover auto-matches informational digital totals, enforces conditional cash difference explanation, and supports Confirm Received / Mark Discrepancy', async () => {
  const today = getKolkataOffsetYmd(0);
  const threeDaysAgo = getKolkataOffsetYmd(-3);

  // Create a cash payment for Collector 2 on threeDaysAgo + a UPI payment on today
  const cashPayRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA2Token}`,
    },
    body: JSON.stringify({
      loanId: loanA2.id,
      scheduleId: (
        await (
          await fetch(`${baseUrl}/loans/${loanA2.id}`, {
            headers: { Authorization: `Bearer ${adminAToken}` },
          })
        ).json()
      ).schedule[0].id,
      paymentAmount: 1500,
      paymentDate: threeDaysAgo,
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(cashPayRes.status, 201);

  const upiPayRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA2Token}`,
    },
    body: JSON.stringify({
      loanId: loanA2.id,
      scheduleId: (
        await (
          await fetch(`${baseUrl}/loans/${loanA2.id}`, {
            headers: { Authorization: `Bearer ${adminAToken}` },
          })
        ).json()
      ).schedule[0].id,
      paymentAmount: 1000,
      paymentDate: threeDaysAgo,
      paymentMethodId: upiMethodId,
    }),
  });
  assert.equal(upiPayRes.status, 201);

  // Submitting matching Cash WITHOUT actualNonCashReconciled & WITHOUT explanation succeeds with 0 difference
  const exactCashRes = await fetch(`${baseUrl}/field-operations/settlements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA2Token}`,
    },
    body: JSON.stringify({
      businessDate: threeDaysAgo,
      action: 'submit',
      actualCashHandedOver: 1500,
    }),
  });
  const exactBody = await exactCashRes.json();
  assert.equal(exactCashRes.status, 200, exactBody.message);
  assert.equal(exactBody.settlement.expectedCashAmount, 1500);
  assert.equal(exactBody.settlement.expectedNonCashAmount, 1000);
  assert.equal(exactBody.settlement.cashDiscrepancy, 0);
  assert.equal(exactBody.settlement.totalDiscrepancy, 0);

  // Manager marks discrepancy -> collector can resubmit corrected amount or mismatch with explanation
  const markDiscRes = await fetch(
    `${baseUrl}/field-operations/settlements/${exactBody.settlement.id}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerAToken}`,
      },
      body: JSON.stringify({
        status: 'Reconciliation Required',
        reviewNotes: 'Cashier requested denomination recount',
      }),
    }
  );
  assert.equal(markDiscRes.status, 200);

  // Resubmit mismatch without explanation fails (400)
  const noExplainRes = await fetch(`${baseUrl}/field-operations/settlements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA2Token}`,
    },
    body: JSON.stringify({
      businessDate: threeDaysAgo,
      action: 'submit',
      actualCashHandedOver: 1400,
      discrepancyReason: '',
    }),
  });
  assert.equal(noExplainRes.status, 400);

  // Resubmit mismatch with explanation succeeds, then Manager confirms received
  const withExplainRes = await fetch(`${baseUrl}/field-operations/settlements`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorA2Token}`,
    },
    body: JSON.stringify({
      businessDate: threeDaysAgo,
      action: 'submit',
      actualCashHandedOver: 1400,
      discrepancyReason: '₹100 note damaged, replacement pending',
    }),
  });
  assert.equal(withExplainRes.status, 200);

  const confirmRes = await fetch(
    `${baseUrl}/field-operations/settlements/${exactBody.settlement.id}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerAToken}`,
      },
      body: JSON.stringify({
        status: 'Approved',
        reviewNotes: 'Cash handover confirmed received.',
      }),
    }
  );
  assert.equal(confirmRes.status, 200);
  assert.equal((await confirmRes.json()).settlement.status, 'Approved');
  assert.ok(today);
});
