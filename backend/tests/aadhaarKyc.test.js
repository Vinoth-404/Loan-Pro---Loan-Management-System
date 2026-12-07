const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const fsPromises = require('fs/promises');
const os = require('os');
const path = require('path');
const bcrypt = require('bcrypt');
const mysql = require('mysql2/promise');
const { PDFDocument } = require('pdf-lib');
const QRCode = require('qrcode');
const sharp = require('sharp');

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
  seedEssentialMasterData,
  seedRolesAndPermissions,
} = require('../src/config/schema');
const app = require('../src/app');
const { buildSignedSecureQrPayload } = require('../src/utils/aadhaarQrVerifier');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';

let server;
let baseUrl;
let dbConn;
let certTempDir;
let originalCertsDir;
let trustedPrivateKeyPem;

let adminToken;
let collectorToken;
let customerUserToken;
let otherCustomerToken;

let customerAId;
let customerBId;
let customerCId;

let loanTypeId;
let paymentMethodId;
let repaymentFrequencyId;
let interestTypeId;

let portraitAPhotoBuf;
let portraitAQrPhotoBuf;
let portraitBPhotoBuf;
let unclearPhotoBuf;

function derLen(n) {
  if (n < 0x80) return Buffer.from([n]);
  const bytes = [];
  let v = n;
  while (v > 0) {
    bytes.unshift(v & 0xff);
    v >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}
function derTag(tag, ...parts) {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), derLen(body.length), body]);
}
function derSeq(...p) {
  return derTag(0x30, ...p);
}
function derSet(...p) {
  return derTag(0x31, ...p);
}
function derOid(oidBytes) {
  return derTag(0x06, Buffer.from(oidBytes));
}
function derInt(buf) {
  const b = buf[0] & 0x80 ? Buffer.concat([Buffer.from([0]), buf]) : buf;
  return derTag(0x02, b);
}

function createEphemeralTestX509({
  cn = 'UIDAI Test Secure QR Authority',
  validFromUtc = '250101000000Z',
  validToUtc = '350101000000Z',
} = {}) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
  });
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  const sha256RsaAlg = derSeq(
    derOid([0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x0b]),
    Buffer.from([0x05, 0x00])
  );
  const cnAttr = derSeq(
    derOid([0x55, 0x04, 0x03]),
    derTag(0x0c, Buffer.from(cn))
  );
  const name = derSeq(derSet(cnAttr));
  const validity = derSeq(
    derTag(0x17, Buffer.from(validFromUtc)),
    derTag(0x17, Buffer.from(validToUtc))
  );
  const tbs = derSeq(
    derTag(0xa0, derInt(Buffer.from([2]))),
    derInt(Buffer.from([1])),
    sha256RsaAlg,
    name,
    validity,
    name,
    spki
  );
  const sig = crypto.sign('RSA-SHA256', tbs, privateKey);
  const certDer = derSeq(
    tbs,
    sha256RsaAlg,
    derTag(0x03, Buffer.concat([Buffer.from([0]), sig]))
  );
  const x509 = new crypto.X509Certificate(certDer);
  return {
    certDer,
    sha256: x509.fingerprint256.replace(/:/g, '').toUpperCase(),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}

async function buildQrPngBuffer(digits) {
  return QRCode.toBuffer([{ data: digits, mode: 'numeric' }], {
    errorCorrectionLevel: 'L',
    scale: 5,
    margin: 4,
  });
}

async function buildQrPdfBuffer(digits) {
  const pngBuf = await buildQrPngBuffer(digits);
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([792, 1000]);
  const img = await pdfDoc.embedPng(pngBuf);
  page.drawImage(img, { x: 240, y: 420, width: 340, height: 340 });
  return Buffer.from(await pdfDoc.save());
}

