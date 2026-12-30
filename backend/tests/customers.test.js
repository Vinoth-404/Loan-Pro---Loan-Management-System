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
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';
const KYC_STORAGE_ROOT = path.resolve(__dirname, '../storage/kyc');

// Minimal valid 1x1 PNG file bytes
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let server;
let baseUrl;
let dbConn;
let primaryCompanyId;

let adminToken;
let managerToken;
let collectorAToken;
let collectorBToken;
let collectorAId;
let collectorBId;
let inactiveCollectorId;
let docTypeId;
let panDocTypeId;

const uploadedCustomerIds = [];

async function insertStagedCustomer({
  companyId = primaryCompanyId,
  fullName,
  username,
  mobile,
  password = 'Strong@123',
}) {
  const passwordHash = await bcrypt.hash(password, 10);
  const [userRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, ?, ?, ?, ?, 'Customer', 'Active')`,
    [companyId, fullName, username, mobile, passwordHash]
  );
  const userId = userRes.insertId;
  const [[maxRow]] = await dbConn.query(
    `SELECT COALESCE(MAX(CAST(SUBSTRING(customer_code, 6) AS UNSIGNED)), 0) AS max_num
     FROM customers WHERE customer_code LIKE 'CUST-%'`
  );
  const nextNum = Number(maxRow?.max_num || 0) + 1;
  const customerCode = `CUST-${String(nextNum).padStart(5, '0')}`;
  const [custRes] = await dbConn.query(
    `INSERT INTO customers (company_id, user_id, customer_code, kyc_status, created_at)
     VALUES (?, ?, ?, 'Not Submitted', NOW())`,
    [companyId, userId, customerCode]
  );
  return {
    id: custRes.insertId,
    userId,
    customerCode,
    kycStatus: 'Not Submitted',
    accountStatus: 'Active',
  };
}

async function loginAs(identifier, password = 'Strong@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, `Login failed for ${identifier}: ${body.message}`);
  return { token: body.accessToken, user: body.user };
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'customer management test suite setup');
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
  await dbConn.query('DELETE FROM master_document_types');
  await dbConn.query('DELETE FROM role_permissions');
  await dbConn.query('DELETE FROM roles WHERE is_system = 0');
  await seedRolesAndPermissions(pool);

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  // Initialize company + primary Admin via Setup API
  const initRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'Loan Pro Test Finance',
        mobile: '9876543210',
        address: '10 Anna Salai, Chennai',
      },
      admin: {
        fullName: 'Primary Admin',
        username: 'cust_admin',
        mobile: '9876543211',
        password: 'Strong@123',
      },
    }),
  });
  assert.equal(initRes.status, 201);
  const [[companyRow]] = await dbConn.query(
    'SELECT id FROM companies ORDER BY id ASC LIMIT 1'
  );
  primaryCompanyId = companyRow.id;

  adminToken = (await loginAs('cust_admin')).token;

  const hash = await bcrypt.hash('Strong@123', 10);
  const [mgrInsert] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Branch Manager', 'cust_mgr', '9876543212', ?, 'Manager', 'Active')`,
    [primaryCompanyId, hash]
  );
  assert.ok(mgrInsert.insertId);
  managerToken = (await loginAs('cust_mgr')).token;

  const [colAInsert] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Ramesh Collector', 'col_alpha', '9876543213', ?, 'Collector', 'Active')`,
    [primaryCompanyId, hash]
  );
  collectorAId = colAInsert.insertId;
  collectorAToken = (await loginAs('col_alpha')).token;

  const [colBInsert] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Suresh Collector', 'col_beta', '9876543214', ?, 'Collector', 'Active')`,
    [primaryCompanyId, hash]
  );
  collectorBId = colBInsert.insertId;
  collectorBToken = (await loginAs('col_beta')).token;

  const [inactInsert] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES (?, 'Inactive Collector', 'col_inactive', '9876543215', ?, 'Collector', 'Inactive')`,
    [primaryCompanyId, hash]
  );
  inactiveCollectorId = inactInsert.insertId;

  // Create active Document Type in Master Data (Aadhaar Card)
  const docTypeRes = await fetch(`${baseUrl}/master-data/document-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      name: 'Aadhaar Card',
      description: 'Government identity proof',
    }),
  });
  assert.equal(docTypeRes.status, 201);
  docTypeId = (await docTypeRes.json()).item.id;

  const panTypeRes = await fetch(`${baseUrl}/master-data/document-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      name: 'PAN Card',
      description: 'Permanent Account Number card',
    }),
  });
  assert.equal(panTypeRes.status, 201);
  panDocTypeId = (await panTypeRes.json()).item.id;
});

test.after(async () => {
  for (const cid of uploadedCustomerIds) {
    await fs
      .rm(path.join(KYC_STORAGE_ROOT, String(cid)), {
        recursive: true,
        force: true,
      })
      .catch(() => {});
  }
  await new Promise((resolve) => {
    if (server) server.close(resolve);
    else resolve();
  });
  if (dbConn) {
    const typeIds = [docTypeId, panDocTypeId].filter(Boolean);
    if (typeIds.length > 0) {
      await dbConn
        .query(
          `UPDATE master_document_types SET is_mandatory = 0 WHERE id IN (${typeIds.map(() => '?').join(', ')})`,
          typeIds
        )
        .catch(() => {});
    }
    await dbConn.end();
  }
  await closeDatabasePool();
});

let publicCustomerId;
let publicCustomerUserId;
let adminCustomerId;

test('1. Public company registration creates isolated Admin workspace, while primary company customers integrate with Customer list and login', async () => {
  const regRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Public Tenant Finance',
      fullName: 'Public Tenant Admin',
      username: 'pub_tenant_admin',
      mobile: '9876501119',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  assert.equal(regBody.company.companyName, 'Public Tenant Finance');
  assert.equal(regBody.user.role, 'Admin');
  assert.notEqual(regBody.company.id, primaryCompanyId);

  // Duplicate mobile or username must fail cleanly with 409
  const dupMobile = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Dup Mobile Finance',
      fullName: 'Another User',
      username: 'other_user',
      mobile: '9876501119',
      password: 'Strong@123',
      confirmPassword: 'Strong@123',
    }),
  });
  assert.equal(dupMobile.status, 409);

  // Seed a Not Submitted customer in primary company for Customer portal/list tests
  const stagedCust = await insertStagedCustomer({
    companyId: primaryCompanyId,
    fullName: 'Public Borrower',
    username: 'pub_borrower',
    mobile: '9876501111',
    password: 'Strong@123',
  });
  publicCustomerId = stagedCust.id;
  publicCustomerUserId = stagedCust.userId;

  // Customer can sign in via existing auth/login
  const custAuth = await loginAs('pub_borrower');
  assert.equal(custAuth.user.role, 'Customer');
  assert.equal(custAuth.user.id, publicCustomerUserId);

  // Appears in Customer Management list of primary company only
  const listRes = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  assert.equal(listBody.summary.totalCustomers, 1);
  assert.equal(listBody.items[0].id, publicCustomerId);

  // Newly registered external company must NOT see primary company customer
  const extAuth = await loginAs('pub_tenant_admin');
  const extListRes = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${extAuth.token}` },
  });
  assert.equal(extListRes.status, 200);
  assert.equal((await extListRes.json()).summary.totalCustomers, 0);

  // Dashboard overview stays in sync
  const dashRes = await fetch(`${baseUrl}/dashboard/overview`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(dashRes.status, 200);
  assert.equal((await dashRes.json()).summary.totalCustomers, 1);
});

