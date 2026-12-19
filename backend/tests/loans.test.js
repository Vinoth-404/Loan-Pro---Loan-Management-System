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
const systemSettingsModel = require('../src/models/systemSettingsModel');
const collectionService = require('../src/services/collectionService');
const { computeLoanSchedule } = require('../src/utils/loanCalculator');
const app = require('../src/app');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';
const KYC_STORAGE_ROOT = path.resolve(__dirname, '../storage/kyc');
const COLLATERAL_STORAGE_ROOT = path.resolve(
  __dirname,
  '../storage/loan-collaterals'
);
const DISB_STORAGE_ROOT = path.resolve(
  __dirname,
  '../storage/loan-disbursements'
);

const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let server;
let baseUrl;
let dbConn;

let adminToken;
let managerToken;
let collectorAToken;
let collectorBToken;
let adminUserId;
let managerUserId;
let collectorAId;
let collectorBId;
let inactiveCollectorId;
let docTypeId;
let loanTypeId;
let flatInterestId;
let reducingInterestId;
let dailyFreqId;
let weeklyFreqId;
let monthlyFreqId;
let bankMethodId;
let cashMethodId;

const cleanupCustomerIds = [];
const cleanupLoanIds = [];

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

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'loan management test suite setup');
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
  await seedRolesAndPermissions(pool);

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  const initRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'Loan Pro Test Loans',
        mobile: '9876543210',
        address: '10 Anna Salai, Chennai',
      },
      admin: {
        fullName: 'Loan Test Admin',
        username: 'loan_admin',
        mobile: '9876543211',
        password: 'StrongPassword@123',
      },
    }),
  });
  assert.equal(initRes.status, 201);
  const initBody = await initRes.json();
  const primaryCompanyId = initBody.company.id;

  const hash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES
       (?, 'Loan Manager', 'loan_mgr', '9000020001', ?, 'Manager', 'Active'),
       (?, 'Collector Alpha', 'loan_col_a', '9000020002', ?, 'Collector', 'Active'),
       (?, 'Collector Beta', 'loan_col_b', '9000020003', ?, 'Collector', 'Active'),
       (?, 'Collector Inactive', 'loan_col_inactive', '9000020004', ?, 'Collector', 'Inactive')`,
    [primaryCompanyId, hash, primaryCompanyId, hash, primaryCompanyId, hash, primaryCompanyId, hash]
  );

  const [[colA]] = await dbConn.query(
    `SELECT id FROM users WHERE username = 'loan_col_a' LIMIT 1`
  );
  const [[colB]] = await dbConn.query(
    `SELECT id FROM users WHERE username = 'loan_col_b' LIMIT 1`
  );
  const [[colInactive]] = await dbConn.query(
    `SELECT id FROM users WHERE username = 'loan_col_inactive' LIMIT 1`
  );
  collectorAId = colA.id;
  collectorBId = colB.id;
  inactiveCollectorId = colInactive.id;

  const adminLogin = await loginAs('loan_admin', 'StrongPassword@123');
  const managerLogin = await loginAs('loan_mgr');
  adminToken = adminLogin.token;
  adminUserId = adminLogin.user.id;
  managerToken = managerLogin.token;
  managerUserId = managerLogin.user.id;
  collectorAToken = (await loginAs('loan_col_a')).token;
  collectorBToken = (await loginAs('loan_col_b')).token;

  const docRes = await fetch(`${baseUrl}/master-data/document-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ name: 'Aadhaar Card', description: 'National ID' }),
  });
  assert.equal(docRes.status, 201);
  docTypeId = (await docRes.json()).item.id;

  const ltRes = await fetch(`${baseUrl}/master-data/loan-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ name: 'Personal Loan', description: 'Unsecured personal' }),
  });
  assert.equal(ltRes.status, 201);
  loanTypeId = (await ltRes.json()).item.id;

  const [[flatRow]] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE code = 'FLAT' LIMIT 1`
  );
  const [[redRow]] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE code = 'REDUCING_BALANCE' LIMIT 1`
  );
  const [[dRow]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE code = 'DAILY' LIMIT 1`
  );
  const [[wRow]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE code = 'WEEKLY' LIMIT 1`
  );
  const [[mRow]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE code = 'MONTHLY' LIMIT 1`
  );
  const [[bankRow]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE code = 'BANK' LIMIT 1`
  );
  const [[cashRow]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE code = 'CASH' LIMIT 1`
  );

  flatInterestId = flatRow.id;
  reducingInterestId = redRow.id;
  dailyFreqId = dRow.id;
  weeklyFreqId = wRow.id;
  monthlyFreqId = mRow.id;
  bankMethodId = bankRow.id;
  cashMethodId = cashRow.id;
});

