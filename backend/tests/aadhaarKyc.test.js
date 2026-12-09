const test = require('node:test');
const assert = require('node:assert/strict');
const fsPromises = require('fs/promises');
const path = require('path');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
const { PDFDocument } = require('pdf-lib');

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
  seedRolesAndPermissions,
} = require('../src/config/schema');
const app = require('../src/app');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';

// Minimal valid 1x1 PNG bytes
const SAMPLE_PNG_BUFFER = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64'
);

let server;
let baseUrl;
let dbConn;

let adminToken;
let managerToken;
let collectorToken;
let customerUserToken;
let otherCustomerToken;

let adminUserId;
let customerAId;
let customerBId;
let customerCId;

let loanTypeId;
let paymentMethodId;
let repaymentFrequencyId;
let interestTypeId;

async function buildSimplePdfBuffer(label = 'Aadhaar Document') {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595, 842]);
  page.drawText(label, { x: 80, y: 700, size: 16 });
  return Buffer.from(await pdfDoc.save());
}

function toDataUrl(buffer, mimeType) {
  return `data:${mimeType};base64,${buffer.toString('base64')}`;
}

async function loginAs(identifier, password = 'Strong@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, `Login failed for ${identifier}: ${body.message}`);
  return body.accessToken;
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'manual KYC test suite setup');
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
  await seedEssentialMasterData(pool);
  await seedRolesAndPermissions(pool);

  await dbConn.query(
    `INSERT IGNORE INTO master_loan_types (name, code, is_active) VALUES ('Personal Loan', 'PERSONAL_KYC', 1)`
  );
  const [[lt]] = await dbConn.query(
    `SELECT id FROM master_loan_types WHERE is_active = 1 ORDER BY id ASC LIMIT 1`
  );
  loanTypeId = lt.id;
  const [[pm]] = await dbConn.query(`SELECT id FROM master_payment_methods LIMIT 1`);
  paymentMethodId = pm.id;
  const [[rf]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies LIMIT 1`
  );
  repaymentFrequencyId = rf.id;
  const [[it]] = await dbConn.query(`SELECT id FROM master_interest_types LIMIT 1`);
  interestTypeId = it.id;

  const hash = await bcrypt.hash('Strong@123', 10);
  const [uAdmin] = await dbConn.query(
    `INSERT INTO users (staff_code, full_name, username, mobile_number, email, password_hash, role, status)
     VALUES ('STF-91001', 'KYC Admin', 'kyc_admin', '9876540001', 'kycadmin@test.local', ?, 'Admin', 'Active')`,
    [hash]
  );
  adminUserId = uAdmin.insertId;

  await dbConn.query(
    `INSERT INTO users (staff_code, full_name, username, mobile_number, email, password_hash, role, status)
     VALUES
       ('STF-91002', 'KYC Manager', 'kyc_mgr', '9876540002', 'kycmgr@test.local', ?, 'Manager', 'Active'),
       ('STF-91003', 'KYC Collector', 'kyc_col', '9876540003', 'kyccol@test.local', ?, 'Collector', 'Active')`,
    [hash, hash]
  );

  const [uCustA] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, email, password_hash, role, status)
     VALUES ('Arun Kumar', 'kyc_custa', '9876540004', 'custa@test.local', ?, 'Customer', 'Active')`,
    [hash]
  );
  const [cA] = await dbConn.query(
    `INSERT INTO customers (user_id, customer_code, kyc_status, created_by, updated_by)
     VALUES (?, 'CUS-91001', 'Not Submitted', ?, ?)`,
    [uCustA.insertId, adminUserId, adminUserId]
  );
  customerAId = cA.insertId;

  const [uCustB] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, email, password_hash, role, status)
     VALUES ('Rajesh Kumar', 'kyc_custb', '9876540005', 'custb@test.local', ?, 'Customer', 'Active')`,
    [hash]
  );
  const [cB] = await dbConn.query(
    `INSERT INTO customers (user_id, customer_code, kyc_status, created_by, updated_by)
     VALUES (?, 'CUS-91002', 'Not Submitted', ?, ?)`,
    [uCustB.insertId, adminUserId, adminUserId]
  );
  customerBId = cB.insertId;

  const [uCustC] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, email, password_hash, role, status)
     VALUES ('Meera Nair', 'kyc_custc', '9876540006', 'custc@test.local', ?, 'Customer', 'Active')`,
    [hash]
  );
  const [cC] = await dbConn.query(
    `INSERT INTO customers (user_id, customer_code, kyc_status, created_by, updated_by)
     VALUES (?, 'CUS-91003', 'Not Submitted', ?, ?)`,
    [uCustC.insertId, adminUserId, adminUserId]
  );
  customerCId = cC.insertId;

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  adminToken = await loginAs('kyc_admin');
  managerToken = await loginAs('kyc_mgr');
  collectorToken = await loginAs('kyc_col');
  customerUserToken = await loginAs('kyc_custa');
  otherCustomerToken = await loginAs('kyc_custb');
});

