const crypto = require('crypto');
const { pool } = require('../config/db');
const {
  formatPaise,
  parseDecimalToScaledBigInt,
} = require('../utils/loanCalculator');
const {
  buildCompanyWhereClause,
  normalizeCompanyId,
} = require('../utils/tenantScope');
const { formatDateOnly } = require('./loanModel');

const DEFAULT_INCOME_CATEGORIES = [
  'Loan Interest Received',
  'Processing Fees',
  'Other Income',
];

const DEFAULT_EXPENSE_CATEGORIES = [
  'Office Rent',
  'Salary',
  'Electricity',
  'Travel',
  'Maintenance',
  'Other Expenses',
];

async function ensureDefaultFinancialAccountsForCompany(conn, companyId) {
  const normalizedCompanyId = normalizeCompanyId(companyId);
  const acctScope = buildCompanyWhereClause('company_id', normalizedCompanyId);

  const [existingRows] = await conn.query(
    `SELECT id, account_code, payment_method_id
     FROM financial_accounts
     WHERE account_code IN ('CASH', 'BANK', 'UPI') AND ${acctScope.clause}`,
    acctScope.params
  );

  const existingByCode = new Map(
    existingRows.map((r) => [String(r.account_code || '').toUpperCase(), r])
  );
  if (
    existingByCode.has('CASH') &&
    existingByCode.has('BANK') &&
    existingByCode.has('UPI') &&
    existingRows.every((r) => Boolean(r.payment_method_id))
  ) {
    return;
  }

  const pmScope = buildCompanyWhereClause('company_id', normalizedCompanyId);
  const [pmRows] = await conn.query(
    `SELECT id, name, code
     FROM master_payment_methods
     WHERE is_active = 1 AND ${pmScope.clause}
     ORDER BY id ASC`,
    pmScope.params
  );

  const byCode = new Map(
    pmRows.map((row) => [String(row.code || '').toUpperCase(), row])
  );

  const defaults = [
    {
      accountName: 'Cash',
      accountCode: 'CASH',
      accountType: 'Cash',
      paymentMethodId: byCode.get('CASH')?.id || null,
    },
    {
      accountName: 'Bank Account',
      accountCode: 'BANK',
      accountType: 'Bank',
      paymentMethodId: byCode.get('BANK')?.id || null,
    },
    {
      accountName: 'UPI Account',
      accountCode: 'UPI',
      accountType: 'Bank',
      paymentMethodId: byCode.get('UPI')?.id || null,
    },
  ];

  for (const acc of defaults) {
    const existing = existingByCode.get(acc.accountCode);
    if (!existing) {
      await conn.query(
        `INSERT IGNORE INTO financial_accounts (
          company_id, account_name, account_code, account_type, payment_method_id,
          opening_balance, current_balance, is_active
        ) VALUES (?, ?, ?, ?, ?, 0.00, 0.00, 1)`,
        [
          normalizedCompanyId,
          acc.accountName,
          acc.accountCode,
          acc.accountType,
          acc.paymentMethodId,
        ]
      );
    } else if (acc.paymentMethodId && !existing.payment_method_id) {
      await conn.query(
        `UPDATE financial_accounts
         SET payment_method_id = COALESCE(payment_method_id, ?)
         WHERE id = ?`,
        [acc.paymentMethodId, existing.id]
      );
    }
  }
}

async function ensureDefaultFinancialAccounts(conn = pool, companyId = undefined) {
  if (companyId !== undefined) {
    await ensureDefaultFinancialAccountsForCompany(conn, companyId);
    return;
  }

  const [companies] = await conn.query('SELECT id FROM companies ORDER BY id ASC');
  if (companies.length === 0) {
    await ensureDefaultFinancialAccountsForCompany(conn, null);
    return;
  }
  for (const company of companies) {
    await ensureDefaultFinancialAccountsForCompany(conn, company.id);
  }
}