test.after(async () => {
  await systemSettingsModel
    .updateLoanConfiguration(systemSettingsModel.DEFAULT_LOAN_CONFIG, dbConn)
    .catch(() => {});
  for (const cid of cleanupCustomerIds) {
    await fs
      .rm(path.join(KYC_STORAGE_ROOT, String(cid)), {
        recursive: true,
        force: true,
      })
      .catch(() => {});
  }
  for (const lid of cleanupLoanIds) {
    await fs
      .rm(path.join(COLLATERAL_STORAGE_ROOT, String(lid)), {
        recursive: true,
        force: true,
      })
      .catch(() => {});
    await fs
      .rm(path.join(DISB_STORAGE_ROOT, String(lid)), {
        recursive: true,
        force: true,
      })
      .catch(() => {});
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  if (dbConn) {
    await dbConn.end();
  }
  await closeDatabasePool();
});

test('1. Decimal-safe BigInt calculator computes exact Flat and Reducing Balance schedules across Daily, Weekly, and Monthly intervals', () => {
  // Flat Interest: Rs. 10,000 at 12% Yearly over 12 Monthly installments
  const flatMonthly = computeLoanSchedule({
    principalAmount: '10000.00',
    interestType: 'Flat',
    interestRate: '12',
    interestRatePeriod: 'Yearly',
    repaymentFrequency: 'MONTHLY',
    numberOfInstallments: 12,
    loanStartDate: '2026-01-31',
    firstRepaymentDate: '2026-01-31',
    processingFeeType: 'percentage',
    processingFeeRate: '2',
  });
  assert.equal(flatMonthly.totalInterestDecimal, '1200.00');
  assert.equal(flatMonthly.totalPayableDecimal, '11200.00');
  assert.equal(flatMonthly.processingFeeAmountDecimal, '200.00');
  // Calendar clamping check: Jan 31 -> Feb 28 -> Mar 31
  assert.equal(flatMonthly.installments[0].dueDate, '2026-01-31');
  assert.equal(flatMonthly.installments[1].dueDate, '2026-02-28');
  assert.equal(flatMonthly.installments[2].dueDate, '2026-03-31');
  assert.equal(
    flatMonthly.installments[flatMonthly.installments.length - 1].closingPrincipal,
    '0.00'
  );

  // Exact sum invariant (zero floating-point paisa drift)
  const flatPrincipalSum = flatMonthly.installments.reduce(
    (s, r) => s + r.principalDuePaise,
    0n
  );
  assert.equal(flatPrincipalSum, flatMonthly.principalPaise);

  // Reducing Balance: Rs. 50,000 at 2% Monthly over 6 Monthly installments
  const reducingMonthly = computeLoanSchedule({
    principalAmount: '50000',
    interestType: 'Reducing Balance',
    interestRate: '2',
    interestRatePeriod: 'Monthly',
    repaymentFrequency: 'MONTHLY',
    numberOfInstallments: 6,
    loanStartDate: '2026-03-01',
    firstRepaymentDate: '2026-04-01',
  });
  assert.equal(reducingMonthly.installments.length, 6);
  const redPrincipalSum = reducingMonthly.installments.reduce(
    (s, r) => s + r.principalDuePaise,
    0n
  );
  assert.equal(redPrincipalSum, reducingMonthly.principalPaise);
  assert.equal(reducingMonthly.installments[5].closingPrincipal, '0.00');
  assert.ok(reducingMonthly.totalInterestPaise < 600000n); // Less than flat 6*2%*50000 = 6000

  // Weekly & Daily schedules
  const flatWeekly = computeLoanSchedule({
    principalAmount: '14000',
    interestType: 'Flat',
    interestRate: '26',
    interestRatePeriod: 'Yearly',
    repaymentFrequency: 'WEEKLY',
    numberOfInstallments: 10,
    loanStartDate: '2026-05-01',
    firstRepaymentDate: '2026-05-08',
  });
  assert.equal(flatWeekly.installments[0].dueDate, '2026-05-08');
  assert.equal(flatWeekly.installments[1].dueDate, '2026-05-15');
  assert.equal(flatWeekly.maturityDate, '2026-07-10');

  const reducingDaily = computeLoanSchedule({
    principalAmount: '10000',
    interestType: 'Reducing Balance',
    interestRate: '0.1',
    interestRatePeriod: 'Daily',
    repaymentFrequency: 'DAILY',
    numberOfInstallments: 30,
    loanStartDate: '2026-05-01',
    firstRepaymentDate: '2026-05-02',
  });
  assert.equal(reducingDaily.installments.length, 30);
  assert.equal(reducingDaily.installments[0].dueDate, '2026-05-02');
  assert.equal(reducingDaily.installments[29].dueDate, '2026-05-31');
  assert.equal(reducingDaily.installments[29].closingPrincipal, '0.00');

  // Negative & invalid date guards
  assert.throws(
    () =>
      computeLoanSchedule({
        principalAmount: '-5000',
        interestType: 'Flat',
        interestRate: '10',
        interestRatePeriod: 'Yearly',
        repaymentFrequency: 'MONTHLY',
        numberOfInstallments: 6,
        loanStartDate: '2026-05-01',
        firstRepaymentDate: '2026-06-01',
      }),
    /cannot be negative/i
  );

  assert.throws(
    () =>
      computeLoanSchedule({
        principalAmount: '5000',
        interestType: 'Flat',
        interestRate: '10',
        interestRatePeriod: 'Yearly',
        repaymentFrequency: 'MONTHLY',
        numberOfInstallments: 6,
        loanStartDate: '2026-05-10',
        firstRepaymentDate: '2026-05-01',
      }),
    /cannot be earlier/i
  );
});

test('2. Enforces KYC-verified customer rule, mandatory guarantor configuration, encryption, and Draft->Approval->Disbursement->Active lifecycle', async () => {
  // Create customer (starts as Pending Verification)
  const createCustRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Ramesh Loan Borrower',
      mobileNumber: '9876507001',
      city: 'Chennai',
      assignedCollectorId: collectorAId,
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '112233445566',
          fileName: 'aadhaar.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(createCustRes.status, 201);
  const custData = await createCustRes.json();
  const customerId = custData.customer.id;
  cleanupCustomerIds.push(customerId);
  assert.equal(custData.customer.kycStatus, 'Pending Verification');

  const profileFetch = await fetch(`${baseUrl}/customers/${customerId}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const kycDocId = (await profileFetch.json()).kycDocuments[0].id;

  // Unverified KYC customer cannot get a loan
  const unverifiedLoanRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      customerId,
      loanTypeId,
      principalAmount: '25000',
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      interestRate: '12',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 12,
      numberOfInstallments: 12,
      loanStartDate: '2026-06-01',
      firstRepaymentDate: '2026-07-01',
    }),
  });
  assert.equal(unverifiedLoanRes.status, 400);
  assert.match((await unverifiedLoanRes.json()).message, /Verified KYC/i);

  // Verify KYC
  const verifyKycRes = await fetch(
    `${baseUrl}/customers/${customerId}/kyc/${kycDocId}/approve`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(verifyKycRes.status, 200);

  // Set mandatory guarantor + 2% processing fee configuration
  await systemSettingsModel.updateLoanConfiguration(
    {
      guarantorMode: 'mandatory',
      processingFeeType: 'percentage',
      processingFeeValue: '2.00',
      lateFeeType: 'flat',
      lateFeeValue: '100.00',
    },
    dbConn
  );

  // Missing guarantor blocked under mandatory policy
  const missingGuarantorRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      customerId,
      loanTypeId,
      principalAmount: '25000',
      interestType: 'Reducing Balance',
      interestTypeId: reducingInterestId,
      interestRate: '18',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 6,
      numberOfInstallments: 6,
      loanStartDate: '2026-06-01',
      firstRepaymentDate: '2026-07-01',
    }),
  });
  assert.equal(missingGuarantorRes.status, 400);
  assert.match((await missingGuarantorRes.json()).message, /Guarantor/i);

  // Manager creates Draft loan with guarantor + collateral + supporting file
  const createDraftRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      customerId,
      loanTypeId,
      principalAmount: '30000',
      interestType: 'Reducing Balance',
      interestTypeId: reducingInterestId,
      interestRate: '12',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 6,
      numberOfInstallments: 6,
      loanStartDate: '2026-06-01',
      firstRepaymentDate: '2026-07-01',
      preferredDisbursementMethodId: bankMethodId,
      guarantor: {
        fullName: 'Meena Guarantor',
        mobileNumber: '9876507999',
        relationship: 'Spouse',
        address: 'Chennai',
        idDocumentTypeId: docTypeId,
        idDocumentNumber: '887766554433',
      },
      collaterals: [
        {
          securityType: 'Gold Chain',
          estimatedValue: '45000',
          verificationStatus: 'Pending',
          document: {
            fileName: 'gold-receipt.png',
            dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
          },
        },
      ],
      submitForApproval: false,
    }),
  });
  assert.equal(createDraftRes.status, 201);
  const draftBody = await createDraftRes.json();
  const loanId = draftBody.loan.id;
  cleanupLoanIds.push(loanId);
  assert.equal(draftBody.loan.status, 'Draft');
  assert.equal(draftBody.loan.processingFeeAmount, 600);
  assert.equal(draftBody.guarantors[0].idNumberMasked, '********4433');
  assert.equal(draftBody.collaterals.length, 1);

  // Verify guarantor ID is encrypted at rest in DB
  const [[rawGuarantor]] = await dbConn.query(
    'SELECT id_number_encrypted FROM loan_guarantors WHERE loan_id = ? LIMIT 1',
    [loanId]
  );
  assert.ok(rawGuarantor.id_number_encrypted.startsWith('v1:'));
  assert.ok(!rawGuarantor.id_number_encrypted.includes('887766554433'));

  // Edit draft terms before submission
  const editDraftRes = await fetch(`${baseUrl}/loans/${loanId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      loanTypeId,
      principalAmount: '20000',
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      interestRate: '12',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: weeklyFreqId,
      loanTenure: 10,
      numberOfInstallments: 10,
      loanStartDate: '2026-06-01',
      firstRepaymentDate: '2026-06-08',
      guarantor: {
        fullName: 'Meena Guarantor',
        mobileNumber: '9876507999',
        relationship: 'Spouse',
      },
    }),
  });
  assert.equal(editDraftRes.status, 200);
  assert.equal((await editDraftRes.json()).schedule.length, 10);

  // Submit Draft -> Pending Approval
  const submitRes = await fetch(`${baseUrl}/loans/${loanId}/submit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(submitRes.status, 200);
  assert.equal((await submitRes.json()).loan.status, 'Pending Approval');

  // Maker-checker: Creator (Manager) CANNOT approve own loan
  const selfApproveRes = await fetch(`${baseUrl}/loans/${loanId}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({ remarks: 'Self approve attempt' }),
  });
  assert.equal(selfApproveRes.status, 403);

  // Another authorized user (Admin) approves -> locks terms
  const approveRes = await fetch(`${baseUrl}/loans/${loanId}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ remarks: 'Approved after verification' }),
  });
  assert.equal(approveRes.status, 200);
  const approvedBody = await approveRes.json();
  assert.equal(approvedBody.loan.status, 'Approved');
  assert.ok(approvedBody.loan.termsLockedAt);

  // Cannot mutate approved terms directly via PUT
  const lockedEditRes = await fetch(`${baseUrl}/loans/${loanId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      loanTypeId,
      principalAmount: '99999',
      interestType: 'Flat',
      interestRate: '5',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 6,
      numberOfInstallments: 6,
      loanStartDate: '2026-06-01',
      firstRepaymentDate: '2026-07-01',
    }),
  });
  assert.equal(lockedEditRes.status, 400);

  // Approved -> Disbursement Pending -> Disbursed (with supporting proof) -> Active
  const pendDisbRes = await fetch(
    `${baseUrl}/loans/${loanId}/disbursement-pending`,
    { method: 'POST', headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(pendDisbRes.status, 200);
  assert.equal((await pendDisbRes.json()).loan.status, 'Disbursement Pending');

  const disbRes = await fetch(`${baseUrl}/loans/${loanId}/disburse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      paymentMethodId: bankMethodId,
      transactionReference: 'UTR-2026-0001',
      disbursementDate: '2026-06-02',
      remarks: 'NEFT completed',
      proofFile: {
        fileName: 'utr-slip.png',
        dataUrl: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
      },
    }),
  });
  assert.equal(disbRes.status, 200);
  const disbBody = await disbRes.json();
  assert.equal(disbBody.loan.status, 'Disbursed');
  assert.equal(disbBody.disbursement.transactionReference, 'UTR-2026-0001');
  assert.equal(disbBody.disbursement.hasProof, true);

  // Disbursed cannot be cancelled
  const cancelDisbursedRes = await fetch(`${baseUrl}/loans/${loanId}/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ cancellationReason: 'Attempted late cancel' }),
  });
  assert.equal(cancelDisbursedRes.status, 400);

  // Activate loan -> Active
  const activateRes = await fetch(`${baseUrl}/loans/${loanId}/activate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(activateRes.status, 200);
  const activeBody = await activateRes.json();
  assert.equal(activeBody.loan.status, 'Active');
  assert.ok(activeBody.loan.pendingAmount > 20000);
  assert.ok(activeBody.auditLogs.length >= 6);

  // Authorized correction logs audit entry without touching principal/rate
  const corrRes = await fetch(`${baseUrl}/loans/${loanId}/correction`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      assignedCollectorId: collectorBId,
      remarks: 'Handed over to Collector Beta',
      correctionReason: 'Route balancing after activation',
    }),
  });
  assert.equal(corrRes.status, 200);
  const corrBody = await corrRes.json();
  assert.equal(corrBody.loan.assignedCollectorId, collectorBId);
  assert.ok(
    corrBody.auditLogs.some((l) => l.eventType === 'AUTHORIZED_CORRECTION')
  );

  // Customer Profile reflects live DB Loan History + Financial Overview + Collateral
  const custProfileRes = await fetch(`${baseUrl}/customers/${customerId}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(custProfileRes.status, 200);
  const custProfile = await custProfileRes.json();
  assert.equal(custProfile.financialSummary.totalLoans, 1);
  assert.equal(custProfile.financialSummary.totalBorrowed, 20000);
  assert.equal(custProfile.loanHistory.length, 1);
  assert.equal(custProfile.collaterals.length, 1);
});