test.after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (dbConn) await dbConn.end();
  await closeDatabasePool();
});

test('1. Enforces consent, required Aadhaar & Customer Photo upload validation, encrypted storage, and sets Manual Review status', async () => {
  const samplePdf = await buildSimplePdfBuffer('Customer A Aadhaar Front');

  // Missing consent rejected
  const noConsent = await fetch(`${baseUrl}/customers/${customerAId}/aadhaar-kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${customerUserToken}`,
    },
    body: JSON.stringify({
      consentAccepted: false,
      aadhaarFile: {
        fileName: 'aadhaar.pdf',
        mimeType: 'application/pdf',
        dataUrl: toDataUrl(samplePdf, 'application/pdf'),
      },
      customerPhoto: {
        fileName: 'photo.png',
        mimeType: 'image/png',
        dataUrl: toDataUrl(SAMPLE_PNG_BUFFER, 'image/png'),
      },
    }),
  });
  assert.equal(noConsent.status, 400);

  // Missing customer photo rejected
  const noPhoto = await fetch(`${baseUrl}/customers/${customerAId}/aadhaar-kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${customerUserToken}`,
    },
    body: JSON.stringify({
      consentAccepted: true,
      aadhaarFile: {
        fileName: 'aadhaar.pdf',
        mimeType: 'application/pdf',
        dataUrl: toDataUrl(samplePdf, 'application/pdf'),
      },
    }),
  });
  assert.equal(noPhoto.status, 400);

  // Unsupported format (PDF uploaded as customer photo) rejected
  const badPhoto = await fetch(`${baseUrl}/customers/${customerAId}/aadhaar-kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${customerUserToken}`,
    },
    body: JSON.stringify({
      consentAccepted: true,
      aadhaarFile: {
        fileName: 'aadhaar.pdf',
        mimeType: 'application/pdf',
        dataUrl: toDataUrl(samplePdf, 'application/pdf'),
      },
      customerPhoto: {
        fileName: 'not-image.pdf',
        mimeType: 'application/pdf',
        dataUrl: toDataUrl(samplePdf, 'application/pdf'),
      },
    }),
  });
  assert.equal(badPhoto.status, 400);

  // Cross-customer upload forbidden (403)
  const crossCustomer = await fetch(
    `${baseUrl}/customers/${customerAId}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${otherCustomerToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'aadhaar.pdf',
          mimeType: 'application/pdf',
          dataUrl: toDataUrl(samplePdf, 'application/pdf'),
        },
        customerPhoto: {
          fileName: 'photo.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl(SAMPLE_PNG_BUFFER, 'image/png'),
        },
      }),
    }
  );
  assert.equal(crossCustomer.status, 403);

  // Valid customer submission stores encrypted files & sets status directly to Manual Review
  const uploadRes = await fetch(`${baseUrl}/customers/${customerAId}/aadhaar-kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${customerUserToken}`,
    },
    body: JSON.stringify({
      consentAccepted: true,
      aadhaarFile: {
        fileName: 'arun-aadhaar.pdf',
        mimeType: 'application/pdf',
        dataUrl: toDataUrl(samplePdf, 'application/pdf'),
      },
      customerPhoto: {
        fileName: 'arun-photo.png',
        mimeType: 'image/png',
        dataUrl: toDataUrl(SAMPLE_PNG_BUFFER, 'image/png'),
      },
    }),
  });
  assert.equal(uploadRes.status, 201);
  const uploadBody = await uploadRes.json();
  assert.equal(uploadBody.verification.kycStatus, 'Manual Review');
  assert.equal(uploadBody.verification.verificationMethod, 'MANUAL');
  assert.equal(uploadBody.customer.kycStatus, 'Manual Review');
  assert.equal(uploadBody.verification.hasAadhaarFile, true);
  assert.equal(uploadBody.verification.hasCustomerPhoto, true);
  assert.ok(
    uploadBody.kycHistory.some(
      (h) => h.action === 'UPLOADED' && h.nextStatus === 'Manual Review'
    )
  );

  // Encrypted storage on disk & authenticated document streaming
  const [[rawRow]] = await dbConn.query(
    `SELECT aadhaar_storage_key, photo_storage_key FROM aadhaar_kyc_verifications WHERE id = ?`,
    [uploadBody.verification.id]
  );
  const encBytes = await fsPromises.readFile(
    path.resolve(__dirname, '../storage/kyc/aadhaar', rawRow.aadhaar_storage_key)
  );
  assert.notEqual(encBytes.subarray(0, 5).toString('ascii'), '%PDF-');

  const viewAadhaar = await fetch(
    `${baseUrl}/customers/${customerAId}/aadhaar-kyc/${uploadBody.verification.id}/file?kind=aadhaar`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(viewAadhaar.status, 200);
  const viewedPdfBuf = Buffer.from(await viewAadhaar.arrayBuffer());
  assert.equal(viewedPdfBuf.subarray(0, 5).toString('ascii'), '%PDF-');

  const viewPhoto = await fetch(
    `${baseUrl}/customers/${customerAId}/aadhaar-kyc/${uploadBody.verification.id}/file?kind=photo`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(viewPhoto.status, 200);
});

test('2. Manual Admin approval workflow: confirmation check, no QR dependency, RBAC, and KYC Verification History', async () => {
  const profA = await (
    await fetch(`${baseUrl}/customers/${customerAId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  const verAId = profA.aadhaarVerifications[0].id;

  // Non-Verified customer cannot create a loan (blocked while Manual Review)
  const blockedLoanRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      customerId: customerAId,
      loanTypeId,
      principalAmount: 10000,
      interestTypeId,
      interestRate: 12,
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId,
      loanTenure: 6,
      numberOfInstallments: 6,
      loanStartDate: '2026-12-09',
      firstRepaymentDate: '2027-01-09',
      preferredDisbursementMethodId: paymentMethodId,
    }),
  });
  assert.equal(blockedLoanRes.status, 400);

  // Removed record_qr action rejected (400)
  const recordQrRemovedRes = await fetch(
    `${baseUrl}/customers/${customerAId}/aadhaar-kyc/${verAId}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: 'record_qr', uidaiQrStatus: 'Verified' }),
    }
  );
  assert.equal(recordQrRemovedRes.status, 400);

  // Non-Admin users (Collector, Manager, Customer) cannot approve or reject KYC (403)
  for (const deniedToken of [collectorToken, managerToken, customerUserToken]) {
    const deniedRes = await fetch(
      `${baseUrl}/customers/${customerAId}/aadhaar-kyc/${verAId}/review`,
      {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${deniedToken}`,
        },
        body: JSON.stringify({
          action: 'approve',
          documentsConfirmed: true,
          remarks: 'Attempting non-admin approval',
        }),
      }
    );
    assert.equal(deniedRes.status, 403);
  }

  // Approval blocked when confirmation checkbox (documentsConfirmed) is not checked (400)
  const unconfirmedRes = await fetch(
    `${baseUrl}/customers/${customerAId}/aadhaar-kyc/${verAId}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'approve',
        documentsConfirmed: false,
        remarks: 'Checked docs without confirming checkbox',
      }),
    }
  );
  assert.equal(unconfirmedRes.status, 400);
  assert.match((await unconfirmedRes.json()).message, /confirm/i);

  // Admin approves cleanly with no QR verification data/result present (signature_verified = 0, uidai_qr_status = Pending)
  const approveRes = await fetch(
    `${baseUrl}/customers/${customerAId}/aadhaar-kyc/${verAId}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'approve',
        documentsConfirmed: true,
        remarks: 'Checked Aadhaar copy and photograph in person.',
      }),
    }
  );
  assert.equal(approveRes.status, 200);
  const approveBody = await approveRes.json();
  assert.equal(approveBody.customer.kycStatus, 'Verified');
  assert.equal(approveBody.aadhaarVerifications[0].kycStatus, 'Verified');
  assert.equal(approveBody.aadhaarVerifications[0].verificationMethod, 'MANUAL');
  assert.equal(approveBody.aadhaarVerifications[0].reviewedByName, 'KYC Admin');
  assert.ok(approveBody.aadhaarVerifications[0].reviewedAt);
  assert.ok(
    approveBody.kycHistory.some(
      (h) =>
        h.action === 'APPROVED' &&
        h.previousStatus === 'Manual Review' &&
        h.nextStatus === 'Verified' &&
        h.actorName === 'KYC Admin'
    )
  );

  // Verified customer can now create a loan
  const allowedLoanRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      customerId: customerAId,
      loanTypeId,
      principalAmount: 10000,
      interestTypeId,
      interestRate: 12,
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId,
      loanTenure: 6,
      numberOfInstallments: 6,
      loanStartDate: '2026-12-09',
      firstRepaymentDate: '2027-01-09',
      preferredDisbursementMethodId: paymentMethodId,
    }),
  });
  assert.equal(allowedLoanRes.status, 201);
});