async function resolveFinancialAccount(
  { accountId = null, paymentMethodId = null, companyId = undefined },
  conn = pool
) {
  const scopedCompanyId =
    companyId !== undefined ? normalizeCompanyId(companyId) : undefined;
  await ensureDefaultFinancialAccounts(conn, scopedCompanyId);

  const faScope =
    scopedCompanyId !== undefined
      ? buildCompanyWhereClause('fa.company_id', scopedCompanyId)
      : { clause: '1=1', params: [] };
  const pmScope =
    scopedCompanyId !== undefined
      ? buildCompanyWhereClause('company_id', scopedCompanyId)
      : { clause: '1=1', params: [] };

  if (accountId) {
    const [rows] = await conn.query(
      `SELECT fa.*, mpm.name AS payment_method_name
       FROM financial_accounts fa
       LEFT JOIN master_payment_methods mpm ON fa.payment_method_id = mpm.id
       WHERE fa.id = ? AND fa.is_active = 1 AND ${faScope.clause}
       LIMIT 1`,
      [accountId, ...faScope.params]
    );
    return rows[0] || null;
  }

  if (paymentMethodId) {
    const [byMethod] = await conn.query(
      `SELECT fa.*, mpm.name AS payment_method_name
       FROM financial_accounts fa
       LEFT JOIN master_payment_methods mpm ON fa.payment_method_id = mpm.id
       WHERE fa.payment_method_id = ? AND fa.is_active = 1 AND ${faScope.clause}
       ORDER BY fa.id ASC
       LIMIT 1`,
      [paymentMethodId, ...faScope.params]
    );
    if (byMethod[0]) return byMethod[0];

    const [[pm]] = await conn.query(
      `SELECT id, name, code FROM master_payment_methods WHERE id = ? AND ${pmScope.clause} LIMIT 1`,
      [paymentMethodId, ...pmScope.params]
    );
    const desiredType =
      String(pm?.code || '').toUpperCase() === 'CASH' ? 'Cash' : 'Bank';
    const [byType] = await conn.query(
      `SELECT fa.*, ? AS payment_method_name
       FROM financial_accounts fa
       WHERE fa.account_type = ? AND fa.is_active = 1 AND ${faScope.clause}
       ORDER BY fa.id ASC
       LIMIT 1`,
      [pm?.name || desiredType, desiredType, ...faScope.params]
    );
    if (byType[0]) return byType[0];
  }

  const [fallback] = await conn.query(
    `SELECT fa.*, mpm.name AS payment_method_name
     FROM financial_accounts fa
     LEFT JOIN master_payment_methods mpm ON fa.payment_method_id = mpm.id
     WHERE fa.is_active = 1 AND ${faScope.clause}
     ORDER BY fa.id ASC
     LIMIT 1`,
    faScope.params
  );
  return fallback[0] || null;
}

function getSignedBalanceDeltaPaise(transactionType, amountPaise) {
  if (
    transactionType === 'Income' ||
    transactionType === 'Principal Repayment' ||
    transactionType === 'Deposit'
  ) {
    return amountPaise;
  }
  if (
    transactionType === 'Expense' ||
    transactionType === 'Loan Disbursement' ||
    transactionType === 'Withdrawal'
  ) {
    return -amountPaise;
  }
  return 0n;
}

function parseSignedPaise(rawValue) {
  const str = String(rawValue ?? '0').trim().replace(/,/g, '');
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const paise = parseDecimalToScaledBigInt(unsigned || '0', 2, 'Account Balance');
  return negative ? -paise : paise;
}

async function applyAccountBalanceDelta(accountId, deltaPaise, conn, companyId = undefined) {
  if (deltaPaise === 0n) return;
  const scope =
    companyId !== undefined
      ? buildCompanyWhereClause('company_id', normalizeCompanyId(companyId))
      : { clause: '1=1', params: [] };
  const [[accRow]] = await conn.query(
    `SELECT id, current_balance
     FROM financial_accounts
     WHERE id = ? AND ${scope.clause}
     LIMIT 1
     FOR UPDATE`,
    [accountId, ...scope.params]
  );
  if (!accRow) return;
  const curPaise = parseSignedPaise(accRow.current_balance);
  const nextPaise = curPaise + deltaPaise;
  await conn.query(
    `UPDATE financial_accounts SET current_balance = ? WHERE id = ? AND ${scope.clause}`,
    [formatPaise(nextPaise), accountId, ...scope.params]
  );
}

