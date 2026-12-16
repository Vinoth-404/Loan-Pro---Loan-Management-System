const test = require('node:test');
const assert = require('node:assert/strict');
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
const {
  PERMISSION_DEFINITIONS,
  DEFAULT_ROLE_GRANTS,
} = require('../src/config/permissionCatalog');
const app = require('../src/app');
const { authenticate } = require('../src/middleware/authMiddleware');
const { requirePermission } = require('../src/middleware/permissionMiddleware');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';

let server;
let baseUrl;
let ownDataServer;
let ownDataBaseUrl;
let dbConn;

let adminToken;
let managerToken;
let collectorToken;
let customerToken;

async function resetRbacTablesOnTestDb() {
  assertSafeTestDatabase(TEST_DB, 'reset RBAC tables');
  await dbConn.query(
    'DELETE FROM master_loan_types WHERE name IN (?, ?)',
    ['Manager Permitted Loan', 'Manager Permitted Loan Updated']
  );
  await dbConn.query('DELETE FROM security_audit_logs');
  await dbConn.query('DELETE FROM role_permissions');
  await dbConn.query('DELETE FROM permissions');
  await dbConn.query('DELETE FROM roles');
  await seedRolesAndPermissions(pool);
}

async function loginAs(identifier) {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password: 'Strong@123' }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, `Login failed for ${identifier}`);
  return body.accessToken;
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'role permissions test suite setup');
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
  await resetRbacTablesOnTestDb();

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  // Tiny Express server using production authenticate + requirePermission middleware
  // to verify Customer own-data scope enforcement.
  const ownDataApp = express();
  ownDataApp.get(
    '/own-customers',
    authenticate,
    requirePermission('customers.view', { allowCustomerOwnData: true }),
    (req, res) => {
      res.status(200).json({
        role: req.auth.role,
        userId: req.auth.userId,
        ownDataOnly: req.auth.ownDataOnly,
      });
    }
  );
  ownDataApp.get(
    '/restricted-settings',
    authenticate,
    requirePermission('settings.edit', { allowCustomerOwnData: true }),
    (req, res) => {
      res.status(200).json({ ok: true });
    }
  );
  ownDataServer = ownDataApp.listen(0);
  ownDataBaseUrl = `http://127.0.0.1:${ownDataServer.address().port}`;

  // Initialize installation via Setup API
  const initRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'RBAC Test Finance',
        mobile: '9876500000',
        address: '100 Mount Road, Chennai',
      },
      admin: {
        fullName: 'RBAC Admin',
        username: 'rbac_admin',
        mobile: '9876500001',
        password: 'Strong@123',
      },
    }),
  });
  assert.equal(initRes.status, 201);

  const hash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, password_hash, role, status)
     VALUES
       ('RBAC Manager', 'rbac_manager', '9876500002', ?, 'Manager', 'Active'),
       ('RBAC Collector', 'rbac_collector', '9876500003', ?, 'Collector', 'Active'),
       ('RBAC Customer', 'rbac_customer', '9876500004', ?, 'Customer', 'Active')`,
    [hash, hash, hash]
  );

  adminToken = await loginAs('rbac_admin');
  managerToken = await loginAs('rbac_manager');
  collectorToken = await loginAs('rbac_collector');
  customerToken = await loginAs('rbac_customer');
});

test.after(async () => {
  await new Promise((resolve) => {
    if (server) server.close(resolve);
    else resolve();
  });
  await new Promise((resolve) => {
    if (ownDataServer) ownDataServer.close(resolve);
    else resolve();
  });
  if (dbConn) await dbConn.end();
  await closeDatabasePool();
});

test('1. Existing Admin login and Dashboard overview continue working', async () => {
  const adminDash = await fetch(`${baseUrl}/dashboard/overview`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminDash.status, 200);

  // Manager has dashboard.view granted by default in Phase 2 Manager Portal
  const mgrDash = await fetch(`${baseUrl}/dashboard/overview`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrDash.status, 200);

  for (const token of [collectorToken, customerToken]) {
    const res = await fetch(`${baseUrl}/dashboard/overview`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(res.status, 403);
  }
});

test(
  `2. Seeds the 4 system roles and all ${PERMISSION_DEFINITIONS.length} granular permissions across 9 modules`,
  async () => {
  const res = await fetch(`${baseUrl}/master-data/roles`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(res.status, 200);
  const body = await res.json();

  assert.equal(body.roles.length, 4);
  assert.deepEqual(
    body.roles.map((r) => r.roleName),
    ['Admin', 'Manager', 'Collector', 'Customer']
  );

  const adminRole = body.roles.find((r) => r.roleName === 'Admin');
  const managerRole = body.roles.find((r) => r.roleName === 'Manager');
  const collectorRole = body.roles.find((r) => r.roleName === 'Collector');
  const customerRole = body.roles.find((r) => r.roleName === 'Customer');

  assert.equal(adminRole.isConfigurable, false);
  assert.equal(adminRole.grantedCount, PERMISSION_DEFINITIONS.length);
  assert.equal(adminRole.totalCount, PERMISSION_DEFINITIONS.length);

  assert.equal(managerRole.isConfigurable, true);
  assert.equal(managerRole.grantedCount, DEFAULT_ROLE_GRANTS.Manager.size);

  assert.equal(collectorRole.isConfigurable, true);
  assert.equal(collectorRole.grantedCount, DEFAULT_ROLE_GRANTS.Collector.size);

  assert.equal(customerRole.isConfigurable, false);
  assert.equal(customerRole.grantedCount, DEFAULT_ROLE_GRANTS.Customer.size);
});

test('3. Non-Admin roles receive 403 on Role & Permission management APIs', async () => {
  for (const token of [managerToken, collectorToken, customerToken]) {
    const listRes = await fetch(`${baseUrl}/master-data/roles`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(listRes.status, 403);

    const matrixRes = await fetch(
      `${baseUrl}/master-data/roles/Manager/permissions`,
      { headers: { Authorization: `Bearer ${token}` } }
    );
    assert.equal(matrixRes.status, 403);

    const updateRes = await fetch(
      `${baseUrl}/master-data/roles/Manager/permissions`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ grantedKeys: ['dashboard.view'] }),
      }
    );
    assert.equal(updateRes.status, 403);

    const restoreRes = await fetch(
      `${baseUrl}/master-data/roles/Manager/permissions/restore`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      }
    );
    assert.equal(restoreRes.status, 403);
  }
});

test('4. Admin and Customer roles cannot be modified or restricted, and system roles cannot be renamed, deactivated, deleted, or duplicated', async () => {
  for (const lockedRole of ['Admin', 'Customer']) {
    const updateRes = await fetch(
      `${baseUrl}/master-data/roles/${lockedRole}/permissions`,
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ grantedKeys: ['dashboard.view'] }),
      }
    );
    assert.equal(updateRes.status, 403);

    const restoreRes = await fetch(
      `${baseUrl}/master-data/roles/${lockedRole}/permissions/restore`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    assert.equal(restoreRes.status, 403);
  }

  for (const sysRole of ['Admin', 'Manager', 'Collector', 'Customer']) {
    const dupRes = await fetch(`${baseUrl}/master-data/roles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ roleName: sysRole.toLowerCase() }),
    });
    assert.equal(dupRes.status, 409);

    const editSysRes = await fetch(`${baseUrl}/master-data/roles/${sysRole}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ roleName: `${sysRole} Renamed` }),
    });
    assert.equal(editSysRes.status, 403);

    const deactivateSysRes = await fetch(
      `${baseUrl}/master-data/roles/${sysRole}/status`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ isActive: false }),
      }
    );
    assert.equal(deactivateSysRes.status, 403);

    const deleteSysRes = await fetch(
      `${baseUrl}/master-data/roles/${sysRole}`,
      {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    );
    assert.equal(deleteSysRes.status, 403);
  }
});

test('5. Configurable Manager & Collector permission changes take immediate effect while Master Data remains Admin-only', async () => {
  // Master Data endpoints are strictly Admin-only -> 403 for Manager on GET and POST
  const mgrMasterBefore = await fetch(`${baseUrl}/master-data/loan-types`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrMasterBefore.status, 403);

  // Admin cannot grant master_data.* permissions to Manager
  const enableMasterAttempt = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        grantedKeys: [...DEFAULT_ROLE_GRANTS.Manager, 'master_data.view'],
      }),
    }
  );
  assert.equal(enableMasterAttempt.status, 403);

  // Baseline: Manager has staff.view (200) but not staff.create (403)
  const mgrStaffViewBefore = await fetch(`${baseUrl}/staff`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrStaffViewBefore.status, 200);

  const mgrStaffCreateBefore = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      fullName: 'Unauthorized Staff',
      mobileNumber: '9876519901',
      email: 'unauth.staff@test.local',
      role: 'Collector',
      username: 'unauth_staff_01',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(mgrStaffCreateBefore.status, 403);

  // Admin grants staff.create and staff.edit to Manager
  const grantedForManager = [
    ...DEFAULT_ROLE_GRANTS.Manager,
    'staff.create',
    'staff.edit',
  ];
  const grantRes = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ grantedKeys: grantedForManager }),
    }
  );
  assert.equal(grantRes.status, 200);
  const grantBody = await grantRes.json();
  assert.ok(grantBody.auditLogs.length >= 1);
  assert.equal(grantBody.auditLogs[0].targetRole, 'Manager');
  assert.equal(grantBody.auditLogs[0].eventType, 'ROLE_PERMISSIONS_UPDATED');
  assert.equal(grantBody.auditLogs[0].actorUsername, 'rbac_admin');

  // Manager can IMMEDIATELY create and edit staff, while toggle_status still returns 403
  const mgrCreateAfter = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      fullName: 'Manager Created Collector',
      mobileNumber: '9876519902',
      email: 'mgr.created.col@test.local',
      role: 'Collector',
      username: 'mgr_created_col_01',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(mgrCreateAfter.status, 201);
  const createdItem = (await mgrCreateAfter.json()).staff;

  const mgrEditAfter = await fetch(`${baseUrl}/staff/${createdItem.id}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      fullName: 'Manager Updated Collector',
      mobileNumber: '9876519902',
      email: 'mgr.created.col@test.local',
      role: 'Collector',
      username: 'mgr_created_col_01',
    }),
  });
  assert.equal(mgrEditAfter.status, 200);

  const mgrToggleDenied = await fetch(
    `${baseUrl}/staff/${createdItem.id}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({ status: 'Inactive' }),
    }
  );
  assert.equal(mgrToggleDenied.status, 403);

  // Admin restores Manager defaults -> staff.create becomes 403 immediately
  const restoreRes = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions/restore`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(restoreRes.status, 200);
  const restoreBody = await restoreRes.json();
  assert.equal(restoreBody.auditLogs[0].eventType, 'ROLE_PERMISSIONS_RESTORED');

  const mgrCreateAfterRestore = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      fullName: 'Should Fail After Restore',
      mobileNumber: '9876519903',
      email: 'fail.after.restore@test.local',
      role: 'Collector',
      username: 'fail_after_restore',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(mgrCreateAfterRestore.status, 403);

  // Collector test: grant accounts.view temporarily, verify 200, then restore -> 403
  const colViewBefore = await fetch(`${baseUrl}/accounts/overview`, {
    headers: { Authorization: `Bearer ${collectorToken}` },
  });
  assert.equal(colViewBefore.status, 403);

  const colGrantRes = await fetch(
    `${baseUrl}/master-data/roles/Collector/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        grantedKeys: [...DEFAULT_ROLE_GRANTS.Collector, 'accounts.view'],
      }),
    }
  );
  assert.equal(colGrantRes.status, 200);

  const colViewAfter = await fetch(`${baseUrl}/accounts/overview`, {
    headers: { Authorization: `Bearer ${collectorToken}` },
  });
  assert.equal(colViewAfter.status, 200);

  await fetch(`${baseUrl}/master-data/roles/Collector/permissions/restore`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });

  const colViewRevoked = await fetch(`${baseUrl}/accounts/overview`, {
    headers: { Authorization: `Bearer ${collectorToken}` },
  });
  assert.equal(colViewRevoked.status, 403);
});

test('6. Customer role enforces own-data-only scope and rejects other module permissions', async () => {
  const ownRes = await fetch(`${ownDataBaseUrl}/own-customers`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(ownRes.status, 200);
  const ownBody = await ownRes.json();
  assert.equal(ownBody.role, 'Customer');
  assert.equal(ownBody.ownDataOnly, true);

  const restrictedRes = await fetch(`${ownDataBaseUrl}/restricted-settings`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(restrictedRes.status, 403);

  const masterDenied = await fetch(`${baseUrl}/master-data/loan-types`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(masterDenied.status, 403);
});

test('7. Validates unknown permission keys with 400 error', async () => {
  const badRes = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ grantedKeys: ['invalid.permission'] }),
    }
  );
  assert.equal(badRes.status, 400);
});

test('8. Module metadata includes descriptions, Master Data stays OFF for Manager, and toggling Reports OFF preserves other modules', async () => {
  const matrixRes = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(matrixRes.status, 200);
  const matrixBody = await matrixRes.json();
  assert.equal(matrixBody.modules.length, 9);
  for (const mod of matrixBody.modules) {
    assert.ok(
      typeof mod.moduleDescription === 'string' &&
        mod.moduleDescription.length > 10,
      `Missing moduleDescription for ${mod.moduleKey}`
    );
  }
  // Master Data must have 0 grants on Manager by default
  assert.equal(
    matrixBody.permissions.filter(
      (p) => p.moduleKey === 'master_data' && p.isGranted
    ).length,
    0
  );

  // Simulate turning Reports OFF for Manager while keeping all non-reports grants intact
  const nonReportsGranted = matrixBody.permissions
    .filter((p) => p.isGranted && p.moduleKey !== 'reports')
    .map((p) => p.permissionKey);

  const offRes = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ grantedKeys: nonReportsGranted }),
    }
  );
  assert.equal(offRes.status, 200);
  const offBody = await offRes.json();
  assert.equal(
    offBody.permissions.filter(
      (p) => p.moduleKey === 'reports' && p.isGranted
    ).length,
    0
  );
  assert.equal(
    offBody.permissions.filter((p) => p.moduleKey === 'loans' && p.isGranted)
      .length,
    Array.from(DEFAULT_ROLE_GRANTS.Manager).filter((k) =>
      k.startsWith('loans.')
    ).length
  );

  // Manager should now get 403 on Reports endpoints while Master Data stays 403
  const deniedReports = await fetch(`${baseUrl}/reports`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(deniedReports.status, 403);

  const deniedMaster = await fetch(`${baseUrl}/master-data/loan-types`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(deniedMaster.status, 403);

  // Restore defaults cleanly
  const restoreRes = await fetch(
    `${baseUrl}/master-data/roles/Manager/permissions/restore`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(restoreRes.status, 200);
});

test('9. Custom roles support auto-generated codes, zero default permissions, editing, duplicate checks, and Admin-only protection', async () => {
  // Non-Admin roles cannot create, edit, deactivate, or delete custom roles
  for (const token of [managerToken, collectorToken, customerToken]) {
    const res = await fetch(`${baseUrl}/master-data/roles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ roleName: 'Unauthorized Role' }),
    });
    assert.equal(res.status, 403);
  }

  // Create custom role with auto-generated code and no permissions by default
  const createRes = await fetch(`${baseUrl}/master-data/roles`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      roleName: 'Branch Auditor',
      description: 'Reviews branch ledgers and compliance records.',
    }),
  });
  assert.equal(createRes.status, 201);
  const createBody = await createRes.json();
  assert.equal(createBody.role.roleName, 'Branch Auditor');
  assert.equal(createBody.role.roleCode, 'BRANCH_AUDITOR');
  assert.equal(createBody.role.isSystem, false);
  assert.equal(createBody.role.isActive, true);
  assert.equal(
    createBody.permissions.filter((p) => p.isGranted).length,
    0,
    'Custom role must start with zero permissions'
  );

  // Reject duplicate custom role name case-insensitively
  const dupRes = await fetch(`${baseUrl}/master-data/roles`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ roleName: 'branch auditor' }),
  });
  assert.equal(dupRes.status, 409);

  // Edit custom role name & description
  const editRes = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Branch Auditor')}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        roleName: 'Senior Auditor',
        description: 'Audits loans and master data.',
      }),
    }
  );
  assert.equal(editRes.status, 200);
  const editBody = await editRes.json();
  assert.equal(editBody.role.roleName, 'Senior Auditor');
  assert.equal(editBody.role.description, 'Audits loans and master data.');

  // Deactivate and activate unused custom role
  const deactRes = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Senior Auditor')}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: false }),
    }
  );
  assert.equal(deactRes.status, 200);
  assert.equal((await deactRes.json()).role.isActive, false);

  const actRes = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Senior Auditor')}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: true }),
    }
  );
  assert.equal(actRes.status, 200);
  assert.equal((await actRes.json()).role.isActive, true);
});

