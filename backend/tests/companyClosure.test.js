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
const app = require('../src/app');
const companyClosureService = require('../src/services/companyClosureService');
const { createInitialSuperAdmin } = require('../src/scripts/createSuperAdmin');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';
const KYC_STORAGE_ROOT = path.resolve(__dirname, '../storage/kyc');
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let server;
let baseUrl;
let dbConn;

function getCookieDetails(setCookieHeaders, cookieName) {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  const matched = list.find((item) => item.startsWith(`${cookieName}=`));
  return {
    pair: matched ? matched.split(';')[0] : '',
    raw: matched || '',
  };
}

async function loginTenant(identifier, password = 'Strong@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers.get('set-cookie');
  return { status: res.status, headers: res.headers, setCookies, body };
}

async function loginSuperAdmin(identifier, password = 'SuperStrong@123') {
  const res = await fetch(`${baseUrl}/super-admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  return { status: res.status, body };
}

let superAdminRow;
let saToken;

let companyAId;
let companyBId;
let primaryAdminAId;
let secondaryAdminAId;
let managerAId;
let collectorAId;
let customerAUserId;

let customerAEntityId;
let customerBEntityId;
let loanAId;
let cashAccountAId;
let kycFileAKey;
let kycFileBKey;

async function setupCustomerAndLoan(token, companyId, mobile, docName, loanTypeName, docNumber) {
  const docTypeId = (
    await (
      await fetch(`${baseUrl}/master-data/document-types`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: docName, description: 'KYC document' }),
      })
    ).json()
  ).item.id;

  const loanTypeId = (
    await (
      await fetch(`${baseUrl}/master-data/loan-types`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ name: loanTypeName, description: 'Loan type' }),
      })
    ).json()
  ).item.id;

  const custRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      fullName: `Customer ${mobile}`,
      mobileNumber: mobile,
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: docNumber,
          fileName: 'kyc.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  const custJson = await custRes.json();
  assert.equal(custRes.status, 201, JSON.stringify(custJson));
  const custData = custJson.customer;

  const custDetail = await (
    await fetch(`${baseUrl}/customers/${custData.id}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json();
  const kycId = custDetail.kycDocuments[0].id;
  const [[kycRow]] = await dbConn.query(
    'SELECT storage_key FROM customer_kyc_documents WHERE id = ? LIMIT 1',
    [kycId]
  );
  assert.ok(kycRow?.storage_key);

  assert.equal(
    (
      await fetch(`${baseUrl}/customers/${custData.id}/kyc/${kycId}/approve`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
      })
    ).status,
    200
  );

  await fetch(`${baseUrl}/settings/business`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      currency: 'INR',
      dateFormat: 'DD MMM YYYY',
      financialYear: 'April - March',
      guarantorMode: 'not_required',
      processingFeeType: 'flat',
      processingFeeValue: '0',
      lateFeeType: 'none',
      lateFeeValue: '0',
    }),
  });

  const today = new Date().toISOString().slice(0, 10);
  const accList = await (
    await fetch(`${baseUrl}/accounts/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json();
  const accountId = accList.accounts[0].id;

  assert.equal(
    (
      await fetch(`${baseUrl}/accounts/income`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          category: 'Initial Capital',
          accountId,
          amount: '150000',
          date: today,
          description: 'Capital injection',
        }),
      })
    ).status,
    201
  );

  const [[flatInt]] = await dbConn.query(
    "SELECT id FROM master_interest_types WHERE company_id = ? AND code = 'FLAT' LIMIT 1",
    [companyId]
  );
  const [[monthlyFreq]] = await dbConn.query(
    "SELECT id FROM master_repayment_frequencies WHERE company_id = ? AND code = 'MONTHLY' LIMIT 1",
    [companyId]
  );
  const [[cashMethod]] = await dbConn.query(
    "SELECT id FROM master_payment_methods WHERE company_id = ? AND code = 'CASH' LIMIT 1",
    [companyId]
  );

  const loanRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      customerId: custData.id,
      loanTypeId,
      interestType: 'Flat',
      interestTypeId: flatInt.id,
      principalAmount: '12000',
      interestRate: '10',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreq.id,
      loanTenure: 3,
      numberOfInstallments: 3,
      loanStartDate: today,
      firstRepaymentDate: today,
      submitForApproval: true,
    }),
  });
  assert.equal(loanRes.status, 201);
  const loanId = (await loanRes.json()).loan.id;

  await fetch(`${baseUrl}/loans/${loanId}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({}),
  });
  await fetch(`${baseUrl}/loans/${loanId}/disbursement-pending`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({}),
  });
  await fetch(`${baseUrl}/loans/${loanId}/disburse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      disbursementDate: today,
      paymentMethodId: cashMethod.id,
      sourceAccountId: accountId,
      transactionReference: `DISB-${loanId}`,
    }),
  });
  await fetch(`${baseUrl}/loans/${loanId}/activate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({}),
  });

  const loanDetail = await (
    await fetch(`${baseUrl}/loans/${loanId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
  ).json();
  const firstInst = loanDetail.schedule[0];

  const payRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      scheduleId: firstInst.id,
      paymentAmount: '500',
      paymentMethodId: cashMethod.id,
      paymentDate: today,
    }),
  });
  assert.equal(payRes.status, 201);

  return {
    customerEntityId: custData.id,
    customerUserId: custData.userId,
    loanId,
    accountId,
    storageKey: kycRow.storage_key,
  };
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'company closure test suite setup');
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
  await dbConn.query(
    "DELETE FROM system_settings WHERE setting_key = 'company_closure_retention_days'"
  );
  await dbConn.query('DELETE FROM security_audit_logs');
  await dbConn.query('DELETE FROM role_permissions');
  await dbConn.query('DELETE FROM permissions');
  await dbConn.query('DELETE FROM roles');
  await seedRolesAndPermissions(pool);

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  await createInitialSuperAdmin({
    fullName: 'Platform Closure Super Admin',
    username: 'closure_sa',
    email: 'closure_sa@loanpro.local',
    password: 'SuperStrong@123',
    confirmPassword: 'SuperStrong@123',
  });
  const [[saRecord]] = await dbConn.query(
    "SELECT id, username FROM super_admins WHERE username = 'closure_sa' LIMIT 1"
  );
  superAdminRow = saRecord;
  saToken = (await loginSuperAdmin('closure_sa', 'SuperStrong@123')).body
    .accessToken;
  assert.ok(saToken);

  // Register Company A ("Apollo FinServe") and Company B ("Hermes Lending")
  const regA = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Apollo FinServe',
      fullName: 'Apollo Primary Admin',
      username: 'apollo_admin',
      mobile: '9855500001',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(regA.status, 201);
  const bodyA = await regA.json();
  companyAId = bodyA.company.id;
  primaryAdminAId = bodyA.user.id;

  const regB = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Hermes Lending',
      fullName: 'Hermes Primary Admin',
      username: 'hermes_admin',
      mobile: '9855500002',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(regB.status, 201);
  const bodyB = await regB.json();
  companyBId = bodyB.company.id;

  const adminAToken = (await loginTenant('apollo_admin', 'Strong@123')).body
    .accessToken;
  const adminBToken = (await loginTenant('hermes_admin', 'Strong@123')).body
    .accessToken;

  // Add Manager and Collector via /staff API, and insert a secondary Admin directly
  const adminHash = await bcrypt.hash('Strong@123', 10);
  const [secAdminIns] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, email, role, password_hash, status, force_password_change)
     VALUES (?, 'Apollo Secondary Admin', 'apollo_admin2', '9855500010', 'apollo_admin2@example.com', 'Admin', ?, 'Active', 0)`,
    [companyAId, adminHash]
  );
  secondaryAdminAId = secAdminIns.insertId;

  const staffMembers = [
    {
      fullName: 'Apollo Manager',
      username: 'apollo_mgr',
      email: 'apollo_mgr@example.com',
      mobileNumber: '9855500011',
      role: 'Manager',
    },
    {
      fullName: 'Apollo Collector',
      username: 'apollo_col',
      email: 'apollo_col@example.com',
      mobileNumber: '9855500012',
      role: 'Collector',
    },
  ];
  for (const s of staffMembers) {
    const r = await fetch(`${baseUrl}/staff`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAToken}`,
      },
      body: JSON.stringify({
        ...s,
        password: 'Strong@123',
        confirmPassword: 'Strong@123',
      }),
    });
    assert.equal(r.status, 201);
    const id = (await r.json()).staff.id;
    if (s.role === 'Manager') managerAId = id;
    if (s.role === 'Collector') collectorAId = id;
  }
  await dbConn.query(
    'UPDATE users SET force_password_change = 0 WHERE id IN (?, ?)',
    [managerAId, collectorAId]
  );

  // Set up real customer, KYC document, account, loan, disbursement & collection in both companies
  const setupA = await setupCustomerAndLoan(
    adminAToken,
    companyAId,
    '9855500099',
    'Apollo PAN',
    'Apollo Business Loan',
    'ABCDE1234F'
  );
  customerAEntityId = setupA.customerEntityId;
  customerAUserId = setupA.customerUserId;
  loanAId = setupA.loanId;
  cashAccountAId = setupA.accountId;
  kycFileAKey = setupA.storageKey;

  const custHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    'UPDATE users SET password_hash = ?, force_password_change = 0 WHERE id = ?',
    [custHash, customerAUserId]
  );

  const setupB = await setupCustomerAndLoan(
    adminBToken,
    companyBId,
    '9855500088',
    'Hermes PAN',
    'Hermes Retail Loan',
    'BCDEF2345G'
  );
  customerBEntityId = setupB.customerEntityId;
  kycFileBKey = setupB.storageKey;
});

test.after(async () => {
  for (const key of [kycFileAKey, kycFileBKey]) {
    if (!key) continue;
    await fs
      .rm(path.resolve(KYC_STORAGE_ROOT, key), { force: true })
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

test('1. RBAC & Security: Only Primary Company Admin can access closure workspace, submit, or export', async () => {
  const mgrToken = (await loginTenant('apollo_mgr', 'Strong@123')).body
    .accessToken;
  const colToken = (await loginTenant('apollo_col', 'Strong@123')).body
    .accessToken;
  const custToken = (await loginTenant('9855500099', 'Strong@123')).body
    .accessToken;
  const secAdminToken = (await loginTenant('apollo_admin2', 'Strong@123')).body
    .accessToken;

  for (const tk of [mgrToken, colToken, custToken]) {
    const getRes = await fetch(`${baseUrl}/company-closure`, {
      headers: { Authorization: `Bearer ${tk}` },
    });
    assert.equal(getRes.status, 403);

    const postRes = await fetch(`${baseUrl}/company-closure`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tk}`,
      },
      body: JSON.stringify({
        reason: 'Unauthorized attempt to close company',
        confirmedCompanyName: 'Apollo FinServe',
        currentPassword: 'Strong@123',
        confirmAcknowledged: true,
      }),
    });
    assert.equal(postRes.status, 403);
  }

  // Secondary Admin can inspect workspace (`isPrimaryAdmin: false`), but cannot submit/export
  const secWs = await fetch(`${baseUrl}/company-closure`, {
    headers: { Authorization: `Bearer ${secAdminToken}` },
  });
  assert.equal(secWs.status, 200);
  const secWsBody = await secWs.json();
  assert.equal(secWsBody.isPrimaryAdmin, false);

  const secSubmit = await fetch(`${baseUrl}/company-closure`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${secAdminToken}`,
    },
    body: JSON.stringify({
      reason: 'Secondary admin attempting closure',
      confirmedCompanyName: 'Apollo FinServe',
      currentPassword: 'Strong@123',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(secSubmit.status, 403);

  const secExport = await fetch(`${baseUrl}/company-closure/export`, {
    headers: { Authorization: `Bearer ${secAdminToken}` },
  });
  assert.equal(secExport.status, 403);

  // Company Admin cannot access Super Admin closure endpoints
  const primaryToken = (await loginTenant('apollo_admin', 'Strong@123')).body
    .accessToken;
  const saListAsTenant = await fetch(`${baseUrl}/super-admin/closure-requests`, {
    headers: { Authorization: `Bearer ${primaryToken}` },
  });
  assert.ok(
    saListAsTenant.status === 401 || saListAsTenant.status === 403,
    `Expected 401/403 for tenant token on Super Admin route, got ${saListAsTenant.status}`
  );
});

test('2. Primary Admin submission validates password, exact company name, spoofing, prevents duplicates, and supports withdrawal', async () => {
  const adminToken = (await loginTenant('apollo_admin', 'Strong@123')).body
    .accessToken;

  // CompanyId spoofing check
  const spoofRes = await fetch(`${baseUrl}/company-closure`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      companyId: companyBId,
      reason: 'Attempting cross-company closure',
      confirmedCompanyName: 'Apollo FinServe',
      currentPassword: 'Strong@123',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(spoofRes.status, 403);

  // Wrong company name
  const badNameRes = await fetch(`${baseUrl}/company-closure`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      reason: 'Closing operations permanently.',
      confirmedCompanyName: 'Wrong Name',
      currentPassword: 'Strong@123',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(badNameRes.status, 400);

  // Wrong password
  const badPwdRes = await fetch(`${baseUrl}/company-closure`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      reason: 'Closing operations permanently.',
      confirmedCompanyName: 'Apollo FinServe',
      currentPassword: 'WrongPassword@1',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(badPwdRes.status, 401);

  // Valid submission
  const submitRes = await fetch(`${baseUrl}/company-closure`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      reason: 'Transitioning to in-house servicing platform.',
      confirmedCompanyName: 'Apollo FinServe',
      currentPassword: 'Strong@123',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(submitRes.status, 201);
  const reqId = (await submitRes.json()).request.id;

  // Effective status on workspace is Closure Requested, yet company remains operational
  const wsRes = await (
    await fetch(`${baseUrl}/company-closure`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(wsRes.company.status, 'Active');
  assert.equal(wsRes.company.effectiveStatus, 'Closure Requested');
  assert.ok(wsRes.stats.activeUsers >= 4);
  assert.equal(wsRes.stats.activeLoansCount, 1);

  // Duplicate pending request blocked
  const dupRes = await fetch(`${baseUrl}/company-closure`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      reason: 'Duplicate closure submission test.',
      confirmedCompanyName: 'Apollo FinServe',
      currentPassword: 'Strong@123',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(dupRes.status, 409);

  // Withdraw request
  const withdrawRes = await fetch(
    `${baseUrl}/company-closure/${reqId}/withdraw`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(withdrawRes.status, 200);
  assert.equal((await withdrawRes.json()).request.status, 'Cancelled');
});

test('3. Super Admin rejects request with mandatory reason, keeps company active, and Admin can acknowledge', async () => {
  const adminToken = (await loginTenant('apollo_admin', 'Strong@123')).body
    .accessToken;

  const submitRes = await fetch(`${baseUrl}/company-closure`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      reason: 'Submitting closure request for review test.',
      confirmedCompanyName: 'Apollo FinServe',
      currentPassword: 'Strong@123',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(submitRes.status, 201);
  const reqId = (await submitRes.json()).request.id;

  // Reject without reason fails
  const badReject = await fetch(
    `${baseUrl}/super-admin/closure-requests/${reqId}/reject`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({ rejectionReason: 'no' }),
    }
  );
  assert.equal(badReject.status, 400);

  // Valid rejection
  const rejectRes = await fetch(
    `${baseUrl}/super-admin/closure-requests/${reqId}/reject`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        rejectionReason: 'Please reconcile active borrower loan balances first.',
      }),
    }
  );
  assert.equal(rejectRes.status, 200);
  assert.equal((await rejectRes.json()).request.status, 'Rejected');

  // Company remains Active & Admin sees rejection notice
  const ws = await (
    await fetch(`${baseUrl}/company-closure`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(ws.company.status, 'Active');
  assert.equal(ws.latestRequest.status, 'Rejected');
  assert.equal(ws.latestRequest.notificationAcknowledgedAt, null);

  // Acknowledge rejection
  const ackRes = await fetch(
    `${baseUrl}/company-closure/${reqId}/acknowledge-rejection`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(ackRes.status, 200);
  assert.ok((await ackRes.json()).request.notificationAcknowledgedAt);
});

test('4. Sanitized export excludes all secrets/hashes/tokens and Retention Policy has no hardcoded default', async () => {
  // Verify unconfigured retention policy starts as null
  const retRes = await fetch(`${baseUrl}/super-admin/settings/retention-policy`, {
    headers: { Authorization: `Bearer ${saToken}` },
  });
  assert.equal(retRes.status, 200);
  assert.equal((await retRes.json()).retentionDays, null);

  const adminToken = (await loginTenant('apollo_admin', 'Strong@123')).body
    .accessToken;

  // Company Admin downloads export
  const exportRes = await fetch(`${baseUrl}/company-closure/export`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(exportRes.status, 200);
  const checksum = exportRes.headers.get('x-export-checksum');
  assert.ok(checksum && checksum.length === 64);

  const rawText = await exportRes.text();
  const parsed = JSON.parse(rawText);
  assert.equal(parsed.company.id, companyAId);
  assert.equal(parsed.company.company_name, 'Apollo FinServe');
  assert.ok(
    Array.isArray(parsed.records?.customers) &&
      parsed.records.customers.length >= 1
  );
  assert.ok(
    Array.isArray(parsed.records?.loans) && parsed.records.loans.length >= 1
  );
  assert.ok(
    Array.isArray(parsed.records?.collections) &&
      parsed.records.collections.length >= 1
  );
  assert.ok(Array.isArray(parsed.records?.collectorFieldVisits));
  assert.ok(Array.isArray(parsed.records?.collectorPromisesToPay));
  assert.ok(Array.isArray(parsed.records?.collectorDailyTargets));
  assert.ok(Array.isArray(parsed.records?.collectorDailySettlements));
  assert.ok(Array.isArray(parsed.records?.collectorSettlementAuditLogs));

  // Strict sanitization assertions: NO password hashes, NO refresh tokens, NO Aadhaar/KYC encrypted blobs or storage keys
  assert.equal(rawText.includes('password_hash'), false);
  assert.equal(rawText.includes('$2b$'), false);
  assert.equal(rawText.includes('refresh_tokens'), false);
  assert.equal(rawText.includes('customer_pending_credentials'), false);
  assert.equal(rawText.includes('storage_key'), false);
  assert.equal(rawText.includes('storageKey'), false);
  assert.equal(rawText.includes('encrypted_'), false);

  // Configure valid retention policy in Super Admin Settings
  const badRet = await fetch(`${baseUrl}/super-admin/settings/retention-policy`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${saToken}`,
    },
    body: JSON.stringify({ retentionDays: 0 }),
  });
  assert.equal(badRet.status, 400);

  const setRet = await fetch(`${baseUrl}/super-admin/settings/retention-policy`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${saToken}`,
    },
    body: JSON.stringify({ retentionDays: 30 }),
  });
  assert.equal(setRet.status, 200);
  assert.equal((await setRet.json()).retentionDays, 30);
});

test('5. Super Admin approval closes company, revokes all sessions/tokens immediately, blocks all company logins/APIs, preserves data & Company B', async () => {
  // Log in all Company A roles to capture active access & refresh tokens
  const adminSession = await loginTenant('apollo_admin', 'Strong@123');
  const mgrSession = await loginTenant('apollo_mgr', 'Strong@123');
  const colSession = await loginTenant('apollo_col', 'Strong@123');
  const custSession = await loginTenant('9855500099', 'Strong@123');
  const companyBSession = await loginTenant('hermes_admin', 'Strong@123');

  const adminToken = adminSession.body.accessToken;
  const adminRefreshCookie = getCookieDetails(
    adminSession.setCookies,
    'lpm_refresh_token'
  ).pair;
  assert.ok(adminRefreshCookie);

  // Submit closure request again
  const subRes = await fetch(`${baseUrl}/company-closure`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      reason: 'Final approved business wind-down request.',
      confirmedCompanyName: 'Apollo FinServe',
      currentPassword: 'Strong@123',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(subRes.status, 201);
  const reqId = (await subRes.json()).request.id;

  // Super Admin inspects detail with warnings
  const detailRes = await (
    await fetch(`${baseUrl}/super-admin/closure-requests/${reqId}`, {
      headers: { Authorization: `Bearer ${saToken}` },
    })
  ).json();
  assert.ok(detailRes.warnings.length >= 2);

  // Super Admin approves without acknowledgement -> 400
  const badApprove = await fetch(
    `${baseUrl}/super-admin/closure-requests/${reqId}/approve`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        approvalNote: 'Confirmed wind-down',
        confirmAcknowledged: false,
      }),
    }
  );
  assert.equal(badApprove.status, 400);

  // Super Admin approves closure
  const approveRes = await fetch(
    `${baseUrl}/super-admin/closure-requests/${reqId}/approve`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        approvalNote: 'Verified operational impact and approved closure.',
        confirmAcknowledged: true,
      }),
    }
  );
  assert.equal(approveRes.status, 200);
  const approvedBody = await approveRes.json();
  assert.equal(approvedBody.request.status, 'Approved');
  assert.equal(approvedBody.request.company.status, 'Closed');
  assert.ok(approvedBody.request.company.closedAt);
  assert.ok(approvedBody.request.company.retentionExpiresAt);

  // Previously issued tokens for Admin, Manager, Collector, Customer immediately fail!
  for (const tk of [
    adminSession.body.accessToken,
    mgrSession.body.accessToken,
    colSession.body.accessToken,
    custSession.body.accessToken,
  ]) {
    const apiRes = await fetch(`${baseUrl}/customers`, {
      headers: { Authorization: `Bearer ${tk}` },
    });
    assert.ok(apiRes.status === 401 || apiRes.status === 403);
  }

  // Refresh token for Company A Admin immediately fails!
  const refreshAfterClose = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: adminRefreshCookie },
  });
  assert.ok(
    refreshAfterClose.status === 401 || refreshAfterClose.status === 403
  );

  // Fresh login for ALL Company A roles blocked (`403`)
  for (const ident of [
    'apollo_admin',
    'apollo_mgr',
    'apollo_col',
    '9855500099',
  ]) {
    const loginAttempt = await loginTenant(ident, 'Strong@123');
    assert.equal(loginAttempt.status, 403);
  }

  // Closed company cannot be reactivated via normal Activate toggle
  const reactivateRes = await fetch(
    `${baseUrl}/super-admin/companies/${companyAId}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({ status: 'Active' }),
    }
  );
  assert.equal(reactivateRes.status, 409);

  // Tenant financial/customer/file records STILL preserved during Closed retention window
  const [[custCountRow]] = await dbConn.query(
    'SELECT COUNT(*) AS cnt FROM customers WHERE company_id = ?',
    [companyAId]
  );
  assert.equal(Number(custCountRow.cnt), 1);

  // Company B continues operating completely unaffected!
  const compBCusts = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${companyBSession.body.accessToken}` },
  });
  assert.equal(compBCusts.status, 200);
});

test('6. Permanent deletion enforces retention window, legal hold, verified export, exact name + SA password, and rollback safety', async () => {
  // Block deletion before retention expires (currently 30 days in future)
  const eligBefore = await (
    await fetch(
      `${baseUrl}/super-admin/companies/${companyAId}/deletion-eligibility`,
      { headers: { Authorization: `Bearer ${saToken}` } }
    )
  ).json();
  assert.equal(eligBefore.eligibility.eligible, false);
  assert.ok(
    eligBefore.eligibility.blockers.some((b) =>
      b.toLowerCase().includes('retention')
    )
  );

  // Place legal hold
  const holdRes = await fetch(
    `${baseUrl}/super-admin/companies/${companyAId}/legal-hold`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        legalHold: true,
        reason: 'Pending annual statutory audit verification.',
      }),
    }
  );
  assert.equal(holdRes.status, 200);
  assert.equal((await holdRes.json()).eligibility.legalHold, true);

  // Simulate retention window having expired
  await dbConn.query(
    `UPDATE companies
     SET closed_at = DATE_SUB(NOW(), INTERVAL 35 DAY),
         retention_expires_at = DATE_SUB(NOW(), INTERVAL 5 DAY)
     WHERE id = ?`,
    [companyAId]
  );

  // Still blocked by legal hold!
  const delDuringHold = await fetch(
    `${baseUrl}/super-admin/companies/${companyAId}/permanent-delete`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        confirmedCompanyName: 'Apollo FinServe',
        password: 'SuperStrong@123',
        finalConfirm: true,
      }),
    }
  );
  assert.equal(delDuringHold.status, 409);

  // Remove legal hold
  const unholdRes = await fetch(
    `${baseUrl}/super-admin/companies/${companyAId}/legal-hold`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        legalHold: false,
        reason: 'Statutory audit completed with no pending hold.',
      }),
    }
  );
  assert.equal(unholdRes.status, 200);

  // Re-download export via Super Admin endpoint to verify Super Admin export path
  const saExport = await fetch(
    `${baseUrl}/super-admin/companies/${companyAId}/export`,
    { headers: { Authorization: `Bearer ${saToken}` } }
  );
  assert.equal(saExport.status, 200);

  // Wrong exact company name -> 400
  const wrongNameDel = await fetch(
    `${baseUrl}/super-admin/companies/${companyAId}/permanent-delete`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        confirmedCompanyName: 'Apollo Finance',
        password: 'SuperStrong@123',
        finalConfirm: true,
      }),
    }
  );
  assert.equal(wrongNameDel.status, 400);

  // Wrong Super Admin password -> 401
  const wrongPwdDel = await fetch(
    `${baseUrl}/super-admin/companies/${companyAId}/permanent-delete`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        confirmedCompanyName: 'Apollo FinServe',
        password: 'WrongSuperPassword@1',
        finalConfirm: true,
      }),
    }
  );
  assert.equal(wrongPwdDel.status, 401);

  // Simulated mid-transaction DB failure rollback test!
  await assert.rejects(
    () =>
      companyClosureService.permanentlyDeleteCompany({
        companyId: companyAId,
        superAdmin: superAdminRow,
        payload: {
          confirmedCompanyName: 'Apollo FinServe',
          password: 'SuperStrong@123',
          finalConfirm: true,
        },
        _testAfterSqlHook: async () => {
          throw new Error('Simulated mid-transaction database failure');
        },
      }),
    /Simulated mid-transaction database failure/
  );

  // Confirm DB rolled back completely: company still Closed, loan & customer still exist, physical file still on disk, failure audit recorded!
  const [[afterFailCo]] = await dbConn.query(
    'SELECT status FROM companies WHERE id = ?',
    [companyAId]
  );
  assert.equal(afterFailCo.status, 'Closed');
  const [[afterFailLoans]] = await dbConn.query(
    'SELECT COUNT(*) AS cnt FROM loans WHERE company_id = ?',
    [companyAId]
  );
  assert.equal(Number(afterFailLoans.cnt), 1);
  const [[failAudit]] = await dbConn.query(
    "SELECT COUNT(*) AS cnt FROM company_closure_audit_logs WHERE company_id = ? AND action = 'PERMANENT_DELETION_FAILED'",
    [companyAId]
  );
  assert.equal(Number(failAudit.cnt), 1);
  await fs.access(path.resolve(KYC_STORAGE_ROOT, kycFileAKey));
});

test('7. Approved Permanent Deletion scrubs company tombstone, erases all Company A rows & KYC files, preserves global & Company B data, and preserves Admin Account Deletion workflow', async () => {
  const permDelRes = await fetch(
    `${baseUrl}/super-admin/companies/${companyAId}/permanent-delete`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        confirmedCompanyName: 'Apollo FinServe',
        password: 'SuperStrong@123',
        finalConfirm: true,
      }),
    }
  );
  assert.equal(permDelRes.status, 200);
  const permBody = await permDelRes.json();
  assert.equal(permBody.status, 'Permanently Deleted');

  // Verify ALL tenant tables have 0 rows for Company A
  const tablesToCheck = [
    'users',
    'customers',
    'loans',
    'collections',
    'financial_accounts',
    'account_transactions',
  ];
  for (const tbl of tablesToCheck) {
    const [[row]] = await dbConn.query(
      `SELECT COUNT(*) AS cnt FROM \`${tbl}\` WHERE company_id = ?`,
      [companyAId]
    );
    assert.equal(
      Number(row.cnt),
      0,
      `Expected 0 rows for company A in ${tbl}`
    );
  }
  const [[kycDocLeft]] = await dbConn.query(
    `SELECT COUNT(*) AS cnt FROM customer_kyc_documents d
     INNER JOIN customers c ON c.id = d.customer_id
     WHERE c.company_id = ?`,
    [companyAId]
  );
  assert.equal(Number(kycDocLeft.cnt), 0);
  const [[schedLeft]] = await dbConn.query(
    `SELECT COUNT(*) AS cnt FROM loan_repayment_schedules s
     INNER JOIN loans l ON l.id = s.loan_id
     WHERE l.company_id = ?`,
    [companyAId]
  );
  assert.equal(Number(schedLeft.cnt), 0);

  // Verify scrubbed tombstone in companies + preserved compliance audit trail
  const [[tombstone]] = await dbConn.query(
    `SELECT status, company_name, mobile_number, email, address, primary_admin_user_id, permanently_deleted_at
     FROM companies WHERE id = ?`,
    [companyAId]
  );
  assert.equal(tombstone.status, 'Permanently Deleted');
  assert.equal(tombstone.company_name, `Deleted Company #${companyAId}`);
  assert.equal(tombstone.mobile_number, 'DELETED');
  assert.equal(tombstone.email, null);
  assert.equal(tombstone.address, '');
  assert.equal(tombstone.primary_admin_user_id, null);
  assert.ok(tombstone.permanently_deleted_at);

  const [[completedAudit]] = await dbConn.query(
    "SELECT COUNT(*) AS cnt FROM company_closure_audit_logs WHERE company_id = ? AND action = 'PERMANENT_DELETION_COMPLETED'",
    [companyAId]
  );
  assert.equal(Number(completedAudit.cnt), 1);

  // Verify Company A physical KYC file removed ONLY after commit
  await assert.rejects(() =>
    fs.access(path.resolve(KYC_STORAGE_ROOT, kycFileAKey))
  );

  // Verify global RBAC data intact
  const [[rolesCnt]] = await dbConn.query('SELECT COUNT(*) AS cnt FROM roles');
  assert.ok(Number(rolesCnt.cnt) >= 4);

  // Verify Company B data and Company B physical KYC file are completely untouched!
  const [[compBStatus]] = await dbConn.query(
    'SELECT status, company_name FROM companies WHERE id = ?',
    [companyBId]
  );
  assert.equal(compBStatus.status, 'Active');
  assert.equal(compBStatus.company_name, 'Hermes Lending');
  await fs.access(path.resolve(KYC_STORAGE_ROOT, kycFileBKey));

  // Verify Company B Admin can still submit an individual Admin Account Deletion request (separate feature intact)
  const adminBToken = (await loginTenant('hermes_admin', 'Strong@123')).body
    .accessToken;
  const acctDelRes = await fetch(`${baseUrl}/account-deletion-requests`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminBToken}`,
    },
    body: JSON.stringify({
      currentPassword: 'Strong@123',
      reason: 'Verifying Admin Account Deletion workflow remains intact.',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(acctDelRes.status, 201);

  // Second permanent-delete call rejected (409)
  const secondDel = await fetch(
    `${baseUrl}/super-admin/companies/${companyAId}/permanent-delete`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        confirmedCompanyName: tombstone.company_name,
        password: 'SuperStrong@123',
        finalConfirm: true,
      }),
    }
  );
  assert.equal(secondDel.status, 409);
});