async function buildBlankPdfBuffer() {
  const pdfDoc = await PDFDocument.create();
  const page = pdfDoc.addPage([595, 842]);
  page.drawText('Document without Secure QR Code', { x: 80, y: 700, size: 16 });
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
  assertSafeTestDatabase(TEST_DB, 'aadhaar KYC test suite setup');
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

  // Master data lookups for loan creation gate checks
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
  await dbConn.query(
    `INSERT INTO users (staff_code, full_name, username, mobile_number, email, password_hash, role, status)
     VALUES ('STF-91002', 'KYC Collector', 'kyc_col', '9876540002', 'kyccol@test.local', ?, 'Collector', 'Active')`,
    [hash]
  );

  const [uCustA] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, email, password_hash, role, status)
     VALUES ('Arun Kumar', 'kyc_custa', '9876540003', 'custa@test.local', ?, 'Customer', 'Active')`,
    [hash]
  );
  const [cA] = await dbConn.query(
    `INSERT INTO customers (user_id, customer_code, kyc_status, created_by, updated_by)
     VALUES (?, 'CUS-91001', 'Not Submitted', ?, ?)`,
    [uCustA.insertId, uAdmin.insertId, uAdmin.insertId]
  );
  customerAId = cA.insertId;

  const [uCustB] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, email, password_hash, role, status)
     VALUES ('Rajesh Kumar', 'kyc_custb', '9876540004', 'custb@test.local', ?, 'Customer', 'Active')`,
    [hash]
  );
  const [cB] = await dbConn.query(
    `INSERT INTO customers (user_id, customer_code, kyc_status, created_by, updated_by)
     VALUES (?, 'CUS-91002', 'Not Submitted', ?, ?)`,
    [uCustB.insertId, uAdmin.insertId, uAdmin.insertId]
  );
  customerBId = cB.insertId;

  const [uCustC] = await dbConn.query(
    `INSERT INTO users (full_name, username, mobile_number, email, password_hash, role, status)
     VALUES ('Meera Nair', 'kyc_custc', '9876540005', 'custc@test.local', ?, 'Customer', 'Active')`,
    [hash]
  );
  const [cC] = await dbConn.query(
    `INSERT INTO customers (user_id, customer_code, kyc_status, created_by, updated_by)
     VALUES (?, 'CUS-91003', 'Not Submitted', ?, ?)`,
    [uCustC.insertId, uAdmin.insertId, uAdmin.insertId]
  );
  customerCId = cC.insertId;

  // Prepare real portrait fixtures from local @vladmandic/face-api demo portraits
  const faceApiRoot = path.dirname(
    require.resolve('@vladmandic/face-api/package.json')
  );
  const groupImg = fs.readFileSync(path.join(faceApiRoot, 'demo/sample1.jpg'));
  portraitAPhotoBuf = await sharp(groupImg)
    .extract({ left: 380, top: 310, width: 250, height: 320 })
    .jpeg({ quality: 85 })
    .toBuffer();
  portraitAQrPhotoBuf = await sharp(portraitAPhotoBuf)
    .resize({ width: 112, height: 140 })
    .jpeg({ quality: 62 })
    .toBuffer();
  portraitBPhotoBuf = await sharp(groupImg)
    .extract({ left: 780, top: 360, width: 300, height: 350 })
    .jpeg({ quality: 85 })
    .toBuffer();
  unclearPhotoBuf = await sharp({
    create: { width: 180, height: 180, channels: 3, background: { r: 210, g: 210, b: 210 } },
  })
    .png()
    .toBuffer();

  // Ephemeral test X.509 RSA certificate directory with explicit SHA-256 + secure_qr purpose pinning
  originalCertsDir = env.uidaiCertsDir;
  certTempDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'uidai-test-certs-'));
  const { certDer, sha256, privateKeyPem } = createEphemeralTestX509();
  trustedPrivateKeyPem = privateKeyPem;
  await fsPromises.writeFile(path.join(certTempDir, 'test_uidai.cer'), certDer);
  await fsPromises.writeFile(
    path.join(certTempDir, 'trusted-certificates.json'),
    JSON.stringify({
      certificates: [
        {
          fileName: 'test_uidai.cer',
          sha256,
          purpose: 'secure_qr',
        },
      ],
    })
  );

  server = app.listen(0);
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;

  adminToken = await loginAs('kyc_admin');
  collectorToken = await loginAs('kyc_col');
  customerUserToken = await loginAs('kyc_custa');
  otherCustomerToken = await loginAs('kyc_custb');
});

test.after(async () => {
  env.uidaiCertsDir = originalCertsDir;
  if (certTempDir) {
    await fsPromises.rm(certTempDir, { recursive: true, force: true }).catch(() => {});
  }
  if (server) await new Promise((resolve) => server.close(resolve));
  if (dbConn) await dbConn.end();
  await closeDatabasePool();
});

