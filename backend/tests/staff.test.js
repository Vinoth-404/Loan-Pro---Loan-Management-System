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
let adminUserId;
let managerToken;
let collectorToken;
let customerToken;

async function loginAs(identifier, password = 'Strong@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  return { status: res.status, body };
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'staff management test suite setup');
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
        name: 'Staff Test Finance',
        mobile: '9876511100',
        address: '42 Cathedral Road, Chennai',
      },
      admin: {
        fullName: 'Primary Admin',
        username: 'primary_admin',
        mobile: '9876511101',
        password: 'Strong@123',
      },
    }),
  });
  assert.equal(initRes.status, 201);

  const adminLogin = await loginAs('primary_admin');
  assert.equal(adminLogin.status, 200);
  adminToken = adminLogin.body.accessToken;
  adminUserId = adminLogin.body.user.id;

  const companyId = adminLogin.body.user.companyId;
  // Create a Customer account to verify Customer is excluded from Staff and blocked
  const custPassHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Borrower Customer', 'cust_user', '9876511199', ?, 'Customer', 'Active')`,
    [companyId, custPassHash]
  );
  const custLogin = await loginAs('cust_user');
  assert.equal(custLogin.status, 200);
  customerToken = custLogin.body.accessToken;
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

test('1. Staff creation, password hashing, email/username uniqueness, and role validation', async () => {
  // Missing / invalid validation checks
  const badRes = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'A',
      mobileNumber: '12345',
      email: 'bad-email',
      role: 'Manager',
      username: 'x',
      password: 'weak',
      confirmPassword: 'wrong',
    }),
  });
  assert.equal(badRes.status, 400);

  // Admin role cannot be assigned via Staff Management
  const adminRoleAttempt = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Rogue Admin',
      mobileNumber: '9876511110',
      email: 'rogue@loanpro.in',
      role: 'Admin',
      username: 'rogue_admin',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(adminRoleAttempt.status, 403);

  // Customer role cannot be assigned via Staff Management
  const customerRoleAttempt = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Customer Pretend',
      mobileNumber: '9876511111',
      email: 'pretend@loanpro.in',
      role: 'Customer',
      username: 'pretend_cust',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(customerRoleAttempt.status, 400);

  // Valid Manager creation
  const mgrRes = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Meera Manager',
      mobileNumber: '9876511102',
      email: 'Meera.Manager@LoanPro.IN',
      role: 'Manager',
      username: 'meera_mgr',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(mgrRes.status, 201);
  const mgrBody = await mgrRes.json();
  assert.match(mgrBody.staff.staffCode, /^STF-\d{5}$/);
  assert.equal(mgrBody.staff.email, 'meera.manager@loanpro.in');
  assert.equal(mgrBody.staff.role, 'Manager');
  assert.equal(mgrBody.staff.status, 'Active');
  assert.equal(mgrBody.staff.passwordHash, undefined);
  assert.equal(mgrBody.staff.password_hash, undefined);

  // Verify bcrypt hash in MySQL (never plaintext)
  const [[dbUser]] = await dbConn.query(
    'SELECT password_hash FROM users WHERE id = ?',
    [mgrBody.staff.id]
  );
  assert.notEqual(dbUser.password_hash, 'Strong@123');
  assert.ok(dbUser.password_hash.startsWith('$2'));
  assert.equal(await bcrypt.compare('Strong@123', dbUser.password_hash), true);

  // Created staff can sign in
  const mgrLogin = await loginAs('meera_mgr');
  assert.equal(mgrLogin.status, 200);
  managerToken = mgrLogin.body.accessToken;

  // Duplicate email (case-insensitive)
  const dupEmailRes = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Duplicate Email',
      mobileNumber: '9876511103',
      email: 'MEERA.MANAGER@loanpro.in',
      role: 'Collector',
      username: 'unique_user_1',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(dupEmailRes.status, 409);

  // Duplicate username (case-insensitive)
  const dupUserRes = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Duplicate User',
      mobileNumber: '9876511104',
      email: 'unique1@loanpro.in',
      role: 'Collector',
      username: 'MEERA_MGR',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(dupUserRes.status, 409);

  // Create Collector
  const colRes = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Karthik Collector',
      mobileNumber: '9876511105',
      email: 'karthik@loanpro.in',
      role: 'Collector',
      username: 'karthik_col',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(colRes.status, 201);
  const colLogin = await loginAs('karthik_col');
  assert.equal(colLogin.status, 200);
  collectorToken = colLogin.body.accessToken;
});

