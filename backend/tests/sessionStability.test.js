const test = require('node:test');
const assert = require('node:assert/strict');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const mysql = require('mysql2/promise');

require('dotenv').config();
process.env.DB_NAME = 'loan_pro_test';

const env = require('../src/config/env');
const {
  buildMysqlConnectionOptions,
  pool,
  closeDatabasePool,
} = require('../src/config/db');
const {
  initializeDatabaseSchema,
  seedRolesAndPermissions,
} = require('../src/config/schema');
const errorHandler = require('../src/middleware/errorHandler');
const app = require('../src/app');
const {
  REFRESH_COOKIE_NAME,
  SA_REFRESH_COOKIE_NAME,
  hashToken,
  signSuperAdminAccessToken,
  signSuperAdminRefreshToken,
} = require('../src/utils/tokens');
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
let adminAUserId;
let superAdminId;

function extractCookieValue(setCookieHeaders, cookieName) {
  for (const header of setCookieHeaders || []) {
    if (header.startsWith(`${cookieName}=`)) {
      return header.split(';')[0].slice(cookieName.length + 1);
    }
  }
  return null;
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'session stability test suite setup');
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

  // Setup Company A (Admin A)
  const setupRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'Alpha Session Finance',
        mobile: '9876540010',
        address: '1 First Street, Chennai',
      },
      admin: {
        fullName: 'Alpha Admin',
        username: 'sess_admin_a',
        mobile: '9876540011',
        password: 'StrongPassword@123',
      },
    }),
  });
  assert.equal(setupRes.status, 201);
  const setupBody = await setupRes.json();
  companyAId = setupBody.company.id;

  const [[adminARow]] = await dbConn.query(
    `SELECT id FROM users WHERE username = 'sess_admin_a' LIMIT 1`
  );
  adminAUserId = adminARow.id;

  // Register Company B (Admin B)
  const regB = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Beta Session Finance',
      fullName: 'Beta Admin',
      username: 'sess_admin_b',
      mobile: '9876540021',
      password: 'StrongPassword@123',
      confirmPassword: 'StrongPassword@123',
    }),
  });
  assert.equal(regB.status, 201);
  const regBBody = await regB.json();
  companyBId = regBBody.company.id;

  // Manager, Collector, Inactive staff, and Customer inside Company A
  const hash = await bcrypt.hash('StrongPassword@123', 10);
  await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES
       (?, 'Alpha Manager', 'sess_mgr_a', '9876540012', ?, 'Manager', 'Active'),
       (?, 'Alpha Collector', 'sess_col_a', '9876540013', ?, 'Collector', 'Active'),
       (?, 'Inactive User', 'sess_inactive', '9876540014', ?, 'Manager', 'Inactive')`,
    [companyAId, hash, companyAId, hash, companyAId, hash]
  );

  const [custUserRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Alpha Customer', '9876540015', '9876540015', ?, 'Customer', 'Active')`,
    [companyAId, hash]
  );
  await dbConn.query(
    `INSERT INTO customers (user_id, company_id, customer_code, kyc_status, created_by)
     VALUES (?, ?, 'CUST-SA01', 'Verified', ?)`,
    [custUserRes.insertId, companyAId, adminAUserId]
  );

  // Seed Super Admin
  const [saIns] = await dbConn.query(
    `INSERT INTO super_admins (full_name, username, mobile_number, email, password_hash, status)
     VALUES ('Session Super Admin', 'sess_sa', '9999900010', 'sess-sa@example.com', ?, 'Active')`,
    [hash]
  );
  superAdminId = saIns.insertId;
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

