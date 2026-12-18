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
const accountModel = require('../src/models/accountModel');
const app = require('../src/app');
const {
  assertSafeTestDatabase,
  safeResetTestDatabase,
} = require('../src/utils/testDbGuard');

const TEST_DB = 'loan_pro_test';
const KYC_STORAGE_ROOT = path.resolve(__dirname, '../storage/kyc');
const SAMPLE_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function getTodayYmd() {
  const dt = new Date();
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

let server;
let baseUrl;
let dbConn;

let adminToken;
let managerToken;
let collectorToken;
let customerToken;

let docTypeId;
let loanTypeId;
let flatInterestId;
let monthlyFreqId;
let cashMethodId;
let bankMethodId;

const cleanupCustomerIds = [];

async function loginAs(identifier, password = 'Strong@123') {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier, password }),
  });
  const body = await res.json();
  assert.equal(res.status, 200, `Login failed: ${body.message}`);
  return { token: body.accessToken, user: body.user };
}

test.before(async () => {
  assertSafeTestDatabase(TEST_DB, 'accounts test suite setup');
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
  await dbConn.query('DELETE FROM master_loan_types');
  await dbConn.query('DELETE FROM master_document_types');
  await dbConn.query('DELETE FROM role_permissions');
  await dbConn.query('DELETE FROM roles WHERE is_system = 0');
  await seedRolesAndPermissions(dbConn);

  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      baseUrl = `http://127.0.0.1:${addr.port}/api`;
      resolve();
    });
  });

  const setupRes = await fetch(`${baseUrl}/setup/initialize`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company: {
        name: 'Loan Pro Management',
        mobile: '9876543210',
        address: '10 Anna Salai, Chennai',
      },
      admin: {
        fullName: 'Accounts Admin',
        username: 'acc_admin',
        mobile: '9876543211',
        password: 'StrongPassword@123',
      },
    }),
  });
  assert.equal(setupRes.status, 201);

  const adminLogin = await loginAs('acc_admin', 'StrongPassword@123');
  adminToken = adminLogin.token;
  const companyId = adminLogin.user.companyId;

  const staffHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `INSERT INTO users (company_id, full_name, username, mobile_number, password_hash, role, status)
     VALUES
       (?, 'Accounts Manager', 'acc_manager', '9876577001', ?, 'Manager', 'Active'),
       (?, 'Accounts Collector', 'acc_collector', '9876577002', ?, 'Collector', 'Active')`,
    [companyId, staffHash, companyId, staffHash]
  );

  managerToken = (await loginAs('acc_manager')).token;
  collectorToken = (await loginAs('acc_collector')).token;

  const [[flatRow]] = await dbConn.query(
    `SELECT id FROM master_interest_types WHERE code = 'FLAT' LIMIT 1`
  );
  const [[monthlyRow]] = await dbConn.query(
    `SELECT id FROM master_repayment_frequencies WHERE code = 'MONTHLY' LIMIT 1`
  );
  const [[cashRow]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE code = 'CASH' LIMIT 1`
  );
  const [[bankRow]] = await dbConn.query(
    `SELECT id FROM master_payment_methods WHERE code = 'BANK' LIMIT 1`
  );
  flatInterestId = flatRow.id;
  monthlyFreqId = monthlyRow.id;
  cashMethodId = cashRow.id;
  bankMethodId = bankRow.id;

  const ltRes = await fetch(`${baseUrl}/master-data/loan-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      name: 'Micro Business Loan',
      description: 'Accounts integration product',
    }),
  });
  loanTypeId = (await ltRes.json()).item.id;

  const docRes = await fetch(`${baseUrl}/master-data/document-types`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({ name: 'Aadhaar Card', description: 'KYC ID' }),
  });
  docTypeId = (await docRes.json()).item.id;
});

test.after(async () => {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  for (const cid of cleanupCustomerIds) {
    await fs.rm(path.join(KYC_STORAGE_ROOT, String(cid)), {
      recursive: true,
      force: true,
    });
  }
  if (dbConn) {
    await dbConn.end();
  }
  await closeDatabasePool();
});