async function insertAccountAuditLog(
  {
    companyId = undefined,
    transactionId = null,
    accountId = null,
    actorUserId = null,
    eventType,
    summary,
    details = null,
    ipAddress = null,
    userAgent = null,
  },
  conn = pool
) {
  let effectiveCompanyId =
    companyId !== undefined ? normalizeCompanyId(companyId) : null;
  if (companyId === undefined && accountId) {
    const [[accRow]] = await conn.query(
      'SELECT company_id FROM financial_accounts WHERE id = ? LIMIT 1',
      [accountId]
    );
    effectiveCompanyId = normalizeCompanyId(accRow?.company_id);
  }
  await conn.query(
    `INSERT INTO account_audit_logs (
      company_id, transaction_id, account_id, actor_user_id, event_type,
      summary, details_json, ip_address, user_agent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      effectiveCompanyId,
      transactionId,
      accountId,
      actorUserId,
      eventType,
      String(summary).slice(0, 255),
      details ? JSON.stringify(details) : null,
      ipAddress ? String(ipAddress).slice(0, 45) : null,
      userAgent ? String(userAgent).slice(0, 255) : null,
    ]
  );
}

/**
 * Record an immutable financial ledger entry inside an active DB transaction,
 * update account balances atomically, and prevent duplicate source/idempotency writes.
 */
async function insertLedgerEntry(
  {
    companyId = undefined,
    transactionDate,
    transactionType,
    category,
    description = '',
    amountDecimal,
    paymentMethodId = null,
    paymentMethodName = '',
    accountId,
    relatedAccountId = null,
    expenseCategoryId = null,
    sourceType = 'manual',
    sourceId = null,
    idempotencyKey = null,
    recordedBy = null,
    ipAddress = null,
    userAgent = null,
    auditEventType = null,
    auditSummary = null,
    ignoreDuplicateSource = false,
  },
  conn
) {
  const amountPaise = parseDecimalToScaledBigInt(amountDecimal, 2, 'Amount');
  if (amountPaise <= 0n) return null;

  let effectiveCompanyId =
    companyId !== undefined ? normalizeCompanyId(companyId) : null;
  if (companyId === undefined && accountId) {
    const [[accRow]] = await conn.query(
      'SELECT company_id FROM financial_accounts WHERE id = ? LIMIT 1',
      [accountId]
    );
    effectiveCompanyId = normalizeCompanyId(accRow?.company_id);
  }

  const tempCode = `TMP-${crypto.randomUUID()}`.slice(0, 40);
  const insertKeyword = ignoreDuplicateSource ? 'INSERT IGNORE' : 'INSERT';

  const [res] = await conn.query(
    `${insertKeyword} INTO account_transactions (
      company_id, transaction_code, transaction_date, transaction_type, category,
      description, amount, payment_method_id, payment_method_name,
      account_id, related_account_id, expense_category_id,
      source_type, source_id, idempotency_key, recorded_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      effectiveCompanyId,
      tempCode,
      transactionDate,
      transactionType,
      String(category).slice(0, 100),
      String(description || '').slice(0, 255),
      formatPaise(amountPaise),
      paymentMethodId || null,
      String(paymentMethodName || '').slice(0, 100),
      accountId,
      relatedAccountId || null,
      expenseCategoryId || null,
      sourceType,
      sourceId || null,
      idempotencyKey || null,
      recordedBy || null,
    ]
  );

  if (ignoreDuplicateSource && res.affectedRows === 0) {
    return null;
  }

  const txnId = res.insertId;
  const transactionCode = `TXN-${String(txnId).padStart(5, '0')}`;
  await conn.query(
    'UPDATE account_transactions SET transaction_code = ? WHERE id = ?',
    [transactionCode, txnId]
  );

  if (transactionType === 'Transfer' && relatedAccountId) {
    await applyAccountBalanceDelta(accountId, -amountPaise, conn, effectiveCompanyId);
    await applyAccountBalanceDelta(relatedAccountId, amountPaise, conn, effectiveCompanyId);
  } else {
    const delta = getSignedBalanceDeltaPaise(transactionType, amountPaise);
    await applyAccountBalanceDelta(accountId, delta, conn, effectiveCompanyId);
  }

  await insertAccountAuditLog(
    {
      companyId: effectiveCompanyId,
      transactionId: txnId,
      accountId,
      actorUserId: recordedBy,
      eventType:
        auditEventType || `ACCOUNT_${transactionType.toUpperCase().replace(/\s+/g, '_')}`,
      summary:
        auditSummary ||
        `${transactionType} (${category}): ₹${formatPaise(amountPaise)} [${transactionCode}]`,
      details: {
        transactionCode,
        transactionType,
        category,
        amount: Number(formatPaise(amountPaise)),
        accountId,
        relatedAccountId: relatedAccountId || null,
        sourceType,
        sourceId,
      },
      ipAddress,
      userAgent,
    },
    conn
  );

  return { id: txnId, transactionCode };
}

