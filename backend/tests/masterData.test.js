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
} = require('../src/config/schema');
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
let customerToken;

async function resetMasterTablesOnTestDb() {
  assertSafeTestDatabase(TEST_DB, 'reset master tables');
  await dbConn.query('DELETE FROM master_loan_types');
  await dbConn.query('DELETE FROM master_interest_types');
  await dbConn.query('DELETE FROM master_repayment_frequencies');
  await dbConn.query('DELETE FROM master_payment_methods');
  await dbConn.query('DELETE FROM master_document_types');
  await dbConn.query('DELETE FROM master_expense_categories');
  await seedEssentialMasterData(pool);
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'master data test suite setup');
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
  await resetMasterTablesOnTestDb();

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  // Initialize Admin via Setup API
  const initRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'Master Test Finance',
        mobile: '9876543210',
        address: '10 Anna Salai, Chennai',
      },
      admin: {
        fullName: 'Master Admin',
        username: 'master_admin',
        mobile: '9876543211',
        password: 'Strong@123',
      },
    }),
  });
  assert.equal(initRes.status, 201);

  const adminLogin = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'master_admin', password: 'Strong@123' }),
  }).then((r) => r.json());
  adminToken = adminLogin.accessToken;

  // Create a Customer user for RBAC check
  const custHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, password_hash, role, status)
     VALUES ('Test Customer', 'master_cust', '9876543298', ?, 'Customer', 'Active')`,
    [custHash]
  );
  const custLogin = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'master_cust', password: 'Strong@123' }),
  }).then((r) => r.json());
  customerToken = custLogin.accessToken;
});

test.after(async () => {
  if (dbConn) {
    await resetMasterTablesOnTestDb();
    await safeResetTestDatabase(dbConn, TEST_DB);
    await dbConn.end();
  }
  if (server) {
    server.close();
  }
  await closeDatabasePool();
});

test('seeded defaults exist without duplication and empty categories start empty', async () => {
  // Run seed again to confirm idempotency
  await seedEssentialMasterData(pool);

  const summaryRes = await fetch(`${baseUrl}/master-data/categories`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(summaryRes.status, 200);
  const { categories } = await summaryRes.json();

  const byKey = Object.fromEntries(categories.map((c) => [c.key, c]));
  assert.equal(byKey['interest-types'].totalCount, 2);
  assert.equal(byKey['repayment-frequencies'].totalCount, 3);
  assert.equal(byKey['payment-methods'].totalCount, 3);
  assert.equal(byKey['loan-types'].totalCount, 0);
  assert.equal(byKey['document-types'].totalCount, 0);
  assert.equal(byKey['expense-categories'].totalCount, 0);
});

test('master data API enforces authentication (401) and Admin-only RBAC (403)', async () => {
  const noAuth = await fetch(`${baseUrl}/master-data/categories`);
  assert.equal(noAuth.status, 401);

  const custGet = await fetch(`${baseUrl}/master-data/interest-types`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(custGet.status, 403);

  const custPost = await fetch(`${baseUrl}/master-data/loan-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${customerToken}`,
    },
    body: JSON.stringify({ name: 'Unauthorized Loan' }),
  });
  assert.equal(custPost.status, 403);
});

test('CRUD, FK references, duplicate validation, search/filter, and soft deactivation work', async () => {
  // Fetch seeded interest types and frequencies for FK linking
  const interestList = await fetch(`${baseUrl}/master-data/interest-types`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  }).then((r) => r.json());
  const freqList = await fetch(`${baseUrl}/master-data/repayment-frequencies`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  }).then((r) => r.json());

  const flatId = interestList.items.find((i) => i.name === 'Flat').id;
  const monthlyId = freqList.items.find((f) => f.name === 'Monthly').id;

  // 1. Required validation
  const missingName = await fetch(`${baseUrl}/master-data/loan-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ name: '   ' }),
  });
  assert.equal(missingName.status, 400);

  // 2. Create Loan Type with FKs
  const createRes = await fetch(`${baseUrl}/master-data/loan-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      name: 'Gold Loan',
      description: 'Secured loan against gold ornaments',
      defaultInterestTypeId: flatId,
      defaultRepaymentFrequencyId: monthlyId,
    }),
  });
  assert.equal(createRes.status, 201);
  const { item: created } = await createRes.json();
  assert.equal(created.code, 'GOLD_LOAN');
  assert.equal(created.defaultInterestTypeName, 'Flat');
  assert.equal(created.defaultRepaymentFrequencyName, 'Monthly');
  assert.equal(created.createdBy.username, 'master_admin');

  // 3. Duplicate name validation (case-insensitive)
  const dupRes = await fetch(`${baseUrl}/master-data/loan-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ name: 'gold loan', code: 'GOLD_2' }),
  });
  assert.equal(dupRes.status, 409);

  // 4. Edit record
  const editRes = await fetch(
    `${baseUrl}/master-data/loan-types/${created.id}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        name: 'Gold Jewel Loan',
        code: 'GOLD_LOAN',
        description: 'Updated jewel loan product',
        defaultInterestTypeId: flatId,
        defaultRepaymentFrequencyId: monthlyId,
      }),
    }
  );
  assert.equal(editRes.status, 200);
  const { item: updated } = await editRes.json();
  assert.equal(updated.name, 'Gold Jewel Loan');
  assert.equal(updated.updatedBy.username, 'master_admin');

  // 5. Soft Deactivate (no hard delete!)
  const deactivateRes = await fetch(
    `${baseUrl}/master-data/loan-types/${created.id}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: false }),
    }
  );
  assert.equal(deactivateRes.status, 200);
  const { item: deactivated } = await deactivateRes.json();
  assert.equal(deactivated.isActive, false);

  // Search & status filtering
  const inactiveSearch = await fetch(
    `${baseUrl}/master-data/loan-types?search=Jewel&status=inactive`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  ).then((r) => r.json());
  assert.equal(inactiveSearch.items.length, 1);
  assert.equal(inactiveSearch.items[0].id, created.id);

  // 6. Hard DELETE is not exposed
  const deleteAttempt = await fetch(
    `${baseUrl}/master-data/loan-types/${created.id}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(deleteAttempt.status, 404);
});

test('all 6 categories support simplified { name, description } add/edit while preserving existing codes and columns', async () => {
  const createCases = [
    { category: 'loan-types', name: 'Business Loan', expectedCode: 'BUSINESS_LOAN' },
    { category: 'interest-types', name: 'Compound Interest', expectedCode: 'COMPOUND_INTEREST' },
    { category: 'repayment-frequencies', name: 'Bi Weekly', expectedCode: 'BI_WEEKLY' },
    { category: 'payment-methods', name: 'Cheque', expectedCode: 'CHEQUE' },
    { category: 'document-types', name: 'PAN Card', expectedCode: 'PAN_CARD' },
    { category: 'expense-categories', name: 'Office Rent', expectedCode: 'OFFICE_RENT' },
  ];

  for (const tc of createCases) {
    const res = await fetch(`${baseUrl}/master-data/${tc.category}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: tc.name, description: 'Created via simplified form' }),
    });
    assert.equal(res.status, 201, `Create failed for ${tc.category}`);
    const { item } = await res.json();
    assert.equal(item.code, tc.expectedCode);

    // Edit using only { name, description }
    const editRes = await fetch(`${baseUrl}/master-data/${tc.category}/${item.id}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: tc.name, description: 'Updated description only' }),
    });
    assert.equal(editRes.status, 200, `Edit failed for ${tc.category}`);
    const { item: edited } = await editRes.json();
    assert.equal(edited.code, tc.expectedCode);
    assert.equal(edited.description, 'Updated description only');

    // Read + Soft Deactivate + Reactivate for each category
    const getRes = await fetch(`${baseUrl}/master-data/${tc.category}?search=${encodeURIComponent(tc.name)}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(getRes.status, 200);
    const getBody = await getRes.json();
    assert.ok(getBody.items.some((row) => row.id === item.id));

    const deactRes = await fetch(`${baseUrl}/master-data/${tc.category}/${item.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: false }),
    });
    assert.equal(deactRes.status, 200);
    assert.equal((await deactRes.json()).item.isActive, false);

    const reactRes = await fetch(`${baseUrl}/master-data/${tc.category}/${item.id}/status`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: true }),
    });
    assert.equal(reactRes.status, 200);
    assert.equal((await reactRes.json()).item.isActive, true);
  }

  // Verify development CORS preflight accepts localhost and 127.0.0.1 origins with credentials
  for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5174']) {
    const preflight = await fetch(`${baseUrl}/master-data/loan-types`, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type,Authorization',
      },
    });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin);
    assert.equal(preflight.headers.get('access-control-allow-credentials'), 'true');
  }

  // Editing seeded Repayment Frequency ('Daily', intervalDays=1) with { name, description } preserves intervalDays and code
  const freqList = await fetch(`${baseUrl}/master-data/repayment-frequencies`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  }).then((r) => r.json());
  const daily = freqList.items.find((f) => f.code === 'DAILY');
  assert.equal(daily.intervalDays, 1);

  const editDailyRes = await fetch(
    `${baseUrl}/master-data/repayment-frequencies/${daily.id}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: 'Daily', description: 'Daily collection' }),
    }
  );
  assert.equal(editDailyRes.status, 200);
  const { item: updatedDaily } = await editDailyRes.json();
  assert.equal(updatedDaily.code, 'DAILY');
  assert.equal(updatedDaily.intervalDays, 1);
});