test('1. Handles expired access token + valid refresh token rotation cleanly and rejects expired/revoked refresh tokens', async () => {
  const loginRes = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'sess_admin_a',
      password: 'StrongPassword@123',
    }),
  });
  assert.equal(loginRes.status, 200);
  const cookieR1 = extractCookieValue(
    loginRes.headers.getSetCookie(),
    REFRESH_COOKIE_NAME
  );
  assert.ok(cookieR1);

  // Expired access token rejected with 401
  const expiredAccess = jwt.sign(
    {
      sub: String(adminAUserId),
      role: 'Admin',
      scope: 'tenant',
      companyId: companyAId,
      tokenVersion: 0,
      type: 'access',
    },
    env.jwt.accessSecret,
    { expiresIn: '-30s' }
  );
  const staleRes = await fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${expiredAccess}` },
  });
  assert.equal(staleRes.status, 401);

  // Valid refresh rotates cookie R1 -> R2 and returns fresh accessToken
  const refreshRes = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${cookieR1}` },
  });
  assert.equal(refreshRes.status, 200);
  const refreshBody = await refreshRes.json();
  assert.ok(refreshBody.accessToken);
  const cookieR2 = extractCookieValue(
    refreshRes.headers.getSetCookie(),
    REFRESH_COOKIE_NAME
  );
  assert.ok(cookieR2 && cookieR2 !== cookieR1);

  // Retrying protected route with refreshed accessToken succeeds
  const okMe = await fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${refreshBody.accessToken}` },
  });
  assert.equal(okMe.status, 200);

  // Reusing rotated cookie R1 MUST be rejected with 401
  const reuseRes = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${cookieR1}` },
  });
  assert.equal(reuseRes.status, 401);

  // Expired JWT refresh token MUST be rejected with 401
  const expiredRefresh = jwt.sign(
    {
      sub: String(adminAUserId),
      jti: 'expired-jti',
      scope: 'tenant',
      tokenVersion: 0,
      type: 'refresh',
    },
    env.jwt.refreshSecret,
    { expiresIn: '-1m' }
  );
  const expRefreshRes = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${expiredRefresh}` },
  });
  assert.equal(expRefreshRes.status, 401);

  // Logout revokes R2 cleanly
  const logoutRes = await fetch(`${baseUrl}/auth/logout`, {
    method: 'POST',
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${cookieR2}` },
  });
  assert.equal(logoutRes.status, 200);

  const afterLogoutRefresh = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${cookieR2}` },
  });
  assert.equal(afterLogoutRefresh.status, 401);
});

test('2. Supports seamless multi-company & multi-role account switching without cross-company or cross-role leakage', async () => {
  const accounts = [
    { id: 'sess_admin_a', role: 'Admin', companyId: companyAId, expectCustomers: true },
    { id: 'sess_admin_b', role: 'Admin', companyId: companyBId, expectCustomers: false },
    { id: 'sess_mgr_a', role: 'Manager', companyId: companyAId, expectCustomers: true },
    { id: 'sess_col_a', role: 'Collector', companyId: companyAId },
    { id: '9876540015', role: 'Customer', companyId: companyAId },
  ];

  for (const acct of accounts) {
    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: acct.id,
        password: 'StrongPassword@123',
      }),
    });
    assert.equal(loginRes.status, 200);
    const body = await loginRes.json();
    const refreshCookie = extractCookieValue(
      loginRes.headers.getSetCookie(),
      REFRESH_COOKIE_NAME
    );
    assert.equal(body.user.role, acct.role);
    assert.equal(body.user.companyId, acct.companyId);

    const meRes = await fetch(`${baseUrl}/auth/me`, {
      headers: { Authorization: `Bearer ${body.accessToken}` },
    });
    assert.equal(meRes.status, 200);
    const meBody = await meRes.json();
    assert.equal(meBody.user.role, acct.role);
    assert.equal(meBody.user.companyId, acct.companyId);

    if (acct.role === 'Admin' || acct.role === 'Manager') {
      const custRes = await fetch(`${baseUrl}/customers`, {
        headers: { Authorization: `Bearer ${body.accessToken}` },
      });
      assert.equal(custRes.status, 200);
      const custBody = await custRes.json();
      assert.equal(
        custBody.items.some((c) => c.customerCode === 'CUST-SA01'),
        acct.expectCustomers
      );
    }

    // Tenant token must NEVER access Super Admin APIs
    const crossSaRes = await fetch(`${baseUrl}/super-admin/companies`, {
      headers: { Authorization: `Bearer ${body.accessToken}` },
    });
    assert.ok([401, 403].includes(crossSaRes.status));

    // Clean logout revokes token before next switch
    await fetch(`${baseUrl}/auth/logout`, {
      method: 'POST',
      headers: { Cookie: `${REFRESH_COOKIE_NAME}=${refreshCookie}` },
    });
  }

  // Switch cleanly into Super Admin and verify isolation from tenant routes
  const saLoginRes = await fetch(`${baseUrl}/super-admin/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'sess_sa',
      password: 'StrongPassword@123',
    }),
  });
  assert.equal(saLoginRes.status, 200);
  const saBody = await saLoginRes.json();
  const saCookie = extractCookieValue(
    saLoginRes.headers.getSetCookie(),
    SA_REFRESH_COOKIE_NAME
  );
  assert.ok(saCookie);
  assert.equal(saBody.user.role, 'Super Admin');

  const saDash = await fetch(`${baseUrl}/super-admin/dashboard`, {
    headers: { Authorization: `Bearer ${saBody.accessToken}` },
  });
  assert.equal(saDash.status, 200);

  const saCrossTenant = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${saBody.accessToken}` },
  });
  assert.equal(saCrossTenant.status, 401);

  // Super Admin expired access + refresh rotation works cleanly
  const saExpired = signSuperAdminAccessToken({
    id: superAdminId,
    token_version: 0,
  });
  // Sign negative expiry explicitly
  const saReallyExpired = jwt.sign(
    { sub: String(superAdminId), role: 'Super Admin', scope: 'platform', tokenVersion: 0, type: 'access' },
    env.jwt.accessSecret,
    { expiresIn: '-10s' }
  );
  assert.ok(saExpired);
  assert.equal(
    (
      await fetch(`${baseUrl}/super-admin/auth/me`, {
        headers: { Authorization: `Bearer ${saReallyExpired}` },
      })
    ).status,
    401
  );

  const saRefreshRes = await fetch(`${baseUrl}/super-admin/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `${SA_REFRESH_COOKIE_NAME}=${saCookie}` },
  });
  assert.equal(saRefreshRes.status, 200);
  const saCookie2 = extractCookieValue(
    saRefreshRes.headers.getSetCookie(),
    SA_REFRESH_COOKIE_NAME
  );
  assert.ok(saCookie2 && saCookie2 !== saCookie);

  // Expired Super Admin refresh token rejected
  const saExpiredRefresh = signSuperAdminRefreshToken(
    { id: superAdminId, token_version: 0 },
    '-1m'
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/super-admin/auth/refresh`, {
        method: 'POST',
        headers: { Cookie: `${SA_REFRESH_COOKIE_NAME}=${saExpiredRefresh}` },
      })
    ).status,
    401
  );
});

test('3. Rejects inactive accounts, suspended companies, and returns 503 (never 401) for DB connection interruptions', async () => {
  // Inactive user rejected on login with 403
  const inactLogin = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'sess_inactive',
      password: 'StrongPassword@123',
    }),
  });
  assert.equal(inactLogin.status, 403);

  // Suspend Company B and verify Admin B login & stored refresh session both fail with 403
  const saLogin = await (
    await fetch(`${baseUrl}/super-admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier: 'sess_sa',
        password: 'StrongPassword@123',
      }),
    })
  ).json();

  const bLogin = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'sess_admin_b',
      password: 'StrongPassword@123',
    }),
  });
  const bCookie = extractCookieValue(
    bLogin.headers.getSetCookie(),
    REFRESH_COOKIE_NAME
  );

  const suspRes = await fetch(
    `${baseUrl}/super-admin/companies/${companyBId}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saLogin.accessToken}`,
      },
      body: JSON.stringify({ status: 'Suspended', reason: 'Session test' }),
    }
  );
  assert.equal(suspRes.status, 200);

  const suspLogin = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'sess_admin_b',
      password: 'StrongPassword@123',
    }),
  });
  assert.equal(suspLogin.status, 403);

  const suspRefresh = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${bCookie}` },
  });
  assert.ok([401, 403].includes(suspRefresh.status));

  // Verify wrong password still yields 401 Invalid credentials message
  const badPwd = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'sess_admin_a',
      password: 'WrongPassword@999',
    }),
  });
  assert.equal(badPwd.status, 401);
  const badPwdBody = await badPwd.json();
  assert.match(badPwdBody.message, /Invalid/i);

  // Verify transient DB connection interruption yields 503 Service Unavailable (never 401 Invalid credentials)
  let capturedStatus = null;
  let capturedJson = null;
  const mockRes = {
    status(code) {
      capturedStatus = code;
      return this;
    },
    json(payload) {
      capturedJson = payload;
      return payload;
    },
  };
  const dbErr = new Error('connect ECONNREFUSED 127.0.0.1:3306');
  dbErr.code = 'ECONNREFUSED';
  errorHandler(dbErr, {}, mockRes, () => {});
  assert.equal(capturedStatus, 503);
  assert.equal(capturedJson.code, 'SERVICE_UNAVAILABLE');
  assert.doesNotMatch(capturedJson.message, /Invalid.*password|credentials/i);
});

test('4. Pre-existing tokens invalidated after DB refresh revocation', async () => {
  const loginRes = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'sess_admin_a',
      password: 'StrongPassword@123',
    }),
  });
  const cookie = extractCookieValue(
    loginRes.headers.getSetCookie(),
    REFRESH_COOKIE_NAME
  );
  await dbConn.query(
    `UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = ?`,
    [hashToken(cookie)]
  );
  const refreshRes = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${cookie}` },
  });
  assert.equal(refreshRes.status, 401);
});

