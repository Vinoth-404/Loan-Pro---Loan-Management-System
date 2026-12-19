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
const { DEFAULT_ROLE_GRANTS } = require('../src/config/permissionCatalog');
const systemSettingsModel = require('../src/models/systemSettingsModel');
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
let managerToken;
let collectorToken;
let customerToken;

async function loginWithCookies(identifier, password = 'Strong@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  assert.equal(
    res.status,
    200,
    `Login failed for ${identifier}: ${body.message}`
  );
  const setCookie = res.headers.get('set-cookie') || '';
  return { token: body.accessToken, cookie: setCookie.split(';')[0] };
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'settings test suite setup');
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
  await dbConn.query('DELETE FROM role_permissions');
  await seedEssentialMasterData(pool);
  await seedRolesAndPermissions(pool);

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  // Complete initial setup via API so company, admin, and setup lock exist realistically
  const setupRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'Loan Pro Initial',
        mobile: '9876543210',
        address: '100 Mount Road, Chennai',
      },
      admin: {
        fullName: 'Settings Admin',
        username: 'set_admin',
        mobile: '9876543211',
        password: 'StrongPassword@123',
      },
    }),
  });
  assert.equal(setupRes.status, 201);

  const hash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `INSERT INTO users (staff_code, full_name, username, mobile_number, email, password_hash, role, status)
     VALUES
       ('STF-80001', 'Manager User', 'set_mgr', '9876543212', 'mgr@set.test', ?, 'Manager', 'Active'),
       ('STF-80002', 'Collector User', 'set_col', '9876543213', 'col@set.test', ?, 'Collector', 'Active'),
       (NULL, 'Customer User', 'set_cust', '9876543214', NULL, ?, 'Customer', 'Active')`,
    [hash, hash, hash]
  );

  adminToken = (await loginWithCookies('set_admin', 'StrongPassword@123')).token;
  managerToken = (await loginWithCookies('set_mgr')).token;
  collectorToken = (await loginWithCookies('set_col')).token;
  customerToken = (await loginWithCookies('set_cust')).token;
});

test.after(async () => {
  await systemSettingsModel
    .updateBusinessSettings(systemSettingsModel.DEFAULT_BUSINESS_SETTINGS, dbConn)
    .catch(() => {});
  if (server) await new Promise((resolve) => server.close(resolve));
  if (dbConn) await dbConn.end();
  await closeDatabasePool();
});