test('2. Access control, permission enforcement, View Details, Search and Filters', async () => {
  // Unauthenticated blocked
  const unauthRes = await fetch(`${baseUrl}/staff`);
  assert.equal(unauthRes.status, 401);

  // Customer blocked
  const custRes = await fetch(`${baseUrl}/staff`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(custRes.status, 403);

  // Collector lacks staff.view by default -> 403
  const colListRes = await fetch(`${baseUrl}/staff`, {
    headers: { Authorization: `Bearer ${collectorToken}` },
  });
  assert.equal(colListRes.status, 403);

  // Manager has staff.view by default -> 200, but lacks create/edit/toggle_status
  const mgrListRes = await fetch(`${baseUrl}/staff`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrListRes.status, 200);
  const mgrListBody = await mgrListRes.json();
  assert.equal(mgrListBody.permissions.canView, true);
  assert.equal(mgrListBody.permissions.canCreate, false);
  assert.equal(mgrListBody.permissions.canEdit, false);
  assert.equal(mgrListBody.permissions.canToggleStatus, false);
  assert.equal(mgrListBody.items.some((s) => s.role === 'Customer'), false);

  const mgrCreateDenied = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      fullName: 'Unauthorized Add',
      mobileNumber: '9876511106',
      email: 'unauth@loanpro.in',
      role: 'Collector',
      username: 'unauth_add',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(mgrCreateDenied.status, 403);

  // Search and filters
  const searchRes = await fetch(
    `${baseUrl}/staff?search=karthik&role=Collector&status=Active`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(searchRes.status, 200);
  const searchBody = await searchRes.json();
  assert.equal(searchBody.items.length, 1);
  assert.equal(searchBody.items[0].username, 'karthik_col');

  // View details returns read-only role permissions matching DB
  const detailRes = await fetch(
    `${baseUrl}/staff/${searchBody.items[0].id}`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(detailRes.status, 200);
  const detailBody = await detailRes.json();
  assert.equal(detailBody.staff.username, 'karthik_col');
  const grantedKeys = new Set(
    detailBody.permissions.filter((p) => p.isGranted).map((p) => p.permissionKey)
  );
  assert.equal(grantedKeys.has('collections.create'), true);
  assert.equal(grantedKeys.has('staff.create'), false);
});

test('3. Edit Staff, Custom Role assignment, Activate/Deactivate, and Permanent Admin protection', async () => {
  // Create a custom role in Master Data -> Roles & Permissions
  const roleRes = await fetch(`${baseUrl}/master-data/roles`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      roleName: 'Branch Auditor',
      description: 'Audits branch collections and accounts.',
      grantedKeys: ['dashboard.view', 'reports.view', 'staff.view'],
    }),
  });
  assert.equal(roleRes.status, 201);

  const listRes = await fetch(`${baseUrl}/staff?search=karthik_col`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const listBody = await listRes.json();
  const collectorStaff = listBody.items[0];
  assert.ok(collectorStaff);

  // Edit staff details & assign Custom Role
  const editRes = await fetch(`${baseUrl}/staff/${collectorStaff.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Karthik Auditor',
      mobileNumber: '9876511105',
      email: 'karthik.auditor@loanpro.in',
      role: 'Branch Auditor',
      username: 'karthik_col',
    }),
  });
  assert.equal(editRes.status, 200);
  const editBody = await editRes.json();
  assert.equal(editBody.staff.role, 'Branch Auditor');
  assert.equal(editBody.staff.fullName, 'Karthik Auditor');

  // Verify custom role permissions are immediately reflected on View & enforced on /api/staff
  const detailRes = await fetch(`${baseUrl}/staff/${collectorStaff.id}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const detailBody = await detailRes.json();
  const grantedKeys = new Set(
    detailBody.permissions.filter((p) => p.isGranted).map((p) => p.permissionKey)
  );
  assert.equal(grantedKeys.has('staff.view'), true);
  assert.equal(grantedKeys.has('reports.view'), true);
  assert.equal(grantedKeys.has('loans.create'), false);

  const nowAllowedList = await fetch(`${baseUrl}/staff`, {
    headers: { Authorization: `Bearer ${collectorToken}` },
  });
  assert.equal(nowAllowedList.status, 200);

  // Prevent overwriting with another user's email during Edit
  const dupEditRes = await fetch(`${baseUrl}/staff/${collectorStaff.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Karthik Auditor',
      mobileNumber: '9876511105',
      email: 'meera.manager@loanpro.in',
      role: 'Branch Auditor',
      username: 'karthik_col',
    }),
  });
  assert.equal(dupEditRes.status, 409);

  // Deactivate staff -> blocks active API calls & login immediately
  const deactivateRes = await fetch(
    `${baseUrl}/staff/${collectorStaff.id}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'Inactive' }),
    }
  );
  assert.equal(deactivateRes.status, 200);
  assert.equal((await deactivateRes.json()).staff.status, 'Inactive');

  const blockedMe = await fetch(`${baseUrl}/auth/me`, {
    headers: { Authorization: `Bearer ${collectorToken}` },
  });
  assert.equal(blockedMe.status, 403);

  const blockedLogin = await loginAs('karthik_col');
  assert.equal(blockedLogin.status, 403);

  // Reactivate staff -> login works again
  const reactivateRes = await fetch(
    `${baseUrl}/staff/${collectorStaff.id}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'Active' }),
    }
  );
  assert.equal(reactivateRes.status, 200);
  const restoredLogin = await loginAs('karthik_col');
  assert.equal(restoredLogin.status, 200);

  // Self-deactivation blocked
  const selfDeactivateRes = await fetch(
    `${baseUrl}/staff/${adminUserId}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: 'Inactive' }),
    }
  );
  assert.equal(selfDeactivateRes.status, 403);

  // Permanent Admin cannot be modified or deactivated even by another privileged Manager
  await fetch(`${baseUrl}/master-data/roles/Manager/permissions`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      grantedKeys: [
        'staff.view',
        'staff.create',
        'staff.edit',
        'staff.toggle_status',
      ],
    }),
  });

  const mgrEditAdmin = await fetch(`${baseUrl}/staff/${adminUserId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      fullName: 'Hijacked Admin',
      mobileNumber: '9876511101',
      email: 'hijack@loanpro.in',
      role: 'Collector',
      username: 'primary_admin',
    }),
  });
  assert.equal(mgrEditAdmin.status, 403);

  const mgrDeactivateAdmin = await fetch(
    `${baseUrl}/staff/${adminUserId}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({ status: 'Inactive' }),
    }
  );
  assert.equal(mgrDeactivateAdmin.status, 403);

  const [[adminDb]] = await dbConn.query(
    'SELECT full_name, role, status FROM users WHERE id = ?',
    [adminUserId]
  );
  assert.equal(adminDb.full_name, 'Primary Admin');
  assert.equal(adminDb.role, 'Admin');
  assert.equal(adminDb.status, 'Active');

  // Verify security_audit_logs recorded Staff events
  const [auditRows] = await dbConn.query(
    `SELECT event_type FROM security_audit_logs WHERE event_type LIKE 'STAFF_%' ORDER BY id ASC`
  );
  const events = new Set(auditRows.map((r) => r.event_type));
  assert.ok(events.has('STAFF_CREATED'));
  assert.ok(events.has('STAFF_UPDATED'));
  assert.ok(events.has('STAFF_DEACTIVATED'));
  assert.ok(events.has('STAFF_ACTIVATED'));

  // Setup lock remains intact
  const setupStatus = await (await fetch(`${baseUrl}/setup/status`)).json();
  assert.equal(setupStatus.setupLocked, true);
});