test('3. Rejection, cancellation, duplicate transaction ref, and role-based scope (Collector & Customer)', async () => {
  await systemSettingsModel.updateLoanConfiguration(
    {
      guarantorMode: 'not_required',
      processingFeeType: 'flat',
      processingFeeValue: '0.00',
      lateFeeType: 'none',
      lateFeeValue: '0.00',
    },
    dbConn
  );

  // Create second customer (assigned to Collector A) with KYC verified
  const c2Res = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Sita Borrower',
      mobileNumber: '9876507002',
      assignedCollectorId: collectorAId,
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '223344556677',
          fileName: 'id.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(c2Res.status, 201);
  const c2Data = await c2Res.json();
  cleanupCustomerIds.push(c2Data.customer.id);

  const c2Profile = await (
    await fetch(`${baseUrl}/customers/${c2Data.customer.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();

  await fetch(
    `${baseUrl}/customers/${c2Data.customer.id}/kyc/${c2Profile.kycDocuments[0].id}/approve`,
    { method: 'PATCH', headers: { Authorization: `Bearer ${adminToken}` } }
  );

  // Assign Customer 2 to Collector Alpha via official collector assignment endpoint
  const assignColRes = await fetch(
    `${baseUrl}/customers/${c2Data.customer.id}/collector`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        collectorId: collectorAId,
        reason: 'Assigned field collector for Sita',
      }),
    }
  );
  assert.equal(assignColRes.status, 200);

  // Register password login for Sita Borrower so we can test Customer role scope directly
  await dbConn.query(
    `UPDATE users SET password_hash = ?, force_password_change = 0 WHERE id = ?`,
    [await bcrypt.hash('Strong@123', 10), c2Data.customer.userId]
  );
  const customerToken = (await loginAs('9876507002')).token;

  // Create loan submitted immediately (not_required guarantor mode works without guarantor)
  const loan2Res = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      customerId: c2Data.customer.id,
      loanTypeId,
      principalAmount: '15000',
      interestType: 'Flat',
      interestRate: '1',
      interestRatePeriod: 'Daily',
      repaymentFrequencyId: dailyFreqId,
      loanTenure: 15,
      numberOfInstallments: 15,
      loanStartDate: '2026-07-01',
      firstRepaymentDate: '2026-07-01',
      assignedCollectorId: collectorAId,
      submitForApproval: true,
    }),
  });
  assert.equal(loan2Res.status, 201);
  const loan2Id = (await loan2Res.json()).loan.id;
  cleanupLoanIds.push(loan2Id);

  // Reject without reason -> 400
  const badRejectRes = await fetch(`${baseUrl}/loans/${loan2Id}/reject`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({ rejectionReason: 'No' }),
  });
  assert.equal(badRejectRes.status, 400);

  // Reject with valid reason -> Rejected
  const rejectRes = await fetch(`${baseUrl}/loans/${loan2Id}/reject`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      rejectionReason: 'Incomplete income stability verification',
    }),
  });
  assert.equal(rejectRes.status, 200);
  assert.equal((await rejectRes.json()).loan.status, 'Rejected');

  // Create third loan -> Approved -> Duplicate UTR blocked -> Cancelled
  const loan3Res = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      customerId: c2Data.customer.id,
      loanTypeId,
      principalAmount: '10000',
      interestType: 'Flat',
      interestRate: '10',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 6,
      numberOfInstallments: 6,
      loanStartDate: '2026-07-01',
      firstRepaymentDate: '2026-08-01',
      submitForApproval: true,
    }),
  });
  const loan3Id = (await loan3Res.json()).loan.id;
  cleanupLoanIds.push(loan3Id);

  await fetch(`${baseUrl}/loans/${loan3Id}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({}),
  });
  await fetch(`${baseUrl}/loans/${loan3Id}/disbursement-pending`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });

  // Duplicate transaction reference used on loan 1 must return 409
  const dupTxRes = await fetch(`${baseUrl}/loans/${loan3Id}/disburse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      paymentMethodId: bankMethodId,
      transactionReference: 'UTR-2026-0001',
      disbursementDate: '2026-07-02',
    }),
  });
  assert.equal(dupTxRes.status, 409);

  // Cancel loan 3 -> Cancelled
  const cancelRes = await fetch(`${baseUrl}/loans/${loan3Id}/cancel`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ cancellationReason: 'Customer withdrew request' }),
  });
  assert.equal(cancelRes.status, 200);
  assert.equal((await cancelRes.json()).loan.status, 'Cancelled');

  // RBAC: Collector A sees Sita's loans (assigned) but NOT Loan 1 (reassigned to Collector B)
  const colListRes = await fetch(`${baseUrl}/loans`, {
    headers: { Authorization: `Bearer ${collectorAToken}` },
  });
  assert.equal(colListRes.status, 200);
  const colItems = (await colListRes.json()).items;
  assert.ok(colItems.some((item) => item.id === loan2Id));
  assert.ok(!colItems.some((item) => item.id === cleanupLoanIds[0]));

  const colDeniedRes = await fetch(`${baseUrl}/loans/${cleanupLoanIds[0]}`, {
    headers: { Authorization: `Bearer ${collectorAToken}` },
  });
  assert.equal(colDeniedRes.status, 403);

  // Collector cannot approve loans by default (missing loans.edit)
  const colApproveDenied = await fetch(`${baseUrl}/loans/${loan2Id}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorAToken}`,
    },
    body: JSON.stringify({}),
  });
  assert.equal(colApproveDenied.status, 403);

  // Customer sees ONLY own loans, cannot view Loan 1, and cannot create loans
  const custListRes = await fetch(`${baseUrl}/loans`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(custListRes.status, 200);
  const custLoans = (await custListRes.json()).items;
  assert.equal(custLoans.length, 2);
  assert.ok(custLoans.every((l) => l.customerId === c2Data.customer.id));

  const custOtherDenied = await fetch(`${baseUrl}/loans/${cleanupLoanIds[0]}`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(custOtherDenied.status, 403);

  const custCreateDenied = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${customerToken}`,
    },
    body: JSON.stringify({ customerId: c2Data.customer.id, principalAmount: '1000' }),
  });
  assert.equal(custCreateDenied.status, 403);
});

