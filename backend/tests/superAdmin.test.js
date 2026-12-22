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
const superAdminModel = require('../src/models/superAdminModel');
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

async function loginSuperAdmin(username, password = 'SuperStrong@123') {
  const res = await fetch(`${baseUrl}/super-admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
  const body = await res.json();
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : res.headers.get('set-cookie');
  return { status: res.status, headers: res.headers, setCookies, body };
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'super admin test suite setup');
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
  if (alphaCustomerId) {
    await fs
      .rm(path.join(KYC_STORAGE_ROOT, String(alphaCustomerId)), {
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

let saId;
let alphaCompanyId;
let alphaAdminUserId;
let alphaSecondAdminId;
let alphaCustomerId;
let alphaLoanId;
let betaCompanyId;
let gammaCompanyId;

test('1. One-time Super Admin provisioning enforces validation, concurrent singleton safety, DB uniqueness, and blocks public role escalation', async () => {
  await assert.rejects(
    () =>
      createInitialSuperAdmin({
        fullName: 'SA',
        username: 'sa',
        email: 'bad-email',
        password: 'weak',
      }),
    (err) => err && err.statusCode === 400
  );

  // Concurrent provisioning race allows strictly ONE Super Admin to be created
  const concurrentResults = await Promise.allSettled([
    createInitialSuperAdmin({
      fullName: 'Platform Owner',
      username: 'platform_super',
      email: 'super@loanpro.local',
      password: 'SuperStrong@123',
      confirmPassword: 'SuperStrong@123',
    }),
    createInitialSuperAdmin({
      fullName: 'Concurrent Owner',
      username: 'platform_super_2',
      email: 'super2@loanpro.local',
      password: 'SuperStrong@123',
      confirmPassword: 'SuperStrong@123',
    }),
  ]);

  const fulfilled = concurrentResults.filter((r) => r.status === 'fulfilled');
  const rejected = concurrentResults.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.statusCode, 409);

  const created = fulfilled[0].value;
  saId = created.id;
  assert.equal(created.role, 'Super Admin');

  if (created.username !== 'platform_super') {
    await dbConn.query(
      "UPDATE super_admins SET full_name = 'Platform Owner', username = 'platform_super', email = 'super@loanpro.local' WHERE id = ?",
      [saId]
    );
  }

  // Sequential duplicate creation refused (409)
  await assert.rejects(
    () =>
      createInitialSuperAdmin({
        fullName: 'Third Owner',
        username: 'third_super',
        email: 'third@loanpro.local',
        password: 'SuperStrong@123',
      }),
    (err) => err && err.statusCode === 409
  );

  // Direct DB duplicate insert blocked by singleton_key UNIQUE constraint
  await assert.rejects(
    () =>
      dbConn.query(
        `INSERT INTO super_admins (singleton_key, full_name, username, email, password_hash)
         VALUES (1, 'Bypass SA', 'bypass_sa', 'bypass@loanpro.local', 'hash')`
      ),
    (err) => err && err.code === 'ER_DUP_ENTRY'
  );

  // Super Admin has zero presence in tenant users table
  const [[saInTenantUsers]] = await dbConn.query(
    'SELECT COUNT(*) AS cnt FROM users WHERE username = ?',
    [created.username]
  );
  assert.equal(Number(saInTenantUsers.cnt), 0);

  // Public registration cannot escalate to Super Admin
  const tamperRegRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Alpha Capital',
      fullName: 'Alpha Admin',
      username: 'alpha_admin',
      mobile: '9822200001',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
      role: 'Super Admin',
    }),
  });
  assert.equal(tamperRegRes.status, 201);
  const alphaReg = await tamperRegRes.json();
  alphaCompanyId = alphaReg.company.id;
  alphaAdminUserId = alphaReg.user.id;
  assert.equal(alphaReg.user.role, 'Admin');
  assert.equal(alphaReg.user.companyId, alphaCompanyId);
});

test('2. Super Admin login/refresh/logout, cookie isolation, inactive rejection, rate limits, and platform-vs-tenant mutual exclusion', async () => {
  const login1 = await loginSuperAdmin('platform_super', 'SuperStrong@123');
  assert.equal(login1.status, 200);
  assert.equal(login1.body.user.role, 'Super Admin');
  assert.equal(login1.body.user.scope, 'platform');
  assert.ok(login1.headers.get('x-ratelimit-limit'));

  const saCookie1 = getCookieDetails(login1.setCookies, 'lpm_sa_refresh_token');
  assert.ok(saCookie1.pair);
  assert.match(saCookie1.raw, /HttpOnly/i);
  assert.match(saCookie1.raw, /Path=\/api\/super-admin\/auth/i);

  const meRes = await fetch(`${baseUrl}/super-admin/auth/me`, {
    headers: { Authorization: `Bearer ${login1.body.accessToken}` },
  });
  assert.equal(meRes.status, 200);
  assert.equal((await meRes.json()).user.username, 'platform_super');

  // Refresh rotates cookie and invalidates old refresh token
  const refreshRes = await fetch(`${baseUrl}/super-admin/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: saCookie1.pair },
  });
  assert.equal(refreshRes.status, 200);
  const refreshBody = await refreshRes.json();
  assert.ok(refreshBody.accessToken);
  const saCookie2 = getCookieDetails(
    typeof refreshRes.headers.getSetCookie === 'function'
      ? refreshRes.headers.getSetCookie()
      : refreshRes.headers.get('set-cookie'),
    'lpm_sa_refresh_token'
  );

  // Replaying revoked refresh token fails with 401
  const replayRefresh = await fetch(`${baseUrl}/super-admin/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: saCookie1.pair },
  });
  assert.equal(replayRefresh.status, 401);

  // Tenant refresh cookie cannot refresh Super Admin, and SA cookie cannot refresh tenant
  const alphaLogin = await loginTenant('alpha_admin', 'Strong@123');
  assert.equal(alphaLogin.status, 200);
  const tenantCookie = getCookieDetails(alphaLogin.setCookies, 'lpm_refresh_token');

  const crossRefresh1 = await fetch(`${baseUrl}/super-admin/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `lpm_sa_refresh_token=${tenantCookie.pair.split('=')[1]}` },
  });
  assert.equal(crossRefresh1.status, 401);

  const crossRefresh2 = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `lpm_refresh_token=${saCookie2.pair.split('=')[1]}` },
  });
  assert.equal(crossRefresh2.status, 401);

  // Inactive Super Admin MUST be rejected on login, active JWT, and refresh
  await dbConn.query("UPDATE super_admins SET status = 'Inactive' WHERE id = ?", [
    saId,
  ]);
  try {
    const inactiveLogin = await loginSuperAdmin('platform_super', 'SuperStrong@123');
    assert.equal(inactiveLogin.status, 403);

    const inactiveApi = await fetch(`${baseUrl}/super-admin/dashboard`, {
      headers: { Authorization: `Bearer ${refreshBody.accessToken}` },
    });
    assert.equal(inactiveApi.status, 403);

    const inactiveRefresh = await fetch(`${baseUrl}/super-admin/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: saCookie2.pair },
    });
    assert.equal(inactiveRefresh.status, 403);
  } finally {
    await dbConn.query("UPDATE super_admins SET status = 'Active' WHERE id = ?", [
      saId,
    ]);
  }

  // Logout revokes cookie and subsequent repeated logins succeed
  const login2 = await loginSuperAdmin('platform_super', 'SuperStrong@123');
  assert.equal(login2.status, 200);
  const saCookie3 = getCookieDetails(login2.setCookies, 'lpm_sa_refresh_token');
  const logoutRes = await fetch(`${baseUrl}/super-admin/auth/logout`, {
    method: 'POST',
    headers: { Cookie: saCookie3.pair },
  });
  assert.equal(logoutRes.status, 200);
  const postLogoutRefresh = await fetch(`${baseUrl}/super-admin/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: saCookie3.pair },
  });
  assert.equal(postLogoutRefresh.status, 401);

  // Super Admin cannot log into tenant auth nor hit tenant APIs
  const saOnTenantLogin = await loginTenant('platform_super', 'SuperStrong@123');
  assert.equal(saOnTenantLogin.status, 401);

  const freshSaToken = (await loginSuperAdmin('platform_super', 'SuperStrong@123')).body
    .accessToken;
  for (const tenantPath of [
    '/customers',
    '/loans',
    '/collections',
    '/accounts/overview',
    '/settings',
    '/dashboard/overview',
  ]) {
    const res = await fetch(`${baseUrl}${tenantPath}`, {
      headers: { Authorization: `Bearer ${freshSaToken}` },
    });
    assert.equal(res.status, 401, `Expected 401 for Super Admin on ${tenantPath}`);
  }

  // Unauthenticated / invalid bearer tokens blocked on Super Admin routes
  assert.equal((await fetch(`${baseUrl}/super-admin/dashboard`)).status, 401);
  assert.equal(
    (
      await fetch(`${baseUrl}/super-admin/dashboard`, {
        headers: { Authorization: 'Bearer invalid.token.here' },
      })
    ).status,
    401
  );
});

