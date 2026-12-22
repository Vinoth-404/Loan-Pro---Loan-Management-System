const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const express = require('express');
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
const { createRateLimiter } = require('../src/middleware/rateLimitMiddleware');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';
const KYC_STORAGE_ROOT = path.resolve(__dirname, '../storage/kyc');
const uploadedCustomerIds = [];
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let server;
let baseUrl;
let dbConn;

function getOffsetYmd(days = 0) {
  const now = new Date();
  const utc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + days);
  return new Date(utc).toISOString().slice(0, 10);
}

async function loginAs(identifier, password) {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, `Login failed for ${identifier}: ${body.message}`);
  return body;
}

async function registerCompany({
  companyName,
  fullName,
  username,
  mobile,
  password,
  confirmPassword,
  role,
}) {
  const payload = {
    companyName,
    fullName,
    username,
    mobile,
    password,
    confirmPassword: confirmPassword !== undefined ? confirmPassword : password,
  };
  if (role !== undefined) payload.role = role;

  const res = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const body = await res.json();
  return { status: res.status, headers: res.headers, body };
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'multi-company tenant isolation test setup');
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
  await dbConn.query('DELETE FROM security_audit_logs');
  await dbConn.query('DELETE FROM role_permissions');
  await dbConn.query('DELETE FROM permissions');
  await dbConn.query('DELETE FROM roles');
  await seedRolesAndPermissions(pool);

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  for (const cid of uploadedCustomerIds) {
    await fs
      .rm(path.join(KYC_STORAGE_ROOT, String(cid)), {
        recursive: true,
        force: true,
      })
      .catch(() => {});
  }
  await new Promise((resolve) => {
    if (server) server.close(resolve);
    else resolve();
  });
  if (dbConn) await dbConn.end();
  await closeDatabasePool();
});

const tenants = {};