/**
 * Safely backfill any historical loan disbursements or collection payments
 * that predate account_transactions, guarded by UNIQUE (source_type, source_id).
 */
async function syncHistoricalLoansAndCollections(
  targetPool = pool,
  companyId = undefined
) {
  const ownsConn = typeof targetPool.getConnection === 'function';
  const conn = ownsConn ? await targetPool.getConnection() : targetPool;
  try {
    if (ownsConn) await conn.beginTransaction();
    const scopedCompanyId =
      companyId !== undefined ? normalizeCompanyId(companyId) : undefined;
    await ensureDefaultFinancialAccounts(conn, scopedCompanyId);

    const disbScope =
      scopedCompanyId !== undefined
        ? buildCompanyWhereClause('l.company_id', scopedCompanyId)
        : { clause: '1=1', params: [] };

    const [disbRows] = await conn.query(
      `SELECT ld.id, ld.loan_id, ld.payment_method_id, ld.disbursed_amount,
              ld.processing_fee_deducted, ld.disbursement_date, ld.disbursed_by,
              l.company_id, l.loan_code, mpm.name AS payment_method_name
       FROM loan_disbursements ld
       INNER JOIN loans l ON ld.loan_id = l.id
       INNER JOIN master_payment_methods mpm ON ld.payment_method_id = mpm.id
       LEFT JOIN account_transactions atx
         ON atx.source_type = 'loan_disbursement' AND atx.source_id = ld.id
       WHERE atx.id IS NULL AND ${disbScope.clause}
       ORDER BY ld.id ASC`,
      disbScope.params
    );

    for (const d of disbRows) {
      const rowCompanyId = normalizeCompanyId(d.company_id);
      const acc = await resolveFinancialAccount(
        { paymentMethodId: d.payment_method_id, companyId: rowCompanyId },
        conn
      );
      if (!acc) continue;
      const dateStr = formatDateOnly(d.disbursement_date);
      await insertLedgerEntry(
        {
          companyId: rowCompanyId,
          transactionDate: dateStr,
          transactionType: 'Loan Disbursement',
          category: 'Loan Disbursement',
          description: `Disbursement for ${d.loan_code}`,
          amountDecimal: d.disbursed_amount,
          paymentMethodId: d.payment_method_id,
          paymentMethodName: d.payment_method_name,
          accountId: acc.id,
          sourceType: 'loan_disbursement',
          sourceId: d.id,
          recordedBy: d.disbursed_by,
          ignoreDuplicateSource: true,
        },
        conn
      );
      if (Number(d.processing_fee_deducted || 0) > 0) {
        await insertLedgerEntry(
          {
            companyId: rowCompanyId,
            transactionDate: dateStr,
            transactionType: 'Income',
            category: 'Processing Fees',
            description: `Processing fee on ${d.loan_code}`,
            amountDecimal: d.processing_fee_deducted,
            paymentMethodId: d.payment_method_id,
            paymentMethodName: d.payment_method_name,
            accountId: acc.id,
            sourceType: 'loan_processing_fee',
            sourceId: d.id,
            recordedBy: d.disbursed_by,
            ignoreDuplicateSource: true,
          },
          conn
        );
      }
    }

    const colScope =
      scopedCompanyId !== undefined
        ? buildCompanyWhereClause('col.company_id', scopedCompanyId)
        : { clause: '1=1', params: [] };

    const [colRows] = await conn.query(
      `SELECT col.id, col.company_id, col.loan_code, col.installment_number, col.receipt_number,
              col.payment_date, col.payment_method_id, col.payment_method_name,
              col.principal_paid, col.interest_paid, col.recorded_by
       FROM collections col
       LEFT JOIN account_transactions atp
         ON atp.source_type = 'collection_principal' AND atp.source_id = col.id
       LEFT JOIN account_transactions ati
         ON ati.source_type = 'collection_interest' AND ati.source_id = col.id
       WHERE ((col.principal_paid > 0 AND atp.id IS NULL)
          OR (col.interest_paid > 0 AND ati.id IS NULL))
         AND ${colScope.clause}
       ORDER BY col.id ASC`,
      colScope.params
    );

    for (const c of colRows) {
      const rowCompanyId = normalizeCompanyId(c.company_id);
      const acc = await resolveFinancialAccount(
        { paymentMethodId: c.payment_method_id, companyId: rowCompanyId },
        conn
      );
      if (!acc) continue;
      const dateStr = formatDateOnly(c.payment_date);
      if (Number(c.principal_paid || 0) > 0) {
        await insertLedgerEntry(
          {
            companyId: rowCompanyId,
            transactionDate: dateStr,
            transactionType: 'Principal Repayment',
            category: 'Principal Repayment',
            description: `Principal repayment ${c.loan_code} #${c.installment_number} (${c.receipt_number})`,
            amountDecimal: c.principal_paid,
            paymentMethodId: c.payment_method_id,
            paymentMethodName: c.payment_method_name,
            accountId: acc.id,
            sourceType: 'collection_principal',
            sourceId: c.id,
            recordedBy: c.recorded_by,
            ignoreDuplicateSource: true,
          },
          conn
        );
      }
      if (Number(c.interest_paid || 0) > 0) {
        await insertLedgerEntry(
          {
            companyId: rowCompanyId,
            transactionDate: dateStr,
            transactionType: 'Income',
            category: 'Loan Interest Received',
            description: `Interest collected ${c.loan_code} #${c.installment_number} (${c.receipt_number})`,
            amountDecimal: c.interest_paid,
            paymentMethodId: c.payment_method_id,
            paymentMethodName: c.payment_method_name,
            accountId: acc.id,
            sourceType: 'collection_interest',
            sourceId: c.id,
            recordedBy: c.recorded_by,
            ignoreDuplicateSource: true,
          },
          conn
        );
      }
    }

    if (ownsConn) await conn.commit();
  } catch (err) {
    if (ownsConn) await conn.rollback().catch(() => {});
    throw err;
  } finally {
    if (ownsConn) conn.release();
  }
}