test('1. Enforces consent, file type validation, and routes missing cert config cleanly to Manual Review', async () => {
  const dummyPdf = await buildBlankPdfBuffer();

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
        dataUrl: toDataUrl(dummyPdf, 'application/pdf'),
      },
      customerPhoto: {
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
      },
    }),
  });
  assert.equal(noConsent.status, 400);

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
        dataUrl: toDataUrl(dummyPdf, 'application/pdf'),
      },
      customerPhoto: {
        fileName: 'not-image.pdf',
        mimeType: 'application/pdf',
        dataUrl: toDataUrl(dummyPdf, 'application/pdf'),
      },
    }),
  });
  assert.equal(badPhoto.status, 400);

  // Other customer upload blocked (403)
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
          dataUrl: toDataUrl(dummyPdf, 'application/pdf'),
        },
        customerPhoto: {
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    }
  );
  assert.equal(crossCustomer.status, 403);

  // Missing UIDAI certificate configuration -> Integration Required -> Manual Review (NEVER fake Verified!)
  env.uidaiCertsDir = path.join(os.tmpdir(), 'nonexistent-uidai-certs-dir');
  const signedDigits = buildSignedSecureQrPayload({
    name: 'Arun Kumar',
    referenceId: '987620261204101500000',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: trustedPrivateKeyPem,
  });
  const qrPng = await buildQrPngBuffer(signedDigits);

  const integrationReqRes = await fetch(
    `${baseUrl}/customers/${customerAId}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerUserToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'aadhaar-qr.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl(qrPng, 'image/png'),
        },
        customerPhoto: {
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    }
  );
  assert.equal(integrationReqRes.status, 201);
  const intBody = await integrationReqRes.json();
  assert.equal(intBody.verification.authenticityStatus, 'Integration Required');
  assert.equal(intBody.verification.precheckStatus, 'Pre-check Passed');
  assert.equal(intBody.verification.uidaiQrStatus, 'Pending');
  assert.equal(intBody.verification.signatureVerified, false);
  assert.equal(intBody.verification.kycStatus, 'Pre-check Passed');
  assert.equal(intBody.customer.kycStatus, 'Pre-check Passed');
});

test('2. Handles missing QR, invalid signature, name mismatch/uncertain, photo mismatch, unclear photo, and valid Verified PDF QR', async () => {
  env.uidaiCertsDir = certTempDir;

  // A. Document without Secure QR -> Manual Review
  const noQrPdf = await buildBlankPdfBuffer();
  const noQrRes = await fetch(`${baseUrl}/customers/${customerBId}/aadhaar-kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      consentAccepted: true,
      aadhaarFile: {
        fileName: 'plain.pdf',
        mimeType: 'application/pdf',
        dataUrl: toDataUrl(noQrPdf, 'application/pdf'),
      },
      customerPhoto: {
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
      },
    }),
  });
  assert.equal(noQrRes.status, 201);
  const noQrBody = await noQrRes.json();
  assert.equal(noQrBody.verification.authenticityStatus, 'No QR Code');
  assert.equal(noQrBody.verification.kycStatus, 'Manual Review');

  // B. Invalid signature -> Failed
  const badSigDigits = buildSignedSecureQrPayload({
    name: 'Rajesh Kumar',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: trustedPrivateKeyPem,
    corruptSignature: true,
  });
  const badSigPng = await buildQrPngBuffer(badSigDigits);
  const badSigRes = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'forged.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl(badSigPng, 'image/png'),
        },
        customerPhoto: {
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    }
  );
  assert.equal(badSigRes.status, 201);
  const badSigBody = await badSigRes.json();
  assert.equal(badSigBody.verification.authenticityStatus, 'Invalid Signature');
  assert.equal(badSigBody.verification.kycStatus, 'Rejected');

  // C. Uncertain name (partial initial "R Kumar" vs "Rajesh Kumar") with valid signature & matching face -> Manual Review
  const uncertainNameDigits = buildSignedSecureQrPayload({
    name: 'R. Kumar',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: trustedPrivateKeyPem,
  });
  const uncertainNamePng = await buildQrPngBuffer(uncertainNameDigits);
  const uncertainNameRes = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'uncertain-name.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl(uncertainNamePng, 'image/png'),
        },
        customerPhoto: {
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    }
  );
  const uncBody = await uncertainNameRes.json();
  assert.equal(uncBody.verification.authenticityStatus, 'Verified');
  assert.equal(uncBody.verification.nameMatchStatus, 'Uncertain');
  assert.equal(uncBody.verification.kycStatus, 'Manual Review');

  // D. Name mismatch ("Suresh Babu" vs "Rajesh Kumar") -> Failed
  const mismatchNameDigits = buildSignedSecureQrPayload({
    name: 'Suresh Babu',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: trustedPrivateKeyPem,
  });
  const mismatchNamePng = await buildQrPngBuffer(mismatchNameDigits);
  const mismatchNameRes = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'mismatch-name.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl(mismatchNamePng, 'image/png'),
        },
        customerPhoto: {
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    }
  );
  const misNameBody = await mismatchNameRes.json();
  assert.equal(misNameBody.verification.nameMatchStatus, 'Mismatch');
  assert.equal(misNameBody.verification.kycStatus, 'Rejected');

  // E. Photo mismatch (Person A Aadhaar vs Person B customer photo) -> Failed
  const validNameDigitsB = buildSignedSecureQrPayload({
    name: 'Rajesh Kumar',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: trustedPrivateKeyPem,
  });
  const validQrPngB = await buildQrPngBuffer(validNameDigitsB);
  const photoMismatchRes = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'valid-qr.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl(validQrPngB, 'image/png'),
        },
        customerPhoto: {
          fileName: 'other-person.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitBPhotoBuf, 'image/jpeg'),
        },
      }),
    }
  );
  const photoMisBody = await photoMismatchRes.json();
  assert.equal(photoMisBody.verification.authenticityStatus, 'Verified');
  assert.equal(photoMisBody.verification.nameMatchStatus, 'Matched');
  assert.equal(photoMisBody.verification.photoMatchStatus, 'Mismatch');
  assert.equal(photoMisBody.verification.kycStatus, 'Rejected');

  // F. Unclear / no-face customer photo -> Manual Review
  const unclearRes = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'valid-qr.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl(validQrPngB, 'image/png'),
        },
        customerPhoto: {
          fileName: 'blank.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl(unclearPhotoBuf, 'image/png'),
        },
      }),
    }
  );
  const unclearBody = await unclearRes.json();
  assert.equal(unclearBody.verification.photoMatchStatus, 'Unclear Photo');
  assert.equal(unclearBody.verification.kycStatus, 'Manual Review');

  // G. Valid PDF Secure QR + normalized name ("Mr. ARUN   KUMAR") + matching portrait -> Verified!
  const validPdfDigits = buildSignedSecureQrPayload({
    name: 'Mr. ARUN   KUMAR',
    referenceId: '432120261204101500000',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: trustedPrivateKeyPem,
  });
  const validPdfBuf = await buildQrPdfBuffer(validPdfDigits);
  const verifiedRes = await fetch(
    `${baseUrl}/customers/${customerAId}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerUserToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'eaadhaar.pdf',
          mimeType: 'application/pdf',
          dataUrl: toDataUrl(validPdfBuf, 'application/pdf'),
        },
        customerPhoto: {
          fileName: 'portrait.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    }
  );
  assert.equal(verifiedRes.status, 201);
  const verBody = await verifiedRes.json();
  assert.equal(verBody.verification.qrDetected, true);
  assert.equal(verBody.verification.signatureVerified, true);
  assert.equal(verBody.verification.authenticityStatus, 'Verified');
  assert.equal(verBody.verification.certificateStatus, 'Valid');
  assert.ok(verBody.verification.certificateName.includes('test_uidai.cer'));
  assert.ok(verBody.verification.certificateValidTo);
  assert.equal(verBody.verification.aadhaarNumberMasked, '********4321');
  assert.equal(verBody.verification.nameMatchStatus, 'Matched');
  assert.equal(verBody.verification.photoMatchStatus, 'Matched');
  assert.equal(verBody.verification.kycStatus, 'Verified');
  assert.equal(verBody.customer.kycStatus, 'Verified');

  // Verify encrypted storage & authorized secure file streaming
  const [[rawRow]] = await dbConn.query(
    `SELECT aadhaar_storage_key FROM aadhaar_kyc_verifications WHERE id = ?`,
    [verBody.verification.id]
  );
  const encPath = path.resolve(
    __dirname,
    '../storage/kyc/aadhaar',
    rawRow.aadhaar_storage_key
  );
  const diskBytes = await fsPromises.readFile(encPath);
  assert.equal(diskBytes.subarray(0, 7).toString('ascii'), 'LPMENC1');

  const fileRes = await fetch(
    `${baseUrl}/customers/${customerAId}/aadhaar-kyc/${verBody.verification.id}/file?kind=extracted_photo`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(fileRes.status, 200);
  assert.equal(fileRes.headers.get('content-type'), 'image/png');
});

test('3. Enforces Admin review audit trail, document purge, and Loan Creation restrictions across non-Verified KYC statuses', async () => {
  // Customer B currently sits in Manual Review -> Loan creation MUST fail
  const blockedLoanRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      customerId: customerBId,
      loanTypeId,
      principalAmount: 10000,
      interestTypeId,
      interestRate: 12,
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId,
      loanTenure: 6,
      numberOfInstallments: 6,
      loanStartDate: '2026-12-04',
      firstRepaymentDate: '2027-01-04',
      preferredDisbursementMethodId: paymentMethodId,
    }),
  });
  assert.equal(blockedLoanRes.status, 400);
  const blockedLoanBody = await blockedLoanRes.json();
  assert.match(blockedLoanBody.message, /Verified KYC/i);

  // Customer C is Pending/Not Submitted -> Loan creation MUST also fail
  const pendingLoanRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      customerId: customerCId,
      loanTypeId,
      principalAmount: 10000,
      interestTypeId,
      interestRate: 12,
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId,
      loanTenure: 6,
      numberOfInstallments: 6,
      loanStartDate: '2026-12-04',
      firstRepaymentDate: '2027-01-04',
      preferredDisbursementMethodId: paymentMethodId,
    }),
  });
  assert.equal(pendingLoanRes.status, 400);

  // Find latest verification ID for Customer B (Manual Review)
  const profB = await (
    await fetch(`${baseUrl}/customers/${customerBId}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  const verBId = profB.aadhaarVerifications[0].id;

  // Non-Admin (Collector) blocked from Admin review
  const colReviewDenied = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc/${verBId}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${collectorToken}`,
      },
      body: JSON.stringify({ action: 'approve', remarks: 'Trying to approve' }),
    }
  );
  assert.equal(colReviewDenied.status, 403);

  // Admin reject without reason rejected (400)
  const rejectNoReason = await fetch(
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
  assert.equal(rejectNoReason.status, 400);

  // Admin approves Manual Review -> Verified + audit trail recorded
  const approveRes = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc/${verBId}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'approve',
        remarks: 'Physically verified Aadhaar original and photo clarity.',
      }),
    }
  );
  assert.equal(approveRes.status, 200);
  const appBody = await approveRes.json();
  assert.equal(appBody.customer.kycStatus, 'Verified');
  assert.equal(appBody.aadhaarVerifications[0].reviewedByName, 'KYC Admin');
  assert.ok(appBody.aadhaarVerifications[0].reviewedAt);

  // Admin purges sensitive files -> files removed from disk cleanly while verdict kept
  const purgeRes = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc/${verBId}/documents`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(purgeRes.status, 200);
  const purgedFileCheck = await fetch(
    `${baseUrl}/customers/${customerBId}/aadhaar-kyc/${verBId}/file?kind=aadhaar`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(purgedFileCheck.status, 404);

  // Verified Customer A is allowed to create a Draft loan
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
      loanStartDate: '2026-12-04',
      firstRepaymentDate: '2027-01-04',
      preferredDisbursementMethodId: paymentMethodId,
    }),
  });
  assert.equal(allowedLoanRes.status, 201);
});