test('4. Encrypted testing credential reveal, legacy bcrypt-only handling, reset sync, and production lock', async () => {
  // Simulate a legacy account created before encrypted credential storage (e.g. kumar009)
  const legacyRes = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Kumar Manager',
      mobileNumber: '9876511188',
      email: 'kumar009@loanpro.in',
      role: 'Manager',
      username: 'kumar009',
      password: 'OldUser@123',
      confirmPassword: 'OldUser@123',
    }),
  });
  assert.equal(legacyRes.status, 201);
  const kumarId = (await legacyRes.json()).staff.id;

  // Verify encrypted credential row exists and never stores plaintext
  const [[credRow]] = await dbConn.query(
    'SELECT encrypted_password FROM staff_testing_credentials WHERE user_id = ?',
    [kumarId]
  );
  assert.ok(credRow);
  assert.ok(credRow.encrypted_password.startsWith('v1:'));
  assert.equal(credRow.encrypted_password.includes('OldUser@123'), false);

  // Staff list endpoint must never leak password or credentialAccess
  const listRes = await fetch(`${baseUrl}/staff?search=kumar009`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(listRes.status, 200);
  const listJson = JSON.stringify(await listRes.json());
  assert.equal(listJson.includes('OldUser@123'), false);
  assert.equal(listJson.includes('credentialAccess'), false);

  // Remove testing row to verify legacy bcrypt-only account behavior
  await dbConn.query(
    'DELETE FROM staff_testing_credentials WHERE user_id = ?',
    [kumarId]
  );
  const legacyDetailRes = await fetch(`${baseUrl}/staff/${kumarId}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(legacyDetailRes.status, 200);
  const legacyDetail = await legacyDetailRes.json();
  assert.equal(legacyDetail.credentialAccess.revealEnabled, true);
  assert.equal(legacyDetail.credentialAccess.testingPassword, null);
  assert.equal(
    legacyDetail.credentialAccess.unavailableReason,
    'Password not available — Reset password to set a new testing password.'
  );

  // Admin resets password -> bcrypt hash & encrypted testing credential stay in sync
  const resetRes = await fetch(`${baseUrl}/staff/${kumarId}/credentials/reset`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ mode: 'reset' }),
  });
  assert.equal(resetRes.status, 200);
  const resetBody = await resetRes.json();
  const nextTempPassword = resetBody.temporaryPassword;
  assert.ok(nextTempPassword && nextTempPassword.length >= 12);
  assert.equal(resetBody.staff.forcePasswordChange, true);
  assert.equal(resetBody.credentialAccess.testingPassword, nextTempPassword);

  // View Staff Details as Admin reveals the newly reset testing password
  const afterResetDetailRes = await fetch(`${baseUrl}/staff/${kumarId}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(afterResetDetailRes.status, 200);
  const afterResetDetail = await afterResetDetailRes.json();
  assert.equal(afterResetDetail.credentialAccess.testingPassword, nextTempPassword);

  // New password logs in cleanly with bcrypt
  const kumarLogin = await loginAs('kumar009', nextTempPassword);
  assert.equal(kumarLogin.status, 200);
  assert.equal(kumarLogin.body.user.forcePasswordChange, true);

  // Non-Admin (Manager with staff.view/edit) cannot view passwords or reset credentials
  const mgrDetailRes = await fetch(`${baseUrl}/staff/${kumarId}`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrDetailRes.status, 200);
  const mgrDetail = await mgrDetailRes.json();
  assert.equal(mgrDetail.actorPermissions.canManageCredentials, false);
  assert.equal(mgrDetail.credentialAccess.revealEnabled, false);
  assert.equal(mgrDetail.credentialAccess.testingPassword, null);

  const mgrResetDenied = await fetch(
    `${baseUrl}/staff/${kumarId}/credentials/reset`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({ mode: 'reset' }),
    }
  );
  assert.equal(mgrResetDenied.status, 403);

  // Simulate production NODE_ENV -> password reveal is completely disabled
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const prodDetailRes = await fetch(`${baseUrl}/staff/${kumarId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(prodDetailRes.status, 200);
    const prodDetail = await prodDetailRes.json();
    assert.equal(prodDetail.credentialAccess.revealEnabled, false);
    assert.equal(prodDetail.credentialAccess.testingPassword, null);
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
  }
});