async function listFinancialAccounts(
  conn = pool,
  companyId = undefined,
  { skipEnsure = false } = {}
) {
  const scopedCompanyId =
    companyId !== undefined ? normalizeCompanyId(companyId) : undefined;
  if (!skipEnsure) {
    await ensureDefaultFinancialAccounts(conn, scopedCompanyId);
  }
  const scope =
    scopedCompanyId !== undefined
      ? buildCompanyWhereClause('fa.company_id', scopedCompanyId)
      : { clause: '1=1', params: [] };
  const [rows] = await conn.query(
    `SELECT fa.*, mpm.name AS payment_method_name
     FROM financial_accounts fa
     LEFT JOIN master_payment_methods mpm ON fa.payment_method_id = mpm.id
     WHERE fa.is_active = 1 AND ${scope.clause}
     ORDER BY
       CASE WHEN fa.account_type = 'Cash' THEN 0 ELSE 1 END ASC,
       fa.id ASC`,
    scope.params
  );
  return rows.map((r) => ({
    id: r.id,
    accountName: r.account_name,
    accountCode: r.account_code,
    accountType: r.account_type,
    paymentMethodId: r.payment_method_id || null,
    paymentMethodName: r.payment_method_name || '',
    openingBalance: Number(r.opening_balance),
    currentBalance: Number(r.current_balance),
    createdAt: r.created_at,
  }));
}