test('all 6 categories update summary counts cleanly on create, reject failed creates cleanly, and isolate tenants', async () => {
  const beforeSummary = await fetch(`${baseUrl}/master-data/categories`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  }).then((r) => r.json());
  const beforeCounts = Object.fromEntries(
    beforeSummary.categories.map((c) => [c.key, c.totalCount])
  );

  // Failed creations (invalid short name, duplicate code/name, invalid FK) must not mutate counts
  const badShort = await fetch(`${baseUrl}/master-data/document-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ name: 'A' }),
  });
  assert.equal(badShort.status, 400);

  const badFk = await fetch(`${baseUrl}/master-data/loan-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ name: 'Invalid FK Loan', defaultInterestTypeId: 999999 }),
  });
  assert.equal(badFk.status, 400);

  const afterFailedSummary = await fetch(`${baseUrl}/master-data/categories`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  }).then((r) => r.json());
  for (const cat of afterFailedSummary.categories) {
    assert.equal(cat.totalCount, beforeCounts[cat.key]);
  }

  // Successful UI-shaped { name } creation across all 6 categories updates counts & list immediately
  const categoriesToCreate = [
    ['loan-types', 'Emergency Loan'],
    ['interest-types', 'Simple Daily'],
    ['repayment-frequencies', 'Quarterly'],
    ['payment-methods', 'IMPS Transfer'],
    ['document-types', 'Voter ID'],
    ['expense-categories', 'Internet Bill'],
  ];

  for (const [categoryKey, recordName] of categoriesToCreate) {
    const postRes = await fetch(`${baseUrl}/master-data/${categoryKey}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ name: recordName }),
    });
    assert.equal(postRes.status, 201, `POST ${categoryKey} failed`);
    const postBody = await postRes.json();
    assert.ok(postBody.item?.id);
    assert.equal(postBody.item.name, recordName);

    const listRes = await fetch(
      `${baseUrl}/master-data/${categoryKey}?page=1&limit=25`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    ).then((r) => r.json());
    assert.ok(
      listRes.items.some((r) => r.id === postBody.item.id && r.name === recordName),
      `${recordName} missing from ${categoryKey} list`
    );
  }

  const afterSummary = await fetch(`${baseUrl}/master-data/categories`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  }).then((r) => r.json());
  for (const cat of afterSummary.categories) {
    assert.equal(cat.totalCount, beforeCounts[cat.key] + 1);
  }

  // Tenant isolation: Company 2 Admin sees only its own counts (0 for loan-types/doc-types/expense-categories)
  const reg2 = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Second Master Guild',
      fullName: 'Second Admin',
      username: 'master_co2_admin',
      mobile: '9876548899',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(reg2.status, 201);
  const co2Login = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: 'master_co2_admin', password: 'Strong@123' }),
  }).then((r) => r.json());

  const co2Categories = await fetch(`${baseUrl}/master-data/categories`, {
    headers: { Authorization: `Bearer ${co2Login.accessToken}` },
  }).then((r) => r.json());
  const co2ByKey = Object.fromEntries(co2Categories.categories.map((c) => [c.key, c]));
  assert.equal(co2ByKey['loan-types'].totalCount, 0);
  assert.equal(co2ByKey['document-types'].totalCount, 0);
  assert.equal(co2ByKey['expense-categories'].totalCount, 0);
});