test('3. Dashboard KPIs and New Registrations reporting period match live database state across months', async () => {
  const saToken = (await loginSuperAdmin('platform_super', 'SuperStrong@123')).body
    .accessToken;

  const betaRegRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Beta Finserv',
      fullName: 'Beta Owner',
      username: 'beta_admin',
      mobile: '9822200002',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(betaRegRes.status, 201);
  betaCompanyId = (await betaRegRes.json()).company.id;

  const gammaRegRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Gamma Credit',
      fullName: 'Gamma Owner',
      username: 'gamma_admin',
      mobile: '9822200003',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(gammaRegRes.status, 201);
  gammaCompanyId = (await gammaRegRes.json()).company.id;

  // Backdate Gamma to previous month to verify New Registrations (Current Month) filter
  await dbConn.query(
    "UPDATE companies SET created_at = DATE_SUB(DATE_FORMAT(CURDATE(), '%Y-%m-01 00:00:00'), INTERVAL 3 DAY) WHERE id = ?",
    [gammaCompanyId]
  );

  const dash = await (
    await fetch(`${baseUrl}/super-admin/dashboard`, {
      headers: { Authorization: `Bearer ${saToken}` },
    })
  ).json();

  assert.equal(dash.summary.totalCompanies, 3);
  assert.equal(dash.summary.activeCompanies, 3);
  assert.equal(dash.summary.suspendedCompanies, 0);
  assert.equal(dash.summary.archivedCompanies, undefined);
  assert.equal(dash.summary.newRegistrations, 2);
  assert.equal(dash.reportingPeriod.label, 'Current Month');
  assert.ok(dash.reportingPeriod.periodStart);
  assert.ok(dash.reportingPeriod.periodEnd);
});

