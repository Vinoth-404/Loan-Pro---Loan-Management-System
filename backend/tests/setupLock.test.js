const test = require('node:test');
const assert = require('node:assert/strict');
const mysql = require('mysql2/promise');

// Force dedicated test database before loading app/env/db modules
require('dotenv').config();
process.env.DB_NAME = 'loan_pro_test';

const {
  buildMysqlConnectionOptions,
  pool,
  closeDatabasePool,
} = require('../src/config/db');
const { initializeDatabaseSchema } = require('../src/config/schema');
const { recoverMissingAdmin } = require('../src/scripts/recoverAdmin');
const app = require('../src/app');
const {
  assertSafeTestDatabase,
  isRecognizedTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';

let server;
let baseUrl;
let dbConn;

function buildSetupPayload(suffix = '1') {
  return {
    company: {
      name: `Test Finance ${suffix}`,
      branchName: 'Test Branch',
      mobile: '9876543210',
      address: '10 Test Avenue, Chennai',
    },
    admin: {
      fullName: `Test Admin ${suffix}`,
      username: `test_admin_${suffix}`,
      mobile: `987654321${suffix.slice(0, 1)}`,
      password: 'Strong@123',
    },
  };
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'test suite initialization');
  const schemaResult = await initializeDatabaseSchema(pool, {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    name: TEST_DB,
    connectTimeout: 10000,
  });
  assert.equal(schemaResult.initialized, true, `Schema init failed: ${schemaResult.code}`);

  dbConn = await mysql.createConnection(
    buildMysqlConnectionOptions({ database: TEST_DB })
  );

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
});

test.after(async () => {
  if (dbConn) {
    await safeResetTestDatabase(dbConn, TEST_DB);
    await dbConn.end();
  }
  if (server) {
    server.close();
  }
  await closeDatabasePool();
});

test('destructive cleanup is blocked on non-test databases', async () => {
  for (const unsafeDb of [
    'loan_pro',
    'loan_finance',
    'mysql',
    'production',
    'development',
    '',
    'loan_pro; DROP TABLE users',
  ]) {
    assert.equal(isRecognizedTestDatabase(unsafeDb), false);
    assert.throws(
      () => assertSafeTestDatabase(unsafeDb, 'cleanup'),
      /SAFETY BLOCKED/
    );
  }

  // Also verify safeResetTestDatabase refuses if connection is pointed at loan_pro
  const devConn = await mysql.createConnection(
    buildMysqlConnectionOptions({ database: 'loan_pro' })
  );
  try {
    await assert.rejects(
      () => safeResetTestDatabase(devConn, 'loan_pro'),
      /SAFETY BLOCKED/
    );
  } finally {
    await devConn.end();
  }

  assert.equal(isRecognizedTestDatabase(TEST_DB), true);
});

test('first setup allowed, then permanently locked against repeated setup and missing-Admin reset', async () => {
  await safeResetTestDatabase(dbConn, TEST_DB);

  // 1. Fresh install allows setup
  const statusBefore = await fetch(`${baseUrl}/setup/status`).then((r) => r.json());
  assert.equal(statusBefore.isInitialized, false);
  assert.equal(statusBefore.setupLocked, false);

  const initRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildSetupPayload('1')),
  });
  assert.equal(initRes.status, 201);
  const initJson = await initRes.json();
  assert.equal(initJson.isInitialized, true);
  assert.equal(initJson.setupLocked, true);

  // 2. Setup status reflects permanent initialization marker
  const statusAfter = await fetch(`${baseUrl}/setup/status`).then((r) => r.json());
  assert.equal(statusAfter.isInitialized, true);
  assert.equal(statusAfter.setupLocked, true);
  assert.equal(statusAfter.hasAdmin, true);

  // 3. Repeated setup rejected with 409
  const repeatRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildSetupPayload('2')),
  });
  assert.equal(repeatRes.status, 409);

  // 4. Delete Admin & Company in test DB -> setup MUST remain permanently locked
  await dbConn.query('DELETE FROM refresh_tokens');
  await dbConn.query('DELETE FROM users');
  await dbConn.query('DELETE FROM financial_accounts');
  await dbConn.query('DELETE FROM master_payment_methods');
  await dbConn.query('DELETE FROM master_repayment_frequencies');
  await dbConn.query('DELETE FROM master_interest_types');
  await dbConn.query('DELETE FROM company_role_permissions');
  await dbConn.query('DELETE FROM company_settings');
  await dbConn.query('DELETE FROM companies');

  const statusWithoutAdmin = await fetch(`${baseUrl}/setup/status`).then((r) =>
    r.json()
  );
  assert.equal(statusWithoutAdmin.isInitialized, true);
  assert.equal(statusWithoutAdmin.setupLocked, true);
  assert.equal(statusWithoutAdmin.hasAdmin, false);

  const lockedRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildSetupPayload('3')),
  });
  assert.equal(lockedRes.status, 409);

  // 5. Authorized CLI recovery succeeds ONLY when active Admin is missing
  const recovered = await recoverMissingAdmin(
    {
      fullName: 'Recovered Admin',
      username: 'recovered_admin',
      mobile: '9876543222',
      password: 'Strong@123',
    },
    pool
  );
  assert.equal(recovered.role, 'Admin');

  // Calling recovery again while an active Admin exists must refuse
  await assert.rejects(
    () =>
      recoverMissingAdmin(
        {
          fullName: 'Rogue Admin',
          username: 'rogue_admin',
          mobile: '9876543223',
          password: 'Strong@123',
        },
        pool
      ),
    /already exists/
  );
});

test('concurrent setup attempts allow exactly one initialization and reject all others', async () => {
  await safeResetTestDatabase(dbConn, TEST_DB);

  const requests = [1, 2, 3, 4, 5].map((i) =>
    fetch(`${baseUrl}/setup/initialize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildSetupPayload(String(i))),
    })
  );

  const responses = await Promise.all(requests);
  const statuses = responses.map((r) => r.status).sort();

  assert.deepEqual(statuses, [201, 409, 409, 409, 409]);

  const [[adminCount]] = await dbConn.query(
    `SELECT COUNT(*) AS cnt FROM users WHERE role = 'Admin'`
  );
  assert.equal(Number(adminCount.cnt), 1);
});