test('1. Enforces Settings RBAC permissions and strict Admin-only Backup & Restore', async () => {
  // Unauthenticated
  const unauthRes = await fetch(`${baseUrl}/settings`);
  assert.equal(unauthRes.status, 401);

  // Admin has full Settings and Backup/Restore access
  const adminGetRes = await fetch(`${baseUrl}/settings`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminGetRes.status, 200);
  const adminGetBody = await adminGetRes.json();
  assert.deepEqual(adminGetBody.actorPermissions, {
    canView: true,
    canEdit: true,
    canBackup: true,
    canChangePassword: true,
  });

  // Non-permitted roles (Collector without grants, Customer) blocked on every Settings endpoint
  const protectedEndpoints = [
    ['GET', '/settings'],
    ['PUT', '/settings/company'],
    ['PUT', '/settings/business'],
    ['POST', '/settings/security/change-password'],
    ['GET', '/settings/backup'],
    ['POST', '/settings/backup/restore'],
  ];

  for (const token of [collectorToken, customerToken]) {
    for (const [method, endpoint] of protectedEndpoints) {
      const res = await fetch(`${baseUrl}${endpoint}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: method === 'GET' ? undefined : JSON.stringify({}),
      });
      assert.equal(
        res.status,
        403,
        `Expected 403 for ${method} ${endpoint} with non-permitted role, got ${res.status}`
      );
    }
  }

  // Manager with default settings.view (without settings.edit) can read Settings and invoke own password change,
  // but cannot edit company/business settings or access Backup & Restore.
  const mgrViewRes = await fetch(`${baseUrl}/settings`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrViewRes.status, 200);
  const mgrViewBody = await mgrViewRes.json();
  assert.equal(mgrViewBody.actorPermissions?.canView, true);
  assert.equal(mgrViewBody.actorPermissions?.canEdit, false);
  assert.equal(mgrViewBody.actorPermissions?.canBackup, false);

  const mgrPwdCheckRes = await fetch(
    `${baseUrl}/settings/security/change-password`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({
        currentPassword: 'WrongPassword@1',
        newPassword: 'UpdatedPassword@456',
        confirmNewPassword: 'UpdatedPassword@456',
      }),
    }
  );
  // 401 proves settings.view permission check passed and reached credential verification
  assert.equal(mgrPwdCheckRes.status, 401);

  for (const [method, endpoint] of [
    ['PUT', '/settings/company'],
    ['PUT', '/settings/business'],
    ['GET', '/settings/backup'],
    ['POST', '/settings/backup/restore'],
  ]) {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: method === 'GET' ? undefined : JSON.stringify({}),
    });
    assert.equal(
      res.status,
      403,
      `Expected 403 for ${method} ${endpoint} with Manager default permissions, got ${res.status}`
    );
  }

  // Granting settings.edit allows Manager to edit Company Profile & Business Settings,
  // while Backup & Restore remain strictly Admin-only.
  const grantMgrEditRes = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        grantedKeys: [...DEFAULT_ROLE_GRANTS.Manager, 'settings.edit'],
      }),
    }
  );
  assert.equal(grantMgrEditRes.status, 200);

  const mgrEditViewRes = await fetch(`${baseUrl}/settings`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrEditViewRes.status, 200);
  const mgrEditViewBody = await mgrEditViewRes.json();
  assert.equal(mgrEditViewBody.actorPermissions?.canEdit, true);
  assert.equal(mgrEditViewBody.actorPermissions?.canBackup, false);

  const mgrUpdateCompanyRes = await fetch(`${baseUrl}/settings/company`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      companyName: 'Loan Pro Initial',
      address: '100 Mount Road, Chennai',
      mobileNumber: '9876543210',
      email: '',
    }),
  });
  assert.equal(mgrUpdateCompanyRes.status, 200);

  const mgrUpdateBizRes = await fetch(`${baseUrl}/settings/business`, {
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
  assert.equal(mgrUpdateBizRes.status, 200);

  for (const [method, endpoint] of [
    ['GET', '/settings/backup'],
    ['POST', '/settings/backup/restore'],
  ]) {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: method === 'GET' ? undefined : JSON.stringify({}),
    });
    assert.equal(
      res.status,
      403,
      `Expected 403 for ${method} ${endpoint} even when Manager has settings.edit`
    );
  }

  // Non-Admin (Collector) cannot access Backup & Restore even if granted Settings permissions
  const grantColSettingsRes = await fetch(
    `${baseUrl}/master-data/roles/Collector/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        grantedKeys: [
          ...DEFAULT_ROLE_GRANTS.Collector,
          'settings.view',
          'settings.edit',
        ],
      }),
    }
  );
  assert.equal(grantColSettingsRes.status, 200);

  for (const [method, endpoint] of [
    ['GET', '/settings/backup'],
    ['POST', '/settings/backup/restore'],
  ]) {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${collectorToken}`,
      },
      body: method === 'GET' ? undefined : JSON.stringify({}),
    });
    assert.equal(
      res.status,
      403,
      `Expected 403 for ${method} ${endpoint} even when Collector has Settings permissions`
    );
  }

  // Revoking settings.view blocks Manager read and own password change
  const revokeMgrViewRes = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        grantedKeys: [...DEFAULT_ROLE_GRANTS.Manager].filter(
          (key) => key !== 'settings.view'
        ),
      }),
    }
  );
  assert.equal(revokeMgrViewRes.status, 200);

  const mgrRevokedGet = await fetch(`${baseUrl}/settings`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrRevokedGet.status, 403);

  const mgrRevokedPwd = await fetch(
    `${baseUrl}/settings/security/change-password`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({
        currentPassword: 'WrongPassword@1',
        newPassword: 'UpdatedPassword@456',
        confirmNewPassword: 'UpdatedPassword@456',
      }),
    }
  );
  assert.equal(mgrRevokedPwd.status, 403);

  // Restore default Manager and Collector permissions cleanly
  for (const roleName of ['Manager', 'Collector']) {
    const restorePermRes = await fetch(
      `${baseUrl}/master-data/roles/${roleName}/permissions/restore`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    assert.equal(restorePermRes.status, 200);
  }

  // Non-sensitive runtime preferences readable by authenticated staff and Customer
  const prefRes = await fetch(`${baseUrl}/settings/preferences`, {
    headers: { Authorization: `Bearer ${collectorToken}` },
  });
  assert.equal(prefRes.status, 200);
  const prefs = await prefRes.json();
  assert.equal(prefs.companyName, 'Loan Pro Initial');
  assert.equal(prefs.companyMobileNumber, '9876543210');
  assert.equal(prefs.companyEmail, '');
  assert.equal(prefs.companyAddress, '100 Mount Road, Chennai');
  assert.equal(prefs.currency, 'INR');
  assert.equal(prefs.dateFormat, 'DD MMM YYYY');
  assert.equal(prefs.financialYear, 'April - March');
  assert.equal(prefs.companyProfile, undefined);
  assert.equal(prefs.actorPermissions, undefined);
  assert.equal(prefs.options, undefined);

  const custPrefRes = await fetch(`${baseUrl}/settings/preferences`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(custPrefRes.status, 200);
  const custPrefs = await custPrefRes.json();
  assert.equal(custPrefs.companyName, 'Loan Pro Initial');
  assert.equal(custPrefs.companyMobileNumber, '9876543210');
  assert.equal(custPrefs.companyEmail, '');
  assert.equal(custPrefs.companyAddress, '100 Mount Road, Chennai');
  assert.equal(custPrefs.companyProfile, undefined);
  assert.equal(custPrefs.actorPermissions, undefined);
});

test('2. Updates Company Profile and Business Settings with validation & persistence', async () => {
  const initialRes = await fetch(`${baseUrl}/settings`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(initialRes.status, 200);
  const initialBody = await initialRes.json();
  assert.equal(initialBody.companyProfile.companyName, 'Loan Pro Initial');
  assert.equal(initialBody.businessSettings.currency, 'INR');

  // Invalid company mobile & email rejected
  const badCompRes = await fetch(`${baseUrl}/settings/company`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      companyName: 'Loan Pro Enterprise',
      address: '200 Cathedral Road, Chennai',
      mobileNumber: '12345',
      email: 'not-an-email',
    }),
  });
  assert.equal(badCompRes.status, 400);

  // Valid company profile update succeeds and persists
  const compRes = await fetch(`${baseUrl}/settings/company`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      companyName: 'Loan Pro Enterprise Ltd',
      address: '200 Cathedral Road, Chennai 600086',
      mobileNumber: '9876501234',
      email: 'Contact@LoanPro.in',
    }),
  });
  assert.equal(compRes.status, 200);
  const compBody = await compRes.json();
  assert.equal(compBody.companyProfile.companyName, 'Loan Pro Enterprise Ltd');
  assert.equal(compBody.companyProfile.email, 'contact@loanpro.in');

  // Verify setup lock untouched
  const setupStatus = await (await fetch(`${baseUrl}/setup/status`)).json();
  assert.equal(setupStatus.isInitialized, true);
  assert.equal(setupStatus.setupLocked, true);
  assert.equal(setupStatus.company.name, 'Loan Pro Enterprise Ltd');

  // Invalid business currency rejected
  const badBizRes = await fetch(`${baseUrl}/settings/business`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      currency: 'XYZ',
      dateFormat: 'DD/MM/YYYY',
      financialYear: 'January - December',
    }),
  });
  assert.equal(badBizRes.status, 400);

  // Valid business settings update succeeds & propagates to preferences and reports
  const bizRes = await fetch(`${baseUrl}/settings/business`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      currency: 'USD',
      dateFormat: 'MM/DD/YYYY',
      financialYear: 'January - December',
    }),
  });
  assert.equal(bizRes.status, 200);
  const bizBody = await bizRes.json();
  assert.deepEqual(bizBody.businessSettings, {
    currency: 'USD',
    dateFormat: 'MM/DD/YYYY',
    financialYear: 'January - December',
  });

  // Verify preferences and Reports reflect saved business settings
  const updatedPrefs = await (
    await fetch(`${baseUrl}/settings/preferences`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(updatedPrefs.companyName, 'Loan Pro Enterprise Ltd');
  assert.equal(updatedPrefs.currency, 'USD');
  assert.equal(updatedPrefs.dateFormat, 'MM/DD/YYYY');
  assert.equal(updatedPrefs.financialYear, 'January - December');

  const yrReport = await (
    await fetch(`${baseUrl}/reports/loans?preset=year`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  const currentYear = new Date().getFullYear();
  assert.equal(yrReport.dateRange.dateFrom, `${currentYear}-01-01`);
  assert.equal(yrReport.dateRange.dateTo, `${currentYear}-12-31`);

  const excelText = await (
    await fetch(`${baseUrl}/reports/loans/export?format=excel`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).text();
  assert.ok(excelText.includes('USD '));
});

test('3. Security Change Password validates credentials, hashes new password, and revokes old refresh sessions', async () => {
  const loginSession = await loginWithCookies('set_admin', 'StrongPassword@123');
  const oldCookie = loginSession.cookie;

  // Wrong current password rejected
  const wrongCurRes = await fetch(
    `${baseUrl}/settings/security/change-password`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        currentPassword: 'WrongPassword@1',
        newPassword: 'UpdatedPassword@456',
        confirmNewPassword: 'UpdatedPassword@456',
      }),
    }
  );
  assert.equal(wrongCurRes.status, 401);

  // Mismatch rejected
  const mismatchRes = await fetch(
    `${baseUrl}/settings/security/change-password`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        currentPassword: 'StrongPassword@123',
        newPassword: 'UpdatedPassword@456',
        confirmNewPassword: 'DifferentPassword@456',
      }),
    }
  );
  assert.equal(mismatchRes.status, 400);

  // Valid password update succeeds
  const okRes = await fetch(`${baseUrl}/settings/security/change-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      currentPassword: 'StrongPassword@123',
      newPassword: 'UpdatedPassword@456',
      confirmNewPassword: 'UpdatedPassword@456',
    }),
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  adminToken = okBody.accessToken;

  // Old refresh token cookie revoked
  const staleRefreshRes = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: oldCookie },
  });
  assert.equal(staleRefreshRes.status, 401);

  // Old password rejected on login, new password accepted
  const oldLoginFail = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'set_admin',
      password: 'StrongPassword@123',
    }),
  });
  assert.equal(oldLoginFail.status, 401);

  const newLoginSession = await loginWithCookies(
    'set_admin',
    'UpdatedPassword@456'
  );
  assert.ok(newLoginSession.token);
});