test('1. Integrates deposits, loan disbursement + processing fees, collections principal vs interest, expenses, transfers, P&L, and duplicate protection', async () => {
  // Fetch initial cash-bank accounts
  const cb0 = await (
    await fetch(`${baseUrl}/accounts/cash-bank`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  const cashAcc = cb0.accounts.find((a) => a.accountCode === 'CASH');
  const bankAcc = cb0.accounts.find((a) => a.accountCode === 'BANK');
  assert.ok(cashAcc && bankAcc);

  // Deposit ₹50,000 into Cash (must increase Cash & Available Balance without counting as Income/Expense)
  const depRes = await fetch(`${baseUrl}/accounts/cash-bank/deposit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      accountId: cashAcc.id,
      amount: '50000',
      date: getTodayYmd(),
      description: 'Initial operating capital',
      idempotencyKey: 'dep-init-1',
    }),
  });
  assert.equal(depRes.status, 201);

  // Duplicate idempotencyKey rejected cleanly
  const dupDep = await fetch(`${baseUrl}/accounts/cash-bank/deposit`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      accountId: cashAcc.id,
      amount: '50000',
      date: getTodayYmd(),
      idempotencyKey: 'dep-init-1',
    }),
  });
  assert.equal(dupDep.status, 409);

  // Create verified customer, approve & disburse ₹10,000 loan with ₹500 flat processing fee via Cash -> net Cash outflow ₹9,500
  const custRes = await fetch(`${baseUrl}/customers`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fullName: 'Arvind Ledger Borrower',
      mobileNumber: '9876588001',
      username: 'acc_cust_arvind',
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
  const cust = (await custRes.json()).customer;
  cleanupCustomerIds.push(cust.id);

  const custHash = await bcrypt.hash('Strong@123', 10);
  await dbConn.query(
    `UPDATE users SET password_hash = ?, force_password_change = 0 WHERE username = 'acc_cust_arvind'`,
    [custHash]
  );
  customerToken = (await loginAs('acc_cust_arvind')).token;

  const prof = await (
    await fetch(`${baseUrl}/customers/${cust.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  await fetch(`${baseUrl}/customers/${cust.id}/kyc/${prof.kycDocuments[0].id}/verify`, {
    method: 'PATCH',
    headers: { Authorization: `Bearer ${adminToken}` },
  });

  // 10,000 principal, 24% Yearly Flat for 2 Monthly installments => total interest = 400 -> each installment = 5,000 principal + 200 interest = 5,200 total
  const loanRes = await fetch(`${baseUrl}/loans`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      customerId: cust.id,
      loanTypeId,
      interestType: 'Flat',
      interestTypeId: flatInterestId,
      principalAmount: '10000',
      interestRate: '24',
      interestRatePeriod: 'Yearly',
      repaymentFrequencyId: monthlyFreqId,
      loanTenure: 2,
      numberOfInstallments: 2,
      loanStartDate: getTodayYmd(),
      firstRepaymentDate: getTodayYmd(),
      processingFeeType: 'flat',
      processingFeeRate: '500',
      preferredDisbursementMethodId: cashMethodId,
      submitForApproval: true,
    }),
  });
  assert.equal(loanRes.status, 201);
  const loan = (await loanRes.json()).loan;

  await fetch(`${baseUrl}/loans/${loan.id}/approve`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  await fetch(`${baseUrl}/loans/${loan.id}/disbursement-pending`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  const disbRes = await fetch(`${baseUrl}/loans/${loan.id}/disburse`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      paymentMethodId: cashMethodId,
      disbursementDate: getTodayYmd(),
    }),
  });
  assert.equal(disbRes.status, 200);
  const actData = await (
    await fetch(`${baseUrl}/loans/${loan.id}/activate`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();

  // Check Accounts after disbursement: Cash = 50,000 - 10,000 + 500 = 40,500; Total Income = 500
  const ovAfterDisb = await (
    await fetch(`${baseUrl}/accounts/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(ovAfterDisb.summary.availableBalance, 40500);
  assert.equal(ovAfterDisb.summary.totalIncome, 500);

  // Collect Installment #1 in full (5,200 = 5,000 Principal + 200 Interest) via Cash
  const inst1 = actData.schedule[0];
  assert.equal(inst1.principalDue, 5000);
  assert.equal(inst1.interestDue, 200);
  const payRes = await fetch(`${baseUrl}/collections/payments`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      scheduleId: inst1.id,
      paymentAmount: '5200',
      paymentDate: getTodayYmd(),
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(payRes.status, 201);

  // Re-running sync must NOT create duplicate entries!
  await accountModel.syncHistoricalLoansAndCollections(pool);

  const ovAfterPay = await (
    await fetch(`${baseUrl}/accounts/overview`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  // Income = 500 (Processing Fee) + 200 (Loan Interest) = 700 (5000 principal excluded from Total Income!)
  assert.equal(ovAfterPay.summary.totalIncome, 700);
  // Available Balance = 40,500 + 5,200 = 45,700
  assert.equal(ovAfterPay.summary.availableBalance, 45700);
  // Money Received = Deposit 50,000 + Fee 500 + Principal 5,000 + Interest 200 = 55,700
  assert.equal(ovAfterPay.summary.moneyReceived, 55700);

  // Manual Income blocked from using "Principal Repayment" category
  const badInc = await fetch(`${baseUrl}/accounts/income`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      category: 'Principal Repayment',
      amount: '100',
      date: getTodayYmd(),
      paymentMethodId: cashMethodId,
    }),
  });
  assert.equal(badInc.status, 400);

  // Record Expense: ₹1,500 Office Rent via Cash
  const expRes = await fetch(`${baseUrl}/accounts/expenses`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${managerToken}`,
    },
    body: JSON.stringify({
      expenseCategory: 'Office Rent',
      amount: '1500',
      date: getTodayYmd(),
      paymentMethodId: cashMethodId,
      description: 'Monthly branch rent',
    }),
  });
  assert.equal(expRes.status, 201);

  // Transfer ₹10,000 Cash -> Bank Account (must NOT affect Income, Expenses, Profit, or Total Available Balance)
  const trfRes = await fetch(`${baseUrl}/accounts/cash-bank/transfer`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      fromAccountId: cashAcc.id,
      toAccountId: bankAcc.id,
      amount: '10000',
      date: getTodayYmd(),
      description: 'Bank deposit',
    }),
  });
  assert.equal(trfRes.status, 201);

  const cbAfterTrf = await (
    await fetch(`${baseUrl}/accounts/cash-bank`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  const cashAfter = cbAfterTrf.accounts.find((a) => a.id === cashAcc.id);
  const bankAfter = cbAfterTrf.accounts.find((a) => a.id === bankAcc.id);
  // Cash: 45,700 - 1,500 rent - 10,000 transfer = 34,200; Bank = 10,000; Combined = 44,200
  assert.equal(cashAfter.currentBalance, 34200);
  assert.equal(bankAfter.currentBalance, 10000);

  // Create new Bank account + verify opening balance adds cleanly
  const newAccRes = await fetch(`${baseUrl}/accounts/cash-bank/accounts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${adminToken}`,
    },
    body: JSON.stringify({
      accountName: 'HDFC Reserve Bank',
      accountType: 'Bank',
      openingBalance: '5000',
    }),
  });
  assert.equal(newAccRes.status, 201);

  // Profit & Loss Report: Income = 700, Expenses = 1,500, Net Profit/Loss = -800 (principal & transfer excluded!)
  const pl = await (
    await fetch(`${baseUrl}/accounts/profit-loss`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    })
  ).json();
  assert.equal(pl.totalIncome, 700);
  assert.equal(pl.totalExpenses, 1500);
  assert.equal(pl.netProfit, -800);
});

test('2. Enforces role-based permissions on Accounts endpoints', async () => {
  const colRes = await fetch(`${baseUrl}/accounts/overview`, {
    headers: { Authorization: `Bearer ${collectorToken}` },
  });
  assert.equal(colRes.status, 403);

  const custRes = await fetch(`${baseUrl}/accounts/overview`, {
    headers: { Authorization: `Bearer ${customerToken}` },
  });
  assert.equal(custRes.status, 403);

  const custPost = await fetch(`${baseUrl}/accounts/expenses`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${customerToken}`,
    },
    body: JSON.stringify({
      expenseCategory: 'Salary',
      amount: '100',
      date: getTodayYmd(),
      paymentMethodId: bankMethodId,
    }),
  });
  assert.equal(custPost.status, 403);
});
