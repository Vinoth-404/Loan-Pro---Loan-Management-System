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
const env = require('../src/config/env');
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

  adminToken = (await loginAs('cust_admin')).token;

  const hash = await bcrypt.hash('Strong@123', 10);
  const [mgrInsert] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, password_hash, role, status)
     VALUES ('Branch Manager', 'cust_mgr', '9876543212', ?, 'Manager', 'Active')`,
    [hash]
  );
  assert.ok(mgrInsert.insertId);
  managerToken = (await loginAs('cust_mgr')).token;

  const [colAInsert] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, password_hash, role, status)
     VALUES ('Ramesh Collector', 'col_alpha', '9876543213', ?, 'Collector', 'Active')`,
    [hash]
  );
  collectorAId = colAInsert.insertId;
  collectorAToken = (await loginAs('col_alpha')).token;

  const [colBInsert] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, password_hash, role, status)
     VALUES ('Suresh Collector', 'col_beta', '9876543214', ?, 'Collector', 'Active')`,
    [hash]
  );
  collectorBId = colBInsert.insertId;
  collectorBToken = (await loginAs('col_beta')).token;

  const [inactInsert] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, password_hash, role, status)
     VALUES ('Inactive Collector', 'col_inactive', '9876543215', ?, 'Collector', 'Inactive')`,
    [hash]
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
  if (dbConn) await dbConn.end();
  await closeDatabasePool();
});

let publicCustomerId;
let publicCustomerUserId;
let adminCustomerId;

test('1. Public customer registration validates OTP, avoids duplicate accounts, integrates with Customer list, and allows login', async () => {
  const unverifiedRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Public Borrower',
      username: 'pub_borrower',
      mobile: '9876501111',
      otp: '123456',
      otpVerified: false,
      password: 'Strong@123',
    }),
  });
  assert.equal(unverifiedRes.status, 400);

  const regRes = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Public Borrower',
      username: 'pub_borrower',
      mobile: '9876501111',
      otp: '123456',
      otpVerified: true,
      password: 'Strong@123',
    }),
  });
  assert.equal(regRes.status, 201);
  const regBody = await regRes.json();
  assert.ok(regBody.customer.customerCode.startsWith('CUST-'));
  assert.equal(regBody.customer.kycStatus, 'Not Submitted');
  assert.equal(regBody.customer.accountStatus, 'Active');
  publicCustomerId = regBody.customer.id;
  publicCustomerUserId = regBody.customer.userId;

  // Duplicate mobile or username must fail cleanly with 409
  const dupMobile = await fetch(`${baseUrl}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      fullName: 'Another User',
      username: 'other_user',
      mobile: '9876501111',
      otp: '123456',
      otpVerified: true,
      password: 'Strong@123',
    }),
  });
  assert.equal(dupMobile.status, 409);

  // Registered customer can sign in via existing auth/login
  const custAuth = await loginAs('pub_borrower');
  assert.equal(custAuth.user.role, 'Customer');
  assert.equal(custAuth.user.id, publicCustomerUserId);

  // Appears in Customer Management list
  const listRes = await fetch(`${baseUrl}/customers`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(listRes.status, 200);
  const listBody = await listRes.json();
  assert.equal(listBody.summary.totalCustomers, 1);
  assert.equal(listBody.items[0].id, publicCustomerId);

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
  assert.equal(created.username, 'cust_9876502222');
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
  assert.equal(editedAdminCustomer.username, 'cust_9876502222');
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

test('7. Test-only OTP bypass config, enforcement, and production guardrails', async () => {
  const originalNodeEnv = env.nodeEnv;
  const originalAppEnv = env.appEnv;
  const originalAllowOtpBypass = env.allowOtpBypass;

  try {
    // 1. Default config keeps OTP mandatory even when client claims otpVerified: true
    env.nodeEnv = 'development';
    env.appEnv = 'development';
    env.allowOtpBypass = false;

    const defaultCfgRes = await fetch(`${baseUrl}/auth/register-config`);
    assert.equal(defaultCfgRes.status, 200);
    assert.deepEqual(await defaultCfgRes.json(), {
      otpRequired: true,
      otpBypassEnabled: false,
    });

    const spoofBlockedRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Spoof Blocked User',
        username: 'spoof_blocked_1',
        mobile: '9876500111',
        otpVerified: true,
        password: 'Customer@123',
      }),
    });
    assert.equal(spoofBlockedRes.status, 400);

    // 2. Production MUST always enforce OTP even if ALLOW_OTP_BYPASS=true (APP_ENV=production or unset)
    for (const prodAppEnv of ['production', '']) {
      env.nodeEnv = 'production';
      env.appEnv = prodAppEnv;
      env.allowOtpBypass = true;

      const prodCfgRes = await fetch(`${baseUrl}/auth/register-config`);
      assert.equal(prodCfgRes.status, 200);
      assert.deepEqual(await prodCfgRes.json(), {
        otpRequired: true,
        otpBypassEnabled: false,
      });

      const prodRegRes = await fetch(`${baseUrl}/auth/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fullName: 'Prod Bypass Blocked',
          username: 'prod_blocked_1',
          mobile: '9876500112',
          otpVerified: true,
          password: 'Customer@123',
        }),
      });
      assert.equal(prodRegRes.status, 400);
    }

    // 3. Explicit TEST environment (Render TEST style: NODE_ENV=production + APP_ENV=test + ALLOW_OTP_BYPASS=true)
    env.nodeEnv = 'production';
    env.appEnv = 'test';
    env.allowOtpBypass = true;

    const testCfgRes = await fetch(`${baseUrl}/auth/register-config`);
    assert.equal(testCfgRes.status, 200);
    assert.deepEqual(await testCfgRes.json(), {
      otpRequired: false,
      otpBypassEnabled: true,
    });

    // Weak password still rejected when OTP bypass is enabled
    const weakPassRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Weak Pass Test',
        username: 'weak_test_1',
        mobile: '9876500113',
        password: 'weak',
      }),
    });
    assert.equal(weakPassRes.status, 400);

    // Registration without OTP succeeds in TEST
    const testRegRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Test No Otp Customer',
        username: 'test_no_otp_user',
        mobile: '9876500114',
        password: 'Customer@123',
      }),
    });
    assert.equal(testRegRes.status, 201);
    const testRegBody = await testRegRes.json();
    assert.equal(testRegBody.customer.fullName, 'Test No Otp Customer');
    assert.equal(testRegBody.customer.accountStatus, 'Active');
    assert.equal(testRegBody.customer.kycStatus, 'Not Submitted');

    // Duplicate username still blocked in TEST bypass mode
    const dupUserRes = await fetch(`${baseUrl}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Duplicate Username Test',
        username: 'test_no_otp_user',
        mobile: '9876500115',
        password: 'Customer@123',
      }),
    });
    assert.equal(dupUserRes.status, 409);

    // Customer registered without OTP can sign in normally
    const loginTestUser = await loginAs('test_no_otp_user', 'Customer@123');
    assert.equal(loginTestUser.user.role, 'Customer');
    assert.equal(loginTestUser.user.username, 'test_no_otp_user');
  } finally {
    env.nodeEnv = originalNodeEnv;
    env.appEnv = originalAppEnv;
    env.allowOtpBypass = originalAllowOtpBypass;
  }
});