test('10. Custom role permissions enforce middleware, support user-role assignment, and block deactivation/deletion when users are assigned', async () => {
  // Create a staff user assigned to Manager first, then assign Senior Auditor
  const staffHash = await bcrypt.hash('Strong@123', 10);
  const [insertRes] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, password_hash, role, status)
     VALUES ('Auditor Staff', 'auditor_staff', '9876500099', ?, 'Manager', 'Active')`,
    [staffHash]
  );
  const staffUserId = insertRes.insertId;

  const assignRes = await fetch(
    `${baseUrl}/master-data/roles/users/${staffUserId}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ roleName: 'Senior Auditor' }),
    }
  );
  assert.equal(assignRes.status, 200);
  const assignBody = await assignRes.json();
  assert.equal(assignBody.user.role, 'Senior Auditor');

  const auditorToken = await loginAs('auditor_staff');

  // Senior Auditor has 0 permissions by default -> 403 on Master Data & Role Management
  const noAccessRes = await fetch(`${baseUrl}/master-data/loan-types`, {
    headers: { Authorization: `Bearer ${auditorToken}` },
  });
  assert.equal(noAccessRes.status, 403);

  const noAdminApi = await fetch(`${baseUrl}/master-data/roles`, {
    headers: { Authorization: `Bearer ${auditorToken}` },
  });
  assert.equal(noAdminApi.status, 403);

  const noDashApi = await fetch(`${baseUrl}/dashboard/overview`, {
    headers: { Authorization: `Bearer ${auditorToken}` },
  });
  assert.equal(noDashApi.status, 403);

  // Admin grants accounts.view to Senior Auditor -> accounts overview returns 200, accounts create still 403, Master Data remains 403
  const grantRes = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Senior Auditor')}/permissions`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ grantedKeys: ['accounts.view'] }),
    }
  );
  assert.equal(grantRes.status, 200);

  const allowedViewRes = await fetch(`${baseUrl}/accounts/overview`, {
    headers: { Authorization: `Bearer ${auditorToken}` },
  });
  assert.equal(allowedViewRes.status, 200);

  const deniedMasterRes = await fetch(`${baseUrl}/master-data/loan-types`, {
    headers: { Authorization: `Bearer ${auditorToken}` },
  });
  assert.equal(deniedMasterRes.status, 403);

  const deniedCreateRes = await fetch(`${baseUrl}/accounts/income`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${auditorToken}`,
    },
    body: JSON.stringify({ title: 'Should Deny Auditor Income' }),
  });
  assert.equal(deniedCreateRes.status, 403);

  // Cannot deactivate or delete role while active user is assigned to it
  const blockedDeact = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Senior Auditor')}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: false }),
    }
  );
  assert.equal(blockedDeact.status, 409);

  const blockedDelete = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Senior Auditor')}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(blockedDelete.status, 409);

  // Renaming custom role cascades to assigned user seamlessly
  const renameRes = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Senior Auditor')}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        roleName: 'Compliance Auditor',
        description: 'Updated compliance role.',
      }),
    }
  );
  assert.equal(renameRes.status, 200);

  const [[userRow]] = await dbConn.query(
    'SELECT role FROM users WHERE id = ?',
    [staffUserId]
  );
  assert.equal(userRow.role, 'Compliance Auditor');

  // Reassign user back to Collector -> deactivation and deletion now succeed
  const reassignRes = await fetch(
    `${baseUrl}/master-data/roles/users/${staffUserId}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ roleName: 'Collector' }),
    }
  );
  assert.equal(reassignRes.status, 200);

  const deactAfterReassign = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Compliance Auditor')}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ isActive: false }),
    }
  );
  assert.equal(deactAfterReassign.status, 200);

  // Inactive custom role cannot be assigned to a user
  const assignInactiveRes = await fetch(
    `${baseUrl}/master-data/roles/users/${staffUserId}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ roleName: 'Compliance Auditor' }),
    }
  );
  assert.equal(assignInactiveRes.status, 400);

  const deleteUnusedRes = await fetch(
    `${baseUrl}/master-data/roles/${encodeURIComponent('Compliance Auditor')}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(deleteUnusedRes.status, 200);
});