test('2. Admin customer creation requires mandatory KYC, validates document numbers/files, encrypts doc number, and creates Pending Verification status', async () => {
  // Missing KYC documents must be rejected (400)
  const noKycRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Missing KYC Customer',
      mobileNumber: '9876502299',
    }),
  });
  assert.equal(noKycRes.status, 400);

  // Invalid Aadhaar number format rejected (400)
  const badAadhaarRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Bad Aadhaar Customer',
      mobileNumber: '9876502298',
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '12345',
          fileName: 'front.png',
          mimeType: 'image/png',
          fileDataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        },
      ],
    }),
  });
  assert.equal(badAadhaarRes.status, 400);

  // Invalid PIN code rejected
  const badPinRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Bad Pin Customer',
      mobileNumber: '9876502222',
      pinCode: '123',
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '123456789012',
          fileName: 'front.png',
          mimeType: 'image/png',
          fileDataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        },
      ],
    }),
  });
  assert.equal(badPinRes.status, 400);

  // Duplicate mobile rejected on Admin creation without manual username
  const dupMobileRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Duplicate Public Mobile',
      mobileNumber: '9876501111',
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '123456789012',
          fileName: 'front.png',
          mimeType: 'image/png',
          fileDataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        },
      ],
    }),
  });
  assert.equal(dupMobileRes.status, 409);

  // Admin creates customer with mandatory Aadhaar (front + back) & PAN -> KYC Pending Verification
  const createRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Arjun Retail Borrower',
      mobileNumber: '+91 9876502222',
      email: 'arjun@example.com',
      dateOfBirth: '1992-05-14',
      gender: 'Male',
      doorNumber: '42A',
      street: 'MG Road',
      areaVillage: 'Adyar',
      city: 'Chennai',
      district: 'Chennai',
      state: 'Tamil Nadu',
      pinCode: '600020',
      occupation: 'Grocery Shop Owner',
      monthlyIncome: '45000',
      notes: 'Regular borrower',
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '1234-5678-9012',
          fileName: 'aadhaar-front.png',
          mimeType: 'image/png',
          fileDataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
          backFileName: 'aadhaar-back.png',
          backMimeType: 'image/png',
          backFileDataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
        },
      ],
    }),
  });
  assert.equal(createRes.status, 201);
  const created = (await createRes.json()).customer;
  adminCustomerId = created.id;
  uploadedCustomerIds.push(adminCustomerId);

  assert.ok(created.customerCode.startsWith('CUST-'));
  assert.notEqual(created.id, publicCustomerId);
  assert.equal(created.mobileNumber, '9876502222');
  assert.equal(created.username, '9876502222');
  assert.equal(created.kycStatus, 'Pending Verification');
  assert.equal(created.city, 'Chennai');
  assert.equal(created.pinCode, '600020');
  assert.equal(created.monthlyIncome, 45000);

  // Verify document number is encrypted at rest and masked in DB
  const [kycDbRows] = await dbConn.query(
    'SELECT id, document_number, document_number_encrypted, document_number_masked, back_file_name FROM customer_kyc_documents WHERE customer_id = ?',
    [adminCustomerId]
  );
  assert.equal(kycDbRows.length, 1);
  assert.equal(kycDbRows[0].document_number, null);
  assert.ok(kycDbRows[0].document_number_encrypted.startsWith('v1:'));
  assert.equal(
    kycDbRows[0].document_number_encrypted.includes('123456789012'),
    false
  );
  assert.equal(kycDbRows[0].document_number_masked, '********9012');
  assert.equal(kycDbRows[0].back_file_name, 'aadhaar-back.png');

  // Verify back side file can be streamed securely by Admin
  const backRes = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/kyc/${kycDbRows[0].id}/file?side=back`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(backRes.status, 200);

  // Search by customer code and pagination (normal listings do not expose plaintext doc numbers)
  const searchRes = await fetch(
    `${baseUrl}/customers?search=${encodeURIComponent(created.customerCode)}&page=1&limit=1`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(searchRes.status, 200);
  const searchBody = await searchRes.json();
  assert.equal(searchBody.items.length, 1);
  assert.equal(searchBody.items[0].id, adminCustomerId);
  assert.equal(searchBody.summary.totalCustomers, 2);
});

test('3. Customer profile load, edit without username preserves existing username, activation/deactivation, and audit log tracking', async () => {
  const editRes = await fetch(`${baseUrl}/customers/${adminCustomerId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Arjun Retail Updated',
      mobileNumber: '9876502222',
      email: 'arjun.updated@example.com',
      city: 'Madurai',
      pinCode: '625001',
    }),
  });
  assert.equal(editRes.status, 200);
  const editedAdminCustomer = (await editRes.json()).customer;
  assert.equal(editedAdminCustomer.city, 'Madurai');
  assert.equal(editedAdminCustomer.username, '9876502222');
  assert.equal(editedAdminCustomer.notes, 'Regular borrower');

  // Editing a publicly registered customer without sending username preserves pub_borrower
  const editPublicRes = await fetch(
    `${baseUrl}/customers/${publicCustomerId}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        fullName: 'Public Borrower Updated',
        mobileNumber: '9876501111',
        city: 'Trichy',
      }),
    }
  );
  assert.equal(editPublicRes.status, 200);
  const editedPublic = (await editPublicRes.json()).customer;
  assert.equal(editedPublic.username, 'pub_borrower');

  // Deactivate and activate customer cleanly (no permanent deletion)
  const deactRes = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/status`,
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
  assert.equal((await deactRes.json()).customer.accountStatus, 'Inactive');

  const actRes = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/status`,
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
  assert.equal((await actRes.json()).customer.accountStatus, 'Active');

  const profileRes = await fetch(`${baseUrl}/customers/${adminCustomerId}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(profileRes.status, 200);
  const profileBody = await profileRes.json();
  assert.deepEqual(profileBody.loanHistory, []);
  assert.deepEqual(profileBody.repaymentHistory, []);
  assert.ok(profileBody.auditLogs.length >= 4);
  assert.ok(
    profileBody.auditLogs.some((l) => l.eventType === 'CUSTOMER_UPDATED')
  );
  assert.ok(
    profileBody.auditLogs.some((l) => l.eventType === 'CUSTOMER_STATUS_UPDATED')
  );
});

test('4. KYC upload validates doc type rules and magic bytes, serves authorized files, rejects with reason, approves, and records KYC history', async () => {
  // Reject invalid PAN number format
  const badPanRes = await fetch(`${baseUrl}/customers/${adminCustomerId}/kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      documentTypeId: panDocTypeId,
      documentNumber: 'BADPAN1',
      fileName: 'pan.png',
      mimeType: 'image/png',
      fileDataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
    }),
  });
  assert.equal(badPanRes.status, 400);

  // Reject spoofed file bytes declared as PNG
  const spoofedRes = await fetch(`${baseUrl}/customers/${adminCustomerId}/kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      documentTypeId: panDocTypeId,
      documentNumber: 'ABCDE1234F',
      fileName: 'fake.png',
      mimeType: 'image/png',
      fileDataBase64: Buffer.from('not-a-real-png').toString('base64'),
    }),
  });
  assert.equal(spoofedRes.status, 400);

  // Upload valid PAN Card using active Master Data Document Type
  const uploadRes = await fetch(`${baseUrl}/customers/${adminCustomerId}/kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      documentTypeId: panDocTypeId,
      documentNumber: 'abcde1234f',
      fileName: 'pan-card.png',
      mimeType: 'image/png',
      fileDataBase64: `data:image/png;base64,${SAMPLE_PNG_BASE64}`,
    }),
  });
  assert.equal(uploadRes.status, 201);
  const uploadBody = await uploadRes.json();
  assert.equal(uploadBody.customer.kycStatus, 'Pending Verification');
  assert.equal(uploadBody.kycDocuments.length, 2);

  // Approve existing Aadhaar document first, then reject and approve PAN
  const aadhaarDoc = uploadBody.kycDocuments.find(
    (d) => d.documentTypeName === 'Aadhaar Card'
  );
  const panDoc = uploadBody.kycDocuments.find(
    (d) => d.documentTypeName === 'PAN Card'
  );
  assert.equal(panDoc.documentNumberMasked, '******234F');

  const approveAadhaarRes = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/kyc/${aadhaarDoc.id}/approve`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(approveAadhaarRes.status, 200);
  // Still Pending Verification because PAN document awaits approval
  assert.equal(
    (await approveAadhaarRes.json()).customer.kycStatus,
    'Pending Verification'
  );

  // Secure authorized file fetch returns exact PNG bytes
  const fileRes = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/kyc/${panDoc.id}/file`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(fileRes.status, 200);
  assert.equal(fileRes.headers.get('content-type'), 'image/png');
  const buf = Buffer.from(await fileRes.arrayBuffer());
  assert.equal(buf.toString('base64'), SAMPLE_PNG_BASE64);

  // Reject requires mandatory rejection reason
  const missingReasonRes = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/kyc/${panDoc.id}/reject`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ rejectionReason: '' }),
    }
  );
  assert.equal(missingReasonRes.status, 400);

  // Reject with reason updates document and customer KYC status
  const rejectRes = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/kyc/${panDoc.id}/reject`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ rejectionReason: 'Image corners cropped' }),
    }
  );
  assert.equal(rejectRes.status, 200);
  const rejectBody = await rejectRes.json();
  assert.equal(rejectBody.customer.kycStatus, 'Rejected');
  const rejectedPan = rejectBody.kycDocuments.find((d) => d.id === panDoc.id);
  assert.equal(rejectedPan.rejectionReason, 'Image corners cropped');

  // Approve PAN document -> all docs approved -> customer KYC becomes Verified
  const verifyRes = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/kyc/${panDoc.id}/approve`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(verifyRes.status, 200);
  const finalBody = await verifyRes.json();
  assert.equal(finalBody.customer.kycStatus, 'Verified');
  assert.ok(finalBody.kycHistory.length >= 5);
  assert.ok(finalBody.kycHistory.some((h) => h.action === 'UPLOADED'));
  assert.ok(finalBody.kycHistory.some((h) => h.action === 'REJECTED'));
  assert.ok(finalBody.kycHistory.some((h) => h.action === 'APPROVED'));
});