async function getAccountsMetadata(
  conn = pool,
  companyId = undefined,
  { skipEnsure = false } = {}
) {
  const scopedCompanyId =
    companyId !== undefined ? normalizeCompanyId(companyId) : undefined;
  if (!skipEnsure) {
    await ensureDefaultFinancialAccounts(conn, scopedCompanyId);
  }
  const scope =
    scopedCompanyId !== undefined
      ? buildCompanyWhereClause('company_id', scopedCompanyId)
      : { clause: '1=1', params: [] };
  const [[paymentMethodRows], [expCatRows], accounts] = await Promise.all([
    conn.query(
      `SELECT id, name, code
       FROM master_payment_methods
       WHERE is_active = 1 AND ${scope.clause}
       ORDER BY name ASC`,
      scope.params
    ),
    conn.query(
      `SELECT id, name, code
       FROM master_expense_categories
       WHERE is_active = 1 AND ${scope.clause}
       ORDER BY name ASC`,
      scope.params
    ),
    listFinancialAccounts(conn, scopedCompanyId, { skipEnsure: true }),
  ]);

  const seenExp = new Set();
  const expenseCategories = [];
  for (const row of expCatRows) {
    seenExp.add(row.name.toLowerCase());
    expenseCategories.push({ id: row.id, name: row.name, fromMasterData: true });
  }
  for (const defName of DEFAULT_EXPENSE_CATEGORIES) {
    if (!seenExp.has(defName.toLowerCase())) {
      expenseCategories.push({ id: null, name: defName, fromMasterData: false });
    }
  }

  return {
    paymentMethods: paymentMethodRows.map((r) => ({
      id: r.id,
      name: r.name,
      code: r.code,
    })),
    accounts,
    incomeCategories: DEFAULT_INCOME_CATEGORIES,
    expenseCategories,
  };
}

async function getAccountsSummary(
  conn = pool,
  companyId = undefined,
  { skipEnsure = false } = {}
) {
  const scopedCompanyId =
    companyId !== undefined ? normalizeCompanyId(companyId) : undefined;
  if (!skipEnsure) {
    await ensureDefaultFinancialAccounts(conn, scopedCompanyId);
  }
  const scope =
    scopedCompanyId !== undefined
      ? buildCompanyWhereClause('company_id', scopedCompanyId)
      : { clause: '1=1', params: [] };
  const [aggRes, balRes] = await Promise.all([
    conn.query(
      `SELECT
         COALESCE(SUM(CASE WHEN transaction_type = 'Income' THEN amount ELSE 0 END), 0) AS totalIncome,
         COALESCE(SUM(CASE WHEN transaction_type = 'Expense' THEN amount ELSE 0 END), 0) AS totalExpenses,
         COALESCE(SUM(CASE WHEN transaction_type IN ('Income', 'Principal Repayment', 'Deposit') THEN amount ELSE 0 END), 0) AS moneyReceived
       FROM account_transactions
       WHERE ${scope.clause}`,
      scope.params
    ),
    conn.query(
      `SELECT COALESCE(SUM(current_balance), 0) AS availableBalance
       FROM financial_accounts
       WHERE is_active = 1 AND ${scope.clause}`,
      scope.params
    ),
  ]);

  const aggRow = aggRes[0]?.[0] || {};
  const balRow = balRes[0]?.[0] || {};
  const totalIncome = Number(aggRow.totalIncome || 0);
  const totalExpenses = Number(aggRow.totalExpenses || 0);
  return {
    totalIncome,
    totalExpenses,
    moneyReceived: Number(aggRow.moneyReceived || 0),
    availableBalance: Number(balRow.availableBalance || 0),
    netProfit: Number((totalIncome - totalExpenses).toFixed(2)),
  };
}

function mapTransactionRow(r) {
  return {
    id: r.id,
    transactionCode: r.transaction_code,
    date: formatDateOnly(r.transaction_date),
    transactionType: r.transaction_type,
    category: r.category,
    description: r.description || '',
    amount: Number(r.amount),
    paymentMethodId: r.payment_method_id || null,
    paymentMethod: r.payment_method_name || r.account_name || '',
    accountId: r.account_id,
    accountName: r.account_name || '',
    accountType: r.account_type || '',
    relatedAccountId: r.related_account_id || null,
    relatedAccountName: r.related_account_name || '',
    sourceType: r.source_type,
    sourceId: r.source_id || null,
    recordedByName: r.recorded_by_name || 'System',
    createdAt: r.created_at,
  };
}

