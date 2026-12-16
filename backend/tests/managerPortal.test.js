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
const { DEFAULT_ROLE_GRANTS } = require('../src/config/permissionCatalog');
const app = require('../src/app');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

let server;
let baseUrl;
let dbConn;

let adminToken;
let managerToken;
let managerCookie;
let collectorToken;
let customerToken;
let verifiedCustomerId;
let collectorUserId;

async function loginWithCookies(identifier, password = 'Strong@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  const setCookie = res.headers.get('set-cookie') || '';
  const cookieHeader = setCookie.split(';')[0] || '';
  return { status: res.status, body, cookieHeader };
}

async function setManagerPermissions(grantedKeys) {
  const res = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Manager')}/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ grantedKeys }),
    }
  );
  assert.equal(res.status, 200, 'Expected Admin permission update to succeed');
}

async function restoreManagerDefaults() {
  const res = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Manager')}/permissions/restore`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(res.status, 200, 'Expected restore Manager defaults to succeed');
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'manager portal test suite setup');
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

  const initRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'CrackOne Finance Test',
        mobile: '9876501000',
        address: '10 Anna Salai, Chennai',
      },
      admin: {
        fullName: 'Portal Admin',
        username: 'mgr_portal_admin',
        mobile: '9876501001',
        password: 'Strong@123',
      },
    }),
  });
  assert.equal(initRes.status, 201);

  const hash = await bcrypt.hash('Strong@123', 10);
  const [colRes] = await dbConn.query(
    `INSERT INTO users (staff_code, full_name, username, mobile_number, password_hash, role, status)
     VALUES ('STF-91001', 'Portal Collector', 'mgr_portal_col', '9876501003', ?, 'Collector', 'Active')`,
    [hash]
  );
  collectorUserId = colRes.insertId;

  await dbConn.query(
    `INSERT INTO users (staff_code, full_name, username, mobile_number, email, password_hash, role, status, force_password_change)
     VALUES
       ('STF-91002', 'Active Manager', 'portal_mgr_active', '9876501002', 'mgr.active@test.local', ?, 'Manager', 'Active', 0),
       ('STF-91003', 'Temp Manager', 'portal_mgr_temp', '9876501004', 'mgr.temp@test.local', ?, 'Manager', 'Active', 1),
       ('STF-91004', 'Inactive Manager', 'portal_mgr_inactive', '9876501005', NULL, ?, 'Manager', 'Inactive', 0),
       (NULL, 'Portal Customer', 'portal_cust', '9876501006', NULL, ?, 'Customer', 'Active', 0)`,
    [hash, hash, hash, hash]
  );

  adminToken = (await loginWithCookies('mgr_portal_admin')).body.accessToken;
  const mgrLogin = await loginWithCookies('portal_mgr_active');
  assert.equal(mgrLogin.status, 200);
  managerToken = mgrLogin.body.accessToken;
  managerCookie = mgrLogin.cookieHeader;
  collectorToken = (await loginWithCookies('mgr_portal_col')).body.accessToken;
  customerToken = (await loginWithCookies('portal_cust')).body.accessToken;

  // Ensure an active Aadhaar Card document type and loan type exist for loan workflow tests
  let [[docTypeRow]] = await dbConn.query(
    `SELECT id FROM master_document_types WHERE name = 'Aadhaar Card' AND is_active = 1 LIMIT 1`
  );
  if (!docTypeRow) {
    const dtRes = await fetch(`${baseUrl}/master-data/document-types`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Aadhaar Card',
        description: 'Portal test KYC doc type',
        isMandatory: true,
      }),
    });
    assert.equal(dtRes.status, 201);
    docTypeRow = (await dtRes.json()).item;
  }
  const [[ltRow]] = await dbConn.query(
    `SELECT id FROM master_loan_types WHERE is_active = 1 LIMIT 1`
  );
  if (!ltRow) {
    const ltRes = await fetch(`${baseUrl}/master-data/loan-types`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Personal Loan',
        description: 'Portal test loan type',
      }),
    });
    assert.equal(ltRes.status, 201);
  }
  const custCreate = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Verified Loan Customer',
      mobileNumber: '9876501099',
      city: 'Chennai',
      assignedCollectorId: collectorUserId,
      kycDocuments: [
        {
          documentTypeId: docTypeRow.id,
          documentNumber: '112233445566',
          fileName: 'aadhaar.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(custCreate.status, 201);
  const custBody = await custCreate.json();
  verifiedCustomerId = custBody.customer.id;
  await dbConn.query(
    `UPDATE customers SET kyc_status = 'Verified' WHERE id = ?`,
    [verifiedCustomerId]
  );
});