test('5. Collector assignment validates active Collector accounts, records reassignment history, and scopes Collector/Customer/Manager access', async () => {
  // Reject inactive Collector assignment
  const inactiveAssign = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/collector`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        collectorId: inactiveCollectorId,
        reason: 'Should reject inactive',
      }),
    }
  );
  assert.equal(inactiveAssign.status, 400);

  // Assign Collector A -> adminCustomerId
  const assignARes = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/collector`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        collectorId: collectorAId,
        reason: 'Chennai Adyar route',
      }),
    }
  );
  assert.equal(assignARes.status, 200);
  assert.equal((await assignARes.json()).customer.assignedCollectorId, collectorAId);

  // Collector A can view ONLY assigned customer (adminCustomerId), NOT unassigned (publicCustomerId)
  const colAList = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${collectorAToken}` },
  });
  assert.equal(colAList.status, 200);
  const colAListBody = await colAList.json();
  assert.equal(colAListBody.summary.totalCustomers, 1);
  assert.equal(colAListBody.items[0].id, adminCustomerId);

  const colAUnassigned = await fetch(
    `${baseUrl}/customers/${publicCustomerId}`,
    { headers: { Authorization: `Bearer ${collectorAToken}` } }
  );
  assert.equal(colAUnassigned.status, 403);

  // Collector A cannot reassign another Collector
  const colAReassignDenied = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/collector`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${collectorAToken}`,
      },
      body: JSON.stringify({ collectorId: collectorBId, reason: 'Unauthorized' }),
    }
  );
  assert.equal(colAReassignDenied.status, 403);

  // Reassign to Collector B -> history recorded cleanly
  const reassignRes = await fetch(
    `${baseUrl}/customers/${adminCustomerId}/collector`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        collectorId: collectorBId,
        reason: 'Balanced workload',
      }),
    }
  );
  assert.equal(reassignRes.status, 200);
  const reassignBody = await reassignRes.json();
  assert.equal(reassignBody.customer.assignedCollectorId, collectorBId);
  assert.ok(reassignBody.customer.assignedCollectorMobile);
  assert.equal(reassignBody.collectorHistory.length, 2);
  assert.equal(reassignBody.collectorHistory[0].reason, 'Balanced workload');
  assert.deepEqual(reassignBody.financialSummary, {
    loansAvailable: true,
    collectionsAvailable: true,
    collateralsAvailable: true,
    totalLoans: 0,
    totalBorrowed: 0,
    totalRepaid: 0,
    pendingAmount: 0,
    overdueAmount: 0,
    outstandingPenalty: 0,
  });
  assert.deepEqual(reassignBody.loanHistory, []);
  assert.deepEqual(reassignBody.repaymentHistory, []);
  assert.deepEqual(reassignBody.collaterals, []);

  // Collector A now blocked from previously assigned customer
  const colARevoked = await fetch(`${baseUrl}/customers/${adminCustomerId}`, {
    headers: { Authorization: `Bearer ${collectorAToken}` },
  });
  assert.equal(colARevoked.status, 403);

  // Customer own-data restrictions: can view /me and own ID, blocked from list and other customers
  const custAuth = await loginAs('pub_borrower');
  const custMe = await fetch(`${baseUrl}/customers/me`, {
    headers: { Authorization: `Bearer ${custAuth.token}` },
  });
  assert.equal(custMe.status, 200);
  assert.equal((await custMe.json()).customer.id, publicCustomerId);

  const custOther = await fetch(`${baseUrl}/customers/${adminCustomerId}`, {
    headers: { Authorization: `Bearer ${custAuth.token}` },
  });
  assert.equal(custOther.status, 403);

  const custListDenied = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${custAuth.token}` },
  });
  assert.equal(custListDenied.status, 403);

  // Manager permissions are governed live by role_permissions
  const mgrListAllowed = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrListAllowed.status, 200);

  // Revoke Manager customers.* -> immediately 403
  await fetch(`${baseUrl}/master-data/roles/Manager/permissions`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ grantedKeys: ['dashboard.view'] }),
  });

  const mgrListDenied = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrListDenied.status, 403);

  await fetch(`${baseUrl}/master-data/roles/Manager/permissions/restore`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
});