test('1. Multi-company registration validates inputs, blocks privilege escalation, rolls back cleanly, seeds isolated defaults, and supports repeated schema migration', async () => {
  // Missing / short company name -> 400
  const badCompany = await registerCompany({
    companyName: 'A',
    fullName: 'Bad Co Admin',
    username: 'bad_co_admin',
    mobile: '9876501001',
    password: 'Strong@123',
  });
  assert.equal(badCompany.status, 400);

  // Weak password -> 400
  const weakPwd = await registerCompany({
    companyName: 'Weak Password Co',
    fullName: 'Weak Pwd Admin',
    username: 'weak_co_admin',
    mobile: '9876501002',
    password: 'weak',
  });
  assert.equal(weakPwd.status, 400);

  // Password mismatch -> 400
  const mismatchPwd = await registerCompany({
    companyName: 'Mismatch Pwd Co',
    fullName: 'Mismatch Admin',
    username: 'mismatch_co_admin',
    mobile: '9876501003',
    password: 'Strong@123',
    confirmPassword: 'Different@123',
  });
  assert.equal(mismatchPwd.status, 400);

  // Invalid mobile -> 400
  const badMobile = await registerCompany({
    companyName: 'Bad Mobile Co',
    fullName: 'Bad Mobile Admin',
    username: 'bad_mob_admin',
    mobile: '12345',
    password: 'Strong@123',
  });
  assert.equal(badMobile.status, 400);

  // Register 3 independent companies; attempt role tampering ('Customer') on ABC -> forced Admin
  const abcReg = await registerCompany({
    companyName: 'ABC Finance',
    fullName: 'Admin ABC',
    username: 'admin_abc',
    mobile: '9811100001',
    password: 'Strong@123',
    role: 'Customer',
  });
  assert.equal(abcReg.status, 201);
  assert.equal(abcReg.body.company.companyName, 'ABC Finance');
  assert.equal(abcReg.body.user.role, 'Admin');
  assert.equal(abcReg.body.user.companyId, abcReg.body.company.id);
  assert.ok(abcReg.headers.get('x-ratelimit-limit'));

  const xyzReg = await registerCompany({
    companyName: 'XYZ Finance',
    fullName: 'Admin XYZ',
    username: 'admin_xyz',
    mobile: '9811100002',
    password: 'Strong@123',
    role: 'Collector',
  });
  assert.equal(xyzReg.status, 201);
  assert.equal(xyzReg.body.company.companyName, 'XYZ Finance');
  assert.equal(xyzReg.body.user.role, 'Admin');
  assert.notEqual(xyzReg.body.company.id, abcReg.body.company.id);

  const tamilReg = await registerCompany({
    companyName: 'Tamil Finance',
    fullName: 'Admin Tamil',
    username: 'admin_tamil',
    mobile: '9811100003',
    password: 'Strong@123',
  });
  assert.equal(tamilReg.status, 201);
  assert.equal(tamilReg.body.company.companyName, 'Tamil Finance');
  assert.equal(tamilReg.body.user.role, 'Admin');

  tenants.abc = { company: abcReg.body.company, adminUser: abcReg.body.user };
  tenants.xyz = { company: xyzReg.body.company, adminUser: xyzReg.body.user };
  tenants.tamil = { company: tamilReg.body.company, adminUser: tamilReg.body.user };

  // Duplicate username / mobile rejected cleanly with rollback (no extra company row left behind)
  const [[beforeCountRow]] = await dbConn.query('SELECT COUNT(*) AS cnt FROM companies');
  const dupUser = await registerCompany({
    companyName: 'Orphan Check Finance',
    fullName: 'Dup User',
    username: 'admin_abc',
    mobile: '9811199991',
    password: 'Strong@123',
  });
  assert.equal(dupUser.status, 409);

  const dupMobile = await registerCompany({
    companyName: 'Orphan Check Mobile Finance',
    fullName: 'Dup Mobile',
    username: 'unique_admin_user',
    mobile: '9811100002',
    password: 'Strong@123',
  });
  assert.equal(dupMobile.status, 409);

  const [[afterCountRow]] = await dbConn.query('SELECT COUNT(*) AS cnt FROM companies');
  assert.equal(Number(afterCountRow.cnt), Number(beforeCountRow.cnt));

  // Verify independent workspace defaults were provisioned for each company
  for (const key of ['abc', 'xyz', 'tamil']) {
    const cid = tenants[key].company.id;
    const [[settingsCount]] = await dbConn.query(
      'SELECT COUNT(*) AS cnt FROM company_settings WHERE company_id = ?',
      [cid]
    );
    const [[permCount]] = await dbConn.query(
      'SELECT COUNT(*) AS cnt FROM company_role_permissions WHERE company_id = ?',
      [cid]
    );
    const [[accCount]] = await dbConn.query(
      'SELECT COUNT(*) AS cnt FROM financial_accounts WHERE company_id = ?',
      [cid]
    );
    assert.ok(Number(settingsCount.cnt) > 0, `${key} company_settings seeded`);
    assert.ok(Number(permCount.cnt) > 0, `${key} company_role_permissions seeded`);
    assert.equal(Number(accCount.cnt), 3, `${key} default Cash/Bank/UPI seeded`);
  }

  // Re-running initializeDatabaseSchema is idempotent and preserves all 3 companies
  const rerunRes = await initializeDatabaseSchema(pool, {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    name: TEST_DB,
    connectTimeout: 10000,
  });
  assert.equal(rerunRes.initialized, true);
  const [[postMigrateCount]] = await dbConn.query('SELECT COUNT(*) AS cnt FROM companies');
  assert.equal(Number(postMigrateCount.cnt), Number(beforeCountRow.cnt));
});