test('4. Primary Admin backfill/reference isolation, all-role RBAC denials, search/filters, and Edit Company validation', async () => {
  const saToken = (await loginSuperAdmin('platform_super', 'SuperStrong@123')).body
    .accessToken;
  const alphaAdminToken = (await loginTenant('alpha_admin', 'Strong@123')).body
    .accessToken;

  // Add a second Admin, Manager, Collector, and Customer inside Alpha Capital
  const staffCreate = async (payload) => {
    const res = await fetch(`${baseUrl}/staff`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alphaAdminToken}`,
      },
      body: JSON.stringify(payload),
    });
    assert.equal(res.status, 201);
    return (await res.json()).staff;
  };

  const secondAdminHash = await bcrypt.hash('Strong@123', 10);
  const [secondAdminInsert] = await dbConn.query(
    `INSERT INTO users (
      company_id, full_name, username, email, mobile_number, password_hash, role, status, force_password_change
    ) VALUES (?, ?, ?, ?, ?, ?, 'Admin', 'Active', 0)`,
    [
      alphaCompanyId,
      'Alpha Secondary Admin',
      'alpha_admin_2',
      'alpha_second@example.com',
      '9822200010',
      secondAdminHash,
    ]
  );
  alphaSecondAdminId = secondAdminInsert.insertId;

  await staffCreate({
    fullName: 'Alpha Manager',
    username: 'alpha_mgr',
    email: 'alpha_mgr@example.com',
    mobileNumber: '9822200011',
    role: 'Manager',
    password: 'Strong@123',
    confirmPassword: 'Strong@123',
  });
  await staffCreate({
    fullName: 'Alpha Collector',
    username: 'alpha_col',
    email: 'alpha_col@example.com',
    mobileNumber: '9822200012',
    role: 'Collector',
    password: 'Strong@123',
    confirmPassword: 'Strong@123',
  });

  // Create verified KYC customer and active loan inside Alpha Capital for later preservation tests
  const docTypeId = (
    await (
      await fetch(`${baseUrl}/master-data/document-types`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alphaAdminToken}`,
        },
        body: JSON.stringify({ name: 'PAN Card', description: 'Alpha KYC' }),
      })
    ).json()
  ).item.id;

  const loanTypeId = (
    await (
      await fetch(`${baseUrl}/master-data/loan-types`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${alphaAdminToken}`,
        },
        body: JSON.stringify({ name: 'Alpha Business Loan', description: 'BL' }),
      })
    ).json()
  ).item.id;

  const custRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${alphaAdminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Alpha Customer',
      mobileNumber: '9822200099',
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: 'ABCDE1234F',
          fileName: 'pan.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(custRes.status, 201);
  const alphaCust = (await custRes.json()).customer;
  alphaCustomerId = alphaCust.id;

  const custDetail = await (
    await fetch(`${baseUrl}/customers/${alphaCustomerId}`, {
      headers: { Authorization: `Bearer ${alphaAdminToken}` },
    })
  ).json();
  assert.equal(
    (
      await fetch(
        `${baseUrl}/customers/${alphaCustomerId}/kyc/${custDetail.kycDocuments[0].id}/approve`,
        { method: 'PATCH', headers: { Authorization: `Bearer ${alphaAdminToken}` } }
      )
    ).status,
    200
  );

  // Configure non-mandatory guarantor and create loan inside Alpha Capital
  await fetch(`${baseUrl}/settings/business`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${alphaAdminToken}`,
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

  const [[flatInt]] = await dbConn.query(
    "SELECT id FROM master_interest_types WHERE company_id = ? AND code = 'FLAT' LIMIT 1",
    [alphaCompanyId]
  );
  const [[monthlyFreq]] = await dbConn.query(
    "SELECT id FROM master_repayment_frequencies WHERE company_id = ? AND code = 'MONTHLY' LIMIT 1",
    [alphaCompanyId]
  );

  const loanCreateRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${alphaAdminToken}`,
    },
    body: JSON.stringify({
      customerId: alphaCustomerId,
      loanTypeId,
      interestType: 'Flat',
      interestTypeId: flatInt.id,
      principalAmount: '15000',
      interestRate: '12',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreq.id,
      loanTenure: 3,
      numberOfInstallments: 3,
      loanStartDate: new Date().toISOString().slice(0, 10),
      firstRepaymentDate: new Date().toISOString().slice(0, 10),
      submitForApproval: true,
    }),
  });
  assert.equal(loanCreateRes.status, 201);
  alphaLoanId = (await loanCreateRes.json()).loan.id;

  await dbConn.query(
    "UPDATE users SET force_password_change = 0 WHERE username IN ('alpha_mgr', 'alpha_col')"
  );
  const custPwdHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    'UPDATE users SET password_hash = ?, force_password_change = 0 WHERE id = ?',
    [custPwdHash, alphaCust.userId]
  );

  const alphaMgrToken = (await loginTenant('alpha_mgr', 'Strong@123')).body
    .accessToken;
  const alphaColToken = (await loginTenant('alpha_col', 'Strong@123')).body
    .accessToken;
  const alphaCustToken = (await loginTenant('9822200099', 'Strong@123')).body
    .accessToken;

  // ALL 4 tenant roles blocked (403) on EVERY Super Admin endpoint
  for (const tenantToken of [
    alphaAdminToken,
    alphaMgrToken,
    alphaColToken,
    alphaCustToken,
  ]) {
    for (const [method, urlPath] of [
      ['GET', '/super-admin/auth/me'],
      ['GET', '/super-admin/dashboard'],
      ['GET', '/super-admin/companies'],
      ['GET', `/super-admin/companies/${betaCompanyId}`],
      ['PATCH', `/super-admin/companies/${betaCompanyId}/status`],
    ]) {
      const denied = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tenantToken}`,
        },
      });
      assert.equal(denied.status, 403, `Expected 403 on ${method} ${urlPath}`);
    }
  }

  // Test idempotent migration backfill for pre-existing company with NULL primary_admin_user_id
  await dbConn.query(
    'UPDATE companies SET primary_admin_user_id = NULL WHERE id = ?',
    [alphaCompanyId]
  );
  const reMigrateRes = await initializeDatabaseSchema(pool, {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    name: TEST_DB,
    connectTimeout: 10000,
  });
  assert.equal(reMigrateRes.initialized, true);
  const [[backfilledComp]] = await dbConn.query(
    'SELECT primary_admin_user_id, status FROM companies WHERE id = ?',
    [alphaCompanyId]
  );
  assert.equal(Number(backfilledComp.primary_admin_user_id), alphaAdminUserId);
  assert.equal(backfilledComp.status, 'Active');

  // Search by company name, admin name, and mobile; detail hides secrets and shows primaryAdmin only
  for (const term of ['Alpha', 'Alpha Admin', '9822200001']) {
    const sRes = await (
      await fetch(
        `${baseUrl}/super-admin/companies?search=${encodeURIComponent(term)}&status=Active`,
        { headers: { Authorization: `Bearer ${saToken}` } }
      )
    ).json();
    assert.equal(sRes.items.length, 1);
    assert.equal(sRes.items[0].id, alphaCompanyId);
    assert.equal(sRes.items[0].primaryAdmin.id, alphaAdminUserId);
  }

  const detailText = await (
    await fetch(`${baseUrl}/super-admin/companies/${alphaCompanyId}`, {
      headers: { Authorization: `Bearer ${saToken}` },
    })
  ).text();
  assert.equal(detailText.includes('passwordHash'), false);
  assert.equal(detailText.includes('password_hash'), false);

  // Super Admin company-edit API is removed (404 for Super Admin, 403 for tenant roles)
  const saEditDisabled = await fetch(
    `${baseUrl}/super-admin/companies/${alphaCompanyId}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        companyName: 'Tampered By Super Admin',
        companyMobileNumber: '9822200088',
        companyEmail: 'sa@tamper.test',
      }),
    }
  );
  assert.equal(saEditDisabled.status, 404);

  const tenantEditOnSaRoute = await fetch(
    `${baseUrl}/super-admin/companies/${alphaCompanyId}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${alphaAdminToken}`,
      },
      body: JSON.stringify({ companyName: 'Tenant Denied' }),
    }
  );
  assert.equal(tenantEditOnSaRoute.status, 403);

  // Company Admin edits ONLY their own company via /settings/company (IDOR & non-Admin blocked)
  for (const nonAdminToken of [alphaMgrToken, alphaColToken, alphaCustToken]) {
    const deniedSettings = await fetch(`${baseUrl}/settings/company`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${nonAdminToken}`,
      },
      body: JSON.stringify({
        companyName: 'Unauthorized Change',
        mobileNumber: '9822200088',
        email: 'unauth@test.local',
        address: '100 Main Road, Chennai',
      }),
    });
    assert.equal(deniedSettings.status, 403);
  }

  const saOnTenantSettings = await fetch(`${baseUrl}/settings/company`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${saToken}`,
    },
    body: JSON.stringify({
      companyName: 'SA Denied',
      mobileNumber: '9822200088',
      address: '100 Main Road, Chennai',
    }),
  });
  assert.equal(saOnTenantSettings.status, 401);

  const [[betaBeforeEdit]] = await dbConn.query(
    'SELECT company_name, mobile_number, email FROM companies WHERE id = ?',
    [betaCompanyId]
  );

  // Alpha Admin tries passing betaCompanyId in payload -> updates Alpha ONLY, Beta untouched
  const selfCompanyUpdate = await fetch(`${baseUrl}/settings/company`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${alphaAdminToken}`,
    },
    body: JSON.stringify({
      id: betaCompanyId,
      companyId: betaCompanyId,
      companyName: 'Alpha Capital Pvt Ltd',
      mobileNumber: '9822200088',
      email: 'contact@alphacapital.in',
      address: '42 Mount Road, Chennai',
    }),
  });
  assert.equal(selfCompanyUpdate.status, 200);
  const selfCompanyBody = await selfCompanyUpdate.json();
  assert.equal(selfCompanyBody.companyProfile.id, alphaCompanyId);
  assert.equal(selfCompanyBody.companyProfile.companyName, 'Alpha Capital Pvt Ltd');
  assert.equal(selfCompanyBody.companyProfile.mobileNumber, '9822200088');
  assert.equal(selfCompanyBody.companyProfile.email, 'contact@alphacapital.in');

  const [[betaAfterEdit]] = await dbConn.query(
    'SELECT company_name, mobile_number, email FROM companies WHERE id = ?',
    [betaCompanyId]
  );
  assert.equal(betaAfterEdit.company_name, betaBeforeEdit.company_name);
  assert.equal(betaAfterEdit.mobile_number, betaBeforeEdit.mobile_number);

  const [[auditRow]] = await dbConn.query(
    "SELECT event_type, company_id FROM security_audit_logs WHERE company_id = ? AND event_type = 'COMPANY_PROFILE_UPDATED' ORDER BY id DESC LIMIT 1",
    [alphaCompanyId]
  );
  assert.equal(Number(auditRow.company_id), alphaCompanyId);

  const [[secondAdminAfter]] = await dbConn.query(
    'SELECT full_name, mobile_number, email FROM users WHERE id = ?',
    [alphaSecondAdminId]
  );
  assert.equal(secondAdminAfter.full_name, 'Alpha Secondary Admin');
  assert.equal(secondAdminAfter.mobile_number, '9822200010');
  assert.equal(secondAdminAfter.email, 'alpha_second@example.com');
});