test('6. Assignment via Add/Edit Customer, removal (unassign), monitoring counts, and query manipulation guard', async () => {
  // Inactive collector rejected on Create Customer
  const inactiveCreateRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Rejected Assign Create',
      mobileNumber: '9876500077',
      assignedCollectorId: inactiveCollectorId,
      kycDocuments: [
        {
          documentTypeId: panDocTypeId,
          documentNumber: 'ABCDE1234Z',
          fileName: 'pan.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(inactiveCreateRes.status, 400);

  // Admin creates customer directly assigned to Collector A
  const assignedCreateRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Direct Assigned Customer',
      mobileNumber: '9876500078',
      assignedCollectorId: collectorAId,
      kycDocuments: [
        {
          documentTypeId: panDocTypeId,
          documentNumber: 'ABCDE5678Z',
          fileName: 'pan2.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(assignedCreateRes.status, 201);
  const createdBody = await assignedCreateRes.json();
  const newCustomerId = createdBody.customer.id;
  assert.equal(createdBody.customer.assignedCollectorId, collectorAId);
  assert.ok(createdBody.customer.assignedAt);

  // Admin monitoring counts reflect exact per-collector & unassigned totals
  const adminList = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(adminList.status, 200);
  const adminBody = await adminList.json();
  assert.ok(adminBody.summary.unassignedCustomers >= 1);
  const colAMonitor = adminBody.collectors.find((c) => c.id === collectorAId);
  const colBMonitor = adminBody.collectors.find((c) => c.id === collectorBId);
  assert.equal(colAMonitor.assignedCustomerCount, 1);
  assert.equal(colBMonitor.assignedCustomerCount, 1);

  // Admin filter by assignmentStatus=unassigned
  const unassignedListRes = await fetch(
    `${baseUrl}/customers?assignmentStatus=unassigned`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(unassignedListRes.status, 200);
  const unassignedList = await unassignedListRes.json();
  assert.equal(
    unassignedList.items.every((c) => !c.assignedCollectorId),
    true
  );

  // Collector A manipulating query params cannot escape own collector scope
  const manipulatedRes = await fetch(
    `${baseUrl}/customers?assignedCollectorId=${collectorBId}&assignmentStatus=unassigned`,
    { headers: { Authorization: `Bearer ${collectorAToken}` } }
  );
  assert.equal(manipulatedRes.status, 200);
  const manipulatedBody = await manipulatedRes.json();
  assert.equal(manipulatedBody.items.length, 1);
  assert.equal(manipulatedBody.items[0].id, newCustomerId);

  // Admin reassigns customer via Edit Customer form API (PUT /api/customers/:id) to Collector B
  const editReassignRes = await fetch(`${baseUrl}/customers/${newCustomerId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Direct Assigned Customer',
      mobileNumber: '9876500078',
      assignedCollectorId: collectorBId,
    }),
  });
  assert.equal(editReassignRes.status, 200);
  assert.equal((await editReassignRes.json()).customer.assignedCollectorId, collectorBId);

  // Collector A now sees 0 customers; Collector B sees 2
  const colAAfter = await (
    await fetch(`${baseUrl}/customers`, {
      headers: { Authorization: `Bearer ${collectorAToken}` },
    })
  ).json();
  assert.equal(colAAfter.items.length, 0);

  const colBAfter = await (
    await fetch(`${baseUrl}/customers`, {
      headers: { Authorization: `Bearer ${collectorBToken}` },
    })
  ).json();
  assert.equal(colBAfter.items.length, 2);

  // Admin removes collector assignment via PUT /api/customers/:id/collector with collectorId: null
  const unassignRes = await fetch(
    `${baseUrl}/customers/${newCustomerId}/collector`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ collectorId: null, reason: 'Route closed' }),
    }
  );
  assert.equal(unassignRes.status, 200);
  const unassignBody = await unassignRes.json();
  assert.equal(unassignBody.customer.assignedCollectorId, null);
  assert.equal(unassignBody.customer.assignedAt, null);
  assert.ok(
    unassignBody.auditLogs.some((l) => l.eventType === 'COLLECTOR_UNASSIGNED')
  );
});

test('7. Public company registration enforces validation, duplicate checks, password hashing, and forced Admin role', async () => {
  // Invalid mobile rejected (400)
  const badMobileRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Bad Mobile Co',
      fullName: 'Bad Mobile User',
      username: 'bad_mobile_user',
      mobile: '12345',
      password: 'Customer@123',
      confirmPassword: 'Customer@123',
    }),
  });
  assert.equal(badMobileRes.status, 400);

  // Weak password rejected (400)
  const weakPassRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Weak Pass Co',
      fullName: 'Weak Pass Test',
      username: 'weak_test_1',
      mobile: '9876500113',
      password: 'weak',
      confirmPassword: 'weak',
    }),
  });
  assert.equal(weakPassRes.status, 400);

  // Direct company registration succeeds (201) and forces role = 'Admin' regardless of client payload
  const directRegRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Direct Reg Finance',
      fullName: 'Direct Registration Admin',
      username: 'direct_reg_user',
      mobile: '9876500114',
      password: 'Customer@123',
      confirmPassword: 'Customer@123',
      role: 'Customer',
    }),
  });
  assert.equal(directRegRes.status, 201);
  const directRegBody = await directRegRes.json();
  assert.equal(directRegBody.company.companyName, 'Direct Reg Finance');
  assert.equal(directRegBody.user.fullName, 'Direct Registration Admin');
  assert.equal(directRegBody.user.status, 'Active');
  assert.equal(directRegBody.user.role, 'Admin');

  // Duplicate username rejected (409)
  const dupUserRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      companyName: 'Duplicate Username Co',
      fullName: 'Duplicate Username Test',
      username: 'direct_reg_user',
      mobile: '9876500115',
      password: 'Customer@123',
      confirmPassword: 'Customer@123',
    }),
  });
  assert.equal(dupUserRes.status, 409);

  // Registered owner can sign in and has Admin role in their own company workspace
  const loginTestUser = await loginAs('direct_reg_user', 'Customer@123');
  assert.equal(loginTestUser.user.role, 'Admin');
  assert.equal(loginTestUser.user.username, 'direct_reg_user');
  assert.equal(loginTestUser.user.companyId, directRegBody.company.id);
});

let stagedKycCustomerId;
let stagedAadhaarDocId;
let stagedPanDocId;

test('8. Existing Not Submitted customer supports staged KYC upload, preview, mandatory validation, and explicit submit for verification', async () => {
  // Ensure both Aadhaar Card and PAN Card are mandatory for incomplete-submit testing
  await dbConn.query(
    'UPDATE master_document_types SET is_mandatory = 1 WHERE id IN (?, ?)',
    [docTypeId, panDocTypeId]
  );

  const staged = await insertStagedCustomer({
    companyId: primaryCompanyId,
    fullName: 'Edit KYC Customer',
    username: 'edit_kyc_cust',
    mobile: '9876509901',
    password: 'Customer@123',
  });
  stagedKycCustomerId = staged.id;
  uploadedCustomerIds.push(stagedKycCustomerId);
  assert.equal(staged.kycStatus, 'Not Submitted');

  // Upload 1st mandatory doc (Aadhaar) with submitForVerification: false -> remains Not Submitted
  const aadhaarUpRes = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        documentTypeId: docTypeId,
        documentNumber: '1234 5678 9012',
        fileName: 'aadhaar-front.png',
        mimeType: 'image/png',
        fileDataBase64: SAMPLE_PNG_BASE64,
        aadhaarConsentAccepted: true,
        submitForVerification: false,
      }),
    }
  );
  assert.equal(aadhaarUpRes.status, 201);
  const aadhaarUpBody = await aadhaarUpRes.json();
  assert.equal(aadhaarUpBody.customer.kycStatus, 'Not Submitted');
  assert.equal(aadhaarUpBody.kycDocuments.length, 1);
  stagedAadhaarDocId = aadhaarUpBody.kycDocuments[0].id;
  assert.equal(
    aadhaarUpBody.kycDocuments[0].verificationStatus,
    'Pending Verification'
  );

  // Duplicate upload of same document type must fail with 409
  const dupTypeRes = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        documentTypeId: docTypeId,
        documentNumber: '1234 5678 9012',
        fileName: 'aadhaar-dup.png',
        mimeType: 'image/png',
        fileDataBase64: SAMPLE_PNG_BASE64,
        aadhaarConsentAccepted: true,
        submitForVerification: false,
      }),
    }
  );
  assert.equal(dupTypeRes.status, 409);

  // Submitting before uploading PAN Card (mandatory) must fail with 400
  const incompleteSubmit = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/submit`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(incompleteSubmit.status, 400);
  const incompleteBody = await incompleteSubmit.json();
  assert.match(incompleteBody.message, /PAN Card/i);

  // Authenticated private file preview works
  const previewRes = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/${stagedAadhaarDocId}/file?side=front`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(previewRes.status, 200);
  assert.match(previewRes.headers.get('content-type') || '', /image\/png/i);

  // Upload 2nd mandatory doc (PAN Card)
  const panUpRes = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        documentTypeId: panDocTypeId,
        documentNumber: 'ABCDE1234F',
        fileName: 'pan-front.png',
        mimeType: 'image/png',
        fileDataBase64: SAMPLE_PNG_BASE64,
        submitForVerification: false,
      }),
    }
  );
  assert.equal(panUpRes.status, 201);
  const panUpBody = await panUpRes.json();
  const panDoc = panUpBody.kycDocuments.find(
    (d) => d.documentTypeId === panDocTypeId
  );
  assert.ok(panDoc);
  stagedPanDocId = panDoc.id;
  assert.equal(panUpBody.customer.kycStatus, 'Not Submitted');

  // Explicit Submit for KYC Verification transitions customer cleanly to Pending Verification
  const submitRes = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/submit`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(submitRes.status, 200);
  const submitBody = await submitRes.json();
  assert.equal(submitBody.customer.kycStatus, 'Pending Verification');
  assert.ok(
    submitBody.auditLogs.some(
      (l) => l.eventType === 'KYC_SUBMITTED_FOR_VERIFICATION'
    )
  );
});

test('9. Rejected KYC document blocks re-submission until replaced, and Replace Document preserves createdAt and resets status', async () => {
  // Admin rejects PAN Card
  const rejectRes = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/${stagedPanDocId}/reject`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ rejectionReason: 'Blurry PAN scan' }),
    }
  );
  assert.equal(rejectRes.status, 200);
  const rejectBody = await rejectRes.json();
  const beforeReplaceDoc = rejectBody.kycDocuments.find(
    (d) => d.id === stagedPanDocId
  );
  assert.equal(beforeReplaceDoc.verificationStatus, 'Rejected');
  assert.equal(beforeReplaceDoc.rejectionReason, 'Blurry PAN scan');

  // Cannot submit while Rejected document has not been replaced
  const blockedSubmit = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/submit`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(blockedSubmit.status, 400);

  // Replace PAN document
  const replaceRes = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/${stagedPanDocId}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        documentNumber: 'ABCDE1234F',
        fileName: 'pan-clear.png',
        mimeType: 'image/png',
        fileDataBase64: SAMPLE_PNG_BASE64,
        submitForVerification: true,
      }),
    }
  );
  assert.equal(replaceRes.status, 200);
  const replaceBody = await replaceRes.json();
  const afterReplaceDoc = replaceBody.kycDocuments.find(
    (d) => d.id === stagedPanDocId
  );
  assert.equal(afterReplaceDoc.verificationStatus, 'Pending Verification');
  assert.equal(afterReplaceDoc.fileName, 'pan-clear.png');
  assert.equal(afterReplaceDoc.rejectionReason, '');
  assert.equal(
    new Date(afterReplaceDoc.createdAt).getTime(),
    new Date(beforeReplaceDoc.createdAt).getTime()
  );
  assert.equal(replaceBody.customer.kycStatus, 'Pending Verification');
  assert.ok(
    replaceBody.auditLogs.some((l) => l.eventType === 'KYC_DOCUMENT_REPLACED')
  );
});

test('10. Authorized Manager can upload, replace, preview, and submit KYC documents, while KYC verification remains Admin-only', async () => {
  // Ensure Manager has customers.view / create / edit permission in role_permissions
  await dbConn.query(
    `INSERT INTO role_permissions (role_name, permission_id, is_granted, is_default)
     SELECT 'Manager', p.id, 1, 1
     FROM permissions p
     WHERE p.permission_key IN ('customers.view', 'customers.create', 'customers.edit')
     ON DUPLICATE KEY UPDATE is_granted = 1`
  );

  // Manager registers/gets profile and verifies actorPermissions flags
  const profileRes = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}`,
    { headers: { Authorization: `Bearer ${managerToken}` } }
  );
  assert.equal(profileRes.status, 200);
  const profileBody = await profileRes.json();
  assert.equal(profileBody.actorPermissions.canUploadKyc, true);
  assert.equal(profileBody.actorPermissions.canVerifyKyc, false);

  // Manager CAN preview KYC document
  const mgrPreview = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/${stagedAadhaarDocId}/file?side=front`,
    { headers: { Authorization: `Bearer ${managerToken}` } }
  );
  assert.equal(mgrPreview.status, 200);

  // Manager CAN replace non-verified KYC document
  const mgrReplace = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/${stagedPanDocId}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({
        fileName: 'pan-mgr-updated.png',
        mimeType: 'image/png',
        fileDataBase64: SAMPLE_PNG_BASE64,
        submitForVerification: true,
      }),
    }
  );
  assert.equal(mgrReplace.status, 200);
  assert.equal(
    (await mgrReplace.json()).kycDocuments.find((d) => d.id === stagedPanDocId)
      .fileName,
    'pan-mgr-updated.png'
  );

  // Manager CAN upload missing KYC document for another Not Submitted customer
  const mgrStaged = await insertStagedCustomer({
    companyId: primaryCompanyId,
    fullName: 'Manager KYC Customer',
    username: 'mgr_kyc_cust',
    mobile: '9876509902',
    password: 'Customer@123',
  });
  const mgrCustId = mgrStaged.id;
  uploadedCustomerIds.push(mgrCustId);

  const mgrUploadAadhaar = await fetch(`${baseUrl}/customers/${mgrCustId}/kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      documentTypeId: docTypeId,
      documentNumber: '1234 5678 9012',
      fileName: 'mgr-aadhaar.png',
      mimeType: 'image/png',
      fileDataBase64: SAMPLE_PNG_BASE64,
      aadhaarConsentAccepted: true,
      submitForVerification: false,
    }),
  });
  assert.equal(mgrUploadAadhaar.status, 201);
  assert.equal((await mgrUploadAadhaar.json()).customer.kycStatus, 'Not Submitted');

  const mgrUploadPan = await fetch(`${baseUrl}/customers/${mgrCustId}/kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      documentTypeId: panDocTypeId,
      documentNumber: 'ABCDE1234F',
      fileName: 'mgr-pan.png',
      mimeType: 'image/png',
      fileDataBase64: SAMPLE_PNG_BASE64,
      submitForVerification: false,
    }),
  });
  assert.equal(mgrUploadPan.status, 201);

  const mgrSubmit = await fetch(`${baseUrl}/customers/${mgrCustId}/kyc/submit`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${managerToken}` },
  });
  assert.equal(mgrSubmit.status, 200);
  assert.equal((await mgrSubmit.json()).customer.kycStatus, 'Pending Verification');

  // Manager MUST NOT be able to approve, verify, or reject KYC documents (403 Forbidden)
  for (const endpoint of [
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/${stagedPanDocId}/approve`,
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/${stagedPanDocId}/reject`,
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/${stagedPanDocId}/verify`,
  ]) {
    const denied = await fetch(endpoint, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${managerToken}`,
      },
      body: JSON.stringify({ status: 'Verified', remarks: 'Bypass attempt' }),
    });
    assert.equal(denied.status, 403, `Expected 403 on ${endpoint}`);
  }

  // Manager WITHOUT customers.create / customers.edit must be rejected (403)
  await dbConn.query(
    `UPDATE company_role_permissions crp
     JOIN permissions p ON p.id = crp.permission_id
     SET crp.is_granted = 0
     WHERE crp.company_id = ?
       AND crp.role_name = 'Manager'
       AND p.permission_key IN ('customers.create', 'customers.edit')`,
    [primaryCompanyId]
  );
  const noPermSubmit = await fetch(
    `${baseUrl}/customers/${mgrCustId}/kyc/submit`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
    }
  );
  assert.equal(noPermSubmit.status, 403);

  // Restore Manager create/edit permissions
  await dbConn.query(
    `UPDATE company_role_permissions crp
     JOIN permissions p ON p.id = crp.permission_id
     SET crp.is_granted = 1
     WHERE crp.company_id = ?
       AND crp.role_name = 'Manager'
       AND p.permission_key IN ('customers.create', 'customers.edit')`,
    [primaryCompanyId]
  );
});

test('11. Verified KYC locks upload/replace/submit mutations and Customer/Collector unauthorized KYC mutations are rejected', async () => {
  // Admin approves both Aadhaar and PAN for stagedKycCustomerId -> Customer KYC Verified
  for (const docId of [stagedAadhaarDocId, stagedPanDocId]) {
    const appRes = await fetch(
      `${baseUrl}/customers/${stagedKycCustomerId}/kyc/${docId}/approve`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ remarks: 'Verified' }),
      }
    );
    assert.equal(appRes.status, 200);
  }

  const verifiedProfile = await (
    await fetch(`${baseUrl}/customers/${stagedKycCustomerId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(verifiedProfile.customer.kycStatus, 'Verified');

  // Cannot replace a Verified document or submit a Verified customer
  const replaceLocked = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/${stagedPanDocId}`,
    {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        fileName: 'overwrite.png',
        mimeType: 'image/png',
        fileDataBase64: SAMPLE_PNG_BASE64,
      }),
    }
  );
  assert.equal(replaceLocked.status, 400);

  const submitLocked = await fetch(
    `${baseUrl}/customers/${stagedKycCustomerId}/kyc/submit`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(submitLocked.status, 400);

  // Customer token and Collector token cannot upload/replace/submit KYC via staff endpoints
  const custAuth = await loginAs('pub_borrower');
  for (const actorToken of [custAuth.token, collectorAToken]) {
    const deniedUpload = await fetch(
      `${baseUrl}/customers/${publicCustomerId}/kyc`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${actorToken}`,
        },
        body: JSON.stringify({
          documentTypeId: panDocTypeId,
          documentNumber: 'ABCDE1234F',
          fileName: 'unauth.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        }),
      }
    );
    assert.equal(deniedUpload.status, 403);
  }
});

