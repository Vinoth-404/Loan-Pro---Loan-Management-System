const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');

require('dotenv').config();
process.env.DB_NAME = 'loan_pro_test';

const app = require('../src/app');
const { closeDatabasePool } = require('../src/config/db');
const {
  resolveDevWorkspaceProfile,
  checkPortInUse,
} = require('../src/config/devWorkspace');

test.after(async () => {
  app.set('devWorkspace', null);
  await closeDatabasePool();
});

test('1. Workspace profile resolves dedicated Admin (5173/5000) and Manager (5174/5001) ports and warns on mismatches', () => {
  const adminProfile = resolveDevWorkspaceProfile({
    workspaceRoot: 'C:\\Vinoth\\My Projects\\Loan_Pro',
    branch: 'feature/admin-customers',
    configuredPort: 5000,
    configuredCorsOrigin: 'http://localhost:5173',
  });
  assert.equal(adminProfile.role, 'admin');
  assert.equal(adminProfile.label, 'ADMIN DEVELOPMENT');
  assert.equal(adminProfile.frontendPort, 5173);
  assert.equal(adminProfile.backendPort, 5000);
  assert.equal(adminProfile.warnings.length, 0);

  const mgrProfile = resolveDevWorkspaceProfile({
    workspaceRoot: 'C:\\Vinoth\\My Projects\\Loan_Pro_wt_manager_customers',
    branch: 'feature/manager-customers',
    configuredPort: 5000, // simulates copied .env from Admin
    configuredCorsOrigin: 'http://localhost:5173',
  });
  assert.equal(mgrProfile.role, 'manager');
  assert.equal(mgrProfile.label, 'MANAGER DEVELOPMENT');
  assert.equal(mgrProfile.frontendPort, 5174);
  assert.equal(mgrProfile.backendPort, 5001);
  assert.ok(mgrProfile.warnings.some((w) => w.includes('overridden')));
  assert.ok(mgrProfile.warnings.some((w) => w.includes('CORS_ORIGIN')));

  const wrongAdminBranch = resolveDevWorkspaceProfile({
    workspaceRoot: 'C:\\Vinoth\\My Projects\\Loan_Pro',
    branch: 'feature/manager-dashboard',
    configuredPort: 5000,
  });
  assert.equal(wrongAdminBranch.role, 'admin');
  assert.ok(wrongAdminBranch.warnings.some((w) => w.includes('Manager branch')));

  const wrongMgrBranch = resolveDevWorkspaceProfile({
    workspaceRoot: 'C:\\Vinoth\\My Projects\\Loan_Pro_wt_manager_customers',
    branch: 'feature/admin-customers',
    configuredPort: 5001,
  });
  assert.equal(wrongMgrBranch.role, 'manager');
  assert.ok(wrongMgrBranch.warnings.some((w) => w.includes('expected "feature/manager-*"')));
});

test('2. Port conflict detection identifies bound vs free TCP ports', async () => {
  const blocker = net.createServer();
  await new Promise((resolve) => blocker.listen(0, resolve));
  const { port } = blocker.address();

  try {
    assert.equal(await checkPortInUse(port), true);
  } finally {
    await new Promise((resolve) => blocker.close(resolve));
  }

  assert.equal(await checkPortInUse(port), false);
});

test('3. Isolated Admin and Manager backends block cross-workspace Origins and X-LoanPro-Workspace headers', async () => {
  const adminProfile = resolveDevWorkspaceProfile({
    workspaceRoot: 'C:\\Vinoth\\My Projects\\Loan_Pro',
    branch: 'feature/admin-customers',
  });
  const mgrProfile = resolveDevWorkspaceProfile({
    workspaceRoot: 'C:\\Vinoth\\My Projects\\Loan_Pro_wt_manager_customers',
    branch: 'feature/manager-customers',
  });

  const server = app.listen(0);
  const baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  try {
    // Admin backend active
    app.set('devWorkspace', adminProfile);

    const adminPreflightOk = await fetch(`${baseUrl}/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.equal(
      adminPreflightOk.headers.get('access-control-allow-origin'),
      'http://localhost:5173'
    );

    const adminPreflightDenied = await fetch(`${baseUrl}/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5174',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.equal(
      adminPreflightDenied.headers.get('access-control-allow-origin'),
      null
    );

    const adminOk = await fetch(`${baseUrl}/health`, {
      headers: {
        Origin: 'http://localhost:5173',
        'X-LoanPro-Workspace': 'admin',
      },
    });
    const adminBody = await adminOk.json();
    assert.equal(adminBody.workspace.role, 'admin');
    assert.equal(adminBody.workspace.label, 'ADMIN DEVELOPMENT');
    assert.equal(adminBody.workspace.backendPort, 5000);

    const mgrBlockedOnAdmin = await fetch(`${baseUrl}/health`, {
      headers: {
        Origin: 'http://localhost:5174',
        'X-LoanPro-Workspace': 'manager',
      },
    });
    assert.equal(mgrBlockedOnAdmin.status, 403);

    // Manager backend active
    app.set('devWorkspace', mgrProfile);

    const mgrPreflightOk = await fetch(`${baseUrl}/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5174',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.equal(
      mgrPreflightOk.headers.get('access-control-allow-origin'),
      'http://localhost:5174'
    );

    const adminPreflightBlocked = await fetch(`${baseUrl}/health`, {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:5173',
        'Access-Control-Request-Method': 'GET',
      },
    });
    assert.equal(
      adminPreflightBlocked.headers.get('access-control-allow-origin'),
      null
    );

    const mgrOk = await fetch(`${baseUrl}/health`, {
      headers: {
        Origin: 'http://localhost:5174',
        'X-LoanPro-Workspace': 'manager',
      },
    });
    const mgrBody = await mgrOk.json();
    assert.equal(mgrBody.workspace.role, 'manager');
    assert.equal(mgrBody.workspace.label, 'MANAGER DEVELOPMENT');
    assert.equal(mgrBody.workspace.backendPort, 5001);

    const adminBlockedOnMgr = await fetch(`${baseUrl}/health`, {
      headers: {
        Origin: 'http://localhost:5173',
        'X-LoanPro-Workspace': 'admin',
      },
    });
    assert.equal(adminBlockedOnMgr.status, 403);
  } finally {
    app.set('devWorkspace', null);
    await new Promise((resolve) => server.close(resolve));
  }
});