test('4. Backup & Restore downloads valid snapshot, blocks unconfirmed/tampered payloads, and restores atomically', async () => {
  const { token: freshAdminToken } = await loginWithCookies(
    'set_admin',
    'UpdatedPassword@456'
  );

  // Download backup
  const backupRes = await fetch(`${baseUrl}/settings/backup`, {
    headers: { Authorization: `Bearer ${freshAdminToken}` },
  });
  assert.equal(backupRes.status, 200);
  assert.match(backupRes.headers.get('content-disposition'), /attachment; filename="loan-pro-backup-/);
  const backupText = await backupRes.text();
  const backupObj = JSON.parse(backupText);
  assert.equal(backupObj.format, 'loan-pro-backup');
  assert.equal(backupObj.version, 1);
  assert.ok(backupObj.checksum);
  assert.equal(
    backupObj.tables.companies[0].company_name,
    'Loan Pro Enterprise Ltd'
  );

  // Reject restore without confirmation
  const noConfirmRes = await fetch(`${baseUrl}/settings/backup/restore`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${freshAdminToken}`,
    },
    body: JSON.stringify({ backup: backupObj, confirmRestore: false }),
  });
  assert.equal(noConfirmRes.status, 400);

  // Modify live data AFTER backup
  await fetch(`${baseUrl}/settings/company`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${freshAdminToken}`,
    },
    body: JSON.stringify({
      companyName: 'Changed After Backup',
      address: '999 Temporary Street',
      mobileNumber: '9876501234',
      email: 'temp@loanpro.in',
    }),
  });

  // Reject tampered backup without touching live data
  const tampered = structuredClone(backupObj);
  tampered.tables.companies[0].company_name = 'Tampered Name';
  const tamperedRes = await fetch(`${baseUrl}/settings/backup/restore`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${freshAdminToken}`,
    },
    body: JSON.stringify({ backup: tampered, confirmRestore: true }),
  });
  assert.equal(tamperedRes.status, 400);

  const afterTamper = await (
    await fetch(`${baseUrl}/settings`, {
      headers: { Authorization: `Bearer ${freshAdminToken}` },
    })
  ).json();
  assert.equal(
    afterTamper.companyProfile.companyName,
    'Changed After Backup'
  );

  // Perform confirmed valid restore
  const restoreRes = await fetch(`${baseUrl}/settings/backup/restore`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${freshAdminToken}`,
    },
    body: JSON.stringify({ backup: backupObj, confirmRestore: true }),
  });
  const restoreBody = await restoreRes.json();
  assert.equal(restoreRes.status, 200, restoreBody.message);
  assert.ok(restoreBody.tablesRestored >= 6);

  // Confirm DB rolled back to exact snapshot state & Admin + Setup lock remain intact
  const afterRestore = await (
    await fetch(`${baseUrl}/settings`, {
      headers: { Authorization: `Bearer ${freshAdminToken}` },
    })
  ).json();
  assert.equal(
    afterRestore.companyProfile.companyName,
    'Loan Pro Enterprise Ltd'
  );
  assert.equal(afterRestore.businessSettings.currency, 'USD');

  const setupStatus = await (await fetch(`${baseUrl}/setup/status`)).json();
  assert.equal(setupStatus.isInitialized, true);
  assert.equal(setupStatus.setupLocked, true);
});
