const { pool } = require('../config/db');
const accountModel = require('../models/accountModel');
const {
  formatPaise,
  parseDecimalToScaledBigInt,
  parseYmdDate,
} = require('../utils/loanCalculator');
const {
  buildCompanyWhereClause,
  normalizeCompanyId,
} = require('../utils/tenantScope');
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

async function checkIdempotencyDuplicate(idempotencyKey, conn, companyId) {
  if (!idempotencyKey) return;
  const scope = buildCompanyWhereClause('company_id', companyId);
  const [[existing]] = await conn.query(
    `SELECT id, transaction_code
     FROM account_transactions
     WHERE idempotency_key = ? AND ${scope.clause}
     LIMIT 1`,
    [idempotencyKey, ...scope.params]
  );
  if (existing) {
    throw new AppError(
      `Duplicate financial transaction detected (${existing.transaction_code}).`,
      409
    );
  }
}

async function resolvePaymentAndAccount({ paymentMethodId, accountId, companyId }, conn) {
  let pmRow = null;
  if (paymentMethodId) {
    const pmId = parsePositiveId(paymentMethodId, 'Payment Method');
    const pmScope = buildCompanyWhereClause('company_id', companyId);
    const [[row]] = await conn.query(
      `SELECT id, name, code
       FROM master_payment_methods
       WHERE id = ? AND is_active = 1 AND ${pmScope.clause}
       LIMIT 1`,
      [pmId, ...pmScope.params]
    );
    if (!row) {
      throw new AppError('Selected Payment Method is invalid or inactive.', 400);
    }
    pmRow = row;
  }

  const parsedAccId = accountId ? parsePositiveId(accountId, 'Account') : null;
  const account = await accountModel.resolveFinancialAccount(
    { accountId: parsedAccId, paymentMethodId: pmRow?.id || null, companyId },
    conn
  );
  if (!account) {
    if (parsedAccId) {
      throw new AppError('Selected Cash or Bank account not found.', 404);
    }
    throw new AppError('No active Cash or Bank account found.', 400);
  }

  return {
    account,
    paymentMethodId: pmRow?.id || account.payment_method_id || null,
    paymentMethodName:
      pmRow?.name || account.payment_method_name || account.account_name,
  };
}

async function getOverview({ auth } = {}) {
  const companyId = normalizeCompanyId(auth?.companyId);
  await accountModel.ensureDefaultFinancialAccounts(undefined, companyId);
  const [summary, accounts, metadata, recent] = await Promise.all([
    accountModel.getAccountsSummary(undefined, companyId, { skipEnsure: true }),
    accountModel.listFinancialAccounts(undefined, companyId, { skipEnsure: true }),
    accountModel.getAccountsMetadata(undefined, companyId, { skipEnsure: true }),
    accountModel.listTransactions({ companyId, page: 1, limit: 10 }),
  ]);

  return {
    summary,
    accounts,
    metadata,
    recentTransactions: recent.items,
  };
}

async function getTransactions({ query = {}, auth } = {}) {
  const companyId = normalizeCompanyId(auth?.companyId);
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 50);

  const dateFrom = String(query.dateFrom || '').trim();
  const dateTo = String(query.dateTo || '').trim();
  if (dateFrom) parseYmdDate(dateFrom, 'From Date');
  if (dateTo) parseYmdDate(dateTo, 'To Date');

  const [list, metadata] = await Promise.all([
    accountModel.listTransactions({
      companyId,
      search: String(query.search || '').trim(),
      type: String(query.type || 'all').trim(),
      category: String(query.category || '').trim(),
      accountId: String(query.accountId || '').trim(),
      dateFrom,
      dateTo,
      page,
      limit,
    }),
    accountModel.getAccountsMetadata(undefined, companyId),
  ]);

  return { ...list, metadata };
}

async function getProfitLoss({ query = {}, auth } = {}) {
  const companyId = normalizeCompanyId(auth?.companyId);
  const dateFrom = String(query.dateFrom || '').trim();
  const dateTo = String(query.dateTo || '').trim();
  if (dateFrom) parseYmdDate(dateFrom, 'From Date');
  if (dateTo) parseYmdDate(dateTo, 'To Date');
  if (dateFrom && dateTo && dateFrom > dateTo) {
    throw new AppError('From Date cannot be later than To Date.', 400);
  }

  return accountModel.getProfitAndLossReport({ companyId, dateFrom, dateTo });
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

  const companyId = normalizeCompanyId(auth?.companyId);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await checkIdempotencyDuplicate(idempotencyKey, conn, companyId);

    const { account, paymentMethodId, paymentMethodName } =
      await resolvePaymentAndAccount(
        {
          paymentMethodId: payload?.paymentMethodId,
          accountId: payload?.accountId,
          companyId,
        },
        conn
      );

    const entry = await accountModel.insertLedgerEntry(
      {
        companyId,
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

  const companyId = normalizeCompanyId(auth?.companyId);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await checkIdempotencyDuplicate(idempotencyKey, conn, companyId);

    let resolvedCategoryId = null;
    if (rawCategoryId) {
      const catScope = buildCompanyWhereClause('company_id', companyId);
      const [[catRow]] = await conn.query(
        `SELECT id, name
         FROM master_expense_categories
         WHERE id = ? AND is_active = 1 AND ${catScope.clause}
         LIMIT 1`,
        [rawCategoryId, ...catScope.params]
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
          companyId,
        },
        conn
      );

    const entry = await accountModel.insertLedgerEntry(
      {
        companyId,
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

module.exports = {
  getOverview,
  getTransactions,
  getProfitLoss,
  recordIncome,
  recordExpense,
};