test('4. Outstanding balance calculation across unpaid, partial, fully paid, failed/pending, and interest-bearing loans', async () => {
  const customerId = cleanupCustomerIds[0];
  const [[adminUserRow]] = await dbConn.query(
    `SELECT id FROM users WHERE username = 'loan_admin' LIMIT 1`
  );
  const adminUserId = adminUserRow.id;

  // Scenario 1 & 5: ₹1,00,000 interest-bearing loan (12% yearly Flat, 12 monthly installments -> ₹1,12,000 payable) with ₹0 paid
  const createHundredKRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      customerId,
      loanTypeId,
      principalAmount: '100000',
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      interestRate: '12',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 12,
      numberOfInstallments: 12,
      loanStartDate: '2026-08-01',
      firstRepaymentDate: '2026-09-01',
      preferredDisbursementMethodId: cashMethodId,
      submitForApproval: true,
    }),
  });
  assert.equal(createHundredKRes.status, 201);
  const createdLoan = await createHundredKRes.json();
  const hundredKLoanId = createdLoan.loan.id;
  cleanupLoanIds.push(hundredKLoanId);

  // Even before disbursement, Balance Amount equals full Total Payable (₹1,12,000), NOT ₹0 or ₹1,00,000
  assert.equal(createdLoan.loan.principalAmount, 100000);
  assert.equal(createdLoan.loan.totalPayable, 112000);
  assert.equal(createdLoan.loan.totalPaid, 0);
  assert.equal(createdLoan.loan.outstandingAmount, 112000);

  // Also verify historical DB rows with stale outstanding_amount = 0.00 still report ₹1,12,000 cleanly on list & details
  await dbConn.query(
    'UPDATE loans SET outstanding_amount = 0.00 WHERE id = ?',
    [hundredKLoanId]
  );

  const listZeroPaidRes = await fetch(
    `${baseUrl}/loans?search=${createdLoan.loan.loanCode}`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(listZeroPaidRes.status, 200);
  const listedUnpaid = (await listZeroPaidRes.json()).items[0];
  assert.equal(listedUnpaid.principalAmount, 100000);
  assert.equal(listedUnpaid.totalPayable, 112000);
  assert.equal(listedUnpaid.totalPaid, 0);
  assert.equal(listedUnpaid.outstandingAmount, 112000);

  // Move to Approved -> Disbursement Pending -> Disbursed -> Active
  await fetch(`${baseUrl}/loans/${hundredKLoanId}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({}),
  });
  await fetch(`${baseUrl}/loans/${hundredKLoanId}/disbursement-pending`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  await fetch(`${baseUrl}/loans/${hundredKLoanId}/disburse`, {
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
  const actRes = await fetch(`${baseUrl}/loans/${hundredKLoanId}/activate`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(actRes.status, 200);
  const activeDetail = await actRes.json();
  const schedule = activeDetail.schedule;
  assert.equal(schedule.length, 12);

  // Scenario 2: Partial payment (₹5,000 on first installment while remaining installments remain Pending/Upcoming)
  const partialPayRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: schedule[0].id,
      paymentAmount: '5000.00',
      paymentDate: '2026-09-01',
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(partialPayRes.status, 201);

  // Scenario 4: Failed mid-transaction payment must NOT reduce outstanding balance
  const [[compRow]] = await dbConn.query('SELECT id FROM companies ORDER BY id ASC LIMIT 1');
  await assert.rejects(
    () =>
      collectionService.recordPayment({
        payload: {
          scheduleId: schedule[1].id,
          paymentAmount: '4000.00',
          paymentDate: '2026-09-01',
          paymentMethodId: cashMethodId,
          idempotencyKey: 'loan-balance-failed-tx',
        },
        auth: { userId: adminUserId, role: 'Admin', companyId: compRow.id },
        _afterInsertHook: async () => {
          throw new Error('Simulated payment gateway failure');
        },
      }),
    /Simulated payment gateway failure/
  );

  const listPartial = (
    await (
      await fetch(`${baseUrl}/loans?search=${createdLoan.loan.loanCode}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()
  ).items[0];
  const detailPartial = (
    await (
      await fetch(`${baseUrl}/loans/${hundredKLoanId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()
  ).loan;
  const custHistoryPartial = (
    await (
      await fetch(`${baseUrl}/customers/${customerId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()
  ).loanHistory.find((item) => item.id === hundredKLoanId);

  assert.equal(listPartial.totalPaid, 5000);
  assert.equal(listPartial.outstandingAmount, 107000);
  assert.equal(detailPartial.totalPaid, 5000);
  assert.equal(detailPartial.outstandingAmount, 107000);
  assert.equal(custHistoryPartial.pendingAmount, 107000);

  // Scenario 3: Fully paid loan across all 12 installments displays ₹0 balance
  const refreshedDetail = await (
    await fetch(`${baseUrl}/loans/${hundredKLoanId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  for (const row of refreshedDetail.schedule) {
    if (Number(row.remainingAmount) <= 0) continue;
    const payRest = await fetch(`${baseUrl}/collections/payments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        scheduleId: row.id,
        paymentAmount: String(row.remainingAmount),
        paymentDate: '2026-09-02',
        paymentMethodId: cashMethodId,
      }),
    });
    assert.equal(payRest.status, 201);
  }

  const listClosed = (
    await (
      await fetch(`${baseUrl}/loans?search=${createdLoan.loan.loanCode}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()
  ).items[0];
  const detailClosed = (
    await (
      await fetch(`${baseUrl}/loans/${hundredKLoanId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()
  ).loan;
  assert.equal(listClosed.status, 'Closed');
  assert.equal(listClosed.totalPaid, 112000);
  assert.equal(listClosed.outstandingAmount, 0);
  assert.equal(detailClosed.outstandingAmount, 0);

  // Never negative balance even if recorded total_paid exceeds total_payable
  await dbConn.query('UPDATE loans SET status = ? WHERE id = ?', [
    'Active',
    hundredKLoanId,
  ]);
  await dbConn.query(
    `INSERT INTO collections (
      receipt_number, loan_id, schedule_id, customer_id, payment_method_id,
      loan_code, payment_method_name, installment_number, payment_date,
      principal_paid, interest_paid, penalty_paid, amount_paid, total_paid,
      remaining_installment_balance, remaining_loan_balance, recorded_by
    ) VALUES (?, ?, ?, ?, ?, ?, 'Cash', 12, '2026-09-03', 100.00, 0.00, 0.00, 100.00, 100.00, 0.00, 0.00, ?)`,
    [
      'RCP-OVERPAY-1',
      hundredKLoanId,
      schedule[11].id,
      customerId,
      cashMethodId,
      createdLoan.loan.loanCode,
      adminUserId,
    ]
  );
  const overpaidLoan = (
    await (
      await fetch(`${baseUrl}/loans/${hundredKLoanId}`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      })
    ).json()
  ).loan;
  assert.equal(overpaidLoan.outstandingAmount, 0);
});
test('5. Admin can approve a loan created by the same Admin without automatic disbursement or activation', async () => {
  const customerId = cleanupCustomerIds[0];
  const { user: adminUser } = await loginAs(
    'loan_admin',
    'StrongPassword@123'
  );

  // Admin creates a loan
  const createRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      customerId,
      loanTypeId,
      principalAmount: '12000',
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      interestRate: '10',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 6,
      numberOfInstallments: 6,
      loanStartDate: '2026-09-01',
      firstRepaymentDate: '2026-10-01',
      preferredDisbursementMethodId: cashMethodId,
      submitForApproval: true,
    }),
  });

  assert.equal(createRes.status, 201);

  const created = await createRes.json();
  const loanId = created.loan.id;
  cleanupLoanIds.push(loanId);

  assert.equal(created.loan.status, 'Pending Approval');

  // Same Admin approves their own loan
  const approveRes = await fetch(`${baseUrl}/loans/${loanId}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ remarks: 'Admin self-approval test' }),
  });

  assert.equal(approveRes.status, 200);

  const approved = await approveRes.json();

  assert.equal(approved.loan.status, 'Approved');
  assert.equal(Number(approved.loan.approvedById), Number(adminUser.id));
  assert.ok(approved.loan.approvedAt);
  assert.ok(approved.loan.termsLockedAt);

  // Approval must not automatically disburse or activate the loan
  assert.equal(approved.loan.disbursedAt, null);
  assert.equal(approved.loan.activatedAt, null);
});

test('6. Enforces loan-level collector assignment across creation, Draft edit, Manage Collector API, RBAC, and strict Collector scope', async () => {
  const custWithLegacyColId = cleanupCustomerIds[1]; // Has customers.assigned_collector_id = collectorAId
  const baseLoanPayload = {
    customerId: custWithLegacyColId,
    loanTypeId,
    principalAmount: '10000',
    interestType: 'Flat',
    interestTypeId: flatInterestId,
    interestRate: '10',
    interestRatePeriod: 'Yearly',
    repaymentFrequencyId: monthlyFreqId,
    loanTenure: 6,
    numberOfInstallments: 6,
    loanStartDate: '2026-10-01',
    firstRepaymentDate: '2026-11-01',
    preferredDisbursementMethodId: cashMethodId,
  };

  // 1. Creation without assignedCollectorId defaults to NULL (must NOT inherit customer.assignedCollectorId)
  const unassignedRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify(baseLoanPayload),
  });
  assert.equal(unassignedRes.status, 201);
  const unassignedLoan = (await unassignedRes.json()).loan;
  cleanupLoanIds.push(unassignedLoan.id);
  assert.equal(unassignedLoan.assignedCollectorId, null);
  assert.equal(unassignedLoan.assignedCollectorName, '');

  // Unassigned loan is inaccessible to Collectors even when legacy customer.assigned_collector_id matches
  const colUnassignedRes = await fetch(`${baseUrl}/loans/${unassignedLoan.id}`, {
    headers: { Authorization: `Bearer ${collectorAToken}` },
  });
  assert.equal(colUnassignedRes.status, 403);

  // 2 & 3. Same customer supports two loans assigned to different Collectors independently
  const loanARes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      ...baseLoanPayload,
      assignedCollectorId: collectorAId,
    }),
  });
  assert.equal(loanARes.status, 201);
  const loanA = (await loanARes.json()).loan;
  cleanupLoanIds.push(loanA.id);
  assert.equal(loanA.assignedCollectorId, collectorAId);

  const loanBRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      ...baseLoanPayload,
      assignedCollectorId: collectorBId,
    }),
  });
  assert.equal(loanBRes.status, 201);
  const loanB = (await loanBRes.json()).loan;
  cleanupLoanIds.push(loanB.id);
  assert.equal(loanB.assignedCollectorId, collectorBId);

  // 4 & 5. Inactive Collector and invalid roles rejected on creation
  for (const invalidTarget of [inactiveCollectorId, adminUserId, managerUserId, 999999]) {
    const badRes = await fetch(`${baseUrl}/loans`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        ...baseLoanPayload,
        assignedCollectorId: invalidTarget,
      }),
    });
    assert.equal(badRes.status, 400);
  }

  // 6-9. Draft Edit supports assigning, changing, removing, and preserving omitted field
  // Assign Collector to Unassigned Draft using partial collector-only payload (preserves principal & tenure)
  const draftAssignRes = await fetch(`${baseUrl}/loans/${unassignedLoan.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({ assignedCollectorId: collectorAId }),
  });
  assert.equal(draftAssignRes.status, 200);
  const draftAssigned = await draftAssignRes.json();
  assert.equal(draftAssigned.loan.assignedCollectorId, collectorAId);
  assert.equal(draftAssigned.loan.principalAmount, 10000);

  // Full Draft edit omitting assignedCollectorId preserves collectorAId
  const draftPreserveRes = await fetch(`${baseUrl}/loans/${unassignedLoan.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      ...baseLoanPayload,
      principalAmount: '12000',
    }),
  });
  assert.equal(draftPreserveRes.status, 200);
  const draftPreserved = await draftPreserveRes.json();
  assert.equal(draftPreserved.loan.assignedCollectorId, collectorAId);
  assert.equal(draftPreserved.loan.principalAmount, 12000);

  // Change Collector via Draft edit
  const draftChangeRes = await fetch(`${baseUrl}/loans/${unassignedLoan.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      ...baseLoanPayload,
      principalAmount: '12000',
      assignedCollectorId: collectorBId,
    }),
  });
  assert.equal(draftChangeRes.status, 200);
  assert.equal((await draftChangeRes.json()).loan.assignedCollectorId, collectorBId);

  // Remove Collector via Draft edit (back to NULL)
  const draftRemoveRes = await fetch(`${baseUrl}/loans/${unassignedLoan.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ assignedCollectorId: null }),
  });
  assert.equal(draftRemoveRes.status, 200);
  const draftRemoved = await draftRemoveRes.json();
  assert.equal(draftRemoved.loan.assignedCollectorId, null);
  assert.ok(
    draftRemoved.auditLogs.some((log) => log.eventType === 'LOAN_COLLECTOR_UPDATED')
  );

  // 10-16. Manage Collector API (PATCH /api/loans/:id/collector) & RBAC
  // Unauthenticated -> 401
  const unauthPatch = await fetch(`${baseUrl}/loans/${loanA.id}/collector`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ assignedCollectorId: collectorBId }),
  });
  assert.equal(unauthPatch.status, 401);

  // Collector -> 403
  const colPatch = await fetch(`${baseUrl}/loans/${loanA.id}/collector`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${collectorAToken}`,
    },
    body: JSON.stringify({ assignedCollectorId: collectorBId }),
  });
  assert.equal(colPatch.status, 403);

  // Customer -> 403
  const custLoginToken = (await loginAs('9876507002')).token;
  const custPatch = await fetch(`${baseUrl}/loans/${loanA.id}/collector`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${custLoginToken}`,
    },
    body: JSON.stringify({ assignedCollectorId: collectorBId }),
  });
  assert.equal(custPatch.status, 403);

  // Authorized Manager -> 200
  const mgrPatchOk = await fetch(`${baseUrl}/loans/${unassignedLoan.id}/collector`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      assignedCollectorId: collectorAId,
      remarks: 'Manager route assignment',
    }),
  });
  assert.equal(mgrPatchOk.status, 200);
  const mgrPatchBody = await mgrPatchOk.json();
  assert.equal(mgrPatchBody.loan.assignedCollectorId, collectorAId);
  assert.equal(mgrPatchBody.actorPermissions.canManageCollector, true);

  // Manager permission revocation is enforced on Manage Collector API and actorPermissions
  await fetch(`${baseUrl}/master-data/roles/Manager/permissions`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ grantedKeys: ['loans.view'] }),
  });
  const mgrRevokedPatch = await fetch(
    `${baseUrl}/loans/${unassignedLoan.id}/collector`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({ assignedCollectorId: collectorBId }),
    }
  );
  assert.equal(mgrRevokedPatch.status, 403);

  const mgrRevokedDetail = await (
    await fetch(`${baseUrl}/loans/${unassignedLoan.id}`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    })
  ).json();
  assert.equal(mgrRevokedDetail.actorPermissions.canManageCollector, false);

  await fetch(`${baseUrl}/master-data/roles/Manager/permissions/restore`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });

  // Invalid target rejected (400)
  const invalidPatch = await fetch(`${baseUrl}/loans/${loanA.id}/collector`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ assignedCollectorId: adminUserId }),
  });
  assert.equal(invalidPatch.status, 400);

  // 18-19. Collector scope shifts immediately upon reassignment
  assert.equal(
    (
      await fetch(`${baseUrl}/loans/${loanA.id}`, {
        headers: { Authorization: `Bearer ${collectorAToken}` },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/loans/${loanA.id}`, {
        headers: { Authorization: `Bearer ${collectorBToken}` },
      })
    ).status,
    403
  );

  // Admin reassigns loanA from Collector A to Collector B with remarks
  const adminReassign = await fetch(`${baseUrl}/loans/${loanA.id}/collector`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      assignedCollectorId: collectorBId,
      remarks: 'Zone shift to Beta',
    }),
  });
  assert.equal(adminReassign.status, 200);
  const reassignedBody = await adminReassign.json();
  assert.equal(reassignedBody.loan.assignedCollectorId, collectorBId);
  assert.ok(
    reassignedBody.auditLogs.some(
      (log) =>
        log.eventType === 'LOAN_COLLECTOR_UPDATED' &&
        String(log.summary).includes('Zone shift to Beta')
    )
  );

  // Previous Collector (A) loses access; new Collector (B) gains access
  assert.equal(
    (
      await fetch(`${baseUrl}/loans/${loanA.id}`, {
        headers: { Authorization: `Bearer ${collectorAToken}` },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/loans/${loanA.id}`, {
        headers: { Authorization: `Bearer ${collectorBToken}` },
      })
    ).status,
    200
  );

  // Admin removes assignment (back to Unassigned)
  const adminUnassign = await fetch(`${baseUrl}/loans/${loanA.id}/collector`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      assignedCollectorId: null,
      remarks: 'Cleared temporarily',
    }),
  });
  assert.equal(adminUnassign.status, 200);
  assert.equal((await adminUnassign.json()).loan.assignedCollectorId, null);
  assert.equal(
    (
      await fetch(`${baseUrl}/loans/${loanA.id}`, {
        headers: { Authorization: `Bearer ${collectorBToken}` },
      })
    ).status,
    403
  );

  // Loans list filter checks (assigned / unassigned / specific collector)
  const listUnassigned = await (
    await fetch(`${baseUrl}/loans?assignedCollectorId=unassigned&limit=50`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.ok(listUnassigned.items.some((i) => i.id === loanA.id));
  assert.ok(!listUnassigned.items.some((i) => i.id === loanB.id));

  const listAssigned = await (
    await fetch(`${baseUrl}/loans?assignedCollectorId=assigned&limit=50`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.ok(listAssigned.items.some((i) => i.id === loanB.id));
  assert.ok(!listAssigned.items.some((i) => i.id === loanA.id));

  // 17. Terminal status (Rejected / Cancelled / Closed) rejects Manage Collector
  const rejectedLoanId = cleanupLoanIds[1]; // Loan 2 from Test 3 is Rejected
  const terminalRes = await fetch(`${baseUrl}/loans/${rejectedLoanId}/collector`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ assignedCollectorId: collectorAId }),
  });
  assert.equal(terminalRes.status, 400);
});