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
const accountDeletionRequestModel = require('../src/models/accountDeletionRequestModel');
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

async function loginSuperAdmin(identifier, password = 'SuperStrong@123') {
  const res = await fetch(`${baseUrl}/super-admin/auth/login`, {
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

let saToken;
let companyAId;
let companyBId;
let primaryAdminAId;
let secondaryAdminAId;
let inactiveAdminAId;
let managerAId;
let collectorAId;
let customerAUserId;
let companyBAdminId;

let customerAEntityId;
let loanAId;
let collectionAId;
let cashAccountAId;

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'admin deletion request test suite setup');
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

  await createInitialSuperAdmin({
    fullName: 'Platform Super Admin',
    username: 'platform_del_sa',
    email: 'del_sa@loanpro.local',
    password: 'SuperStrong@123',
    confirmPassword: 'SuperStrong@123',
  });
  saToken = (await loginSuperAdmin('platform_del_sa', 'SuperStrong@123')).body
    .accessToken;
  assert.ok(saToken);

  // Register Company A and Company B
  const regA = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Orion Finance',
      fullName: 'Orion Primary Admin',
      username: 'orion_admin',
      mobile: '9844400001',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(regA.status, 201);
  const bodyA = await regA.json();
  companyAId = bodyA.company.id;
  primaryAdminAId = bodyA.user.id;

  const regB = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Vega Capital',
      fullName: 'Vega Primary Admin',
      username: 'vega_admin',
      mobile: '9844400002',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(regB.status, 201);
  const bodyB = await regB.json();
  companyBId = bodyB.company.id;
  companyBAdminId = bodyB.user.id;

  // Create Manager, Collector, Customer inside Company A (plus business data for preservation test)
  const adminAToken = (await loginTenant('orion_admin', 'Strong@123')).body
    .accessToken;

  const mgrRes = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      fullName: 'Orion Manager',
      username: 'orion_mgr',
      email: 'orion_mgr@example.com',
      mobileNumber: '9844400011',
      role: 'Manager',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(mgrRes.status, 201);
  managerAId = (await mgrRes.json()).staff.id;

  const colRes = await fetch(`${baseUrl}/staff`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      fullName: 'Orion Collector',
      username: 'orion_col',
      email: 'orion_col@example.com',
      mobileNumber: '9844400012',
      role: 'Collector',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(colRes.status, 201);
  collectorAId = (await colRes.json()).staff.id;

  await dbConn.query(
    'UPDATE users SET force_password_change = 0 WHERE id IN (?, ?)',
    [managerAId, collectorAId]
  );

  // Create KYC customer, financial account deposit, loan, disbursement, and collection in Company A
  const docTypeId = (
    await (
      await fetch(`${baseUrl}/master-data/document-types`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAToken}`,
        },
        body: JSON.stringify({ name: 'Orion PAN', description: 'KYC doc' }),
      })
    ).json()
  ).item.id;

  const loanTypeId = (
    await (
      await fetch(`${baseUrl}/master-data/loan-types`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAToken}`,
        },
        body: JSON.stringify({ name: 'Orion SME Loan', description: 'SME' }),
      })
    ).json()
  ).item.id;

  const custRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      fullName: 'Orion Verified Customer',
      mobileNumber: '9844400099',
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
  const custData = (await custRes.json()).customer;
  customerAEntityId = custData.id;
  customerAUserId = custData.userId;

  const custHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    'UPDATE users SET password_hash = ?, force_password_change = 0 WHERE id = ?',
    [custHash, customerAUserId]
  );

  const detail = await (
    await fetch(`${baseUrl}/customers/${customerAEntityId}`, {
      headers: { Authorization: `Bearer ${adminAToken}` },
    })
  ).json();
  assert.equal(
    (
      await fetch(
        `${baseUrl}/customers/${customerAEntityId}/kyc/${detail.kycDocuments[0].id}/approve`,
        { method: 'PATCH', headers: { Authorization: `Bearer ${adminAToken}` } }
      )
    ).status,
    200
  );

  await fetch(`${baseUrl}/settings/business`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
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

  const today = new Date().toISOString().slice(0, 10);

  // Ensure Company A has a funded account and disbursed active loan with a collection payment
  const accList = await (
    await fetch(`${baseUrl}/accounts/overview`, {
      headers: { Authorization: `Bearer ${adminAToken}` },
    })
  ).json();
  cashAccountAId = accList.accounts[0].id;
  assert.equal(
    (
      await fetch(`${baseUrl}/accounts/income`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAToken}`,
        },
        body: JSON.stringify({
          category: 'Initial Capital',
          accountId: cashAccountAId,
          amount: '100000',
          date: today,
          description: 'Initial capital',
        }),
      })
    ).status,
    201
  );

  const [[flatInt]] = await dbConn.query(
    "SELECT id FROM master_interest_types WHERE company_id = ? AND code = 'FLAT' LIMIT 1",
    [companyAId]
  );
  const [[monthlyFreq]] = await dbConn.query(
    "SELECT id FROM master_repayment_frequencies WHERE company_id = ? AND code = 'MONTHLY' LIMIT 1",
    [companyAId]
  );
  const [[cashMethod]] = await dbConn.query(
    "SELECT id FROM master_payment_methods WHERE company_id = ? AND code = 'CASH' LIMIT 1",
    [companyAId]
  );

  const loanRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      customerId: customerAEntityId,
      loanTypeId,
      interestType: 'Flat',
      interestTypeId: flatInt.id,
      principalAmount: '12000',
      interestRate: '10',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreq.id,
      loanTenure: 3,
      numberOfInstallments: 3,
      loanStartDate: today,
      firstRepaymentDate: today,
      submitForApproval: true,
    }),
  });
  assert.equal(loanRes.status, 201);
  loanAId = (await loanRes.json()).loan.id;

  assert.equal(
    (
      await fetch(`${baseUrl}/loans/${loanAId}/approve`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAToken}`,
        },
        body: JSON.stringify({}),
      })
    ).status,
    200
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/loans/${loanAId}/disbursement-pending`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAToken}`,
        },
        body: JSON.stringify({}),
      })
    ).status,
    200
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/loans/${loanAId}/disburse`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAToken}`,
        },
        body: JSON.stringify({
          disbursementDate: today,
          paymentMethodId: cashMethod.id,
          sourceAccountId: cashAccountAId,
          transactionReference: 'ORION-DISB-1',
        }),
      })
    ).status,
    200
  );
  assert.equal(
    (
      await fetch(`${baseUrl}/loans/${loanAId}/activate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminAToken}`,
        },
        body: JSON.stringify({}),
      })
    ).status,
    200
  );

  const loanDetail = await (
    await fetch(`${baseUrl}/loans/${loanAId}`, {
      headers: { Authorization: `Bearer ${adminAToken}` },
    })
  ).json();
  const firstInst = loanDetail.schedule[0];

  const colPayRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      scheduleId: firstInst.id,
      paymentAmount: '1000',
      paymentMethodId: cashMethod.id,
      paymentDate: today,
    }),
  });
  assert.equal(colPayRes.status, 201);
  const [[colRow]] = await dbConn.query(
    'SELECT id FROM collections WHERE loan_id = ? ORDER BY id DESC LIMIT 1',
    [loanAId]
  );
  collectionAId = colRow.id;
});