test.after(async () => {
  await new Promise((resolve) => {
    if (server) server.close(resolve);
    else resolve();
  });
  if (dbConn) await dbConn.end();
  await closeDatabasePool();
});

test('1. Admin portal regression & Manager login returns live permissions array', async () => {
  const adminDash = await fetch(`${baseUrl}/dashboard/overview`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminDash.status, 200);

  const loginRes = await loginWithCookies('9876501002');
  assert.equal(loginRes.status, 200);
  assert.equal(loginRes.body.user.role, 'Manager');
  assert.equal(loginRes.body.user.forcePasswordChange, false);
  assert.ok(Array.isArray(loginRes.body.user.permissions));
  assert.ok(loginRes.body.user.permissions.includes('dashboard.view'));
  assert.ok(loginRes.body.user.permissions.includes('loans.approve'));

  const inactiveLogin = await loginWithCookies('portal_mgr_inactive');
  assert.equal(inactiveLogin.status, 403);
});

test('2. Manager mandatory first-login password change updates password and invalidates prior tokens', async () => {
  const tempLogin = await loginWithCookies('portal_mgr_temp');
  assert.equal(tempLogin.status, 200);
  assert.equal(tempLogin.body.user.forcePasswordChange, true);
  const oldToken = tempLogin.body.accessToken;

  const chgRes = await fetch(`${baseUrl}/auth/change-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${oldToken}`,
    },
    body: JSON.stringify({
      currentPassword: 'Strong@123',
      newPassword: 'ManagerNew@456',
      confirmNewPassword: 'ManagerNew@456',
    }),
  });
  assert.equal(chgRes.status, 200);
  const chgBody = await chgRes.json();
  assert.equal(chgBody.user.forcePasswordChange, false);
  assert.ok(Array.isArray(chgBody.user.permissions));

  // Old token (prior token_version) must now be rejected with 401
  const staleRes = await fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${oldToken}` },
  });
  assert.equal(staleRes.status, 401);

  // New token works cleanly and new password logs in without forcePasswordChange
  const freshMe = await fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${chgBody.accessToken}` },
  });
  assert.equal(freshMe.status, 200);

  const relogin = await loginWithCookies('portal_mgr_temp', 'ManagerNew@456');
  assert.equal(relogin.status, 200);
  assert.equal(relogin.body.user.forcePasswordChange, false);
});