test('4. Add Customer accepts Aadhaar front-side (PDF/JPG/JPEG/PNG) + separate Customer Photo without back side and auto-verifies / routes to Manual Review', async () => {
  env.uidaiCertsDir = certTempDir;

  // Ensure active Aadhaar Document Type exists in Master Data
  await dbConn.query(
    `INSERT IGNORE INTO master_document_types (name, code, is_mandatory, is_active)
     VALUES ('Aadhaar Card', 'AADHAAR', 1, 1)`
  );
  const [[aadhaarDocType]] = await dbConn.query(
    `SELECT id FROM master_document_types WHERE code = 'AADHAAR' LIMIT 1`
  );

  // Reject WEBP for Aadhaar front-side document
  const fakeWebp = Buffer.from('RIFF\x00\x00\x00\x00WEBP');
  const badMimeCreate = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Vikram Patel',
      mobileNumber: '9876540081',
      aadhaarConsentAccepted: true,
      kycDocuments: [
        {
          documentTypeId: aadhaarDocType.id,
          documentNumber: '555566667777',
          fileName: 'aadhaar.webp',
          mimeType: 'image/webp',
          fileDataBase64: toDataUrl(fakeWebp, 'image/webp'),
        },
      ],
      customerPhoto: {
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
      },
    }),
  });
  assert.equal(badMimeCreate.status, 400);

  // Add Customer with front-side PDF Secure QR (NO back side!) + Customer Photo -> Verified
  const digits = buildSignedSecureQrPayload({
    name: 'Vikram Patel',
    referenceId: '777720261204101500000',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: trustedPrivateKeyPem,
  });
  const pdfBuf = await buildQrPdfBuffer(digits);

  const verifiedCreate = await fetch(`${baseUrl}/customers`, {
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
          fileDataBase64: toDataUrl(pdfBuf, 'application/pdf'),
        },
      ],
      customerPhoto: {
        fileName: 'vikram-photo.jpg',
        mimeType: 'image/jpeg',
        dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
      },
    }),
  });
  assert.equal(verifiedCreate.status, 201);
  const verCreatedBody = await verifiedCreate.json();
  assert.equal(verCreatedBody.customer.kycStatus, 'Verified');

  // Add Customer with front-side PNG missing QR + Customer Photo -> Manual Review (never auto-verified!)
  const noQrPng = await buildBlankPdfBuffer();
  const manualCreate = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Karthik Rao',
      mobileNumber: '9876540083',
      aadhaarConsentAccepted: true,
      kycDocuments: [
        {
          documentTypeId: aadhaarDocType.id,
          documentNumber: '888899990000',
          fileName: 'karthik-aadhaar-front.pdf',
          mimeType: 'application/pdf',
          fileDataBase64: toDataUrl(noQrPng, 'application/pdf'),
        },
      ],
      customerPhoto: {
        fileName: 'karthik-photo.jpg',
        mimeType: 'image/jpeg',
        dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
      },
    }),
  });
  assert.equal(manualCreate.status, 201);
  const manCreatedBody = await manualCreate.json();
  assert.equal(manCreatedBody.customer.kycStatus, 'Manual Review');

  // Also verify single-A spelling ("Aadhar card" / "AADHAR_CARD") triggers Aadhaar KYC pipeline
  // and transitions to Manual Review when UIDAI certs are unconfigured (never stuck Pending Verification)
  env.uidaiCertsDir = path.join(os.tmpdir(), 'missing-uidai-certs-dir-test');
  await dbConn.query(
    `UPDATE master_document_types SET is_mandatory = 0 WHERE id = ?`,
    [aadhaarDocType.id]
  );
  try {
    await dbConn.query(
      `INSERT INTO master_document_types (name, code, is_mandatory, is_active)
       VALUES ('Aadhar card', 'AADHAR_CARD', 1, 1)
       ON DUPLICATE KEY UPDATE is_mandatory = 1, is_active = 1`
    );
    const [[aadharAltType]] = await dbConn.query(
      `SELECT id FROM master_document_types WHERE code = 'AADHAR_CARD' LIMIT 1`
    );
    const metaListRes = await fetch(`${baseUrl}/customers`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(metaListRes.status, 200);
    const metaListBody = await metaListRes.json();
    const altTypeMeta = (metaListBody.documentTypes || []).find(
      (dt) => dt.id === aadharAltType.id
    );
    assert.equal(altTypeMeta?.rule?.key, 'aadhaar');
    assert.equal(altTypeMeta?.rule?.supportsBackSide, false);

    const altCreate = await fetch(`${baseUrl}/customers`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        fullName: 'Vikram Patel',
        mobileNumber: '9876540084',
        aadhaarConsentAccepted: true,
        kycDocuments: [
          {
            documentTypeId: aadharAltType.id,
            documentNumber: '999988887777',
            fileName: 'aadhar-front.pdf',
            mimeType: 'application/pdf',
            fileDataBase64: toDataUrl(pdfBuf, 'application/pdf'),
          },
        ],
        customerPhoto: {
          fileName: 'aadhar-photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    });
    assert.equal(altCreate.status, 201);
    const altCreatedBody = await altCreate.json();
    assert.equal(altCreatedBody.customer.kycStatus, 'Pre-check Passed');
  } finally {
    await dbConn.query(
      `UPDATE master_document_types SET is_mandatory = 0 WHERE code = 'AADHAR_CARD'`
    );
    await dbConn.query(
      `UPDATE master_document_types SET is_mandatory = 1 WHERE id = ?`,
      [aadhaarDocType.id]
    );
    env.uidaiCertsDir = certTempDir;
  }
});

test('5. Enforces strict certificate trust/expiry/purpose policy, malformed QR rejection, and DOB comparison', async () => {
  const [[aadhaarDocType]] = await dbConn.query(
    `SELECT id FROM master_document_types WHERE code = 'AADHAAR' LIMIT 1`
  );

  // A. Unpinned certificate dropped in certs dir MUST NOT be auto-trusted -> Manual Review (Untrusted)
  const unpinnedDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'uidai-unpinned-'));
  const unpinnedCert = createEphemeralTestX509({ cn: 'Rogue Cert' });
  await fsPromises.writeFile(path.join(unpinnedDir, 'unpinned.cer'), unpinnedCert.certDer);

  // Temporarily make Aadhaar doc optional or supply it directly
  const unpinnedDigits = buildSignedSecureQrPayload({
    name: 'Meera Nair',
    dob: '14-05-1990',
    referenceId: '111120261204101500000',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: unpinnedCert.privateKeyPem,
  });
  const unpinnedPdf = await buildQrPdfBuffer(unpinnedDigits);
  env.uidaiCertsDir = unpinnedDir;
  try {
    const unpinnedRes = await fetch(`${baseUrl}/customers/${customerCId}/aadhaar-kyc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'unpinned.pdf',
          mimeType: 'application/pdf',
          dataUrl: toDataUrl(unpinnedPdf, 'application/pdf'),
        },
        customerPhoto: {
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    });
    assert.equal(unpinnedRes.status, 201);
    const unpinnedBody = await unpinnedRes.json();
    assert.equal(unpinnedBody.verification.authenticityStatus, 'Integration Required');
    assert.equal(unpinnedBody.verification.certificateStatus, 'Untrusted');
    assert.equal(unpinnedBody.verification.signatureVerified, false);
    assert.equal(unpinnedBody.verification.kycStatus, 'Pre-check Passed');
    assert.equal(unpinnedBody.verification.uidaiQrStatus, 'Pending');
  } finally {
    await fsPromises.rm(unpinnedDir, { recursive: true, force: true }).catch(() => {});
  }

  // B. Expired pinned certificate MUST be rejected -> Manual Review (Expired)
  const expiredDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'uidai-expired-'));
  const expiredCert = createEphemeralTestX509({
    cn: 'UIDAI Expired Secure QR',
    validFromUtc: '200101000000Z',
    validToUtc: '240101000000Z',
  });
  await fsPromises.writeFile(path.join(expiredDir, 'expired_qr.cer'), expiredCert.certDer);
  await fsPromises.writeFile(
    path.join(expiredDir, 'trusted-certificates.json'),
    JSON.stringify({
      certificates: [
        { fileName: 'expired_qr.cer', sha256: expiredCert.sha256, purpose: 'secure_qr' },
      ],
    })
  );
  const expiredDigits = buildSignedSecureQrPayload({
    name: 'Meera Nair',
    dob: '14-05-1990',
    referenceId: '111120261204101500000',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: expiredCert.privateKeyPem,
  });
  const expiredPng = await buildQrPngBuffer(expiredDigits);
  env.uidaiCertsDir = expiredDir;
  try {
    const expiredRes = await fetch(`${baseUrl}/customers/${customerCId}/aadhaar-kyc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'expired.png',
          mimeType: 'image/png',
          dataUrl: toDataUrl(expiredPng, 'image/png'),
        },
        customerPhoto: {
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    });
    assert.equal(expiredRes.status, 201);
    const expiredBody = await expiredRes.json();
    assert.equal(expiredBody.verification.authenticityStatus, 'Integration Required');
    assert.equal(expiredBody.verification.certificateStatus, 'Expired');
    assert.equal(expiredBody.verification.signatureVerified, false);
    assert.equal(expiredBody.verification.kycStatus, 'Pre-check Passed');
    assert.equal(expiredBody.verification.uidaiQrStatus, 'Pending');
  } finally {
    await fsPromises.rm(expiredDir, { recursive: true, force: true }).catch(() => {});
  }

  // C. Wrong-purpose substitute certificates (PID encryption & Offline e-KYC XML) MUST be rejected -> Manual Review (Wrong Purpose)
  const subDir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'uidai-substitute-'));
  const subCert = createEphemeralTestX509({ cn: 'UIDAI Offline Key' });
  await fsPromises.writeFile(
    path.join(subDir, 'uidai_offline_publickey_2026.cer'),
    subCert.certDer
  );
  await fsPromises.writeFile(
    path.join(subDir, 'trusted-certificates.json'),
    JSON.stringify({
      certificates: [
        {
          fileName: 'uidai_offline_publickey_2026.cer',
          sha256: subCert.sha256,
          purpose: 'secure_qr',
        },
      ],
    })
  );
  env.uidaiCertsDir = subDir;
  try {
    const subRes = await fetch(`${baseUrl}/customers/${customerCId}/aadhaar-kyc`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'sub.pdf',
          mimeType: 'application/pdf',
          dataUrl: toDataUrl(unpinnedPdf, 'application/pdf'),
        },
        customerPhoto: {
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    });
    assert.equal(subRes.status, 201);
    const subBody = await subRes.json();
    assert.equal(subBody.verification.authenticityStatus, 'Integration Required');
    assert.equal(subBody.verification.certificateStatus, 'Wrong Purpose');
    assert.equal(subBody.verification.signatureVerified, false);
    assert.equal(subBody.verification.kycStatus, 'Pre-check Passed');
    assert.equal(subBody.verification.uidaiQrStatus, 'Pending');
  } finally {
    await fsPromises.rm(subDir, { recursive: true, force: true }).catch(() => {});
  }

  // Restore valid pinned test cert for malformed QR & DOB matching checks
  env.uidaiCertsDir = certTempDir;

  // D. Malformed UIDAI Secure QR numeric payload -> Invalid Signature -> Failed
  const malformedDigits = '9'.repeat(220);
  const malformedPng = await buildQrPngBuffer(malformedDigits);
  const malformedRes = await fetch(`${baseUrl}/customers/${customerCId}/aadhaar-kyc`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      consentAccepted: true,
      aadhaarFile: {
        fileName: 'malformed.png',
        mimeType: 'image/png',
        dataUrl: toDataUrl(malformedPng, 'image/png'),
      },
      customerPhoto: {
        fileName: 'photo.jpg',
        mimeType: 'image/jpeg',
        dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
      },
    }),
  });
  assert.equal(malformedRes.status, 201);
  const malformedBody = await malformedRes.json();
  assert.equal(malformedBody.verification.authenticityStatus, 'Invalid Signature');
  assert.equal(malformedBody.verification.kycStatus, 'Rejected');

  // E. DOB mismatch on Add Customer (Name & Photo match, Signature valid, DOB differs) -> Failed
  const dobMatchDigits = buildSignedSecureQrPayload({
    name: 'Ananya Verma',
    dob: '14-05-1990',
    referenceId: '222220261204101500000',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: trustedPrivateKeyPem,
  });
  const dobPdfBuf = await buildQrPdfBuffer(dobMatchDigits);

  const dobMismatchRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Ananya Verma',
      mobileNumber: '9876540085',
      dateOfBirth: '1991-08-20',
      aadhaarConsentAccepted: true,
      kycDocuments: [
        {
          documentTypeId: aadhaarDocType.id,
          documentNumber: '222233334444',
          fileName: 'ananya-aadhaar.pdf',
          mimeType: 'application/pdf',
          fileDataBase64: toDataUrl(dobPdfBuf, 'application/pdf'),
        },
      ],
      customerPhoto: {
        fileName: 'ananya-photo.jpg',
        mimeType: 'image/jpeg',
        dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
      },
    }),
  });
  assert.equal(dobMismatchRes.status, 201);
  const dobMismatchBody = await dobMismatchRes.json();
  assert.equal(dobMismatchBody.customer.kycStatus, 'Rejected');

  // Verify stored DOB mismatch detail via Customer Profile API
  const profRes = await fetch(
    `${baseUrl}/customers/${dobMismatchBody.customer.id}`,
    { headers: { Authorization: `Bearer ${adminToken}` } }
  );
  assert.equal(profRes.status, 200);
  const profBody = await profRes.json();
  assert.equal(profBody.aadhaarVerifications[0].dobMatchStatus, 'Mismatch');
  assert.equal(profBody.aadhaarVerifications[0].aadhaarVerifiedDob, '1990-05-14');
  assert.equal(profBody.aadhaarVerifications[0].customerRegisteredDob, '1991-08-20');

  // F. DOB match -> Verified
  const dobOkRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Ananya Verma',
      mobileNumber: '9876540086',
      dateOfBirth: '1990-05-14',
      aadhaarConsentAccepted: true,
      kycDocuments: [
        {
          documentTypeId: aadhaarDocType.id,
          documentNumber: '222233334445',
          fileName: 'ananya-aadhaar-ok.pdf',
          mimeType: 'application/pdf',
          fileDataBase64: toDataUrl(dobPdfBuf, 'application/pdf'),
        },
      ],
      customerPhoto: {
        fileName: 'ananya-photo.jpg',
        mimeType: 'image/jpeg',
        dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
      },
    }),
  });
  assert.equal(dobOkRes.status, 201);
  const dobOkBody = await dobOkRes.json();
  assert.equal(dobOkBody.customer.kycStatus, 'Verified');
});