test('5. Token version increment invalidates refresh sessions, and Closed / Permanently Deleted companies reject refresh', async () => {
  // Login Admin A -> rotate once -> bump token_version -> refresh must fail with 401
  const loginA = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'sess_admin_a',
      password: 'StrongPassword@123',
    }),
  });
  assert.equal(loginA.status, 200);
  const cookieA = extractCookieValue(
    loginA.headers.getSetCookie(),
    REFRESH_COOKIE_NAME
  );
  assert.ok(cookieA);

  await dbConn.query(
    'UPDATE users SET token_version = token_version + 1 WHERE id = ?',
    [adminAUserId]
  );

  const staleVersionRefresh = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${cookieA}` },
  });
  assert.equal(staleVersionRefresh.status, 401);

  // Restore fresh session for Company A and test Closed and Permanently Deleted blocking
  const loginA2 = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: 'sess_admin_a',
      password: 'StrongPassword@123',
    }),
  });
  assert.equal(loginA2.status, 200);
  const cookieA2 = extractCookieValue(
    loginA2.headers.getSetCookie(),
    REFRESH_COOKIE_NAME
  );

  await dbConn.query(
    `UPDATE companies SET status = 'Closed', closed_at = NOW() WHERE id = ?`,
    [companyAId]
  );
  const closedRefresh = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${cookieA2}` },
  });
  assert.equal(closedRefresh.status, 403);

  await dbConn.query(
    `UPDATE companies SET status = 'Permanently Deleted', permanently_deleted_at = NOW() WHERE id = ?`,
    [companyAId]
  );
  const deletedRefresh = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: `${REFRESH_COOKIE_NAME}=${cookieA2}` },
  });
  assert.equal(deletedRefresh.status, 403);

  // Restore Company A to Active cleanly
  await dbConn.query(
    `UPDATE companies SET status = 'Active', closed_at = NULL, permanently_deleted_at = NULL WHERE id = ?`,
    [companyAId]
  );
});