test('3. Missing required documents block approval, and rejection + history + resubmission work cleanly', async () => {
  const samplePdf = await buildSimplePdfBuffer('Customer B Aadhaar');

  // Upload documents for Customer B
  const uploadB = await fetch(`${baseUrl}/customers/${customerBId}/aadhaar-kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      consentAccepted: true,
      aadhaarFile: {
        fileName: 'rajesh-aadhaar.pdf',
        mimeType: 'application/pdf',
        dataUrl: toDataUrl(samplePdf, 'application/pdf'),
      },
      customerPhoto: {
        fileName: 'rajesh-photo.png',
        mimeType: 'image/png',
        dataUrl: toDataUrl(SAMPLE_PNG_BUFFER, 'image/png'),
      },
    }),
  });
  assert.equal(uploadB.status, 201);
  const verBId = (await uploadB.json()).verification.id;

  // Reject without reason blocked (400)
  const emptyReject = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc/${verBId}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ action: 'reject', remarks: '' }),
    }
  );
  assert.equal(emptyReject.status, 400);

  // Admin rejects with clear reason -> Rejected + verification history recorded
  const rejectRes = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc/${verBId}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'reject',
        remarks: 'Aadhaar document image is blurry and unreadable.',
      }),
    }
  );
  assert.equal(rejectRes.status, 200);
  const rejectBody = await rejectRes.json();
  assert.equal(rejectBody.customer.kycStatus, 'Rejected');
  assert.equal(rejectBody.aadhaarVerifications[0].verificationMethod, 'MANUAL');
  assert.equal(rejectBody.aadhaarVerifications[0].reviewedByName, 'KYC Admin');
  assert.ok(rejectBody.aadhaarVerifications[0].reviewedAt);
  assert.ok(
    rejectBody.kycHistory.some(
      (h) =>
        h.action === 'REJECTED' &&
        h.nextStatus === 'Rejected' &&
        h.remarks.includes('blurry')
    )
  );

  // Purge files on a Manual Review record -> approval MUST be blocked because documents are missing
  const uploadC = await fetch(`${baseUrl}/customers/${customerCId}/aadhaar-kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      consentAccepted: true,
      aadhaarFile: {
        fileName: 'meera-aadhaar.pdf',
        mimeType: 'application/pdf',
        dataUrl: toDataUrl(samplePdf, 'application/pdf'),
      },
      customerPhoto: {
        fileName: 'meera-photo.png',
        mimeType: 'image/png',
        dataUrl: toDataUrl(SAMPLE_PNG_BUFFER, 'image/png'),
      },
    }),
  });
  assert.equal(uploadC.status, 201);
  const verCId = (await uploadC.json()).verification.id;

  const purgeRes = await fetch(
    `${baseUrl}/customers/${customerCId}/aadhaar-kyc/${verCId}/documents`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(purgeRes.status, 200);

  const missingDocsApprove = await fetch(
    `${baseUrl}/customers/${customerCId}/aadhaar-kyc/${verCId}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'approve',
        documentsConfirmed: true,
        remarks: 'Trying to approve after files were purged',
      }),
    }
  );
  assert.equal(missingDocsApprove.status, 400);
  assert.match((await missingDocsApprove.json()).message, /missing/i);

  // Historical incomplete DB row without photo_storage_key also blocks approval cleanly
  await dbConn.query(
    `INSERT INTO aadhaar_kyc_verifications (
      customer_id, consent_given, consent_text, aadhaar_file_name, aadhaar_mime_type, aadhaar_file_size,
      aadhaar_storage_key, photo_storage_key, customer_registered_name, kyc_status
    ) VALUES (?, 1, 'Legacy consent', 'legacy.pdf', 'application/pdf', 100, 'missing/file.enc', NULL, 'Meera Nair', 'Manual Review')`,
    [customerCId]
  );
  const [[legacyRow]] = await dbConn.query(
    `SELECT id FROM aadhaar_kyc_verifications WHERE customer_id = ? ORDER BY id DESC LIMIT 1`,
    [customerCId]
  );
  const incompleteApprove = await fetch(
    `${baseUrl}/customers/${customerCId}/aadhaar-kyc/${legacyRow.id}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'approve',
        documentsConfirmed: true,
      }),
    }
  );
  assert.equal(incompleteApprove.status, 400);

  // Resubmission succeeds after rejection/incomplete record and transitions back to Manual Review, then approves
  const resubmitRes = await fetch(`${baseUrl}/customers/${customerBId}/aadhaar-kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      consentAccepted: true,
      aadhaarFile: {
        fileName: 'rajesh-clear.png',
        mimeType: 'image/png',
        dataUrl: toDataUrl(SAMPLE_PNG_BUFFER, 'image/png'),
      },
      customerPhoto: {
        fileName: 'rajesh-photo-clear.png',
        mimeType: 'image/png',
        dataUrl: toDataUrl(SAMPLE_PNG_BUFFER, 'image/png'),
      },
    }),
  });
  assert.equal(resubmitRes.status, 201);
  const resubmitBody = await resubmitRes.json();
  assert.equal(resubmitBody.customer.kycStatus, 'Manual Review');

  const approveResubmit = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc/${resubmitBody.verification.id}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'approve',
        documentsConfirmed: true,
      }),
    }
  );
  assert.equal(approveResubmit.status, 200);
  const finalB = await approveResubmit.json();
  assert.equal(finalB.customer.kycStatus, 'Verified');
  // Historical rejection record remains preserved alongside new verification
  assert.equal(finalB.aadhaarVerifications.length, 2);
});

test('4. Add Customer with Aadhaar front-side + Customer Photo routes to Manual Review and legacy approval works without QR', async () => {
  const docRes = await fetch(`${baseUrl}/master-data/document-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      name: 'Aadhaar Card',
      description: 'Government identity document',
    }),
  });
  assert.equal(docRes.status, 201);
  const aadhaarDocType = (await docRes.json()).item;
  const samplePdf = await buildSimplePdfBuffer('Vikram Aadhaar Front');

  const createRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Vikram Patel',
      mobileNumber: '9876540082',
      aadhaarConsentAccepted: true,
      kycDocuments: [
        {
          documentTypeId: aadhaarDocType.id,
          documentNumber: '555566667777',
          fileName: 'vikram-aadhaar-front.pdf',
          mimeType: 'application/pdf',
          fileDataBase64: toDataUrl(samplePdf, 'application/pdf'),
        },
      ],
      customerPhoto: {
        fileName: 'vikram-photo.png',
        mimeType: 'image/png',
        dataUrl: toDataUrl(SAMPLE_PNG_BUFFER, 'image/png'),
      },
    }),
  });
  assert.equal(createRes.status, 201);
  const createdBody = await createRes.json();
  assert.equal(createdBody.customer.kycStatus, 'Manual Review');

  const profileRes = await fetch(`${baseUrl}/customers/${createdBody.customer.id}`, {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const profileBody = await profileRes.json();
  assert.equal(profileBody.kycDocuments[0].documentNumber, '********7777');
  assert.equal(profileBody.aadhaarVerifications[0].kycStatus, 'Manual Review');
  assert.equal(profileBody.aadhaarVerifications[0].verificationMethod, 'MANUAL');

  // Manual Admin approval succeeds directly without any QR step
  const manualApproveRes = await fetch(
    `${baseUrl}/customers/${createdBody.customer.id}/aadhaar-kyc/${profileBody.aadhaarVerifications[0].id}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'approve',
        documentsConfirmed: true,
        remarks: 'Verified Aadhaar front document and photo.',
      }),
    }
  );
  assert.equal(manualApproveRes.status, 200);
  const finalProfile = await manualApproveRes.json();
  assert.equal(finalProfile.customer.kycStatus, 'Verified');
});
