const crypto = require('crypto');
const { pool } = require('../config/db');
const accountModel = require('../models/accountModel');
const {
  formatPaise,
  parseDecimalToScaledBigInt,
  parseYmdDate,
} = require('../utils/loanCalculator');
const { AppError } = require('../utils/validation');

function parsePositiveId(rawId, label = 'ID') {
  const num = Number(rawId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}.`, 400);
  }
  return num;
}

function getTodayYmd() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function trimOptional(val, maxLen = 255) {
  if (val === undefined || val === null) return '';
  return String(val).trim().slice(0, maxLen);
}

async function checkIdempotencyDuplicate(idempotencyKey, conn) {
  if (!idempotencyKey) return;
  const [[existing]] = await conn.query(
    'SELECT id, transaction_code FROM account_transactions WHERE idempotency_key = ? LIMIT 1',
    [idempotencyKey]
  );
  if (existing) {
    throw new AppError(
      `Duplicate financial transaction detected (${existing.transaction_code}).`,
      409
    );
  }
}

async function resolvePaymentAndAccount({ paymentMethodId, accountId }, conn) {
  let pmRow = null;
  if (paymentMethodId) {
    const pmId = parsePositiveId(paymentMethodId, 'Payment Method');
    const [[row]] = await conn.query(
      'SELECT id, name, code FROM master_payment_methods WHERE id = ? AND is_active = 1 LIMIT 1',
      [pmId]
    );
    if (!row) {
      throw new AppError('Selected Payment Method is invalid or inactive.', 400);
    }
    pmRow = row;
  }

  const parsedAccId = accountId ? parsePositiveId(accountId, 'Account') : null;
  const account = await accountModel.resolveFinancialAccount(
    { accountId: parsedAccId, paymentMethodId: pmRow?.id || null },
    conn
  );
  if (!account) {
    throw new AppError('No active Cash or Bank account found.', 400);
  }

  return {
    account,
    paymentMethodId: pmRow?.id || account.payment_method_id || null,
    paymentMethodName:
      pmRow?.name || account.payment_method_name || account.account_name,
  };
}

async function getOverview() {
  const [summary, accounts, metadata, recent] = await Promise.all([
    accountModel.getAccountsSummary(),
    accountModel.listFinancialAccounts(),
    accountModel.getAccountsMetadata(),
    accountModel.listTransactions({ page: 1, limit: 10 }),
  ]);

  return {
    summary,
    accounts,
    metadata,
    recentTransactions: recent.items,
  };
}

async function getTransactions({ query = {} }) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 50);

  const dateFrom = String(query.dateFrom || '').trim();
  const dateTo = String(query.dateTo || '').trim();
  if (dateFrom) parseYmdDate(dateFrom, 'From Date');
  if (dateTo) parseYmdDate(dateTo, 'To Date');

  const [list, metadata] = await Promise.all([
    accountModel.listTransactions({
      search: String(query.search || '').trim(),
      type: String(query.type || 'all').trim(),
      category: String(query.category || '').trim(),
      accountId: String(query.accountId || '').trim(),
      dateFrom,
      dateTo,
      page,
      limit,
    }),
    accountModel.getAccountsMetadata(),
  ]);

  return { ...list, metadata };
}

async function getProfitLoss({ query = {} }) {
  const dateFrom = String(query.dateFrom || '').trim();
  const dateTo = String(query.dateTo || '').trim();
  if (dateFrom) parseYmdDate(dateFrom, 'From Date');
  if (dateTo) parseYmdDate(dateTo, 'To Date');
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new AppError('From Date cannot be later than To Date.', 400);
  }

  return accountModel.getProfitAndLossReport({ dateFrom, dateTo });
}

async function getCashAndBank({ query = {} }) {
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 50);

  const [accounts, metadata, movements] = await Promise.all([
    accountModel.listFinancialAccounts(),
    accountModel.getAccountsMetadata(),
    accountModel.listTransactions({
      accountId: String(query.accountId || '').trim(),
      page,
      limit,
    }),
  ]);

  return {
    accounts,
    metadata,
    ...movements,
  };
}

async function recordIncome({ payload, auth, ipAddress, userAgent }) {
  const category = trimOptional(payload?.category, 100);
  if (!category) {
    throw new AppError('Income Category is required.', 400);
  }
  if (category.toLowerCase() === 'principal repayment') {
    throw new AppError(
      'Principal Repayment cannot be recorded as Business Income.',
      400
    );
  }

  const amountPaise = parseDecimalToScaledBigInt(
    payload?.amount,
    2,
    'Amount'
  );
  if (amountPaise <= 0n) {
    throw new AppError('Amount must be greater than zero.', 400);
  }

  const { ymd: date } = parseYmdDate(payload?.date || getTodayYmd(), 'Date');
  const description = trimOptional(payload?.description, 255) || category;
  const idempotencyKey = trimOptional(payload?.idempotencyKey, 100);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await checkIdempotencyDuplicate(idempotencyKey, conn);

    const { account, paymentMethodId, paymentMethodName } =
      await resolvePaymentAndAccount(
        {
          paymentMethodId: payload?.paymentMethodId,
          accountId: payload?.accountId,
        },
        conn
      );

    const entry = await accountModel.insertLedgerEntry(
      {
        transactionDate: date,
        transactionType: 'Income',
        category,
        description,
        amountDecimal: formatPaise(amountPaise),
        paymentMethodId,
        paymentMethodName,
        accountId: account.id,
        idempotencyKey: idempotencyKey || null,
        recordedBy: auth.userId,
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return entry;
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError('Duplicate income transaction detected.', 409);
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function recordExpense({ payload, auth, ipAddress, userAgent }) {
  const rawCategoryId = payload?.expenseCategoryId
    ? parsePositiveId(payload.expenseCategoryId, 'Expense Category')
    : null;
  let categoryName = trimOptional(
    payload?.expenseCategory || payload?.category,
    100
  );

  const amountPaise = parseDecimalToScaledBigInt(
    payload?.amount,
    2,
    'Amount'
  );
  if (amountPaise <= 0n) {
    throw new AppError('Amount must be greater than zero.', 400);
  }

  const { ymd: date } = parseYmdDate(payload?.date || getTodayYmd(), 'Date');
  const description = trimOptional(payload?.description, 255);
  const idempotencyKey = trimOptional(payload?.idempotencyKey, 100);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await checkIdempotencyDuplicate(idempotencyKey, conn);

    let resolvedCategoryId = null;
    if (rawCategoryId) {
      const [[catRow]] = await conn.query(
        'SELECT id, name FROM master_expense_categories WHERE id = ? AND is_active = 1 LIMIT 1',
        [rawCategoryId]
      );
      if (!catRow) {
        throw new AppError(
          'Selected Expense Category is invalid or inactive.',
          400
        );
      }
      resolvedCategoryId = catRow.id;
      categoryName = catRow.name;
    }

    if (!categoryName) {
      throw new AppError('Expense Category is required.', 400);
    }

    const { account, paymentMethodId, paymentMethodName } =
      await resolvePaymentAndAccount(
        {
          paymentMethodId: payload?.paymentMethodId,
          accountId: payload?.accountId,
        },
        conn
      );

    const entry = await accountModel.insertLedgerEntry(
      {
        transactionDate: date,
        transactionType: 'Expense',
        category: categoryName,
        description: description || categoryName,
        amountDecimal: formatPaise(amountPaise),
        paymentMethodId,
        paymentMethodName,
        accountId: account.id,
        expenseCategoryId: resolvedCategoryId,
        idempotencyKey: idempotencyKey || null,
        recordedBy: auth.userId,
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return entry;
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError('Duplicate expense transaction detected.', 409);
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function createAccount({ payload, auth, ipAddress, userAgent }) {
  const accountName = trimOptional(payload?.accountName, 120);
  if (!accountName || accountName.length < 2) {
    throw new AppError('Account Name is required (at least 2 characters).', 400);
  }
  const accountType = payload?.accountType === 'Cash' ? 'Cash' : 'Bank';
  const rawOpening =
    payload?.openingBalance === undefined ||
    payload?.openingBalance === null ||
    String(payload.openingBalance).trim() === ''
      ? '0'
      : payload.openingBalance;
  const openingPaise = parseDecimalToScaledBigInt(
    rawOpening,
    2,
    'Opening Balance'
  );

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await accountModel.ensureDefaultFinancialAccounts(conn);

    const [[dup]] = await conn.query(
      'SELECT id FROM financial_accounts WHERE LOWER(account_name) = LOWER(?) LIMIT 1',
      [accountName]
    );
    if (dup) {
      throw new AppError(`Account "${accountName}" already exists.`, 409);
    }

    const tempCode = `TMP-${crypto.randomUUID()}`.slice(0, 40);
    const [res] = await conn.query(
      `INSERT INTO financial_accounts (
        account_name, account_code, account_type, opening_balance,
        current_balance, is_active, created_by, updated_by
      ) VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        accountName,
        tempCode,
        accountType,
        formatPaise(openingPaise),
        formatPaise(openingPaise),
        auth.userId,
        auth.userId,
      ]
    );

    const accountId = res.insertId;
    const accountCode = `ACC-${String(accountId).padStart(4, '0')}`;
    await conn.query(
      'UPDATE financial_accounts SET account_code = ? WHERE id = ?',
      [accountCode, accountId]
    );

    await accountModel.insertAccountAuditLog(
      {
        accountId,
        actorUserId: auth.userId,
        eventType: 'FINANCIAL_ACCOUNT_CREATED',
        summary: `Created ${accountType} account "${accountName}" (Opening: ₹${formatPaise(openingPaise)}).`,
        details: {
          accountCode,
          accountType,
          openingBalance: Number(formatPaise(openingPaise)),
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return { id: accountId, accountName, accountCode, accountType };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError(`Account "${accountName}" already exists.`, 409);
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function recordCashMovement({
  type, // 'Deposit' | 'Withdrawal'
  payload,
  auth,
  ipAddress,
  userAgent,
}) {
  const accountId = parsePositiveId(payload?.accountId, 'Account');
  const amountPaise = parseDecimalToScaledBigInt(payload?.amount, 2, 'Amount');
  if (amountPaise <= 0n) {
    throw new AppError('Amount must be greater than zero.', 400);
  }
  const { ymd: date } = parseYmdDate(payload?.date || getTodayYmd(), 'Date');
  const description =
    trimOptional(payload?.description, 255) ||
    (type === 'Deposit' ? 'Account Deposit' : 'Account Withdrawal');
  const idempotencyKey = trimOptional(payload?.idempotencyKey, 100);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await checkIdempotencyDuplicate(idempotencyKey, conn);

    const account = await accountModel.resolveFinancialAccount({ accountId }, conn);
    if (!account) {
      throw new AppError('Selected Cash or Bank account not found.', 404);
    }

    const entry = await accountModel.insertLedgerEntry(
      {
        transactionDate: date,
        transactionType: type,
        category: type === 'Deposit' ? 'Cash / Bank Deposit' : 'Withdrawal',
        description,
        amountDecimal: formatPaise(amountPaise),
        paymentMethodId: account.payment_method_id || null,
        paymentMethodName: account.account_name,
        accountId: account.id,
        idempotencyKey: idempotencyKey || null,
        recordedBy: auth.userId,
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return entry;
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError('Duplicate transaction detected.', 409);
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function transferMoney({ payload, auth, ipAddress, userAgent }) {
  const fromAccountId = parsePositiveId(payload?.fromAccountId, 'From Account');
  const toAccountId = parsePositiveId(payload?.toAccountId, 'To Account');
  if (fromAccountId === toAccountId) {
    throw new AppError(
      'Source and destination accounts must be different.',
      400
    );
  }

  const amountPaise = parseDecimalToScaledBigInt(payload?.amount, 2, 'Amount');
  if (amountPaise <= 0n) {
    throw new AppError('Transfer amount must be greater than zero.', 400);
  }

  const { ymd: date } = parseYmdDate(payload?.date || getTodayYmd(), 'Date');
  const description = trimOptional(payload?.description, 255);
  const idempotencyKey = trimOptional(payload?.idempotencyKey, 100);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await checkIdempotencyDuplicate(idempotencyKey, conn);

    // Lock accounts in deterministic ascending ID order to avoid deadlocks
    const orderedIds =
      fromAccountId < toAccountId
        ? [fromAccountId, toAccountId]
        : [toAccountId, fromAccountId];
    const [lockedRows] = await conn.query(
      `SELECT id, account_name, account_type, current_balance, is_active
       FROM financial_accounts
       WHERE id IN (?, ?) AND is_active = 1
       ORDER BY id ASC
       FOR UPDATE`,
      orderedIds
    );
    const byId = new Map(lockedRows.map((r) => [Number(r.id), r]));
    const fromAcc = byId.get(fromAccountId);
    const toAcc = byId.get(toAccountId);

    if (!fromAcc || !toAcc) {
      throw new AppError('Both selected accounts must be active.', 404);
    }

    const entry = await accountModel.insertLedgerEntry(
      {
        transactionDate: date,
        transactionType: 'Transfer',
        category: 'Account Transfer',
        description:
          description ||
          `Transfer from ${fromAcc.account_name} to ${toAcc.account_name}`,
        amountDecimal: formatPaise(amountPaise),
        paymentMethodName: `${fromAcc.account_name} → ${toAcc.account_name}`,
        accountId: fromAcc.id,
        relatedAccountId: toAcc.id,
        sourceType: 'manual',
        idempotencyKey: idempotencyKey || null,
        recordedBy: auth.userId,
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return {
      ...entry,
      fromAccountName: fromAcc.account_name,
      toAccountName: toAcc.account_name,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError('Duplicate transfer transaction detected.', 409);
    }
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  getOverview,
  getTransactions,
  getProfitLoss,
  getCashAndBank,
  recordIncome,
  recordExpense,
  createAccount,
  recordCashMovement,
  transferMoney,
};