test('6. Interim free KYC workflow: invalid PDF, missing photo, local PDF text pre-check, UIDAI QR Reader gate, and no Admin bypass', async () => {
  env.uidaiCertsDir = path.join(os.tmpdir(), 'missing-uidai-certs-interim');
  const [[aadhaarDocType]] = await dbConn.query(
    `SELECT id FROM master_document_types WHERE code = 'AADHAAR' LIMIT 1`
  );

  // Create customer via Add Customer with corrupted/invalid PDF + missing customer photo -> Manual Review
  const corruptPdf = Buffer.from('%PDF-1.4\n%%%CORRUPT_BINARY_DATA%%%');
  const corruptCreate = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Ramesh Kannan',
      mobileNumber: '9876540091',
      aadhaarConsentAccepted: true,
      kycDocuments: [
        {
          documentTypeId: aadhaarDocType.id,
          documentNumber: '333344445555',
          fileName: 'corrupt-aadhaar.pdf',
          mimeType: 'application/pdf',
          fileDataBase64: toDataUrl(corruptPdf, 'application/pdf'),
        },
      ],
    }),
  });
  assert.equal(corruptCreate.status, 201);
  const corruptCust = (await corruptCreate.json()).customer;
  assert.equal(corruptCust.kycStatus, 'Manual Review');

  const rameshProfile = await (
    await fetch(`${baseUrl}/customers/${corruptCust.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  const corruptVer = rameshProfile.aadhaarVerifications[0];
  assert.equal(corruptVer.precheckStatus, 'Manual Review');
  assert.equal(corruptVer.uidaiQrStatus, 'Pending');
  // Aadhaar number MUST stay masked even for Admin
  assert.equal(rameshProfile.kycDocuments[0].documentNumber, '********5555');

  // Existing legacy approve endpoint MUST NOT bypass Aadhaar UIDAI verification
  const legacyBypassRes = await fetch(
    `${baseUrl}/customers/${corruptCust.id}/kyc/${rameshProfile.kycDocuments[0].id}/approve`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
    }
  );
  assert.equal(legacyBypassRes.status, 400);

  // Direct Aadhaar approve WITHOUT uidaiQrStatus === 'Verified' MUST also be blocked (400)
  const unverifiedApproveRes = await fetch(
    `${baseUrl}/customers/${corruptCust.id}/aadhaar-kyc/${corruptVer.id}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'approve',
        remarks: 'Trying to approve without UIDAI QR check',
      }),
    }
  );
  assert.equal(unverifiedApproveRes.status, 400);

  // Admin records Official UIDAI QR Reader result = Failed -> Rejected
  const recordFailRes = await fetch(
    `${baseUrl}/customers/${corruptCust.id}/aadhaar-kyc/${corruptVer.id}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'record_qr',
        uidaiQrStatus: 'Failed',
        remarks: 'UIDAI QR Reader confirmed QR is missing/unreadable.',
      }),
    }
  );
  assert.equal(recordFailRes.status, 200);
  const failBody = await recordFailRes.json();
  assert.equal(failBody.customer.kycStatus, 'Rejected');
  assert.equal(failBody.aadhaarVerifications[0].uidaiQrStatus, 'Failed');
  assert.equal(failBody.aadhaarVerifications[0].uidaiQrVerifiedByName, 'KYC Admin');

  // Valid PDF with readable text layer + no QR + missing photo -> PDF text pre-check extracts name cleanly -> Manual Review
  const { PDFDocument: PdfLibDoc } = require('pdf-lib');
  const textPdfDoc = await PdfLibDoc.create();
  const page = textPdfDoc.addPage([595, 842]);
  page.drawText('Government of India\nRamesh Kannan\nDOB: 12-03-1992\nGender: Male\n1234 5678 9012', {
    x: 60,
    y: 700,
    size: 14,
  });
  const textPdfBuf = Buffer.from(await textPdfDoc.save());

  const noPhotoRes = await fetch(
    `${baseUrl}/customers/${corruptCust.id}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'text-only.pdf',
          mimeType: 'application/pdf',
          dataUrl: toDataUrl(textPdfBuf, 'application/pdf'),
        },
      }),
    }
  );
  assert.equal(noPhotoRes.status, 201);
  const noPhotoBody = await noPhotoRes.json();
  assert.equal(noPhotoBody.verification.pdfTextExtracted, true);
  assert.equal(noPhotoBody.verification.extractedTextName, 'Ramesh Kannan');
  assert.equal(noPhotoBody.verification.nameMatchStatus, 'Matched');
  assert.equal(noPhotoBody.verification.aadhaarNumberMasked, '********9012');
  assert.equal(noPhotoBody.verification.kycStatus, 'Manual Review');

  // Name mismatch in interim mode -> Manual Review (not Pre-check Passed, not Verified)
  const misInterimDigits = buildSignedSecureQrPayload({
    name: 'Totally Different Name',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: trustedPrivateKeyPem,
  });
  const misInterimPdf = await buildQrPdfBuffer(misInterimDigits);
  const misInterimRes = await fetch(
    `${baseUrl}/customers/${corruptCust.id}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'mismatch-qr.pdf',
          mimeType: 'application/pdf',
          dataUrl: toDataUrl(misInterimPdf, 'application/pdf'),
        },
        customerPhoto: {
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    }
  );
  assert.equal(misInterimRes.status, 201);
  const misInterimBody = await misInterimRes.json();
  assert.equal(misInterimBody.verification.nameMatchStatus, 'Mismatch');
  assert.equal(misInterimBody.verification.precheckStatus, 'Manual Review');
  assert.equal(misInterimBody.verification.kycStatus, 'Manual Review');

  // Matching interim PDF Secure QR + Name + Photo -> Pre-check Passed -> Admin records Official UIDAI QR = Verified -> Verified!
  const passInterimDigits = buildSignedSecureQrPayload({
    name: 'Ramesh Kannan',
    photoBuffer: portraitAQrPhotoBuf,
    privateKeyPem: trustedPrivateKeyPem,
  });
  const passInterimPdf = await buildQrPdfBuffer(passInterimDigits);
  const passPreRes = await fetch(
    `${baseUrl}/customers/${corruptCust.id}/aadhaar-kyc`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        consentAccepted: true,
        aadhaarFile: {
          fileName: 'pass-precheck.pdf',
          mimeType: 'application/pdf',
          dataUrl: toDataUrl(passInterimPdf, 'application/pdf'),
        },
        customerPhoto: {
          fileName: 'photo.jpg',
          mimeType: 'image/jpeg',
          dataUrl: toDataUrl(portraitAPhotoBuf, 'image/jpeg'),
        },
      }),
    }
  );
  assert.equal(passPreRes.status, 201);
  const passPreBody = await passPreRes.json();
  assert.equal(passPreBody.verification.precheckStatus, 'Pre-check Passed');
  assert.equal(passPreBody.verification.kycStatus, 'Pre-check Passed');
  assert.equal(passPreBody.verification.uidaiQrStatus, 'Pending');

  const verifyWithUidaiQrRes = await fetch(
    `${baseUrl}/customers/${corruptCust.id}/aadhaar-kyc/${passPreBody.verification.id}/review`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({
        action: 'approve',
        uidaiQrStatus: 'Verified',
        remarks: 'Verified externally via official UIDAI QR Code Reader.',
      }),
    }
  );
  assert.equal(verifyWithUidaiQrRes.status, 200);
  const finalVerifiedBody = await verifyWithUidaiQrRes.json();
  assert.equal(finalVerifiedBody.customer.kycStatus, 'Verified');
  assert.equal(finalVerifiedBody.aadhaarVerifications[0].uidaiQrStatus, 'Verified');
  assert.equal(finalVerifiedBody.aadhaarVerifications[0].uidaiQrVerifiedByName, 'KYC Admin');
  assert.ok(finalVerifiedBody.aadhaarVerifications[0].uidaiQrVerifiedAt);

  env.uidaiCertsDir = certTempDir;
});