async function listTransactions(
  {
    companyId = undefined,
    search = '',
    type = 'all',
    category = '',
    accountId = '',
    dateFrom = '',
    dateTo = '',
    page = 1,
    limit = 15,
  } = {},
  conn = pool
) {
  const conditions = [];
  const params = [];

  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('atx.company_id', normalizeCompanyId(companyId));
    conditions.push(scope.clause);
    params.push(...scope.params);
  }

  if (search) {
    const like = `%${search}%`;
    conditions.push(
      '(atx.transaction_code LIKE ? OR atx.description LIKE ? OR atx.category LIKE ? OR fa.account_name LIKE ? OR rfa.account_name LIKE ?)'
    );
    params.push(like, like, like, like, like);
  }

  if (type && type !== 'all') {
    conditions.push('atx.transaction_type = ?');
    params.push(type);
  }

  if (category && category !== 'all') {
    conditions.push('atx.category = ?');
    params.push(category);
  }

  if (accountId && accountId !== 'all') {
    conditions.push('(atx.account_id = ? OR atx.related_account_id = ?)');
    params.push(Number(accountId), Number(accountId));
  }

  if (dateFrom) {
    conditions.push('atx.transaction_date >= ?');
    params.push(dateFrom);
  }

  if (dateTo) {
    conditions.push('atx.transaction_date <= ?');
    params.push(dateTo);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const baseFrom = `
    FROM account_transactions atx
    INNER JOIN financial_accounts fa ON atx.account_id = fa.id
    LEFT JOIN financial_accounts rfa ON atx.related_account_id = rfa.id
    LEFT JOIN users u ON atx.recorded_by = u.id
  `;

  const [countRes, rowsRes] = await Promise.all([
    conn.query(`SELECT COUNT(*) AS total ${baseFrom} ${whereSql}`, params),
    conn.query(
      `SELECT
         atx.*,
         fa.account_name,
         fa.account_type,
         rfa.account_name AS related_account_name,
         u.full_name AS recorded_by_name
       ${baseFrom}
       ${whereSql}
       ORDER BY atx.transaction_date DESC, atx.id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    ),
  ]);

  const countRow = countRes[0]?.[0];
  const rows = rowsRes[0] || [];

  const total = Number(countRow?.total || 0);
  return {
    items: rows.map(mapTransactionRow),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

async function getProfitAndLossReport(
  { companyId = undefined, dateFrom = '', dateTo = '' } = {},
  conn = pool
) {
  const conditions = ["transaction_type IN ('Income', 'Expense')"];
  const params = [];

  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('company_id', normalizeCompanyId(companyId));
    conditions.push(scope.clause);
    params.push(...scope.params);
  }

  if (dateFrom) {
    conditions.push('transaction_date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    conditions.push('transaction_date <= ?');
    params.push(dateTo);
  }

  const [rows] = await conn.query(
    `SELECT
       transaction_type,
       category,
       COUNT(*) AS entries_count,
       COALESCE(SUM(amount), 0) AS total_amount
     FROM account_transactions
     WHERE ${conditions.join(' AND ')}
     GROUP BY transaction_type, category
     ORDER BY transaction_type ASC, total_amount DESC, category ASC`,
    params
  );

  const incomeBreakdown = [];
  const expenseBreakdown = [];
  let totalIncome = 0;
  let totalExpenses = 0;

  for (const row of rows) {
    const amt = Number(row.total_amount || 0);
    const item = {
      category: row.category,
      count: Number(row.entries_count || 0),
      amount: amt,
    };
    if (row.transaction_type === 'Income') {
      incomeBreakdown.push(item);
      totalIncome += amt;
    } else {
      expenseBreakdown.push(item);
      totalExpenses += amt;
    }
  }

  return {
    dateFrom: dateFrom || null,
    dateTo: dateTo || null,
    incomeBreakdown,
    expenseBreakdown,
    totalIncome: Number(totalIncome.toFixed(2)),
    totalExpenses: Number(totalExpenses.toFixed(2)),
    netProfit: Number((totalIncome - totalExpenses).toFixed(2)),
  };
}

module.exports = {
  DEFAULT_INCOME_CATEGORIES,
  DEFAULT_EXPENSE_CATEGORIES,
  ensureDefaultFinancialAccounts,
  resolveFinancialAccount,
  insertLedgerEntry,
  insertAccountAuditLog,
  syncHistoricalLoansAndCollections,
  listFinancialAccounts,
  getAccountsMetadata,
  getAccountsSummary,
  listTransactions,
  getProfitAndLossReport,
};