test.after(async () => {
  if (customerAEntityId) {
    await fs
      .rm(path.join(KYC_STORAGE_ROOT, String(customerAEntityId)), {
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

test('1. Request submission validation, RBAC, anti-spoofing, duplicate concurrent protection, active status, and cancellation', async () => {
  const adminAToken = (await loginTenant('orion_admin', 'Strong@123')).body
    .accessToken;
  const adminBToken = (await loginTenant('vega_admin', 'Strong@123')).body
    .accessToken;
  const mgrToken = (await loginTenant('orion_mgr', 'Strong@123')).body
    .accessToken;
  const colToken = (await loginTenant('orion_col', 'Strong@123')).body
    .accessToken;
  const custToken = (await loginTenant('9844400099', 'Strong@123')).body
    .accessToken;

  // Non-Admin roles and Super Admin cannot hit tenant deletion request endpoints
  for (const deniedToken of [mgrToken, colToken, custToken]) {
    assert.equal(
      (
        await fetch(`${baseUrl}/account-deletion-requests`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${deniedToken}`,
          },
          body: JSON.stringify({
            currentPassword: 'Strong@123',
            reason: 'Unauthorized attempt',
            confirmAcknowledged: true,
          }),
        })
      ).status,
      403
    );
    assert.equal(
      (
        await fetch(`${baseUrl}/account-deletion-requests/my-request`, {
          headers: { Authorization: `Bearer ${deniedToken}` },
        })
      ).status,
      403
    );
  }
  assert.equal(
    (
      await fetch(`${baseUrl}/account-deletion-requests/my-request`, {
        headers: { Authorization: `Bearer ${saToken}` },
      })
    ).status,
    401
  );

  // Validation rejections
  for (const badBody of [
    {
      currentPassword: '',
      reason: 'Stepping down from company',
      confirmAcknowledged: true,
    },
    {
      currentPassword: 'Strong@123',
      reason: 'Short',
      confirmAcknowledged: true,
    },
    {
      currentPassword: 'Strong@123',
      reason: 'Stepping down from company',
      confirmAcknowledged: false,
    },
  ]) {
    const res = await fetch(`${baseUrl}/account-deletion-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAToken}`,
      },
      body: JSON.stringify(badBody),
    });
    assert.equal(res.status, 400);
  }

  // Wrong password rejected (401)
  const wrongPwdRes = await fetch(`${baseUrl}/account-deletion-requests`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      currentPassword: 'WrongPassword@999',
      reason: 'Stepping down from company role',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(wrongPwdRes.status, 401);

  // Identity spoofing rejected (403)
  const spoofUserRes = await fetch(`${baseUrl}/account-deletion-requests`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      targetUserId: companyBAdminId,
      companyId: companyBId,
      currentPassword: 'Strong@123',
      reason: 'Attempting to delete another admin',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(spoofUserRes.status, 403);

  // Concurrent duplicate submission race allows strictly ONE Pending request
  const submitCall = () =>
    fetch(`${baseUrl}/account-deletion-requests`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminAToken}`,
      },
      body: JSON.stringify({
        currentPassword: 'Strong@123',
        reason: 'Transferring responsibilities cleanly to team',
        confirmAcknowledged: true,
      }),
    });

  const race = await Promise.all([submitCall(), submitCall()]);
  const statuses = race.map((r) => r.status).sort();
  assert.deepEqual(statuses, [201, 409]);

  // Sequential duplicate also rejected (409)
  assert.equal((await submitCall()).status, 409);

  // Requesting Admin remains Active while Pending
  assert.equal((await loginTenant('orion_admin', 'Strong@123')).status, 200);
  const myReqRes = await fetch(`${baseUrl}/account-deletion-requests/my-request`, {
    headers: { Authorization: `Bearer ${adminAToken}` },
  });
  assert.equal(myReqRes.status, 200);
  const myReqBody = await myReqRes.json();
  assert.equal(myReqBody.request.status, 'Pending');
  assert.equal(myReqBody.request.requestedByUserId, primaryAdminAId);

  const reqId = myReqBody.request.id;

  // Another Admin cannot cancel Orion Primary Admin's request
  const crossCancel = await fetch(
    `${baseUrl}/account-deletion-requests/${reqId}/cancel`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminBToken}` },
    }
  );
  assert.equal(crossCancel.status, 403);

  // Requesting Admin can cancel Pending request
  const cancelRes = await fetch(
    `${baseUrl}/account-deletion-requests/${reqId}/cancel`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminAToken}` },
    }
  );
  assert.equal(cancelRes.status, 200);
  assert.equal((await cancelRes.json()).request.status, 'Cancelled');

  // Cannot cancel an already Cancelled request
  assert.equal(
    (
      await fetch(`${baseUrl}/account-deletion-requests/${reqId}/cancel`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminAToken}` },
      })
    ).status,
    409
  );
});

test('2. Super Admin review RBAC, listing/filtering, mandatory rejection reason, Admin remains Active, and duplicate review guard', async () => {
  const adminAToken = (await loginTenant('orion_admin', 'Strong@123')).body
    .accessToken;
  const mgrToken = (await loginTenant('orion_mgr', 'Strong@123')).body
    .accessToken;
  const colToken = (await loginTenant('orion_col', 'Strong@123')).body
    .accessToken;
  const custToken = (await loginTenant('9844400099', 'Strong@123')).body
    .accessToken;

  // Submit new Pending request from Orion Primary Admin
  const submitRes = await fetch(`${baseUrl}/account-deletion-requests`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminAToken}`,
    },
    body: JSON.stringify({
      currentPassword: 'Strong@123',
      reason: 'Requesting deactivation review test case',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(submitRes.status, 201);
  const requestId = (await submitRes.json()).request.id;

  // All 4 tenant roles blocked (403) on Super Admin deletion review APIs
  for (const tenantToken of [adminAToken, mgrToken, colToken, custToken]) {
    for (const [method, endpoint] of [
      ['GET', '/super-admin/deletion-requests'],
      ['GET', `/super-admin/deletion-requests/${requestId}`],
      ['POST', `/super-admin/deletion-requests/${requestId}/approve`],
      ['POST', `/super-admin/deletion-requests/${requestId}/reject`],
    ]) {
      const denied = await fetch(`${baseUrl}${endpoint}`, {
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

  // Super Admin lists Pending requests
  const listRes = await fetch(
    `${baseUrl}/super-admin/deletion-requests?status=Pending&search=Orion`,
    { headers: { Authorization: `Bearer ${saToken}` } }
  );
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  assert.equal(listBody.items.length, 1);
  assert.equal(listBody.items[0].id, requestId);
  assert.equal(listBody.items[0].requestedAdmin.username, 'orion_admin');
  assert.equal(listBody.items[0].isPrimaryAdmin, true);

  // Rejection requires a valid reason
  const missingReasonReject = await fetch(
    `${baseUrl}/super-admin/deletion-requests/${requestId}/reject`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({ reason: 'No' }),
    }
  );
  assert.equal(missingReasonReject.status, 400);

  // Valid rejection marks Rejected, keeps Admin Active, and exposes rejection reason to Admin
  const rejectRes = await fetch(
    `${baseUrl}/super-admin/deletion-requests/${requestId}/reject`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        reason: 'Please appoint a backup Primary Admin before stepping down.',
      }),
    }
  );
  assert.equal(rejectRes.status, 200);
  const rejectBody = await rejectRes.json();
  assert.equal(rejectBody.request.status, 'Rejected');
  assert.match(rejectBody.request.reviewReason, /backup Primary Admin/i);

  // Duplicate approval/rejection on already Rejected request is blocked (409)
  assert.equal(
    (
      await fetch(
        `${baseUrl}/super-admin/deletion-requests/${requestId}/approve`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${saToken}`,
          },
          body: JSON.stringify({}),
        }
      )
    ).status,
    409
  );

  // Admin stays Active and sees Rejection result in my-request
  assert.equal((await loginTenant('orion_admin', 'Strong@123')).status, 200);
  const afterRejectMy = await (
    await fetch(`${baseUrl}/account-deletion-requests/my-request`, {
      headers: { Authorization: `Bearer ${adminAToken}` },
    })
  ).json();
  assert.equal(afterRejectMy.request.status, 'Rejected');
  assert.match(afterRejectMy.request.reviewReason, /backup Primary Admin/i);
});

test('3. Primary Admin ownership protection, cross-company/inactive replacement rejection, atomic rollback, and full financial data preservation', async () => {
  const adminALogin1 = await loginTenant('orion_admin', 'Strong@123');
  const adminALogin2 = await loginTenant('orion_admin', 'Strong@123');
  assert.equal(adminALogin1.status, 200);
  assert.equal(adminALogin2.status, 200);
  const staleToken1 = adminALogin1.body.accessToken;
  const staleToken2 = adminALogin2.body.accessToken;
  const staleCookie1 = getCookieDetails(
    adminALogin1.setCookies,
    'lpm_refresh_token'
  );
  const staleCookie2 = getCookieDetails(
    adminALogin2.setCookies,
    'lpm_refresh_token'
  );
  assert.ok(staleCookie1.pair && staleCookie2.pair);

  // Primary Admin submits new deletion request while NO replacement Admin exists yet
  const submitRes = await fetch(`${baseUrl}/account-deletion-requests`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${staleToken1}`,
    },
    body: JSON.stringify({
      currentPassword: 'Strong@123',
      reason: 'Stepping away permanently after handover',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(submitRes.status, 201);
  const requestId = (await submitRes.json()).request.id;

  // Detail shows isPrimaryAdmin=true and empty eligibleReplacementAdmins
  const detailNoRepl = await (
    await fetch(`${baseUrl}/super-admin/deletion-requests/${requestId}`, {
      headers: { Authorization: `Bearer ${saToken}` },
    })
  ).json();
  assert.equal(detailNoRepl.request.isPrimaryAdmin, true);
  assert.equal(detailNoRepl.eligibleReplacementAdmins.length, 0);

  // Approval without replacement Admin MUST be rejected (400)
  const noReplApprove = await fetch(
    `${baseUrl}/super-admin/deletion-requests/${requestId}/approve`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({}),
    }
  );
  assert.equal(noReplApprove.status, 400);

  // Seed: 1 inactive Admin in Company A, 1 active secondary Admin in Company A
  const hash = await bcrypt.hash('Strong@123', 10);
  const [inactIns] = await dbConn.query(
    `INSERT INTO users (
      company_id, full_name, username, email, mobile_number, password_hash, role, status, force_password_change
    ) VALUES (?, 'Inactive Admin A', 'orion_inactive_admin', 'inact@orion.test', '9844400080', ?, 'Admin', 'Inactive', 0)`,
    [companyAId, hash]
  );
  inactiveAdminAId = inactIns.insertId;

  const [secIns] = await dbConn.query(
    `INSERT INTO users (
      company_id, full_name, username, email, mobile_number, password_hash, role, status, force_password_change
    ) VALUES (?, 'Orion Successor Admin', 'orion_admin_2', 'admin2@orion.test', '9844400081', ?, 'Admin', 'Active', 0)`,
    [companyAId, hash]
  );
  secondaryAdminAId = secIns.insertId;

  // Reject: self, Manager, Inactive Admin, and Cross-Company Admin (Company B)
  for (const [badReplId, expectedStatus] of [
    [primaryAdminAId, 400],
    [managerAId, 400],
    [inactiveAdminAId, 400],
    [companyBAdminId, 403],
  ]) {
    const res = await fetch(
      `${baseUrl}/super-admin/deletion-requests/${requestId}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${saToken}`,
        },
        body: JSON.stringify({ replacementAdminId: badReplId }),
      }
    );
    assert.equal(res.status, expectedStatus);
  }

  // Test atomic transaction rollback if deactivation fails mid-approval
  const origDeactivate = accountDeletionRequestModel.deactivateAdminAccount;
  try {
    accountDeletionRequestModel.deactivateAdminAccount = async () => false;
    const rollbackRes = await fetch(
      `${baseUrl}/super-admin/deletion-requests/${requestId}/approve`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${saToken}`,
        },
        body: JSON.stringify({ replacementAdminId: secondaryAdminAId }),
      }
    );
    assert.equal(rollbackRes.status, 500);
  } finally {
    accountDeletionRequestModel.deactivateAdminAccount = origDeactivate;
  }

  // Confirm full rollback: company primary Admin, user status, and request status remain unchanged
  const [[compAfterRollback]] = await dbConn.query(
    'SELECT primary_admin_user_id FROM companies WHERE id = ?',
    [companyAId]
  );
  const [[userAfterRollback]] = await dbConn.query(
    'SELECT status FROM users WHERE id = ?',
    [primaryAdminAId]
  );
  const [[reqAfterRollback]] = await dbConn.query(
    'SELECT status FROM admin_account_deletion_requests WHERE id = ?',
    [requestId]
  );
  assert.equal(
    Number(compAfterRollback.primary_admin_user_id),
    primaryAdminAId
  );
  assert.equal(userAfterRollback.status, 'Active');
  assert.equal(reqAfterRollback.status, 'Pending');

  // Detail now lists eligible replacement Admin cleanly
  const detailWithRepl = await (
    await fetch(`${baseUrl}/super-admin/deletion-requests/${requestId}`, {
      headers: { Authorization: `Bearer ${saToken}` },
    })
  ).json();
  assert.equal(detailWithRepl.eligibleReplacementAdmins.length, 1);
  assert.equal(
    detailWithRepl.eligibleReplacementAdmins[0].id,
    secondaryAdminAId
  );

  // Valid approval transfers primary Admin ownership + deactivates old Admin + revokes sessions
  const [[beforeUserState]] = await dbConn.query(
    'SELECT token_version FROM users WHERE id = ?',
    [primaryAdminAId]
  );
  const approveRes = await fetch(
    `${baseUrl}/super-admin/deletion-requests/${requestId}/approve`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({
        replacementAdminId: secondaryAdminAId,
        reviewReason: 'Ownership handed over cleanly.',
      }),
    }
  );
  assert.equal(approveRes.status, 200);
  const approveBody = await approveRes.json();
  assert.equal(approveBody.request.status, 'Approved');
  assert.equal(
    approveBody.request.replacementPrimaryAdmin.id,
    secondaryAdminAId
  );

  // Verify DB state: primary transferred, ONLY primaryAdminA deactivated, token_version incremented, refresh tokens revoked
  const [[compAfterApprove]] = await dbConn.query(
    'SELECT primary_admin_user_id, status FROM companies WHERE id = ?',
    [companyAId]
  );
  assert.equal(
    Number(compAfterApprove.primary_admin_user_id),
    secondaryAdminAId
  );
  assert.equal(compAfterApprove.status, 'Active');

  const [[oldAdminRow]] = await dbConn.query(
    'SELECT status, token_version FROM users WHERE id = ?',
    [primaryAdminAId]
  );
  assert.equal(oldAdminRow.status, 'Inactive');
  assert.equal(
    Number(oldAdminRow.token_version),
    Number(beforeUserState.token_version) + 1
  );

  const [[activeOldRefresh]] = await dbConn.query(
    'SELECT COUNT(*) AS cnt FROM refresh_tokens WHERE user_id = ? AND revoked_at IS NULL',
    [primaryAdminAId]
  );
  assert.equal(Number(activeOldRefresh.cnt), 0);

  // Former Admin cannot login, use stale access tokens, use stale refresh cookies, or cancel the approved request
  assert.equal((await loginTenant('orion_admin', 'Strong@123')).status, 403);
  for (const staleTok of [staleToken1, staleToken2]) {
    const blockedApi = await fetch(`${baseUrl}/settings`, {
      headers: { Authorization: `Bearer ${staleTok}` },
    });
    assert.ok([401, 403].includes(blockedApi.status));
    const blockedCancel = await fetch(
      `${baseUrl}/account-deletion-requests/${requestId}/cancel`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${staleTok}` },
      }
    );
    assert.ok([401, 403].includes(blockedCancel.status));
  }
  for (const staleCookie of [staleCookie1.pair, staleCookie2.pair]) {
    const blockedRef = await fetch(`${baseUrl}/auth/refresh`, {
      method: 'POST',
      headers: { Cookie: staleCookie },
    });
    assert.ok([401, 403].includes(blockedRef.status));
  }

  // Duplicate approval on Approved request fails (409)
  assert.equal(
    (
      await fetch(
        `${baseUrl}/super-admin/deletion-requests/${requestId}/approve`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${saToken}`,
          },
          body: JSON.stringify({ replacementAdminId: secondaryAdminAId }),
        }
      )
    ).status,
    409
  );

  // Data preservation: customers, KYC, loans, collections, financial accounts, and other company Admins continue working
  const newPrimaryLogin = await loginTenant('orion_admin_2', 'Strong@123');
  assert.equal(newPrimaryLogin.status, 200);
  const successorToken = newPrimaryLogin.body.accessToken;

  const custCheck = await (
    await fetch(`${baseUrl}/customers`, {
      headers: { Authorization: `Bearer ${successorToken}` },
    })
  ).json();
  assert.equal(custCheck.items.length, 1);
  assert.equal(custCheck.items[0].id, customerAEntityId);

  const loanCheck = await (
    await fetch(`${baseUrl}/loans/${loanAId}`, {
      headers: { Authorization: `Bearer ${successorToken}` },
    })
  ).json();
  assert.equal(loanCheck.loan.id, loanAId);
  assert.equal(Number(loanCheck.loan.principalAmount), 12000);

  const [[preservedCollection]] = await dbConn.query(
    'SELECT id, total_paid FROM collections WHERE id = ? AND company_id = ?',
    [collectionAId, companyAId]
  );
  assert.equal(preservedCollection.id, collectionAId);
  assert.equal(Number(preservedCollection.total_paid), 1000);

  // Request record preserved even though Admin is Inactive + audit logs exist
  const [[preservedRequest]] = await dbConn.query(
    'SELECT id, status, replacement_primary_admin_id FROM admin_account_deletion_requests WHERE id = ?',
    [requestId]
  );
  assert.equal(preservedRequest.status, 'Approved');
  assert.equal(
    Number(preservedRequest.replacement_primary_admin_id),
    secondaryAdminAId
  );

  const [auditEvents] = await dbConn.query(
    `SELECT event_type FROM super_admin_audit_logs
     WHERE company_id = ? AND event_type IN ('PRIMARY_ADMIN_TRANSFERRED', 'ADMIN_DELETION_APPROVED', 'ADMIN_DELETION_REJECTED')`,
    [companyAId]
  );
  const eventSet = new Set(auditEvents.map((e) => e.event_type));
  assert.equal(eventSet.has('PRIMARY_ADMIN_TRANSFERRED'), true);
  assert.equal(eventSet.has('ADMIN_DELETION_APPROVED'), true);
  assert.equal(eventSet.has('ADMIN_DELETION_REJECTED'), true);

  // Tenant backup must isolate admin_account_deletion_requests by company and exclude super_admins secrets
  const adminBToken = (await loginTenant('vega_admin', 'Strong@123')).body
    .accessToken;
  const backupBRes = await fetch(`${baseUrl}/settings/backup`, {
    headers: { Authorization: `Bearer ${adminBToken}` },
  });
  assert.equal(backupBRes.status, 200);
  const backupB = await backupBRes.json();
  assert.equal(backupB.tables.super_admins.length, 0);
  assert.equal(backupB.tables.super_admin_refresh_tokens.length, 0);
  assert.equal(backupB.tables.super_admin_audit_logs.length, 0);
  assert.equal(
    (backupB.tables.admin_account_deletion_requests || []).some(
      (r) => Number(r.company_id) === companyAId
    ),
    false
  );
});

test('4. Non-primary Admin deletion approval works cleanly without altering Primary Admin ownership', async () => {
  const hash = await bcrypt.hash('Strong@123', 10);
  const [thirdIns] = await dbConn.query(
    `INSERT INTO users (
      company_id, full_name, username, email, mobile_number, password_hash, role, status, force_password_change
    ) VALUES (?, 'Orion Third Admin', 'orion_admin_3', 'admin3@orion.test', '9844400082', ?, 'Admin', 'Active', 0)`,
    [companyAId, hash]
  );
  const thirdAdminId = thirdIns.insertId;

  const thirdToken = (await loginTenant('orion_admin_3', 'Strong@123')).body
    .accessToken;
  const sub = await fetch(`${baseUrl}/account-deletion-requests`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${thirdToken}`,
    },
    body: JSON.stringify({
      currentPassword: 'Strong@123',
      reason: 'Secondary admin leaving organization cleanly',
      confirmAcknowledged: true,
    }),
  });
  assert.equal(sub.status, 201);
  const reqId = (await sub.json()).request.id;

  const approveSec = await fetch(
    `${baseUrl}/super-admin/deletion-requests/${reqId}/approve`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saToken}`,
      },
      body: JSON.stringify({ reviewReason: 'Non-primary admin approved' }),
    }
  );
  assert.equal(approveSec.status, 200);
  const approveSecBody = await approveSec.json();
  assert.equal(approveSecBody.request.status, 'Approved');
  assert.equal(approveSecBody.request.replacementPrimaryAdmin, null);

  // Company A retains secondaryAdminAId as Primary Admin
  const [[compRow]] = await dbConn.query(
    'SELECT primary_admin_user_id FROM companies WHERE id = ?',
    [companyAId]
  );
  assert.equal(Number(compRow.primary_admin_user_id), secondaryAdminAId);

  // Third Admin deactivated; Successor Primary Admin remains Active
  const [[thirdRow]] = await dbConn.query(
    'SELECT status FROM users WHERE id = ?',
    [thirdAdminId]
  );
  const [[secRow]] = await dbConn.query(
    'SELECT status FROM users WHERE id = ?',
    [secondaryAdminAId]
  );
  assert.equal(thirdRow.status, 'Inactive');
  assert.equal(secRow.status, 'Active');
});