test('12. Shared Admin & Manager customer credential provisioning, pending retrieval, password-change cleanup, and role enforcement', async () => {
  // Admin creates a customer -> linked Customer account uses mobile as username + returns temporary password
  const createRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Priya Credential Borrower',
      mobileNumber: '9876507701',
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '234567890123',
          fileName: 'priya-aadhaar.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
        {
          documentTypeId: panDocTypeId,
          documentNumber: 'ABCDE7701F',
          fileName: 'priya-pan.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(createRes.status, 201);
  const createBody = await createRes.json();
  const createdCust = createBody.customer;
  uploadedCustomerIds.push(createdCust.id);

  assert.equal(createdCust.username, '9876507701');
  assert.equal(createdCust.mobileNumber, '9876507701');
  assert.equal(createdCust.hasLoginCredentials, true);
  assert.equal(createdCust.forcePasswordChange, false);
  assert.equal(createdCust.hasPendingTemporaryPassword, true);
  assert.equal(createdCust.credentialStatus, 'CONFIGURED');
  assert.equal(createdCust.passwordHash, undefined);

  assert.ok(createBody.loginCredentials);
  assert.equal(createBody.loginCredentials.username, '9876507701');
  assert.equal(createBody.loginCredentials.forcePasswordChange, false);
  const initialTempPwd = createBody.loginCredentials.temporaryPassword;
  assert.ok(initialTempPwd && initialTempPwd.length >= 12);

  // Subsequent list & detail GET endpoints never expose plaintext password or hash
  const getDetailRes = await fetch(`${baseUrl}/customers/${createdCust.id}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(getDetailRes.status, 200);
  const getDetailBody = await getDetailRes.json();
  assert.equal(getDetailBody.customer.passwordHash, undefined);
  assert.equal(getDetailBody.customer.temporaryPassword, undefined);
  assert.equal(getDetailBody.customer.hasPendingTemporaryPassword, true);
  assert.equal(getDetailBody.loginCredentials, undefined);
  assert.equal(getDetailBody.actorPermissions.canManageCredentials, true);
  assert.equal(getDetailBody.actorPermissions.canViewCredentials, true);

  const listRes = await fetch(`${baseUrl}/customers?search=9876507701`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  assert.equal(listBody.items[0].passwordHash, undefined);
  assert.equal(listBody.items[0].temporaryPassword, undefined);
  assert.equal(listBody.items[0].hasPendingTemporaryPassword, true);

  // Manager retrieves the EXACT SAME pending temporary password without creating duplicates
  const mgrPendingRes = await fetch(
    `${baseUrl}/customers/${createdCust.id}/login-credentials`,
    {
      headers: { Authorization: `Bearer ${managerToken}` },
    }
  );
  assert.equal(mgrPendingRes.status, 200);
  const mgrPendingBody = await mgrPendingRes.json();
  assert.equal(mgrPendingBody.hasPendingPassword, true);
  assert.equal(mgrPendingBody.loginCredentials.username, '9876507701');
  assert.equal(
    mgrPendingBody.loginCredentials.temporaryPassword,
    initialTempPwd
  );

  // Repeated GET does not rotate or regenerate the password
  const adminPendingAgain = await (
    await fetch(`${baseUrl}/customers/${createdCust.id}/login-credentials`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(
    adminPendingAgain.loginCredentials.temporaryPassword,
    initialTempPwd
  );

  // Manager with customers.create creates a customer -> receives shared temporary password, Admin sees exact same one
  const mgrCreateRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      fullName: 'Manager Created Customer',
      mobileNumber: '9876507702',
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '345678901234',
          fileName: 'mgr-cust.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
        {
          documentTypeId: panDocTypeId,
          documentNumber: 'ABCDE7702F',
          fileName: 'mgr-pan.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(mgrCreateRes.status, 201);
  const mgrCreateBody = await mgrCreateRes.json();
  uploadedCustomerIds.push(mgrCreateBody.customer.id);
  assert.ok(mgrCreateBody.loginCredentials);
  assert.equal(mgrCreateBody.loginCredentials.username, '9876507702');
  assert.equal(mgrCreateBody.customer.username, '9876507702');
  assert.equal(mgrCreateBody.customer.hasPendingTemporaryPassword, true);

  const adminSeesMgrPwd = await (
    await fetch(
      `${baseUrl}/customers/${mgrCreateBody.customer.id}/login-credentials`,
      {
        headers: { Authorization: `Bearer ${adminToken}` },
      }
    )
  ).json();
  assert.equal(adminSeesMgrPwd.hasPendingPassword, true);
  assert.equal(
    adminSeesMgrPwd.loginCredentials.temporaryPassword,
    mgrCreateBody.loginCredentials.temporaryPassword
  );

  // Failed Customer login attempt must NEVER delete pending temporary credentials
  const failedLoginRes = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9876507701',
      password: 'WrongPassword@999',
    }),
  });
  assert.equal(failedLoginRes.status, 401);

  const pendingAfterFailRes = await fetch(
    `${baseUrl}/customers/${createdCust.id}/login-credentials`,
    {
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(pendingAfterFailRes.status, 200);
  const pendingAfterFailBody = await pendingAfterFailRes.json();
  assert.equal(pendingAfterFailBody.hasPendingPassword, true);
  assert.equal(
    pendingAfterFailBody.loginCredentials.temporaryPassword,
    initialTempPwd
  );

  // Customer logs in using mobile number + temporary password -> forcePasswordChange = false & clears pending row immediately
  const firstLoginRes = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9876507701',
      password: initialTempPwd,
    }),
  });
  assert.equal(firstLoginRes.status, 200);
  const firstLoginBody = await firstLoginRes.json();
  assert.equal(firstLoginBody.user.role, 'Customer');
  assert.equal(firstLoginBody.user.username, '9876507701');
  assert.equal(firstLoginBody.user.forcePasswordChange, false);
  const firstCookie = (firstLoginRes.headers.get('set-cookie') || '').split(';')[0];

  // First successful Customer login deletes the encrypted pending credential immediately
  const [pendingRowsAfterFirstLogin] = await dbConn.query(
    'SELECT id FROM customer_pending_credentials WHERE customer_id = ?',
    [createdCust.id]
  );
  assert.equal(pendingRowsAfterFirstLogin.length, 0);

  for (const reviewerToken of [adminToken, managerToken]) {
    const afterLoginPendingRes = await fetch(
      `${baseUrl}/customers/${createdCust.id}/login-credentials`,
      {
        headers: { Authorization: `Bearer ${reviewerToken}` },
      }
    );
    assert.equal(afterLoginPendingRes.status, 200);
    const afterLoginPendingBody = await afterLoginPendingRes.json();
    assert.equal(afterLoginPendingBody.hasPendingPassword, false);
    assert.equal(afterLoginPendingBody.loginCredentials, undefined);
    assert.equal(afterLoginPendingBody.customer.hasPendingTemporaryPassword, false);
  }

  // Subsequent login with the SAME password succeeds (actual user password_hash was preserved)
  const repeatLoginRes = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9876507701',
      password: initialTempPwd,
    }),
  });
  assert.equal(repeatLoginRes.status, 200);

  // Customer Portal APIs work immediately (Dashboard bundle, My Loans, EMI Schedule, Payment History, Support, Notifications, Profile)
  for (const portalEndpoint of [
    '/customers/me',
    '/loans',
    '/collections',
    '/collections/payments',
    '/support',
    '/notifications',
  ]) {
    const portalRes = await fetch(`${baseUrl}${portalEndpoint}`, {
      headers: { Authorization: `Bearer ${firstLoginBody.accessToken}` },
    });
    assert.equal(
      portalRes.status,
      200,
      `Expected 200 on ${portalEndpoint} after temporary password login, got ${portalRes.status}`
    );
  }

  // Reload simulation (/auth/refresh + /customers/me) stays unblocked cleanly
  const reloadRefreshRes = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: firstCookie },
  });
  assert.equal(reloadRefreshRes.status, 200);
  const reloadRefreshBody = await reloadRefreshRes.json();
  assert.equal(reloadRefreshBody.user.forcePasswordChange, false);
  const reloadMeRes = await fetch(`${baseUrl}/customers/me`, {
    headers: { Authorization: `Bearer ${reloadRefreshBody.accessToken}` },
  });
  assert.equal(reloadMeRes.status, 200);

  // Customer optionally changes password -> deletes pending temporary password for BOTH Admin & Manager
  const changeRes = await fetch(`${baseUrl}/auth/change-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${reloadRefreshBody.accessToken}`,
    },
    body: JSON.stringify({
      currentPassword: initialTempPwd,
      newPassword: 'PriyaSecure@2026',
      confirmNewPassword: 'PriyaSecure@2026',
    }),
  });
  assert.equal(changeRes.status, 200);
  const changeBody = await changeRes.json();
  assert.equal(changeBody.user.forcePasswordChange, false);

  const [pendingRowsAfterChange] = await dbConn.query(
    'SELECT id FROM customer_pending_credentials WHERE customer_id = ?',
    [createdCust.id]
  );
  assert.equal(pendingRowsAfterChange.length, 0);

  for (const reviewerToken of [adminToken, managerToken]) {
    const afterPendingRes = await fetch(
      `${baseUrl}/customers/${createdCust.id}/login-credentials`,
      {
        headers: { Authorization: `Bearer ${reviewerToken}` },
      }
    );
    assert.equal(afterPendingRes.status, 200);
    const afterPendingBody = await afterPendingRes.json();
    assert.equal(afterPendingBody.hasPendingPassword, false);
    assert.equal(afterPendingBody.loginCredentials, undefined);
    assert.equal(afterPendingBody.customer.hasPendingTemporaryPassword, false);
  }

  // Customer can now access own profile API normally
  const meOkRes = await fetch(`${baseUrl}/customers/me`, {
    headers: { Authorization: `Bearer ${changeBody.accessToken}` },
  });
  assert.equal(meOkRes.status, 200);
  const meOkBody = await meOkRes.json();
  assert.equal(meOkBody.customer.id, createdCust.id);
  assert.equal(meOkBody.customer.forcePasswordChange, false);
  assert.equal(meOkBody.customer.passwordHash, undefined);

  // Collector & Customer cannot view, generate, or reset customer credentials (403)
  for (const deniedToken of [collectorAToken, changeBody.accessToken]) {
    const viewDenied = await fetch(
      `${baseUrl}/customers/${createdCust.id}/login-credentials`,
      {
        headers: { Authorization: `Bearer ${deniedToken}` },
      }
    );
    assert.equal(viewDenied.status, 403);

    const genDenied = await fetch(
      `${baseUrl}/customers/${createdCust.id}/login-credentials`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${deniedToken}` },
      }
    );
    assert.equal(genDenied.status, 403);

    const resetDenied = await fetch(
      `${baseUrl}/customers/${createdCust.id}/reset-password`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${deniedToken}` },
      }
    );
    assert.equal(resetDenied.status, 403);
  }
});

test('13. Existing customers without passwords, atomic concurrent generation sharing across Admin & Manager, reset invalidation, and mobile-username sync', async () => {
  // Create a legacy customer row whose linked user has empty password_hash ('') & legacy cust_ username
  const [[compRow]] = await dbConn.query('SELECT id FROM companies LIMIT 1');
  const [userInsert] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status, force_password_change, token_version)
     VALUES (?, 'Legacy Customer User', 'cust_9876508801', '9876508801', '', 'Customer', 'Active', 0, 0)`,
    [compRow.id]
  );
  const [custInsert] = await dbConn.query(
    `INSERT INTO customers (company_id, user_id, customer_code, kyc_status)
     VALUES (?, ?, 'CUST-88801', 'Not Submitted')`,
    [compRow.id, userInsert.insertId]
  );
  const legacyCustId = custInsert.insertId;

  // Profile reports NOT_CONFIGURED
  const beforeProfile = await (
    await fetch(`${baseUrl}/customers/${legacyCustId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(beforeProfile.customer.hasLoginCredentials, false);
  assert.equal(beforeProfile.customer.credentialStatus, 'NOT_CONFIGURED');

  // Concurrent credential generation by Admin + Manager -> atomic lock generates ONLY ONE shared temporary password
  const [r1, r2] = await Promise.all([
    fetch(`${baseUrl}/customers/${legacyCustId}/login-credentials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    }),
    fetch(`${baseUrl}/customers/${legacyCustId}/login-credentials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
    }),
  ]);
  assert.equal(r1.status, 200);
  assert.equal(r2.status, 200);
  const [b1, b2] = await Promise.all([r1.json(), r2.json()]);
  const createdArr = [b1, b2].filter((b) => b.generated);
  const skippedArr = [b1, b2].filter((b) => !b.generated);
  assert.equal(createdArr.length, 1);
  assert.equal(skippedArr.length, 1);

  const generatedPwd = createdArr[0].loginCredentials.temporaryPassword;
  assert.equal(createdArr[0].loginCredentials.username, '9876508801');
  assert.equal(
    skippedArr[0].loginCredentials?.temporaryPassword,
    generatedPwd
  );
  assert.equal(createdArr[0].customer.username, '9876508801');
  assert.equal(createdArr[0].customer.hasLoginCredentials, true);
  assert.equal(createdArr[0].customer.forcePasswordChange, false);
  assert.equal(createdArr[0].customer.hasPendingTemporaryPassword, true);

  const [pendingCountRows] = await dbConn.query(
    'SELECT COUNT(*) AS cnt FROM customer_pending_credentials WHERE customer_id = ?',
    [legacyCustId]
  );
  assert.equal(pendingCountRows[0].cnt, 1);

  // Subsequent generate call does NOT create another password and shares the pending one
  const secondGenRes = await fetch(
    `${baseUrl}/customers/${legacyCustId}/login-credentials`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
    }
  );
  assert.equal(secondGenRes.status, 200);
  const secondGenBody = await secondGenRes.json();
  assert.equal(secondGenBody.generated, false);
  assert.equal(secondGenBody.loginCredentials?.temporaryPassword, generatedPwd);

  // Legacy customer logs in, changes password, and establishes active session
  const legLoginRes = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9876508801',
      password: generatedPwd,
    }),
  });
  assert.equal(legLoginRes.status, 200);
  const legLoginBody = await legLoginRes.json();
  const legChangeRes = await fetch(`${baseUrl}/auth/change-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${legLoginBody.accessToken}`,
    },
    body: JSON.stringify({
      currentPassword: generatedPwd,
      newPassword: 'LegacyCust@2026',
      confirmNewPassword: 'LegacyCust@2026',
    }),
  });
  assert.equal(legChangeRes.status, 200);
  const legChangeBody = await legChangeRes.json();
  const legAccessToken = legChangeBody.accessToken;
  const legRefreshCookie = (legChangeRes.headers.get('set-cookie') || '').split(';')[0];

  // Once password is permanent, generate does NOT rotate or expose the permanent password
  const afterPermanentGen = await (
    await fetch(`${baseUrl}/customers/${legacyCustId}/login-credentials`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(afterPermanentGen.generated, false);
  assert.equal(afterPermanentGen.loginCredentials, undefined);

  // Manager resets customer password -> old sessions invalidated (401), Admin sees exact same reset temp password
  const resetRes = await fetch(
    `${baseUrl}/customers/${legacyCustId}/reset-password`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
    }
  );
  assert.equal(resetRes.status, 200);
  const resetBody = await resetRes.json();
  assert.equal(resetBody.generated, true);
  assert.ok(resetBody.loginCredentials.temporaryPassword);
  assert.notEqual(resetBody.loginCredentials.temporaryPassword, generatedPwd);
  assert.equal(resetBody.customer.forcePasswordChange, false);
  assert.equal(resetBody.customer.hasPendingTemporaryPassword, true);

  const adminAfterMgrReset = await (
    await fetch(`${baseUrl}/customers/${legacyCustId}/login-credentials`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(adminAfterMgrReset.hasPendingPassword, true);
  assert.equal(
    adminAfterMgrReset.loginCredentials.temporaryPassword,
    resetBody.loginCredentials.temporaryPassword
  );

  const staleAccessRes = await fetch(`${baseUrl}/customers/me`, {
    headers: { Authorization: `Bearer ${legAccessToken}` },
  });
  assert.equal(staleAccessRes.status, 401);

  const staleRefreshRes = await fetch(`${baseUrl}/auth/refresh`, {
    method: 'POST',
    headers: { Cookie: legRefreshCookie },
  });
  assert.equal(staleRefreshRes.status, 401);

  // Mobile number change synchronizes login username atomically & rejects duplicate mobile
  const dupMobileUpdate = await fetch(`${baseUrl}/customers/${legacyCustId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Legacy Customer User',
      mobileNumber: '9876507701',
    }),
  });
  assert.equal(dupMobileUpdate.status, 409);

  const syncMobileUpdate = await fetch(`${baseUrl}/customers/${legacyCustId}`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Legacy Customer Updated',
      mobileNumber: '9876508899',
    }),
  });
  assert.equal(syncMobileUpdate.status, 200);
  const syncedBody = await syncMobileUpdate.json();
  assert.equal(syncedBody.customer.mobileNumber, '9876508899');
  assert.equal(syncedBody.customer.username, '9876508899');

  // Verify customer can log in using new synced mobile number & reset temp password
  const newMobileLogin = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9876508899',
      password: resetBody.loginCredentials.temporaryPassword,
    }),
  });
  assert.equal(newMobileLogin.status, 200);
  const newMobileLoginBody = await newMobileLogin.json();
  assert.equal(newMobileLoginBody.user.forcePasswordChange, false);
  const newMobileMeRes = await fetch(`${baseUrl}/customers/me`, {
    headers: { Authorization: `Bearer ${newMobileLoginBody.accessToken}` },
  });
  assert.equal(newMobileMeRes.status, 200);

  // Verify audit logs never contain temporary passwords
  const [auditRows] = await dbConn.query(
    `SELECT event_type, summary, details_json FROM customer_audit_logs
     WHERE customer_id = ? AND event_type IN ('CUSTOMER_CREDENTIALS_GENERATED', 'CUSTOMER_PASSWORD_RESET')`,
    [legacyCustId]
  );
  assert.equal(auditRows.length, 2);
  for (const row of auditRows) {
    const combined = `${row.summary} ${row.details_json}`;
    assert.equal(combined.includes(generatedPwd), false);
    assert.equal(
      combined.includes(resetBody.loginCredentials.temporaryPassword),
      false
    );
  }
});