test('3. Dynamic module enable/disable reflects immediately on APIs & /auth/me without relogin', async () => {
  // Disabled dashboard + accounts + reports reflect immediately without relogin
  await setManagerPermissions(
    Array.from(DEFAULT_ROLE_GRANTS.Manager).filter(
      (k) =>
        !k.startsWith('dashboard.') &&
        !k.startsWith('accounts.') &&
        !k.startsWith('reports.')
    )
  );

  const dashDenied = await fetch(`${baseUrl}/dashboard/overview`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(dashDenied.status, 403);

  const meNoDash = await fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(meNoDash.status, 200);
  const meNoDashBody = await meNoDash.json();
  assert.equal(meNoDashBody.user.permissions.includes('dashboard.view'), false);
  assert.ok(meNoDashBody.user.permissions.includes('customers.view'));

  await setManagerPermissions(
    Array.from(DEFAULT_ROLE_GRANTS.Manager).filter(
      (k) => !k.startsWith('accounts.') && !k.startsWith('reports.')
    )
  );

  // Disabled modules return 403 immediately
  const accDenied = await fetch(`${baseUrl}/accounts/overview`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(accDenied.status, 403);

  const repDenied = await fetch(`${baseUrl}/reports`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(repDenied.status, 403);

  // /auth/me live permissions reflect revocation immediately without relogin
  const meRes = await fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(meRes.status, 200);
  const meBody = await meRes.json();
  assert.equal(meBody.user.permissions.includes('accounts.view'), false);
  assert.equal(meBody.user.permissions.includes('reports.view'), false);

  // Admin restores defaults -> Manager immediately gets 200 without relogin
  await restoreManagerDefaults();
  const accAllowed = await fetch(`${baseUrl}/accounts/overview`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(accAllowed.status, 200);
});

test('4. Granular loans.approve permission and actorPermissions work independently from loans.edit', async () => {
  const [loanTypeRows] = await dbConn.query(
    `SELECT id FROM master_loan_types WHERE is_active = 1 LIMIT 1`
  );
  const [freqRows] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE code = 'MONTHLY' LIMIT 1`
  );
  const [intRows] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE code = 'FLAT' LIMIT 1`
  );
  const [payRows] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE is_active = 1 LIMIT 1`
  );

  // Admin creates & submits a loan so another Manager can review/approve it
  const createRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      customerId: verifiedCustomerId,
      loanTypeId: loanTypeRows[0].id,
      principalAmount: '50000',
      interestType: 'Flat',
      interestTypeId: intRows[0].id,
      interestRate: '12',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: freqRows[0].id,
      loanTenure: 6,
      numberOfInstallments: 6,
      loanStartDate: '2026-12-01',
      firstRepaymentDate: '2027-01-01',
      preferredDisbursementMethodId: payRows[0].id,
      submitForApproval: true,
    }),
  });
  assert.equal(createRes.status, 201);
  const createdBody = await createRes.json();
  const loanId = createdBody.loan.id;

  // Revoke only loans.approve from Manager while keeping loans.view & loans.edit
  await setManagerPermissions(
    Array.from(DEFAULT_ROLE_GRANTS.Manager).filter((k) => k !== 'loans.approve')
  );

  const detailWithoutApprove = await fetch(`${baseUrl}/loans/${loanId}`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(detailWithoutApprove.status, 200);
  const dBody = await detailWithoutApprove.json();
  assert.equal(dBody.actorPermissions.canEdit, true);
  assert.equal(dBody.actorPermissions.canApprove, false);

  const approveDenied = await fetch(`${baseUrl}/loans/${loanId}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({ remarks: 'Attempt without loans.approve' }),
  });
  assert.equal(approveDenied.status, 403);

  // Restore loans.approve -> Manager can now approve the Admin-created loan
  await restoreManagerDefaults();
  const approveAllowed = await fetch(`${baseUrl}/loans/${loanId}/approve`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({ remarks: 'Approved by Manager' }),
  });
  assert.equal(approveAllowed.status, 200);
  const approvedBody = await approveAllowed.json();
  assert.equal(approvedBody.loan.status, 'Approved');
  assert.equal(approvedBody.actorPermissions.canApprove, true);
});

test('5. Admin-only controls (Roles & Permissions, Backup/Restore) always block Manager while permitted Settings/Collections work', async () => {
  // Roles & Permissions endpoints always 403 for Manager
  const rolesRes = await fetch(`${baseUrl}/master-data/roles`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(rolesRes.status, 403);

  // Enable settings.edit temporarily -> Manager can update company/business, still NEVER backup/restore
  await setManagerPermissions([
    ...Array.from(DEFAULT_ROLE_GRANTS.Manager),
    'settings.edit',
  ]);

  const settingsRes = await fetch(`${baseUrl}/settings`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(settingsRes.status, 200);
  const settingsBody = await settingsRes.json();
  assert.equal(settingsBody.actorPermissions.canEdit, true);
  assert.equal(settingsBody.actorPermissions.canBackup, false);

  const updBiz = await fetch(`${baseUrl}/settings/business`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      currency: 'INR',
      dateFormat: 'DD MMM YYYY',
      financialYear: 'April - March',
    }),
  });
  assert.equal(updBiz.status, 200);

  const backupDenied = await fetch(`${baseUrl}/settings/backup`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(backupDenied.status, 403);

  const restoreDenied = await fetch(`${baseUrl}/settings/backup/restore`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({}),
  });
  assert.equal(restoreDenied.status, 403);

  // Revoke staff.view -> Dashboard recentActivity must not expose internal Admin/Collector records
  await setManagerPermissions(
    Array.from(DEFAULT_ROLE_GRANTS.Manager).filter((k) => k !== 'staff.view')
  );
  const dashRes = await fetch(`${baseUrl}/dashboard/overview`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(dashRes.status, 200);
  const dashBody = await dashRes.json();
  const leakedOtherStaff = (dashBody.recentActivity || []).filter(
    (item) =>
      item.role !== 'Customer' && item.actorUsername !== 'portal_mgr_active'
  );
  assert.equal(leakedOtherStaff.length, 0);

  await restoreManagerDefaults();
});