test('2. End-to-end strict tenant isolation across Admin, Manager, Collector, Customer, and all business modules', async () => {
  // Deterministic login without company selector
  const abcLogin = await loginAs('admin_abc', 'Strong@123');
  const xyzLogin = await loginAs('admin_xyz', 'Strong@123');
  const tamilLogin = await loginAs('admin_tamil', 'Strong@123');

  assert.equal(abcLogin.user.companyId, tenants.abc.company.id);
  assert.equal(xyzLogin.user.companyId, tenants.xyz.company.id);
  assert.equal(tamilLogin.user.companyId, tenants.tamil.company.id);

  const abcToken = abcLogin.accessToken;
  const xyzToken = xyzLogin.accessToken;
  const tamilToken = tamilLogin.accessToken;

  // 2a. Company Profile & Business Settings isolation
  const abcSettingsSave = await fetch(`${baseUrl}/settings/company`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${abcToken}`,
    },
    body: JSON.stringify({
      companyName: 'ABC Finance Pvt Ltd',
      branchName: 'Chennai Main',
      mobileNumber: '9811100001',
      address: '10 Mount Road, Chennai',
    }),
  });
  assert.equal(abcSettingsSave.status, 200);

  const xyzSettings = await (
    await fetch(`${baseUrl}/settings`, {
      headers: { Authorization: `Bearer ${xyzToken}` },
    })
  ).json();
  assert.equal(xyzSettings.companyProfile.companyName, 'XYZ Finance');

  // 2b. Staff & Role Permissions isolation
  const createStaff = async (token, payload) => {
    const res = await fetch(`${baseUrl}/staff`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    const body = await res.json();
    assert.equal(res.status, 201, `Staff create failed: ${body.message}`);
    return body.staff;
  };

  const abcMgr = await createStaff(abcToken, {
    fullName: 'Manager ABC',
    username: 'mgr_abc',
    email: 'mgr_abc@example.com',
    mobileNumber: '9811100011',
    role: 'Manager',
    password: 'Strong@123',
    confirmPassword: 'Strong@123',
  });
  const abcCol = await createStaff(abcToken, {
    fullName: 'Collector ABC',
    username: 'col_abc',
    email: 'col_abc@example.com',
    mobileNumber: '9811100012',
    role: 'Collector',
    password: 'Strong@123',
    confirmPassword: 'Strong@123',
  });
  const xyzMgr = await createStaff(xyzToken, {
    fullName: 'Manager XYZ',
    username: 'mgr_xyz',
    email: 'mgr_xyz@example.com',
    mobileNumber: '9811100021',
    role: 'Manager',
    password: 'Strong@123',
    confirmPassword: 'Strong@123',
  });
  const xyzCol = await createStaff(xyzToken, {
    fullName: 'Collector XYZ',
    username: 'col_xyz',
    email: 'col_xyz@example.com',
    mobileNumber: '9811100022',
    role: 'Collector',
    password: 'Strong@123',
    confirmPassword: 'Strong@123',
  });

  // Staff list & cross-tenant staff detail blocked
  const xyzStaffList = await (
    await fetch(`${baseUrl}/staff`, {
      headers: { Authorization: `Bearer ${xyzToken}` },
    })
  ).json();
  assert.ok(xyzStaffList.items.every((s) => s.companyId === tenants.xyz.company.id || s.username.endsWith('xyz')));
  assert.equal(xyzStaffList.items.some((s) => s.username === 'mgr_abc'), false);

  const crossStaffGet = await fetch(`${baseUrl}/staff/${abcMgr.id}`, {
    headers: { Authorization: `Bearer ${xyzToken}` },
  });
  assert.ok([403, 404].includes(crossStaffGet.status));

  // Custom role & permission isolation: ABC revokes Manager settings.view, XYZ Manager keeps it
  const abcRoleCreate = await fetch(`${baseUrl}/master-data/roles`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${abcToken}`,
    },
    body: JSON.stringify({
      roleName: 'ABC Internal Auditor',
      description: 'ABC only custom role',
    }),
  });
  assert.equal(abcRoleCreate.status, 201);

  const xyzRoles = await (
    await fetch(`${baseUrl}/master-data/roles`, {
      headers: { Authorization: `Bearer ${xyzToken}` },
    })
  ).json();
  assert.equal(
    xyzRoles.roles.some((r) => r.roleName === 'ABC Internal Auditor'),
    false
  );

  // Clear forcePasswordChange for staff so we can log in normally
  await dbConn.query(
    "UPDATE users SET force_password_change = 0 WHERE username IN ('mgr_abc', 'col_abc', 'mgr_xyz', 'col_xyz')"
  );

  const revokeAbcMgrSettings = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${abcToken}`,
      },
      body: JSON.stringify({
        grantedKeys: [
          'dashboard.view',
          'customers.view',
          'customers.create',
          'customers.edit',
          'loans.view',
          'loans.create',
          'loans.edit',
          'collections.view',
          'collections.create',
          'accounts.view',
          'reports.view',
        ],
      }),
    }
  );
  assert.equal(revokeAbcMgrSettings.status, 200);

  const abcMgrToken = (await loginAs('mgr_abc', 'Strong@123')).accessToken;
  const xyzMgrToken = (await loginAs('mgr_xyz', 'Strong@123')).accessToken;
  const abcColToken = (await loginAs('col_abc', 'Strong@123')).accessToken;
  const xyzColToken = (await loginAs('col_xyz', 'Strong@123')).accessToken;

  const abcMgrSettings = await fetch(`${baseUrl}/settings`, {
    headers: { Authorization: `Bearer ${abcMgrToken}` },
  });
  assert.equal(abcMgrSettings.status, 403);

  const xyzMgrSettings = await fetch(`${baseUrl}/settings`, {
    headers: { Authorization: `Bearer ${xyzMgrToken}` },
  });
  assert.equal(xyzMgrSettings.status, 200);

  // Security audit logs are company-scoped (returned inside GET /api/master-data/roles)
  assert.equal(
    (xyzRoles.auditLogs || []).some((l) => String(l.summary).includes('ABC')),
    false
  );

  // 2c. Master Data isolation + Loan Configuration isolation
  const abcLoanType = await (
    await fetch(`${baseUrl}/master-data/loan-types`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${abcToken}`,
      },
      body: JSON.stringify({ name: 'ABC Gold Loan', description: 'ABC LT' }),
    })
  ).json();
  const xyzLoanType = await (
    await fetch(`${baseUrl}/master-data/loan-types`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${xyzToken}`,
      },
      body: JSON.stringify({ name: 'XYZ Micro Loan', description: 'XYZ LT' }),
    })
  ).json();
  const abcDocType = await (
    await fetch(`${baseUrl}/master-data/document-types`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${abcToken}`,
      },
      body: JSON.stringify({ name: 'ABC PAN Card', description: 'ABC KYC' }),
    })
  ).json();
  const xyzDocType = await (
    await fetch(`${baseUrl}/master-data/document-types`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${xyzToken}`,
      },
      body: JSON.stringify({ name: 'XYZ PAN Card', description: 'XYZ KYC' }),
    })
  ).json();

  // Cross-tenant master data mutation blocked
  const crossMasterEdit = await fetch(
    `${baseUrl}/master-data/loan-types/${abcLoanType.item.id}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${xyzToken}`,
      },
      body: JSON.stringify({ name: 'Hijacked Name' }),
    }
  );
  assert.ok([403, 404].includes(crossMasterEdit.status));

  // Configure non-mandatory guarantor per company
  await fetch(`${baseUrl}/settings/business`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${abcToken}`,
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
  await fetch(`${baseUrl}/settings/business`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${xyzToken}`,
    },
    body: JSON.stringify({
      currency: 'USD',
      dateFormat: 'DD MMM YYYY',
      financialYear: 'January - December',
      guarantorMode: 'not_required',
      processingFeeType: 'flat',
      processingFeeValue: '0',
      lateFeeType: 'none',
      lateFeeValue: '0',
    }),
  });

  // 2d. Customers, KYC documents, files & login credentials isolation
  const abcCustRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${abcToken}`,
    },
    body: JSON.stringify({
      fullName: 'Cust ABC Borrower',
      mobileNumber: '9811100101',
      kycDocuments: [
        {
          documentTypeId: abcDocType.item.id,
          documentNumber: 'ABCDE1111A',
          fileName: 'abc-pan.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(abcCustRes.status, 201);
  const abcCust = (await abcCustRes.json()).customer;
  uploadedCustomerIds.push(abcCust.id);

  const xyzCustRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${xyzToken}`,
    },
    body: JSON.stringify({
      fullName: 'Cust XYZ Borrower',
      mobileNumber: '9811100201',
      kycDocuments: [
        {
          documentTypeId: xyzDocType.item.id,
          documentNumber: 'XYZDE2222B',
          fileName: 'xyz-pan.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(xyzCustRes.status, 201);
  const xyzCust = (await xyzCustRes.json()).customer;
  uploadedCustomerIds.push(xyzCust.id);

  const abcCustProf = await (
    await fetch(`${baseUrl}/customers/${abcCust.id}`, {
      headers: { Authorization: `Bearer ${abcToken}` },
    })
  ).json();
  const abcDocId = abcCustProf.kycDocuments[0].id;
  const xyzCustProf = await (
    await fetch(`${baseUrl}/customers/${xyzCust.id}`, {
      headers: { Authorization: `Bearer ${xyzToken}` },
    })
  ).json();
  const xyzDocId = xyzCustProf.kycDocuments[0].id;

  // Approve KYC within own companies only
  assert.equal(
    (
      await fetch(`${baseUrl}/customers/${abcCust.id}/kyc/${abcDocId}/approve`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${abcToken}` },
      })
    ).status,
    200
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/customers/${xyzCust.id}/kyc/${xyzDocId}/approve`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${xyzToken}` },
      })
    ).status,
    200
  );

  // Set deterministic customer passwords for Customer role isolation checks
  const custPwdHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    'UPDATE users SET password_hash = ?, force_password_change = 0 WHERE id IN (?, ?)',
    [custPwdHash, abcCust.userId, xyzCust.userId]
  );
  const abcCustToken = (await loginAs('9811100101', 'Strong@123')).accessToken;
  const xyzCustToken = (await loginAs('9811100201', 'Strong@123')).accessToken;

  // Cross-tenant customer IDOR checks
  for (const crossToken of [xyzToken, xyzMgrToken, xyzColToken, xyzCustToken, tamilToken]) {
    const cGet = await fetch(`${baseUrl}/customers/${abcCust.id}`, {
      headers: { Authorization: `Bearer ${crossToken}` },
    });
    assert.ok([403, 404].includes(cGet.status));

    const cFile = await fetch(
      `${baseUrl}/customers/${abcCust.id}/kyc/${abcDocId}/file`,
      { headers: { Authorization: `Bearer ${crossToken}` } }
    );
    assert.ok([403, 404].includes(cFile.status));

    const cCred = await fetch(`${baseUrl}/customers/${abcCust.id}/login-credentials`, {
      headers: { Authorization: `Bearer ${crossToken}` },
    });
    assert.ok([403, 404].includes(cCred.status));
  }

  const tamilCustomers = await (
    await fetch(`${baseUrl}/customers`, {
      headers: { Authorization: `Bearer ${tamilToken}` },
    })
  ).json();
  assert.equal(tamilCustomers.summary.totalCustomers, 0);

  // 2e. Loans, Schedules, Collector scope, & Disbursement isolation
  const [[abcFlat]] = await dbConn.query(
    "SELECT id FROM master_interest_types WHERE company_id = ? AND code = 'FLAT' LIMIT 1",
    [tenants.abc.company.id]
  );
  const [[abcFreq]] = await dbConn.query(
    "SELECT id FROM master_repayment_frequencies WHERE company_id = ? AND code = 'MONTHLY' LIMIT 1",
    [tenants.abc.company.id]
  );
  const [[abcCash]] = await dbConn.query(
    "SELECT id FROM master_payment_methods WHERE company_id = ? AND code = 'CASH' LIMIT 1",
    [tenants.abc.company.id]
  );
  const [[xyzFlat]] = await dbConn.query(
    "SELECT id FROM master_interest_types WHERE company_id = ? AND code = 'FLAT' LIMIT 1",
    [tenants.xyz.company.id]
  );
  const [[xyzFreq]] = await dbConn.query(
    "SELECT id FROM master_repayment_frequencies WHERE company_id = ? AND code = 'MONTHLY' LIMIT 1",
    [tenants.xyz.company.id]
  );
  const [[xyzCash]] = await dbConn.query(
    "SELECT id FROM master_payment_methods WHERE company_id = ? AND code = 'CASH' LIMIT 1",
    [tenants.xyz.company.id]
  );

  // XYZ cannot create a loan referencing ABC customer or ABC loan type
  const crossLoanCreate = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${xyzToken}`,
    },
    body: JSON.stringify({
      customerId: abcCust.id,
      loanTypeId: xyzLoanType.item.id,
      interestType: 'Flat',
      interestTypeId: xyzFlat.id,
      principalAmount: '10000',
      interestRate: '12',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: xyzFreq.id,
      loanTenure: 2,
      numberOfInstallments: 2,
      loanStartDate: getOffsetYmd(0),
      firstRepaymentDate: getOffsetYmd(0),
      preferredDisbursementMethodId: xyzCash.id,
      submitForApproval: true,
    }),
  });
  assert.ok([400, 403, 404].includes(crossLoanCreate.status));

  // Helper to create & activate a loan in its own company
  const createActiveLoan = async (token, { customerId, loanTypeId, interestTypeId, freqId, cashId, collectorId, amount, txRef }) => {
    const createRes = await fetch(`${baseUrl}/loans`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        customerId,
        loanTypeId,
        interestType: 'Flat',
        interestTypeId,
        principalAmount: String(amount),
        interestRate: '12',
        interestRatePeriod: 'Yearly',
        repaymentFrequencyId: freqId,
        loanTenure: 2,
        numberOfInstallments: 2,
        loanStartDate: getOffsetYmd(0),
        firstRepaymentDate: getOffsetYmd(0),
        preferredDisbursementMethodId: cashId,
        assignedCollectorId: collectorId,
        submitForApproval: true,
      }),
    });
    const created = await createRes.json();
    assert.equal(createRes.status, 201, `Loan create failed: ${created.message}`);
    const loanId = created.loan.id;

    assert.equal(
      (await fetch(`${baseUrl}/loans/${loanId}/approve`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/loans/${loanId}/disbursement-pending`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })).status,
      200
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/loans/${loanId}/disburse`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({
            disbursementDate: getOffsetYmd(0),
            paymentMethodId: cashId,
            transactionReference: txRef,
          }),
        })
      ).status,
      200
    );
    assert.equal(
      (await fetch(`${baseUrl}/loans/${loanId}/activate`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } })).status,
      200
    );

    const detail = await (
      await fetch(`${baseUrl}/loans/${loanId}`, {
        headers: { Authorization: `Bearer ${token}` },
      })
    ).json();
    return detail;
  };

  const abcLoanDetail = await createActiveLoan(abcToken, {
    customerId: abcCust.id,
    loanTypeId: abcLoanType.item.id,
    interestTypeId: abcFlat.id,
    freqId: abcFreq.id,
    cashId: abcCash.id,
    collectorId: abcCol.id,
    amount: 10000,
    txRef: 'TX-ABC-001',
  });
  const xyzLoanDetail = await createActiveLoan(xyzToken, {
    customerId: xyzCust.id,
    loanTypeId: xyzLoanType.item.id,
    interestTypeId: xyzFlat.id,
    freqId: xyzFreq.id,
    cashId: xyzCash.id,
    collectorId: xyzCol.id,
    amount: 20000,
    txRef: 'TX-XYZ-001',
  });

  // Cross-tenant loan & collector scope checks
  for (const crossToken of [xyzToken, xyzMgrToken, xyzColToken, xyzCustToken, tamilToken]) {
    const lGet = await fetch(`${baseUrl}/loans/${abcLoanDetail.loan.id}`, {
      headers: { Authorization: `Bearer ${crossToken}` },
    });
    assert.ok([403, 404].includes(lGet.status));

    const lAssign = await fetch(`${baseUrl}/loans/${abcLoanDetail.loan.id}/collector`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${crossToken}` },
      body: JSON.stringify({ assignedCollectorId: xyzCol.id }),
    });
    assert.ok([403, 404].includes(lAssign.status));
  }

  // ABC Customer and ABC Collector see ONLY ABC loan
  const abcCustLoans = await (
    await fetch(`${baseUrl}/loans`, { headers: { Authorization: `Bearer ${abcCustToken}` } })
  ).json();
  assert.equal(abcCustLoans.items.length, 1);
  assert.equal(abcCustLoans.items[0].id, abcLoanDetail.loan.id);

  const abcColLoans = await (
    await fetch(`${baseUrl}/loans`, { headers: { Authorization: `Bearer ${abcColToken}` } })
  ).json();
  assert.equal(abcColLoans.items.length, 1);
  assert.equal(abcColLoans.items[0].id, abcLoanDetail.loan.id);

  // 2f. Collections & Receipts isolation
  const abcSched1 = abcLoanDetail.schedule[0];

  // Cross-tenant collection payment against ABC's scheduleId MUST fail
  const crossPayRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${xyzColToken}` },
    body: JSON.stringify({
      scheduleId: abcSched1.id,
      paymentAmount: String(abcSched1.totalDue),
      paymentDate: getOffsetYmd(0),
      paymentMethodId: xyzCash.id,
      idempotencyKey: 'cross-pay-attempt',
    }),
  });
  assert.ok([403, 404].includes(crossPayRes.status));

  // ABC Collector records payment for ABC Loan
  const abcPayRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${abcColToken}` },
    body: JSON.stringify({
      scheduleId: abcSched1.id,
      paymentAmount: String(abcSched1.totalDue),
      paymentDate: getOffsetYmd(0),
      paymentMethodId: abcCash.id,
      idempotencyKey: 'abc-pay-1',
    }),
  });
  const abcPayBody = await abcPayRes.json();
  assert.equal(abcPayRes.status, 201, `ABC pay failed: ${abcPayBody.message}`);
  const abcReceiptId = abcPayBody.receipt.id;
  assert.equal(abcPayBody.receipt.companyName, 'ABC Finance Pvt Ltd');

  // XYZ / Tamil cannot view ABC receipt or list ABC collection
  const xyzCols = await (
    await fetch(`${baseUrl}/collections`, { headers: { Authorization: `Bearer ${xyzToken}` } })
  ).json();
  assert.equal(xyzCols.items.some((r) => r.loanCode === abcLoanDetail.loan.loanCode), false);

  const crossReceiptRes = await fetch(
    `${baseUrl}/collections/payments/${abcReceiptId}/receipt`,
    {
      headers: { Authorization: `Bearer ${xyzToken}` },
    }
  );
  assert.ok([403, 404].includes(crossReceiptRes.status));

  // 2g. Financial Accounts & Ledger isolation
  const abcAccounts = await (
    await fetch(`${baseUrl}/accounts/overview`, { headers: { Authorization: `Bearer ${abcToken}` } })
  ).json();
  const xyzAccounts = await (
    await fetch(`${baseUrl}/accounts/overview`, { headers: { Authorization: `Bearer ${xyzToken}` } })
  ).json();

  const abcBankId = abcAccounts.accounts.find((a) => a.accountCode === 'BANK').id;
  const xyzBankId = xyzAccounts.accounts.find((a) => a.accountCode === 'BANK').id;
  assert.notEqual(abcBankId, xyzBankId);

  assert.equal(
    (
      await fetch(`${baseUrl}/accounts/income`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${abcToken}` },
        body: JSON.stringify({
          category: 'Operating Income',
          accountId: abcBankId,
          amount: '50000',
          date: getOffsetYmd(0),
        }),
      })
    ).status,
    201
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/accounts/income`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${xyzToken}` },
        body: JSON.stringify({
          category: 'Operating Income',
          accountId: xyzBankId,
          amount: '12000',
          date: getOffsetYmd(0),
        }),
      })
    ).status,
    201
  );

  // Cross-tenant income & expense posting using ABC's bank account blocked
  const crossIncome = await fetch(`${baseUrl}/accounts/income`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${xyzToken}` },
    body: JSON.stringify({
      category: 'Operating Income',
      accountId: abcBankId,
      amount: '100',
      date: getOffsetYmd(0),
    }),
  });
  assert.equal(crossIncome.status, 404);

  const crossExpense = await fetch(`${baseUrl}/accounts/expenses`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${xyzToken}` },
    body: JSON.stringify({
      expenseCategory: 'Office Rent',
      accountId: abcBankId,
      amount: '100',
      date: getOffsetYmd(0),
    }),
  });
  assert.equal(crossExpense.status, 404);

  const tamilAccountsOverview = await (
    await fetch(`${baseUrl}/accounts/overview`, { headers: { Authorization: `Bearer ${tamilToken}` } })
  ).json();
  assert.equal(tamilAccountsOverview.summary.moneyReceived, 0);
  assert.equal(tamilAccountsOverview.recentTransactions.length, 0);

  // 2h. Dashboard, Reports, Exports & Tenant-Scoped Backup isolation
  const [abcDash, xyzDash, tamilDash] = await Promise.all([
    fetch(`${baseUrl}/dashboard/overview`, { headers: { Authorization: `Bearer ${abcToken}` } }).then((r) => r.json()),
    fetch(`${baseUrl}/dashboard/overview`, { headers: { Authorization: `Bearer ${xyzToken}` } }).then((r) => r.json()),
    fetch(`${baseUrl}/dashboard/overview`, { headers: { Authorization: `Bearer ${tamilToken}` } }).then((r) => r.json()),
  ]);
  assert.equal(abcDash.company.name, 'ABC Finance Pvt Ltd');
  assert.equal(abcDash.summary.totalCustomers, 1);
  assert.equal(xyzDash.company.name, 'XYZ Finance');
  assert.equal(xyzDash.summary.totalCustomers, 1);
  assert.equal(tamilDash.company.name, 'Tamil Finance');
  assert.equal(tamilDash.summary.totalCustomers, 0);
  assert.equal(tamilDash.summary.activeLoans, 0);

  const [abcLoanRep, tamilLoanRep] = await Promise.all([
    fetch(`${baseUrl}/reports/loans`, { headers: { Authorization: `Bearer ${abcToken}` } }).then((r) => r.json()),
    fetch(`${baseUrl}/reports/loans`, { headers: { Authorization: `Bearer ${tamilToken}` } }).then((r) => r.json()),
  ]);
  assert.equal(abcLoanRep.summary.totalLoans, 1);
  assert.equal(abcLoanRep.items[0].loanCode, abcLoanDetail.loan.loanCode);
  assert.equal(tamilLoanRep.summary.totalLoans, 0);

  const abcExcelRes = await fetch(`${baseUrl}/reports/loans/export?format=excel`, {
    headers: { Authorization: `Bearer ${abcToken}` },
  });
  assert.equal(abcExcelRes.status, 200);
  const abcExcelText = await abcExcelRes.text();
  assert.ok(abcExcelText.includes('ABC Finance Pvt Ltd'));
  assert.equal(abcExcelText.includes('XYZ Finance'), false);

  const abcBackup = await (
    await fetch(`${baseUrl}/settings/backup`, {
      headers: { Authorization: `Bearer ${abcToken}` },
    })
  ).json();
  assert.equal(abcBackup.tables.companies.length, 1);
  assert.equal(abcBackup.tables.companies[0].id, tenants.abc.company.id);
  assert.equal(
    abcBackup.tables.users.every((u) => u.company_id === tenants.abc.company.id),
    true
  );
  assert.equal(
    abcBackup.tables.customers.every((c) => c.company_id === tenants.abc.company.id),
    true
  );
});

test('3. Registration rate limiter blocks excessive requests with 429 and Retry-After', async () => {
  const rlApp = express();
  rlApp.use(express.json());
  rlApp.post(
    '/limited-register',
    createRateLimiter({
      windowMs: 60 * 1000,
      max: 2,
      message: 'Too many company registration attempts.',
      keyPrefix: 'test-reg',
    }),
    (_req, res) => res.status(201).json({ ok: true })
  );

  const rlServer = rlApp.listen(0);
  const rlUrl = `http://127.0.0.1:${rlServer.address().port}/limited-register`;
  try {
    const r1 = await fetch(rlUrl, { method: 'POST' });
    const r2 = await fetch(rlUrl, { method: 'POST' });
    const r3 = await fetch(rlUrl, { method: 'POST' });

    assert.equal(r1.status, 201);
    assert.equal(r2.status, 201);
    assert.equal(r3.status, 429);
    assert.ok(Number(r3.headers.get('retry-after')) >= 1);
    assert.equal(r3.headers.get('x-ratelimit-remaining'), '0');
  } finally {
    await new Promise((resolve) => rlServer.close(resolve));
  }
});