test('14. Own password change clears pending credentials, Manager staff endpoints stay 403, and Manager permission boundaries hold', async () => {
  const custCreateRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      fullName: 'Settings Password Customer',
      mobileNumber: '9876507799',
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '456789012345',
          fileName: 'settings-cust.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
        {
          documentTypeId: panDocTypeId,
          documentNumber: 'ABCDE7799F',
          fileName: 'settings-pan.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(custCreateRes.status, 201);
  const custCreateBody = await custCreateRes.json();
  uploadedCustomerIds.push(custCreateBody.customer.id);
  const custId = custCreateBody.customer.id;
  const tempPwd = custCreateBody.loginCredentials.temporaryPassword;

  // Complete first-login change so customer has normal access, then reset by Admin and change via settings security API
  const loginFirst = await (
    await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '9876507799', password: tempPwd }),
    })
  ).json();
  const forceChangeRes = await fetch(`${baseUrl}/auth/change-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginFirst.accessToken}`,
    },
    body: JSON.stringify({
      currentPassword: tempPwd,
      newPassword: 'TempChange@2026',
      confirmNewPassword: 'TempChange@2026',
    }),
  });
  assert.equal(forceChangeRes.status, 200);

  // Admin resets again -> sets pending temporary password
  const adminReset = await (
    await fetch(`${baseUrl}/customers/${custId}/reset-password`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  const resetPwd = adminReset.loginCredentials.temporaryPassword;

  const loginAfterReset = await (
    await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: '9876507799', password: resetPwd }),
    })
  ).json();

  // Simulated direct password change via settings endpoint deletes customer_pending_credentials row
  // First clear force_password_change on DB? No, test settings/security/change-password with valid active customer!
  // Let's complete auth/change-password first, then verify zero rows remain; AND also invoke settings/security/change-password directly when force_password_change=0 while a stale pending row is present? Even better: test settingsService behavior directly by resetting, logging in, completing /auth/change-password, then confirming re-resetting + calling /settings/security/change-password after flipping force_password_change = 0 if middleware requires it, OR check middleware! Let's complete /auth/change-password first:
  const finishForce = await fetch(`${baseUrl}/auth/change-password`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginAfterReset.accessToken}`,
    },
    body: JSON.stringify({
      currentPassword: resetPwd,
      newPassword: 'CustomerOwn@2026',
      confirmNewPassword: 'CustomerOwn@2026',
    }),
  });
  assert.equal(finishForce.status, 200);
  const finishForceBody = await finishForce.json();

  // settingsService.changeOwnPassword also deletes any stale customer_pending_credentials row atomically
  const settingsService = require('../src/services/settingsService');
  const [custUserRow] = await dbConn.query(
    'SELECT user_id FROM customers WHERE id = ?',
    [custId]
  );
  await dbConn.query(
    `INSERT INTO customer_pending_credentials (customer_id, user_id, encrypted_password)
     VALUES (?, ?, 'stale-pending-entry')`,
    [custId, custUserRow[0].user_id]
  );

  await settingsService.changeOwnPassword({
    userId: custUserRow[0].user_id,
    currentPassword: 'CustomerOwn@2026',
    newPassword: 'CustomerFinal@2026',
    confirmNewPassword: 'CustomerFinal@2026',
  });

  const [pendingAfterSettingsChange] = await dbConn.query(
    'SELECT id FROM customer_pending_credentials WHERE customer_id = ?',
    [custId]
  );
  assert.equal(pendingAfterSettingsChange.length, 0);

  // Staff credential management remains strictly Admin-only (Manager receives 403)
  const [[staffTarget]] = await dbConn.query(
    "SELECT id FROM users WHERE role = 'Manager' LIMIT 1"
  );
  const mgrStaffGen = await fetch(
    `${baseUrl}/staff/${staffTarget.id}/temporary-password`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
    }
  );
  assert.equal(mgrStaffGen.status, 403);

  const mgrStaffReset = await fetch(
    `${baseUrl}/staff/${staffTarget.id}/reset-password`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${managerToken}` },
    }
  );
  assert.equal(mgrStaffReset.status, 403);

  // Manager lacking customers.edit cannot reset credentials (403)
  const [[editPermRow]] = await dbConn.query(
    "SELECT id FROM permissions WHERE permission_key = 'customers.edit' LIMIT 1"
  );
  await dbConn.query(
    "UPDATE company_role_permissions SET is_granted = 0 WHERE company_id = ? AND role_name = 'Manager' AND permission_id = ?",
    [primaryCompanyId, editPermRow.id]
  );
  try {
    const noEditReset = await fetch(
      `${baseUrl}/customers/${custId}/reset-password`,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${managerToken}` },
      }
    );
    assert.equal(noEditReset.status, 403);

    const noEditDetail = await (
      await fetch(`${baseUrl}/customers/${custId}`, {
        headers: { Authorization: `Bearer ${managerToken}` },
      })
    ).json();
    assert.equal(noEditDetail.actorPermissions.canResetCredentials, false);
    assert.equal(noEditDetail.actorPermissions.canViewCredentials, true);
  } finally {
    await dbConn.query(
      "UPDATE company_role_permissions SET is_granted = 1 WHERE company_id = ? AND role_name = 'Manager' AND permission_id = ?",
      [primaryCompanyId, editPermRow.id]
    );
  }
});

test('15. Loan-level collector assignment grants Collector My Customers & profile access without duplicate rows or cross-collector leakage', async () => {
  const { seedEssentialMasterData } = require('../src/config/schema');
  await seedEssentialMasterData(pool);

  // Create a customer WITHOUT customer-level collector assignment
  const custRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Loan Scoped Customer',
      mobileNumber: '9876509911',
      kycDocuments: [
        {
          documentTypeId: docTypeId,
          documentNumber: '567890123456',
          fileName: 'loan-scoped-aadhaar.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
        {
          documentTypeId: panDocTypeId,
          documentNumber: 'ABCDE9911F',
          fileName: 'loan-scoped-pan.png',
          mimeType: 'image/png',
          fileDataBase64: SAMPLE_PNG_BASE64,
        },
      ],
    }),
  });
  assert.equal(custRes.status, 201);
  const loanScopedCust = (await custRes.json()).customer;
  uploadedCustomerIds.push(loanScopedCust.id);
  assert.equal(loanScopedCust.assignedCollectorId, null);

  // Before loan assignment, neither Collector A nor Collector B can access this customer
  const preAccessA = await fetch(`${baseUrl}/customers/${loanScopedCust.id}`, {
    headers: { Authorization: `Bearer ${collectorAToken}` },
  });
  assert.equal(preAccessA.status, 403);

  // Create 2 loans for that customer assigned ONLY via loans.assigned_collector_id = collectorAId
  let [[loanTypeRow]] = await dbConn.query(
    'SELECT id FROM master_loan_types WHERE company_id = ? ORDER BY id ASC LIMIT 1',
    [primaryCompanyId]
  );
  if (!loanTypeRow) {
    const [ltInsert] = await dbConn.query(
      `INSERT INTO master_loan_types (company_id, name, code, description, is_active)
       VALUES (?, 'Gold Loan', 'GOLD', 'Test Gold Loan', 1)`,
      [primaryCompanyId]
    );
    loanTypeRow = { id: ltInsert.insertId };
  }
  const [[freqRow]] = await dbConn.query(
    'SELECT id, code FROM master_repayment_frequencies WHERE company_id = ? ORDER BY id ASC LIMIT 1',
    [primaryCompanyId]
  );
  const [[adminRow]] = await dbConn.query(
    "SELECT id FROM users WHERE company_id = ? AND role = 'Admin' LIMIT 1",
    [primaryCompanyId]
  );

  for (const codeSuffix of ['90001', '90002']) {
    await dbConn.query(
      `INSERT INTO loans (
         company_id, loan_code, customer_id, loan_type_id, repayment_frequency_id,
         repayment_frequency_code, assigned_collector_id, principal_amount,
         interest_calculation_type, interest_rate, interest_rate_period,
         loan_tenure, number_of_installments, loan_start_date, first_repayment_date,
         maturity_date, processing_fee_type, processing_fee_rate, processing_fee_amount,
         late_fee_type, late_fee_value, guarantor_mode_snapshot, installment_amount,
         total_interest, total_payable, total_paid, outstanding_amount, overdue_amount,
         penalty_amount, status, created_by
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 25000, 'Flat', 12, 'Yearly', 6, 6, '2026-12-01', '2026-12-01', '2027-05-01', 'percentage', 0, 0, 'none', 0, 'optional', 4500, 2000, 27000, 0, 27000, 0, 0, 'Active', ?)`,
      [
        primaryCompanyId,
        `LN-${codeSuffix}`,
        loanScopedCust.id,
        loanTypeRow.id,
        freqRow.id,
        freqRow.code,
        collectorAId,
        adminRow.id,
      ]
    );
  }

  // Collector A sees the customer ONCE (no duplicates from 2 loans) in My Customers and can open Customer Profile
  const listA = await (
    await fetch(`${baseUrl}/customers?search=9876509911`, {
      headers: { Authorization: `Bearer ${collectorAToken}` },
    })
  ).json();
  const matchedA = listA.items.filter((c) => c.id === loanScopedCust.id);
  assert.equal(matchedA.length, 1);

  const profileARes = await fetch(`${baseUrl}/customers/${loanScopedCust.id}`, {
    headers: { Authorization: `Bearer ${collectorAToken}` },
  });
  assert.equal(profileARes.status, 200);

  // Collector B remains strictly blocked (403 on detail, 0 matches in list)
  const listB = await (
    await fetch(`${baseUrl}/customers?search=9876509911`, {
      headers: { Authorization: `Bearer ${collectorBToken}` },
    })
  ).json();
  assert.equal(
    listB.items.some((c) => c.id === loanScopedCust.id),
    false
  );

  const profileBRes = await fetch(`${baseUrl}/customers/${loanScopedCust.id}`, {
    headers: { Authorization: `Bearer ${collectorBToken}` },
  });
  assert.equal(profileBRes.status, 403);
});

test('16. Missing credential encryption key emits safe errorCode and production errorHandler logs requestId without leaking secrets or PII', async () => {
  const env = require('../src/config/env');
  const errorHandler = require('../src/middleware/errorHandler');
  const { encryptCustomerTemporaryPassword } = require('../src/utils/customerCredentialCrypto');

  const prevKey = env.customerCredentialEncryptionKey;
  const prevNodeEnv = env.nodeEnv;

  const logged = [];
  const origConsoleError = console.error;
  console.error = (...args) => {
    logged.push(args.map((a) => String(a)).join(' '));
  };

  try {
    env.customerCredentialEncryptionKey = '';
    env.nodeEnv = 'production';

    let thrown = null;
    try {
      encryptCustomerTemporaryPassword('TempSecret@123', { customerId: 10, userId: 20 });
    } catch (err) {
      thrown = err;
    }

    assert.ok(thrown);
    assert.equal(thrown.statusCode, 500);
    assert.equal(thrown.errorCode, 'CREDENTIAL_ENCRYPTION_KEY_MISSING');

    let capturedStatus = null;
    let capturedJson = null;
    const mockRes = {
      status(code) {
        capturedStatus = code;
        return this;
      },
      json(payload) {
        capturedJson = payload;
        return this;
      },
    };

    errorHandler(
      thrown,
      {
        method: 'POST',
        path: '/api/customers/10/reset-password',
        headers: { 'x-request-id': 'req_trace_001' },
      },
      mockRes,
      () => {}
    );

    assert.equal(capturedStatus, 500);
    assert.equal(capturedJson.status, 'error');
    assert.equal(
      capturedJson.message,
      'Server encountered a temporary error. Please try again shortly.'
    );
    assert.equal(capturedJson.code, 'CREDENTIAL_ENCRYPTION_KEY_MISSING');
    assert.equal(capturedJson.requestId, 'req_trace_001');
    assert.equal(capturedJson.stack, undefined);

    const logJoined = logged.join('\n');
    assert.match(logJoined, /CREDENTIAL_ENCRYPTION_KEY_MISSING/);
    assert.match(logJoined, /req_trace_001/);
    assert.doesNotMatch(logJoined, /TempSecret@123/);
  } finally {
    env.customerCredentialEncryptionKey = prevKey;
    env.nodeEnv = prevNodeEnv;
    console.error = origConsoleError;
  }
});

test('17. Legacy Customer with force_password_change = 1 clears flag on valid login without touching hash or failed attempts', async () => {
  const bcrypt = require('bcrypt');
  const { encryptCustomerTemporaryPassword } = require('../src/utils/customerCredentialCrypto');

  const [[compRow]] = await dbConn.query('SELECT id FROM companies ORDER BY id ASC LIMIT 1');
  const legacyTempPwd = 'LegacyTemp#2026!';
  const legacyHash = await bcrypt.hash(legacyTempPwd, 10);

  const [uRes] = await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status, force_password_change, token_version)
     VALUES (?, 'Legacy Blocked Customer', '9876509955', '9876509955', ?, 'Customer', 'Active', 1, 0)`,
    [compRow.id, legacyHash]
  );
  const legacyUserId = uRes.insertId;

  const [cRes] = await dbConn.query(
    `INSERT INTO customers (company_id, user_id, customer_code, kyc_status)
     VALUES (?, ?, 'CUST-99551', 'Verified')`,
    [compRow.id, legacyUserId]
  );
  const legacyCustomerId = cRes.insertId;

  const encPwd = encryptCustomerTemporaryPassword(legacyTempPwd, {
    customerId: legacyCustomerId,
    userId: legacyUserId,
  });
  await dbConn.query(
    `INSERT INTO customer_pending_credentials (customer_id, user_id, encrypted_password)
     VALUES (?, ?, ?)`,
    [legacyCustomerId, legacyUserId, encPwd]
  );

  // Wrong password must NOT clear force_password_change or delete pending credential
  const wrongLogin = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9876509955',
      password: 'WrongPassword@123',
    }),
  });
  assert.equal(wrongLogin.status, 401);

  const [[afterWrongUser]] = await dbConn.query(
    'SELECT force_password_change, password_hash FROM users WHERE id = ?',
    [legacyUserId]
  );
  assert.equal(Number(afterWrongUser.force_password_change), 1);
  assert.equal(afterWrongUser.password_hash, legacyHash);
  const [afterWrongPending] = await dbConn.query(
    'SELECT id FROM customer_pending_credentials WHERE customer_id = ?',
    [legacyCustomerId]
  );
  assert.equal(afterWrongPending.length, 1);

  // Valid login clears force_password_change, deletes pending credential, preserves hash, and unlocks Customer Portal APIs
  const validLogin = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9876509955',
      password: legacyTempPwd,
    }),
  });
  assert.equal(validLogin.status, 200);
  const validBody = await validLogin.json();
  assert.equal(validBody.user.role, 'Customer');
  assert.equal(validBody.user.forcePasswordChange, false);

  const [[afterValidUser]] = await dbConn.query(
    'SELECT force_password_change, password_hash FROM users WHERE id = ?',
    [legacyUserId]
  );
  assert.equal(Number(afterValidUser.force_password_change), 0);
  assert.equal(afterValidUser.password_hash, legacyHash);

  const [afterValidPending] = await dbConn.query(
    'SELECT id FROM customer_pending_credentials WHERE customer_id = ?',
    [legacyCustomerId]
  );
  assert.equal(afterValidPending.length, 0);

  for (const endpoint of [
    '/customers/me',
    '/loans',
    '/collections',
    '/collections/payments',
    '/support',
    '/notifications',
  ]) {
    const portalRes = await fetch(`${baseUrl}${endpoint}`, {
      headers: { Authorization: `Bearer ${validBody.accessToken}` },
    });
    assert.equal(
      portalRes.status,
      200,
      `Expected 200 on ${endpoint} after clearing legacy flag, got ${portalRes.status}`
    );
  }

  // Subsequent login with the SAME password continues working
  const secondLogin = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: '9876509955',
      password: legacyTempPwd,
    }),
  });
  assert.equal(secondLogin.status, 200);
  const secondBody = await secondLogin.json();
  assert.equal(secondBody.user.forcePasswordChange, false);
});