test('6. Concurrent logins across all 5 roles preserve refresh persistence, invalid rejection, and tenant isolation', async () => {
  const loginPost = async (
    endpoint,
    identifier,
    password = 'StrongPassword@123',
    cookieName = REFRESH_COOKIE_NAME
  ) => {
    const res = await fetch(`${baseUrl}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password }),
    });
    return {
      status: res.status,
      body: await res.json(),
      cookie: extractCookieValue(res.headers.getSetCookie(), cookieName),
    };
  };

  const [adminU, adminMob, mgr, col, cust, sa] = await Promise.all([
    loginPost('/auth/login', 'sess_admin_a'),
    loginPost('/auth/login', '9876540011'),
    loginPost('/auth/login', 'sess_mgr_a'),
    loginPost('/auth/login', 'sess_col_a'),
    loginPost('/auth/login', '9876540015'),
    loginPost(
      '/super-admin/auth/login',
      'sess_sa',
      'StrongPassword@123',
      SA_REFRESH_COOKIE_NAME
    ),
  ]);

  assert.equal(adminU.status, 200);
  assert.equal(adminMob.status, 200);
  assert.equal(mgr.status, 200);
  assert.equal(col.status, 200);
  assert.equal(cust.status, 200);
  assert.equal(sa.status, 200);

  assert.equal(adminU.body.user.role, 'Admin');
  assert.equal(mgr.body.user.role, 'Manager');
  assert.equal(col.body.user.role, 'Collector');
  assert.equal(cust.body.user.role, 'Customer');
  assert.equal(cust.body.user.forcePasswordChange, false);
  assert.equal(sa.body.user.role, 'Super Admin');

  // Verify refresh persistence independently across concurrent sessions
  const [r1, r2, r3, r4] = await Promise.all([
    fetch(`${baseUrl}/auth/refresh`, { method: 'POST', headers: { Cookie: `${REFRESH_COOKIE_NAME}=${adminU.cookie}` } }),
    fetch(`${baseUrl}/auth/refresh`, { method: 'POST', headers: { Cookie: `${REFRESH_COOKIE_NAME}=${adminMob.cookie}` } }),
    fetch(`${baseUrl}/auth/refresh`, { method: 'POST', headers: { Cookie: `${REFRESH_COOKIE_NAME}=${cust.cookie}` } }),
    fetch(`${baseUrl}/super-admin/auth/refresh`, { method: 'POST', headers: { Cookie: `${SA_REFRESH_COOKIE_NAME}=${sa.cookie}` } }),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  assert.equal(r3.status, 200);
  assert.equal(r4.status, 200);

  // Invalid credentials rejected cleanly
  const badLogin = await loginPost('/auth/login', 'sess_admin_a', 'WrongPassword@999');
  assert.equal(badLogin.status, 401);

  // Cross-company tenant isolation preserved (ensure Company B is Active first since Test 3 suspended it)
  await dbConn.query(
    `UPDATE companies SET status = 'Active', suspended_at = NULL WHERE id = ?`,
    [companyBId]
  );
  const adminB = await loginPost('/auth/login', 'sess_admin_b');
  assert.equal(adminB.status, 200);
  assert.notEqual(adminB.body.user.companyId, adminU.body.user.companyId);
  const custsB = await (
    await fetch(`${baseUrl}/customers`, {
      headers: { Authorization: `Bearer ${adminB.body.accessToken}` },
    })
  ).json();
  assert.equal(
    custsB.items.some((c) => c.customerCode === 'CUST-SA01'),
    false
  );
});