test('6. Session refresh, logout invalidation, Forgot Password missing-provider 503, and role isolation', async () => {
  // Refresh returns user with live permissions
  const refreshRes = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: managerCookie },
  });
  assert.equal(refreshRes.status, 200);
  const refreshBody = await refreshRes.json();
  assert.ok(Array.isArray(refreshBody.user.permissions));
  const rotatedCookie =
    (refreshRes.headers.get('set-cookie') || '').split(';')[0] || managerCookie;

  // Logout clears refresh token -> subsequent refresh returns 401
  const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
    method: 'POST',
    headers: { Cookie: rotatedCookie },
  });
  assert.equal(logoutRes.status, 200);

  const postLogoutRefresh = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: rotatedCookie },
  });
  assert.equal(postLogoutRefresh.status, 401);

  // Forgot Password OTP must not be faked when SMS/Email providers are absent
  const forgotRes = await fetch(`${baseUrl}/auth/forgot-password/request-otp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'portal_mgr_active' }),
  });
  assert.equal(forgotRes.status, 503);

  // Collector and Customer still isolated from Manager/Admin dashboard overview
  for (const token of [collectorToken, customerToken]) {
    const res = await fetch(`${baseUrl}/dashboard/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 403);
  }
});

test('7. Master Data is strictly Admin-only and completely blocked for Managers', async () => {
  // 1. Admin retains normal Master Data access
  const adminCats = await fetch(`${baseUrl}/master-data/categories`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminCats.status, 200);

  // 2. Manager live permissions contain zero master_data.* grants
  const mgrMe = await fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrMe.status, 200);
  const mgrMeBody = await mgrMe.json();
  assert.equal(
    mgrMeBody.user.permissions.some((p) => p.startsWith('master_data.')),
    false
  );

  // 3. Admin is prevented from accidentally enabling Master Data for Manager
  const enableAttempt = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Manager')}/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        grantedKeys: [...Array.from(DEFAULT_ROLE_GRANTS.Manager), 'master_data.view'],
      }),
    }
  );
  assert.equal(enableAttempt.status, 403);

  // 4. All Manager direct API attempts to Master Data return 403 Forbidden
  for (const [method, endpoint, body] of [
    ['GET', '/master-data/categories', undefined],
    ['GET', '/master-data/loan-types', undefined],
    ['POST', '/master-data/loan-types', { name: 'Blocked Manager Loan Type' }],
    ['PUT', '/master-data/interest-types/1', { name: 'Blocked Edit' }],
    ['PATCH', '/master-data/interest-types/1/status', { isActive: false }],
    ['DELETE', '/master-data/loan-types/1', undefined],
  ]) {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(res.status, 403, `Expected 403 on Manager ${method} ${endpoint}`);
  }

  // 5. Other enabled Manager modules continue working normally
  for (const ep of [
    '/dashboard/overview',
    '/customers',
    '/loans',
    '/collections',
    '/accounts/overview',
    '/staff',
    '/reports',
    '/settings',
  ]) {
    const res = await fetch(`${baseUrl}${ep}`, {
      headers: { Authorization: `Bearer ${managerToken}` },
    });
    assert.equal(res.status, 200, `Expected 200 on Manager GET ${ep}`);
  }
});