test('5. Suspend blocks all tenant users (login, active tokens, refresh) without affecting other companies; Activate restores access', async () => {
  const saToken = (await loginSuperAdmin('platform_super', 'SuperStrong@123')).body
    .accessToken;

  const alphaAdminLogin = await loginTenant('alpha_admin', 'Strong@123');
  const alphaAdminToken = alphaAdminLogin.body.accessToken;
  const alphaCookie = getCookieDetails(
    alphaAdminLogin.setCookies,
    'lpm_refresh_token'
  );
  const betaAdminToken = (await loginTenant('beta_admin', 'Strong@123')).body
    .accessToken;

  // Suspend Alpha Capital
  const suspendRes = await fetch(
    `${baseUrl}/super-admin/companies/${alphaCompanyId}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({ status: 'Suspended', reason: 'Audit hold' }),
    }
  );
  assert.equal(suspendRes.status, 200);
  assert.equal((await suspendRes.json()).company.status, 'Suspended');

  // Login blocked for Admin, Manager, Collector, Customer
  for (const id of ['alpha_admin', 'alpha_mgr', 'alpha_col', '9822200099']) {
    const blocked = await loginTenant(id, 'Strong@123');
    assert.equal(blocked.status, 403);
    assert.match(blocked.body.message, /suspended/i);
  }

  // Existing token & refresh blocked immediately
  assert.equal(
    (
      await fetch(`${baseUrl}/customers`, {
        headers: { Authorization: `Bearer ${alphaAdminToken}` },
      })
    ).status,
    403
  );
  const blockedRefresh = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: alphaCookie.pair },
  });
  assert.ok([401, 403].includes(blockedRefresh.status));

  // Company Beta remains completely operational
  assert.equal(
    (
      await fetch(`${baseUrl}/customers`, {
        headers: { Authorization: `Bearer ${betaAdminToken}` },
      })
    ).status,
    200
  );

  // Reactivate Alpha Capital -> restores login & API access cleanly
  const reactivateRes = await fetch(
    `${baseUrl}/super-admin/companies/${alphaCompanyId}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({ status: 'Active' }),
    }
  );
  assert.equal(reactivateRes.status, 200);

  const restoredLogin = await loginTenant('9822200001', 'Strong@123');
  assert.equal(restoredLogin.status, 200);
  const custApi = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${restoredLogin.body.accessToken}` },
  });
  assert.equal(custApi.status, 200);
  assert.equal((await custApi.json()).summary.totalCustomers, 1);
});

test('6. Archive and Restore endpoints and status filters are removed while existing DB columns/records and audit FK integrity remain preserved', async () => {
  const saToken = (await loginSuperAdmin('platform_super', 'SuperStrong@123')).body
    .accessToken;

  // Archive and Restore endpoints are removed (404)
  for (const endpoint of [
    `/super-admin/companies/${alphaCompanyId}/archive`,
    `/super-admin/companies/${alphaCompanyId}/restore`,
  ]) {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({}),
    });
    assert.equal(res.status, 404, `Expected 404 for removed ${endpoint}`);
  }

  // Archived status filter is rejected (400)
  const archFilterRes = await fetch(
    `${baseUrl}/super-admin/companies?status=Archived`,
    {
      headers: { Authorization: `Bearer ${saToken}` },
    }
  );
  assert.equal(archFilterRes.status, 400);

  // Preserve DB columns (archived_at, archive_recovery_until) and legacy Archived tenant access blocking
  const [cols] = await dbConn.query(
    `SELECT COLUMN_NAME
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'companies'
       AND COLUMN_NAME IN ('archived_at', 'archive_recovery_until')`,
    [TEST_DB]
  );
  assert.equal(cols.length, 2);

  const activeGammaToken = (await loginTenant('gamma_admin', 'Strong@123')).body
    .accessToken;
  await dbConn.query(
    "UPDATE companies SET status = 'Archived', archived_at = NOW() WHERE id = ?",
    [gammaCompanyId]
  );

  // Existing archived records remain preserved and tenant access stays blocked
  const gammaLogin = await loginTenant('gamma_admin', 'Strong@123');
  assert.equal(gammaLogin.status, 403);
  assert.match(gammaLogin.body.message, /archived/i);

  assert.equal(
    (
      await fetch(`${baseUrl}/loans`, {
        headers: { Authorization: `Bearer ${activeGammaToken}` },
      })
    ).status,
    403
  );

  assert.equal(
    (
      await fetch(`${baseUrl}/super-admin/companies/${gammaCompanyId}/status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${saToken}`,
        },
        body: JSON.stringify({ status: 'Active' }),
      })
    ).status,
    409
  );

  assert.equal(
    (
      await fetch(`${baseUrl}/super-admin/companies/${gammaCompanyId}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${saToken}`,
        },
        body: JSON.stringify({
          companyName: 'Cannot Edit Archived',
        }),
      })
    ).status,
    404
  );

  // Company, customer, and loan financial records remain 100% preserved
  const [[preservedCust]] = await dbConn.query(
    'SELECT id FROM customers WHERE id = ? AND company_id = ?',
    [alphaCustomerId, alphaCompanyId]
  );
  const [[preservedLoan]] = await dbConn.query(
    'SELECT id, principal_amount FROM loans WHERE id = ? AND company_id = ?',
    [alphaLoanId, alphaCompanyId]
  );
  assert.equal(preservedCust.id, alphaCustomerId);
  assert.equal(preservedLoan.id, alphaLoanId);
  assert.equal(Number(preservedLoan.principal_amount), 15000);

  // super_admin_audit_logs FK ON DELETE RESTRICT prevents company row deletion
  await assert.rejects(
    () => dbConn.query('DELETE FROM companies WHERE id = ?', [alphaCompanyId]),
    (err) => err && err.code === 'ER_ROW_IS_REFERENCED_2'
  );
});

test('7. Super Admin Settings Personal Details enforces RBAC, normalization, uniqueness, immutable fields, and profile updates', async () => {
  const saLogin = await loginSuperAdmin('platform_super', 'SuperStrong@123');
  assert.equal(saLogin.status, 200);
  const saToken = saLogin.body.accessToken;

  const betaAdminToken = (await loginTenant('beta_admin', 'Strong@123')).body
    .accessToken;
  assert.ok(betaAdminToken);

  const betaPwdHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `INSERT INTO users (
      company_id, full_name, username, email, mobile_number, password_hash, role, status, force_password_change
    ) VALUES
      (?, 'Beta Manager', 'beta_mgr', 'beta_mgr@example.com', '9833300011', ?, 'Manager', 'Active', 0),
      (?, 'Beta Collector', 'beta_col', 'beta_col@example.com', '9833300012', ?, 'Collector', 'Active', 0),
      (?, 'Beta Customer', '9833300099', NULL, '9833300099', ?, 'Customer', 'Active', 0)`,
    [
      betaCompanyId,
      betaPwdHash,
      betaCompanyId,
      betaPwdHash,
      betaCompanyId,
      betaPwdHash,
    ]
  );

  const betaMgrToken = (await loginTenant('beta_mgr', 'Strong@123')).body
    .accessToken;
  const betaColToken = (await loginTenant('beta_col', 'Strong@123')).body
    .accessToken;
  const betaCustToken = (await loginTenant('9833300099', 'Strong@123')).body
    .accessToken;

  // Unauthenticated and all 4 tenant roles cannot access Super Admin Settings APIs
  for (const [method, urlPath] of [
    ['GET', '/super-admin/settings/profile'],
    ['PUT', '/super-admin/settings/profile'],
    ['PATCH', '/super-admin/settings/password'],
  ]) {
    const unauth = await fetch(`${baseUrl}${urlPath}`, { method });
    assert.equal(unauth.status, 401);

    for (const tenantToken of [
      betaAdminToken,
      betaMgrToken,
      betaColToken,
      betaCustToken,
    ]) {
      const denied = await fetch(`${baseUrl}${urlPath}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${tenantToken}`,
        },
        body: method === 'GET' ? undefined : JSON.stringify({}),
      });
      assert.equal(denied.status, 403);
    }
  }

  // Fetch profile returns clean details without exposing hashes or token_version
  const getRes = await fetch(`${baseUrl}/super-admin/settings/profile`, {
    headers: { Authorization: `Bearer ${saToken}` },
  });
  assert.equal(getRes.status, 200);
  const getText = await getRes.text();
  assert.equal(getText.includes('passwordHash'), false);
  assert.equal(getText.includes('password_hash'), false);
  assert.equal(getText.includes('token_version'), false);
  assert.equal(getText.includes('tokenVersion'), false);
  const getBody = JSON.parse(getText);
  assert.equal(getBody.profile.id, saId);
  assert.equal(getBody.profile.username, 'platform_super');
  assert.equal(getBody.profile.role, 'Super Admin');
  assert.equal(getBody.profile.status, 'Active');

  // Validation rejects missing name, bad username, and invalid email
  for (const badPayload of [
    { fullName: 'A', username: 'platform_super', email: 'super@loanpro.local' },
    { fullName: 'Platform Owner', username: 'ab', email: 'super@loanpro.local' },
    { fullName: 'Platform Owner', username: 'platform_super', email: 'not-valid' },
    { fullName: 'Platform Owner', username: 'platform_super', email: '' },
  ]) {
    const badRes = await fetch(`${baseUrl}/super-admin/settings/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify(badPayload),
    });
    assert.equal(badRes.status, 400);
  }

  // DB unique indexes for username & email exist on super_admins
  const [saIndexes] = await dbConn.query(
    `SELECT INDEX_NAME, NON_UNIQUE
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'super_admins'
       AND INDEX_NAME IN ('uq_super_admins_username', 'uq_super_admins_email')`,
    [TEST_DB]
  );
  assert.ok(
    saIndexes.some(
      (idx) => idx.INDEX_NAME === 'uq_super_admins_username' && Number(idx.NON_UNIQUE) === 0
    )
  );
  assert.ok(
    saIndexes.some(
      (idx) => idx.INDEX_NAME === 'uq_super_admins_email' && Number(idx.NON_UNIQUE) === 0
    )
  );

  // Duplicate username & email conflicts reject cleanly with 409
  const origFindConflict = superAdminModel.findConflictingSuperAdmin;
  try {
    superAdminModel.findConflictingSuperAdmin = async ({ username }) => ({
      id: 999999,
      username,
      email: 'other@loanpro.local',
    });
    const dupUserRes = await fetch(`${baseUrl}/super-admin/settings/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        fullName: 'Platform Owner',
        username: 'taken_user',
        email: 'fresh@loanpro.local',
      }),
    });
    assert.equal(dupUserRes.status, 409);
    assert.match((await dupUserRes.json()).message, /username/i);

    superAdminModel.findConflictingSuperAdmin = async ({ email }) => ({
      id: 999999,
      username: 'other_sa',
      email,
    });
    const dupEmailRes = await fetch(`${baseUrl}/super-admin/settings/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        fullName: 'Platform Owner',
        username: 'fresh_user',
        email: 'taken@loanpro.local',
      }),
    });
    assert.equal(dupEmailRes.status, 409);
    assert.match((await dupEmailRes.json()).message, /email/i);
  } finally {
    superAdminModel.findConflictingSuperAdmin = origFindConflict;
  }

  // Successful profile update normalizes fields and refuses role/status/id tampering
  const updateRes = await fetch(`${baseUrl}/super-admin/settings/profile`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${saToken}`,
    },
    body: JSON.stringify({
      id: 999999,
      role: 'Admin',
      status: 'Inactive',
      fullName: '  Platform   Director  ',
      username: '  Platform_Master  ',
      email: '  DIRECTOR@LoanPro.IN ',
    }),
  });
  assert.equal(updateRes.status, 200);
  const updateBody = await updateRes.json();
  assert.equal(updateBody.profile.id, saId);
  assert.equal(updateBody.profile.fullName, 'Platform Director');
  assert.equal(updateBody.profile.username, 'platform_master');
  assert.equal(updateBody.profile.email, 'director@loanpro.in');
  assert.equal(updateBody.profile.role, 'Super Admin');
  assert.equal(updateBody.profile.status, 'Active');

  // Existing dashboard & companies remain unaffected and login works with new username
  const updatedLogin = await loginSuperAdmin('platform_master', 'SuperStrong@123');
  assert.equal(updatedLogin.status, 200);
  assert.equal(updatedLogin.body.user.username, 'platform_master');
  const dashRes = await fetch(`${baseUrl}/super-admin/dashboard`, {
    headers: { Authorization: `Bearer ${updatedLogin.body.accessToken}` },
  });
  assert.equal(dashRes.status, 200);
});

test('8. Super Admin Change Password verifies current password, updates bcrypt hash, increments token_version, and revokes all sessions', async () => {
  const sessionA = await loginSuperAdmin('platform_master', 'SuperStrong@123');
  const sessionB = await loginSuperAdmin('platform_master', 'SuperStrong@123');
  assert.equal(sessionA.status, 200);
  assert.equal(sessionB.status, 200);

  const tokenA = sessionA.body.accessToken;
  const tokenB = sessionB.body.accessToken;
  const cookieA = getCookieDetails(sessionA.setCookies, 'lpm_sa_refresh_token');
  const cookieB = getCookieDetails(sessionB.setCookies, 'lpm_sa_refresh_token');
  assert.ok(cookieA.pair && cookieB.pair);

  const [[beforeRow]] = await dbConn.query(
    'SELECT password_hash, token_version FROM super_admins WHERE id = ?',
    [saId]
  );

  // Reject wrong current password, weak password, mismatched confirmation, and password reuse
  const wrongCurrent = await fetch(`${baseUrl}/super-admin/settings/password`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenA}`,
    },
    body: JSON.stringify({
      currentPassword: 'WrongPassword@123',
      newPassword: 'NewSuperStrong@999',
      confirmNewPassword: 'NewSuperStrong@999',
    }),
  });
  assert.equal(wrongCurrent.status, 401);

  for (const invalidPwdBody of [
    {
      currentPassword: 'SuperStrong@123',
      newPassword: 'weak',
      confirmNewPassword: 'weak',
    },
    {
      currentPassword: 'SuperStrong@123',
      newPassword: 'NewSuperStrong@999',
      confirmNewPassword: 'MismatchPassword@999',
    },
    {
      currentPassword: 'SuperStrong@123',
      newPassword: 'SuperStrong@123',
      confirmNewPassword: 'SuperStrong@123',
    },
  ]) {
    const badRes = await fetch(`${baseUrl}/super-admin/settings/password`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify(invalidPwdBody),
    });
    assert.equal(badRes.status, 400);
  }

  // Successful password change
  const changeRes = await fetch(`${baseUrl}/super-admin/settings/password`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${tokenA}`,
      Cookie: cookieA.pair,
    },
    body: JSON.stringify({
      currentPassword: 'SuperStrong@123',
      newPassword: 'NewSuperStrong@999',
      confirmNewPassword: 'NewSuperStrong@999',
    }),
  });
  assert.equal(changeRes.status, 200);
  const changeBody = await changeRes.json();
  assert.equal(changeBody.requireRelogin, true);
  assert.equal(Boolean(changeBody.accessToken), false);
  assert.equal(Boolean(changeBody.refreshToken), false);

  const [[afterRow]] = await dbConn.query(
    'SELECT password_hash, token_version FROM super_admins WHERE id = ?',
    [saId]
  );
  assert.notEqual(afterRow.password_hash, beforeRow.password_hash);
  assert.equal(
    Number(afterRow.token_version),
    Number(beforeRow.token_version) + 1
  );
  assert.equal(
    await bcrypt.compare('NewSuperStrong@999', afterRow.password_hash),
    true
  );
  assert.equal(
    await bcrypt.compare('SuperStrong@123', afterRow.password_hash),
    false
  );

  // All refresh tokens in DB are revoked
  const [[activeTokenCount]] = await dbConn.query(
    'SELECT COUNT(*) AS cnt FROM super_admin_refresh_tokens WHERE super_admin_id = ? AND revoked_at IS NULL',
    [saId]
  );
  assert.equal(Number(activeTokenCount.cnt), 0);

  // Previous access tokens (Session A & B) and refresh cookies are immediately rejected
  for (const staleToken of [tokenA, tokenB]) {
    for (const protectedPath of [
      '/super-admin/auth/me',
      '/super-admin/settings/profile',
      '/super-admin/dashboard',
    ]) {
      const rejected = await fetch(`${baseUrl}${protectedPath}`, {
        headers: { Authorization: `Bearer ${staleToken}` },
      });
      assert.equal(rejected.status, 401);
    }
  }
  for (const staleCookie of [cookieA.pair, cookieB.pair]) {
    const refreshRejected = await fetch(`${baseUrl}/super-admin/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: staleCookie },
    });
    assert.equal(refreshRejected.status, 401);
  }

  // Old password rejected, new password succeeds and loads dashboard & settings profile
  assert.equal(
    (await loginSuperAdmin('platform_master', 'SuperStrong@123')).status,
    401
  );
  const newLogin = await loginSuperAdmin('platform_master', 'NewSuperStrong@999');
  assert.equal(newLogin.status, 200);
  const newProfileRes = await fetch(`${baseUrl}/super-admin/settings/profile`, {
    headers: { Authorization: `Bearer ${newLogin.body.accessToken}` },
  });
  assert.equal(newProfileRes.status, 200);
  assert.equal((await newProfileRes.json()).profile.username, 'platform_master');
});

test('9. Super Admin Mobile Number profile management, idempotent migration, and Username or Mobile Number login', async () => {
  // Re-running schema initialization preserves existing super_admins row, nullable mobile_number, and unique index
  const reInit = await initializeDatabaseSchema(pool, {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    name: TEST_DB,
    connectTimeout: 10000,
  });
  assert.equal(reInit.initialized, true);

  const [mobileIdx] = await dbConn.query(
    `SELECT INDEX_NAME, NON_UNIQUE
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'super_admins' AND INDEX_NAME = 'uq_super_admins_mobile_number'`,
    [TEST_DB]
  );
  assert.equal(mobileIdx.length, 1);
  assert.equal(Number(mobileIdx[0].NON_UNIQUE), 0);

  // Account without mobile number still logs in via username and returns empty mobileNumber
  const initialLogin = await loginSuperAdmin('platform_master', 'NewSuperStrong@999');
  assert.equal(initialLogin.status, 200);
  assert.equal(initialLogin.body.user.mobileNumber, '');
  const saToken = initialLogin.body.accessToken;

  const beforeProfile = await (
    await fetch(`${baseUrl}/super-admin/settings/profile`, {
      headers: { Authorization: `Bearer ${saToken}` },
    })
  ).json();
  assert.equal(beforeProfile.profile.id, saId);
  assert.equal(beforeProfile.profile.mobileNumber, '');

  // Reject invalid mobile numbers (short, invalid prefix, non-numeric)
  for (const invalidMobile of ['12345', '5123456789', '98765abcde']) {
    const badRes = await fetch(`${baseUrl}/super-admin/settings/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        fullName: 'Platform Director',
        username: 'platform_master',
        mobileNumber: invalidMobile,
        email: 'director@loanpro.in',
      }),
    });
    assert.equal(badRes.status, 400);
  }

  // Reject duplicate mobile number across Super Admin accounts (409)
  const origFindConflict = superAdminModel.findConflictingSuperAdmin;
  try {
    superAdminModel.findConflictingSuperAdmin = async ({ mobileNumber }) => ({
      id: 999999,
      username: 'other_sa',
      email: 'other@loanpro.local',
      mobile_number: mobileNumber,
    });
    const dupMobileRes = await fetch(`${baseUrl}/super-admin/settings/profile`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        fullName: 'Platform Director',
        username: 'platform_master',
        mobileNumber: '9876543210',
        email: 'director@loanpro.in',
      }),
    });
    assert.equal(dupMobileRes.status, 409);
    assert.match((await dupMobileRes.json()).message, /mobile/i);
  } finally {
    superAdminModel.findConflictingSuperAdmin = origFindConflict;
  }

  // Save normalized mobile number (+91 formatted input -> stored as 10 digits)
  const saveMobileRes = await fetch(`${baseUrl}/super-admin/settings/profile`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${saToken}`,
    },
    body: JSON.stringify({
      fullName: 'Platform Director',
      username: 'platform_master',
      mobileNumber: '+91 98765-43210',
      email: 'director@loanpro.in',
    }),
  });
  assert.equal(saveMobileRes.status, 200);
  const saveMobileBody = await saveMobileRes.json();
  assert.equal(saveMobileBody.profile.mobileNumber, '9876543210');

  // Fetch saved mobile number on profile reload
  const fetchedProfile = await (
    await fetch(`${baseUrl}/super-admin/settings/profile`, {
      headers: { Authorization: `Bearer ${saToken}` },
    })
  ).json();
  assert.equal(fetchedProfile.profile.mobileNumber, '9876543210');

  // Login using username AND using mobile number (raw & formatted)
  for (const identifier of ['platform_master', '9876543210', '+91 98765-43210']) {
    const loginRes = await fetch(`${baseUrl}/super-admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier,
        password: 'NewSuperStrong@999',
      }),
    });
    assert.equal(loginRes.status, 200, `Expected login 200 for ${identifier}`);
    const loginBody = await loginRes.json();
    assert.equal(loginBody.user.role, 'Super Admin');
    assert.equal(loginBody.user.mobileNumber, '9876543210');
    assert.ok(loginBody.accessToken);
  }

  // Incorrect password with mobile number rejected (401)
  const badPwdMobile = await fetch(`${baseUrl}/super-admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9876543210',
      password: 'WrongPassword@123',
    }),
  });
  assert.equal(badPwdMobile.status, 401);

  // Update mobile number -> new number logs in, old number fails (401)
  const updateMobileRes = await fetch(`${baseUrl}/super-admin/settings/profile`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${saToken}`,
    },
    body: JSON.stringify({
      fullName: 'Platform Director',
      username: 'platform_master',
      mobileNumber: '9123456789',
      email: 'director@loanpro.in',
    }),
  });
  assert.equal(updateMobileRes.status, 200);
  assert.equal((await updateMobileRes.json()).profile.mobileNumber, '9123456789');

  const oldMobileLogin = await fetch(`${baseUrl}/super-admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9876543210',
      password: 'NewSuperStrong@999',
    }),
  });
  assert.equal(oldMobileLogin.status, 401);

  const newMobileLogin = await fetch(`${baseUrl}/super-admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9123456789',
      password: 'NewSuperStrong@999',
    }),
  });
  assert.equal(newMobileLogin.status, 200);
});
