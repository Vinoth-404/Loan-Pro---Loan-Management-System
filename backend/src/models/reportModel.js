const { pool } = require('../config/db');
const {
  buildCompanyWhereClause,
  normalizeCompanyId,
} = require('../utils/tenantScope');
const { formatDateOnly } = require('./loanModel');

function scopeClause(column, companyId) {
  if (companyId === undefined) return { hasScope: false, sql: '1=1', params: [] };
  const s = buildCompanyWhereClause(column, normalizeCompanyId(companyId));
  return { hasScope: true, sql: s.clause, params: s.params };
}

const EFFECTIVE_LOAN_COLLECTOR_EXPR = 'l.assigned_collector_id';
const EFFECTIVE_COLLECTION_COLLECTOR_EXPR = 'col.collector_id_snapshot';

async function getLoanReportData(
  {
    companyId = undefined,
    dateFrom = '',
    dateTo = '',
    loanTypeId = 'all',
    status = 'all',
    collectorId = 'all',
    scopeCollectorId = null,
    page = 1,
    limit = 20,
  },
  conn = pool
) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 10000);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const whereParts = [];
  const params = [];

  const loanScope = scopeClause('l.company_id', companyId);
  if (loanScope.hasScope) {
    whereParts.push(loanScope.sql);
    params.push(...loanScope.params);
  }

  if (scopeCollectorId) {
    whereParts.push(`${EFFECTIVE_LOAN_COLLECTOR_EXPR} = ?`);
    params.push(Number(scopeCollectorId));
  } else if (collectorId && collectorId !== 'all') {
    if (collectorId === 'unassigned') {
      whereParts.push(`${EFFECTIVE_LOAN_COLLECTOR_EXPR} IS NULL`);
    } else if (collectorId === 'assigned') {
      whereParts.push(`${EFFECTIVE_LOAN_COLLECTOR_EXPR} IS NOT NULL`);
    } else {
      const parsedCol = Number(collectorId);
      if (Number.isInteger(parsedCol) && parsedCol > 0) {
        whereParts.push(`${EFFECTIVE_LOAN_COLLECTOR_EXPR} = ?`);
        params.push(parsedCol);
      }
    }
  }

  if (dateFrom) {
    whereParts.push('COALESCE(ld.disbursement_date, l.loan_start_date) >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    whereParts.push('COALESCE(ld.disbursement_date, l.loan_start_date) <= ?');
    params.push(dateTo);
  }
  if (loanTypeId && loanTypeId !== 'all') {
    whereParts.push('l.loan_type_id = ?');
    params.push(Number(loanTypeId));
  }
  if (status && status !== 'all') {
    whereParts.push('l.status = ?');
    params.push(status);
  }

  const whereSql =
    whereParts.length > 0 ? `WHERE ${whereParts.join(' AND ')}` : '';

  const plainScope = scopeClause('company_id', companyId);
  const pcolScopeSql = plainScope.hasScope ? `WHERE ${plainScope.sql}` : '';
  const pcolParams = plainScope.hasScope ? plainScope.params : [];

  const baseFrom = `
    FROM loans l
    INNER JOIN customers c ON l.customer_id = c.id
    INNER JOIN users cu ON c.user_id = cu.id
    INNER JOIN master_loan_types mlt ON l.loan_type_id = mlt.id
    LEFT JOIN users col_u ON l.assigned_collector_id = col_u.id
    LEFT JOIN loan_disbursements ld ON ld.loan_id = l.id
  `;

  const rowFrom = `
    FROM loans l
    INNER JOIN customers c ON l.customer_id = c.id
    INNER JOIN users cu ON c.user_id = cu.id
    INNER JOIN master_loan_types mlt ON l.loan_type_id = mlt.id
    LEFT JOIN users col_u ON l.assigned_collector_id = col_u.id
    LEFT JOIN loan_disbursements ld ON ld.loan_id = l.id
  `;

  const [
    [aggRows],
    [rows],
    [loanTypesRows],
    [collectorRows],
  ] = await Promise.all([
    conn.query(
      `SELECT
         COUNT(*) AS totalLoans,
         COALESCE(SUM(CASE WHEN l.status = 'Active' THEN 1 ELSE 0 END), 0) AS activeLoans,
         COALESCE(SUM(CASE WHEN l.status = 'Closed' THEN 1 ELSE 0 END), 0) AS closedLoans,
         COALESCE(SUM(CASE WHEN l.status = 'Rejected' THEN 1 ELSE 0 END), 0) AS rejectedLoans,
         COALESCE(SUM(CASE WHEN ld.id IS NOT NULL THEN ld.disbursed_amount WHEN l.status IN ('Disbursed', 'Active', 'Closed') THEN l.principal_amount ELSE 0 END), 0) AS disbursedAmount,
         COALESCE(SUM(CASE WHEN l.status = 'Active' THEN GREATEST(l.principal_amount - COALESCE(pcol.principal_paid_total, 0), 0) ELSE 0 END), 0) AS outstandingPrincipal
       ${baseFrom}
       LEFT JOIN (
         SELECT loan_id, COALESCE(SUM(principal_paid), 0) AS principal_paid_total
         FROM collections
         ${pcolScopeSql}
         GROUP BY loan_id
       ) pcol ON pcol.loan_id = l.id
       ${whereSql}`,
      [...pcolParams, ...params]
    ),
    conn.query(
      `SELECT
         l.id,
         l.loan_code,
         cu.full_name AS customer_name,
         mlt.name AS loan_type_name,
         l.principal_amount,
         l.assigned_collector_id,
         col_u.full_name AS assigned_collector_name,
         COALESCE(ld.disbursement_date, DATE(l.disbursed_at)) AS disbursed_date,
         l.status,
         l.outstanding_amount
       ${rowFrom}
       ${whereSql}
       ORDER BY l.created_at DESC, l.id DESC
       LIMIT ? OFFSET ?`,
      [...params, safeLimit, offset]
    ),
    conn.query(
      `SELECT id, name FROM master_loan_types WHERE ${plainScope.sql} ORDER BY is_active DESC, name ASC`,
      plainScope.params
    ),
    conn.query(
      `SELECT id, full_name FROM users WHERE role = 'Collector' AND ${plainScope.sql} ORDER BY status ASC, full_name ASC`,
      plainScope.params
    ),
  ]);

  const aggRow = aggRows[0];

  const total = Number(aggRow?.totalLoans || 0);
  return {
    summary: {
      totalLoans: total,
      activeLoans: Number(aggRow?.activeLoans || 0),
      closedLoans: Number(aggRow?.closedLoans || 0),
      rejectedLoans: Number(aggRow?.rejectedLoans || 0),
      disbursedAmount: Number(aggRow?.disbursedAmount || 0),
      outstandingPrincipal: Number(aggRow?.outstandingPrincipal || 0),
    },
    items: rows.map((r) => ({
      id: r.id,
      loanCode: r.loan_code,
      customerName: r.customer_name,
      loanType: r.loan_type_name,
      loanAmount: Number(r.principal_amount || 0),
      disbursedDate: r.disbursed_date ? formatDateOnly(r.disbursed_date) : '',
      loanStatus: r.status,
      outstandingBalance: Number(r.outstanding_amount || 0),
      assignedCollectorId: r.assigned_collector_id || null,
      assignedCollectorName: r.assigned_collector_name || 'Unassigned',
    })),
    metadata: {
      loanTypes: loanTypesRows.map((lt) => ({ id: lt.id, name: lt.name })),
      collectors: scopeCollectorId
        ? []
        : collectorRows.map((c) => ({ id: c.id, fullName: c.full_name })),
    },
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function getCollectionReportData(
  {
    companyId = undefined,
    frequency = 'all',
    dateFrom = '',
    dateTo = '',
    collectorId = 'all',
    paymentMethodId = 'all',
    scopeCollectorId = null,
    page = 1,
    limit = 20,
  },
  conn = pool
) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 10000);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const effCollectorFilter = scopeCollectorId
    ? Number(scopeCollectorId)
    : collectorId && collectorId !== 'all'
      ? collectorId === 'unassigned'
        ? 'unassigned'
        : Number(collectorId)
      : null;

  // Schedule due / pending calculation within date window
  const schedWhere = ["l.status IN ('Active', 'Closed')"];
  const schedParams = [];
  const subPaidConds = [];
  const subPaidParams = [];

  const loanScope = scopeClause('l.company_id', companyId);
  if (loanScope.hasScope) {
    schedWhere.push(loanScope.sql);
    schedParams.push(...loanScope.params);
  }
  const plainScope = scopeClause('company_id', companyId);
  if (plainScope.hasScope) {
    subPaidConds.push(plainScope.sql);
    subPaidParams.push(...plainScope.params);
  }

  if (dateFrom) {
    schedWhere.push('s.due_date >= ?');
    schedParams.push(dateFrom);
    subPaidConds.push('payment_date >= ?');
    subPaidParams.push(dateFrom);
  }
  if (dateTo) {
    schedWhere.push('s.due_date <= ?');
    schedParams.push(dateTo);
    subPaidConds.push('payment_date <= ?');
    subPaidParams.push(dateTo);
  }
  if (frequency && frequency !== 'all') {
    schedWhere.push(
      "UPPER(COALESCE(NULLIF(mrf.code, ''), l.repayment_frequency_code)) = ?"
    );
    schedParams.push(frequency.toUpperCase());
  }
  if (effCollectorFilter === 'unassigned') {
    schedWhere.push(`${EFFECTIVE_LOAN_COLLECTOR_EXPR} IS NULL`);
  } else if (effCollectorFilter) {
    schedWhere.push(`${EFFECTIVE_LOAN_COLLECTOR_EXPR} = ?`);
    schedParams.push(effCollectorFilter);
  }

  const subPaidWhere =
    subPaidConds.length > 0 ? `WHERE ${subPaidConds.join(' AND ')}` : '';

  const [[schedAgg]] = await conn.query(
    `SELECT
       COALESCE(SUM(s.remaining_amount + COALESCE(tp.paid_on_sched, 0)), 0) AS totalDue,
       COALESCE(SUM(CASE WHEN l.status = 'Active' AND s.remaining_amount > 0 THEN s.remaining_amount ELSE 0 END), 0) AS pendingAmount
     FROM loan_repayment_schedules s
     INNER JOIN loans l ON s.loan_id = l.id
     INNER JOIN customers c ON l.customer_id = c.id
     LEFT JOIN master_repayment_frequencies mrf ON l.repayment_frequency_id = mrf.id
     LEFT JOIN (
       SELECT schedule_id, SUM(amount_paid) AS paid_on_sched
       FROM collections
       ${subPaidWhere}
       GROUP BY schedule_id
     ) tp ON tp.schedule_id = s.id
     WHERE ${schedWhere.join(' AND ')}`,
    [...subPaidParams, ...schedParams]
  );

  // Payment collections query
  const colWhere = [];
  const colParams = [];
  const colScope = scopeClause('col.company_id', companyId);
  if (colScope.hasScope) {
    colWhere.push(colScope.sql);
    colParams.push(...colScope.params);
  }
  if (dateFrom) {
    colWhere.push('col.payment_date >= ?');
    colParams.push(dateFrom);
  }
  if (dateTo) {
    colWhere.push('col.payment_date <= ?');
    colParams.push(dateTo);
  }
  if (frequency && frequency !== 'all') {
    colWhere.push(
      "UPPER(COALESCE(NULLIF(mrf.code, ''), l.repayment_frequency_code)) = ?"
    );
    colParams.push(frequency.toUpperCase());
  }
  if (effCollectorFilter === 'unassigned') {
    colWhere.push(`${EFFECTIVE_COLLECTION_COLLECTOR_EXPR} IS NULL`);
  } else if (effCollectorFilter) {
    colWhere.push(`${EFFECTIVE_COLLECTION_COLLECTOR_EXPR} = ?`);
    colParams.push(effCollectorFilter);
  }
  if (paymentMethodId && paymentMethodId !== 'all') {
    colWhere.push('col.payment_method_id = ?');
    colParams.push(Number(paymentMethodId));
  }

  const colWhereSql =
    colWhere.length > 0 ? `WHERE ${colWhere.join(' AND ')}` : '';
  const colFrom = `
    FROM collections col
    INNER JOIN loans l ON col.loan_id = l.id
    INNER JOIN customers c ON col.customer_id = c.id
    INNER JOIN users cu ON c.user_id = cu.id
    LEFT JOIN master_repayment_frequencies mrf ON l.repayment_frequency_id = mrf.id
    LEFT JOIN users eff_col ON ${EFFECTIVE_COLLECTION_COLLECTOR_EXPR} = eff_col.id
  `;

  const [[colAgg]] = await conn.query(
    `SELECT
       COUNT(*) AS collectionCount,
       COALESCE(SUM(col.amount_paid), 0) AS totalCollected
     ${colFrom}
     ${colWhereSql}`,
    colParams
  );

  const [rows] = await conn.query(
    `SELECT
       col.id,
       col.payment_date,
       cu.full_name AS customer_name,
       col.loan_code,
       col.installment_number,
       col.amount_paid,
       col.payment_method_name,
       eff_col.full_name AS collector_name
     ${colFrom}
     ${colWhereSql}
     ORDER BY col.payment_date DESC, col.id DESC
     LIMIT ? OFFSET ?`,
    [...colParams, safeLimit, offset]
  );

  const [pmRows] = await conn.query(
    `SELECT id, name FROM master_payment_methods WHERE ${plainScope.sql} ORDER BY is_active DESC, name ASC`,
    plainScope.params
  );
  const [collectorRows] = await conn.query(
    `SELECT id, full_name FROM users WHERE role = 'Collector' AND ${plainScope.sql} ORDER BY status ASC, full_name ASC`,
    plainScope.params
  );

  const total = Number(colAgg?.collectionCount || 0);
  return {
    summary: {
      totalDue: Number(schedAgg?.totalDue || 0),
      totalCollected: Number(colAgg?.totalCollected || 0),
      pendingAmount: Number(schedAgg?.pendingAmount || 0),
      collectionCount: total,
    },
    items: rows.map((r) => ({
      id: r.id,
      paymentDate: formatDateOnly(r.payment_date),
      customerName: r.customer_name,
      loanCode: r.loan_code,
      installmentNumber: Number(r.installment_number),
      amountCollected: Number(r.amount_paid || 0),
      paymentMethod: r.payment_method_name,
      collectorName: r.collector_name || 'Unassigned',
    })),
    metadata: {
      paymentMethods: pmRows.map((p) => ({ id: p.id, name: p.name })),
      collectors: scopeCollectorId
        ? []
        : collectorRows.map((c) => ({ id: c.id, fullName: c.full_name })),
    },
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function getPendingOverdueReportData(
  {
    companyId = undefined,
    statusType = 'all',
    dateFrom = '',
    dateTo = '',
    collectorId = 'all',
    scopeCollectorId = null,
    today,
    page = 1,
    limit = 20,
  },
  conn = pool
) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 10000);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const effCollectorFilter = scopeCollectorId
    ? Number(scopeCollectorId)
    : collectorId && collectorId !== 'all'
      ? collectorId === 'unassigned'
        ? 'unassigned'
        : Number(collectorId)
      : null;

  const baseWhere = ["l.status = 'Active'", 's.remaining_amount > 0'];
  const baseParams = [];
  const loanScope = scopeClause('l.company_id', companyId);
  if (loanScope.hasScope) {
    baseWhere.push(loanScope.sql);
    baseParams.push(...loanScope.params);
  }

  if (dateFrom) {
    baseWhere.push('s.due_date >= ?');
    baseParams.push(dateFrom);
  }
  if (dateTo) {
    baseWhere.push('s.due_date <= ?');
    baseParams.push(dateTo);
  }
  if (effCollectorFilter === 'unassigned') {
    baseWhere.push(`${EFFECTIVE_LOAN_COLLECTOR_EXPR} IS NULL`);
  } else if (effCollectorFilter) {
    baseWhere.push(`${EFFECTIVE_LOAN_COLLECTOR_EXPR} = ?`);
    baseParams.push(effCollectorFilter);
  }

  const fromSql = `
    FROM loan_repayment_schedules s
    INNER JOIN loans l ON s.loan_id = l.id
    INNER JOIN customers c ON l.customer_id = c.id
    INNER JOIN users cu ON c.user_id = cu.id
    LEFT JOIN users col_u ON ${EFFECTIVE_LOAN_COLLECTOR_EXPR} = col_u.id
  `;

  const [[aggRow]] = await conn.query(
    `SELECT
       COALESCE(SUM(CASE WHEN s.due_date >= ? THEN s.remaining_amount ELSE 0 END), 0) AS totalPendingAmount,
       COALESCE(SUM(CASE WHEN s.due_date < ? THEN s.remaining_amount ELSE 0 END), 0) AS totalOverdueAmount,
       COALESCE(SUM(CASE WHEN s.due_date >= ? THEN 1 ELSE 0 END), 0) AS pendingInstallmentsCount,
       COALESCE(SUM(CASE WHEN s.due_date < ? THEN 1 ELSE 0 END), 0) AS overdueInstallmentsCount
     ${fromSql}
     WHERE ${baseWhere.join(' AND ')}`,
    [today, today, today, today, ...baseParams]
  );

  const rowWhere = [...baseWhere];
  const rowParams = [...baseParams];
  if (statusType === 'pending') {
    rowWhere.push('s.due_date >= ?');
    rowParams.push(today);
  } else if (statusType === 'overdue') {
    rowWhere.push('s.due_date < ?');
    rowParams.push(today);
  }

  const [[rowCount]] = await conn.query(
    `SELECT COUNT(*) AS total ${fromSql} WHERE ${rowWhere.join(' AND ')}`,
    rowParams
  );

  const [rows] = await conn.query(
    `SELECT
       s.id,
       cu.full_name AS customer_name,
       cu.mobile_number,
       l.loan_code,
       s.installment_number,
       s.due_date,
       GREATEST(DATEDIFF(?, s.due_date), 0) AS days_overdue,
       s.remaining_amount,
       col_u.full_name AS assigned_collector_name
     ${fromSql}
     WHERE ${rowWhere.join(' AND ')}
     ORDER BY
       CASE WHEN s.due_date < ? THEN 0 ELSE 1 END ASC,
       s.due_date ASC,
       s.id ASC
     LIMIT ? OFFSET ?`,
    [today, ...rowParams, today, safeLimit, offset]
  );

  const plainScope = scopeClause('company_id', companyId);
  const [collectorRows] = await conn.query(
    `SELECT id, full_name FROM users WHERE role = 'Collector' AND ${plainScope.sql} ORDER BY status ASC, full_name ASC`,
    plainScope.params
  );

  const total = Number(rowCount?.total || 0);
  return {
    summary: {
      totalPendingAmount: Number(aggRow?.totalPendingAmount || 0),
      totalOverdueAmount: Number(aggRow?.totalOverdueAmount || 0),
      pendingInstallments: Number(aggRow?.pendingInstallmentsCount || 0),
      overdueInstallments: Number(aggRow?.overdueInstallmentsCount || 0),
    },
    items: rows.map((r) => {
      const dueDate = formatDateOnly(r.due_date);
      const isOverdue = dueDate < today;
      return {
        id: r.id,
        customerName: r.customer_name,
        mobileNumber: r.mobile_number,
        loanCode: r.loan_code,
        installmentNumber: Number(r.installment_number),
        dueDate,
        daysOverdue: isOverdue ? Number(r.days_overdue || 0) : 0,
        statusKind: isOverdue ? 'Overdue' : 'Pending',
        outstandingAmount: Number(r.remaining_amount || 0),
        assignedCollectorName: r.assigned_collector_name || 'Unassigned',
      };
    }),
    metadata: {
      collectors: scopeCollectorId
        ? []
        : collectorRows.map((c) => ({ id: c.id, fullName: c.full_name })),
    },
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function getIncomeReportData(
  {
    companyId = undefined,
    dateFrom = '',
    dateTo = '',
    category = 'all',
    paymentMethodId = 'all',
    page = 1,
    limit = 20,
  },
  conn = pool
) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 10000);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const baseWhere = ["atx.transaction_type = 'Income'"];
  const baseParams = [];
  const atxScope = scopeClause('atx.company_id', companyId);
  if (atxScope.hasScope) {
    baseWhere.push(atxScope.sql);
    baseParams.push(...atxScope.params);
  }

  if (dateFrom) {
    baseWhere.push('atx.transaction_date >= ?');
    baseParams.push(dateFrom);
  }
  if (dateTo) {
    baseWhere.push('atx.transaction_date <= ?');
    baseParams.push(dateTo);
  }
  if (paymentMethodId && paymentMethodId !== 'all') {
    baseWhere.push('atx.payment_method_id = ?');
    baseParams.push(Number(paymentMethodId));
  }

  const fromSql = `
    FROM account_transactions atx
    INNER JOIN financial_accounts fa ON atx.account_id = fa.id
  `;

  // Category totals computed across all income matching date & payment method
  const [[aggRow]] = await conn.query(
    `SELECT
       COALESCE(SUM(CASE WHEN atx.category = 'Loan Interest Received' OR atx.source_type = 'collection_interest' THEN atx.amount ELSE 0 END), 0) AS interestIncome,
       COALESCE(SUM(CASE WHEN atx.category = 'Processing Fees' OR atx.source_type = 'loan_processing_fee' THEN atx.amount ELSE 0 END), 0) AS processingFeeIncome,
       COALESCE(SUM(CASE WHEN NOT (atx.category IN ('Loan Interest Received', 'Processing Fees') OR atx.source_type IN ('collection_interest', 'loan_processing_fee')) THEN atx.amount ELSE 0 END), 0) AS otherIncome,
       COALESCE(SUM(atx.amount), 0) AS totalIncome
     ${fromSql}
     WHERE ${baseWhere.join(' AND ')}`,
    baseParams
  );

  const rowWhere = [...baseWhere];
  const rowParams = [...baseParams];
  if (category && category !== 'all') {
    if (category === 'interest') {
      rowWhere.push(
        "(atx.category = 'Loan Interest Received' OR atx.source_type = 'collection_interest')"
      );
    } else if (category === 'processing_fee') {
      rowWhere.push(
        "(atx.category = 'Processing Fees' OR atx.source_type = 'loan_processing_fee')"
      );
    } else if (category === 'other') {
      rowWhere.push(
        "NOT (atx.category IN ('Loan Interest Received', 'Processing Fees') OR atx.source_type IN ('collection_interest', 'loan_processing_fee'))"
      );
    } else {
      rowWhere.push('atx.category = ?');
      rowParams.push(category);
    }
  }

  const [[countRow]] = await conn.query(
    `SELECT COUNT(*) AS total ${fromSql} WHERE ${rowWhere.join(' AND ')}`,
    rowParams
  );

  const [rows] = await conn.query(
    `SELECT
       atx.id,
       atx.transaction_date,
       atx.category,
       atx.amount,
       COALESCE(NULLIF(atx.payment_method_name, ''), fa.account_name) AS payment_method_name,
       fa.account_name
     ${fromSql}
     WHERE ${rowWhere.join(' AND ')}
     ORDER BY atx.transaction_date DESC, atx.id DESC
     LIMIT ? OFFSET ?`,
    [...rowParams, safeLimit, offset]
  );

  const plainScope = scopeClause('company_id', companyId);
  const [pmRows] = await conn.query(
    `SELECT id, name FROM master_payment_methods WHERE ${plainScope.sql} ORDER BY is_active DESC, name ASC`,
    plainScope.params
  );

  const total = Number(countRow?.total || 0);
  return {
    summary: {
      interestIncome: Number(aggRow?.interestIncome || 0),
      processingFeeIncome: Number(aggRow?.processingFeeIncome || 0),
      otherIncome: Number(aggRow?.otherIncome || 0),
      totalIncome: Number(aggRow?.totalIncome || 0),
    },
    items: rows.map((r) => ({
      id: r.id,
      date: formatDateOnly(r.transaction_date),
      category: r.category,
      amount: Number(r.amount || 0),
      paymentMethod: r.payment_method_name,
      receivedInto: r.account_name,
    })),
    metadata: {
      paymentMethods: pmRows.map((p) => ({ id: p.id, name: p.name })),
    },
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function getExpenseReportData(
  {
    companyId = undefined,
    dateFrom = '',
    dateTo = '',
    category = 'all',
    paymentMethodId = 'all',
    page = 1,
    limit = 20,
  },
  conn = pool
) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 10000);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const baseWhere = ["atx.transaction_type = 'Expense'"];
  const baseParams = [];
  const atxScope = scopeClause('atx.company_id', companyId);
  if (atxScope.hasScope) {
    baseWhere.push(atxScope.sql);
    baseParams.push(...atxScope.params);
  }

  if (dateFrom) {
    baseWhere.push('atx.transaction_date >= ?');
    baseParams.push(dateFrom);
  }
  if (dateTo) {
    baseWhere.push('atx.transaction_date <= ?');
    baseParams.push(dateTo);
  }
  if (paymentMethodId && paymentMethodId !== 'all') {
    baseWhere.push('atx.payment_method_id = ?');
    baseParams.push(Number(paymentMethodId));
  }

  const fromSql = `
    FROM account_transactions atx
    INNER JOIN financial_accounts fa ON atx.account_id = fa.id
  `;

  const [catRows] = await conn.query(
    `SELECT
       atx.category,
       COUNT(*) AS entries_count,
       COALESCE(SUM(atx.amount), 0) AS total_amount
     ${fromSql}
     WHERE ${baseWhere.join(' AND ')}
     GROUP BY atx.category
     ORDER BY total_amount DESC, atx.category ASC`,
    baseParams
  );

  const rowWhere = [...baseWhere];
  const rowParams = [...baseParams];
  if (category && category !== 'all') {
    rowWhere.push('atx.category = ?');
    rowParams.push(category);
  }

  const [[countRow]] = await conn.query(
    `SELECT COUNT(*) AS total, COALESCE(SUM(atx.amount), 0) AS filteredTotal ${fromSql} WHERE ${rowWhere.join(' AND ')}`,
    rowParams
  );

  const [rows] = await conn.query(
    `SELECT
       atx.id,
       atx.transaction_date,
       atx.category,
       atx.amount,
       COALESCE(NULLIF(atx.payment_method_name, ''), fa.account_name) AS payment_method_name,
       fa.account_name
     ${fromSql}
     WHERE ${rowWhere.join(' AND ')}
     ORDER BY atx.transaction_date DESC, atx.id DESC
     LIMIT ? OFFSET ?`,
    [...rowParams, safeLimit, offset]
  );

  const plainScope = scopeClause('company_id', companyId);
  const [pmRows] = await conn.query(
    `SELECT id, name FROM master_payment_methods WHERE ${plainScope.sql} ORDER BY is_active DESC, name ASC`,
    plainScope.params
  );
  const [expCatRows] = await conn.query(
    `SELECT name FROM master_expense_categories WHERE ${plainScope.sql} ORDER BY is_active DESC, name ASC`,
    plainScope.params
  );

  const totalExpenses = catRows.reduce(
    (sum, r) => sum + Number(r.total_amount || 0),
    0
  );
  const total = Number(countRow?.total || 0);

  return {
    summary: {
      totalExpenses: Number(totalExpenses.toFixed(2)),
      filteredExpenses: Number(countRow?.filteredTotal || 0),
      entriesCount: total,
      categoryCount: catRows.length,
    },
    categoryBreakdown: catRows.map((c) => ({
      category: c.category,
      count: Number(c.entries_count || 0),
      amount: Number(c.total_amount || 0),
    })),
    items: rows.map((r) => ({
      id: r.id,
      date: formatDateOnly(r.transaction_date),
      category: r.category,
      amount: Number(r.amount || 0),
      paymentMethod: r.payment_method_name,
      paidFrom: r.account_name,
    })),
    metadata: {
      paymentMethods: pmRows.map((p) => ({ id: p.id, name: p.name })),
      categories: Array.from(
        new Set([
          ...expCatRows.map((e) => e.name),
          ...catRows.map((c) => c.category),
        ])
      ),
    },
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function getProfitLossReportData(
  { companyId = undefined, dateFrom = '', dateTo = '' },
  conn = pool
) {
  const whereParts = ["transaction_type IN ('Income', 'Expense')"];
  const params = [];

  const plainScope = scopeClause('company_id', companyId);
  if (plainScope.hasScope) {
    whereParts.push(plainScope.sql);
    params.push(...plainScope.params);
  }

  if (dateFrom) {
    whereParts.push('transaction_date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    whereParts.push('transaction_date <= ?');
    params.push(dateTo);
  }

  const whereSql = `WHERE ${whereParts.join(' AND ')}`;

  const [[totalsRow]] = await conn.query(
    `SELECT
       COALESCE(SUM(CASE WHEN transaction_type = 'Income' AND (category = 'Loan Interest Received' OR source_type = 'collection_interest') THEN amount ELSE 0 END), 0) AS totalInterestIncome,
       COALESCE(SUM(CASE WHEN transaction_type = 'Income' AND (category = 'Processing Fees' OR source_type = 'loan_processing_fee') THEN amount ELSE 0 END), 0) AS processingFeeIncome,
       COALESCE(SUM(CASE WHEN transaction_type = 'Income' AND NOT (category IN ('Loan Interest Received', 'Processing Fees') OR source_type IN ('collection_interest', 'loan_processing_fee')) THEN amount ELSE 0 END), 0) AS otherIncome,
       COALESCE(SUM(CASE WHEN transaction_type = 'Income' THEN amount ELSE 0 END), 0) AS totalIncome,
       COALESCE(SUM(CASE WHEN transaction_type = 'Expense' THEN amount ELSE 0 END), 0) AS totalExpenses
     FROM account_transactions
     ${whereSql}`,
    params
  );

  const [monthRows] = await conn.query(
    `SELECT
       DATE_FORMAT(transaction_date, '%Y-%m') AS month_key,
       COALESCE(SUM(CASE WHEN transaction_type = 'Income' AND (category = 'Loan Interest Received' OR source_type = 'collection_interest') THEN amount ELSE 0 END), 0) AS interest_income,
       COALESCE(SUM(CASE WHEN transaction_type = 'Income' AND (category = 'Processing Fees' OR source_type = 'loan_processing_fee') THEN amount ELSE 0 END), 0) AS processing_fee_income,
       COALESCE(SUM(CASE WHEN transaction_type = 'Income' AND NOT (category IN ('Loan Interest Received', 'Processing Fees') OR source_type IN ('collection_interest', 'loan_processing_fee')) THEN amount ELSE 0 END), 0) AS other_income,
       COALESCE(SUM(CASE WHEN transaction_type = 'Income' THEN amount ELSE 0 END), 0) AS total_income,
       COALESCE(SUM(CASE WHEN transaction_type = 'Expense' THEN amount ELSE 0 END), 0) AS total_expenses
     FROM account_transactions
     ${whereSql}
     GROUP BY DATE_FORMAT(transaction_date, '%Y-%m')
     ORDER BY month_key DESC`,
    params
  );

  const totalInterestIncome = Number(totalsRow?.totalInterestIncome || 0);
  const processingFeeIncome = Number(totalsRow?.processingFeeIncome || 0);
  const otherIncome = Number(totalsRow?.otherIncome || 0);
  const totalIncome = Number(totalsRow?.totalIncome || 0);
  const totalExpenses = Number(totalsRow?.totalExpenses || 0);
  const netProfitLoss = Number((totalIncome - totalExpenses).toFixed(2));

  const items = monthRows.map((r) => {
    const inc = Number(r.total_income || 0);
    const exp = Number(r.total_expenses || 0);
    const [year, month] = String(r.month_key).split('-').map(Number);
    const label =
      year && month
        ? new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', {
            month: 'short',
            year: 'numeric',
            timeZone: 'UTC',
          })
        : r.month_key;
    return {
      monthKey: r.month_key,
      monthLabel: label,
      interestIncome: Number(r.interest_income || 0),
      processingFeeIncome: Number(r.processing_fee_income || 0),
      otherIncome: Number(r.other_income || 0),
      totalIncome: inc,
      totalExpenses: exp,
      netProfitLoss: Number((inc - exp).toFixed(2)),
    };
  });

  return {
    summary: {
      totalInterestIncome,
      processingFeeIncome,
      otherIncome,
      totalIncome,
      totalExpenses,
      netProfitLoss,
    },
    items,
    pagination: {
      page: 1,
      limit: items.length || 20,
      total: items.length,
      totalPages: 1,
    },
  };
}

async function getCustomerReportData(
  {
    companyId = undefined,
    dateFrom = '',
    dateTo = '',
    status = 'all',
    collectorId = 'all',
    scopeCollectorId = null,
    page = 1,
    limit = 20,
  },
  conn = pool
) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 10000);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const whereParts = ["u.role = 'Customer'"];
  const params = [];

  const custScope = scopeClause('c.company_id', companyId);
  if (custScope.hasScope) {
    whereParts.push(custScope.sql);
    params.push(...custScope.params);
  }

  if (scopeCollectorId) {
    whereParts.push(
      'EXISTS (SELECT 1 FROM loans cl WHERE cl.customer_id = c.id AND cl.assigned_collector_id = ?)'
    );
    params.push(Number(scopeCollectorId));
  } else if (collectorId && collectorId !== 'all') {
    if (collectorId === 'unassigned') {
      whereParts.push(
        'NOT EXISTS (SELECT 1 FROM loans cl WHERE cl.customer_id = c.id AND cl.assigned_collector_id IS NOT NULL)'
      );
    } else {
      const parsedCollectorId = Number(collectorId);
      if (Number.isInteger(parsedCollectorId) && parsedCollectorId > 0) {
        whereParts.push(
          'EXISTS (SELECT 1 FROM loans cl WHERE cl.customer_id = c.id AND cl.assigned_collector_id = ?)'
        );
        params.push(parsedCollectorId);
      }
    }
  }

  if (dateFrom) {
    whereParts.push('DATE(c.created_at) >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    whereParts.push('DATE(c.created_at) <= ?');
    params.push(dateTo);
  }
  if (status && status !== 'all') {
    whereParts.push('u.status = ?');
    params.push(status);
  }

  const whereSql = `WHERE ${whereParts.join(' AND ')}`;
  const fromSql = `
    FROM customers c
    INNER JOIN users u ON c.user_id = u.id
    LEFT JOIN (
      SELECT
        customer_id,
        COUNT(CASE WHEN status IN ('Disbursed', 'Active', 'Closed') THEN 1 END) AS total_loans,
        COUNT(CASE WHEN status = 'Active' THEN 1 END) AS active_loans,
        COUNT(CASE WHEN status = 'Closed' THEN 1 END) AS closed_loans,
        COALESCE(SUM(CASE WHEN status IN ('Disbursed', 'Active', 'Closed') THEN principal_amount ELSE 0 END), 0) AS total_borrowed,
        COALESCE(SUM(CASE WHEN status = 'Active' THEN outstanding_amount ELSE 0 END), 0) AS outstanding_balance
      FROM loans
      GROUP BY customer_id
    ) ls ON ls.customer_id = c.id
  `;

  const [[aggRow]] = await conn.query(
    `SELECT
       COUNT(*) AS totalCustomers,
       COALESCE(SUM(CASE WHEN u.status = 'Active' THEN 1 ELSE 0 END), 0) AS activeBorrowers,
       COALESCE(SUM(CASE WHEN COALESCE(ls.active_loans, 0) > 0 THEN 1 ELSE 0 END), 0) AS customersWithActiveLoans,
       COALESCE(SUM(CASE WHEN COALESCE(ls.closed_loans, 0) > 0 THEN 1 ELSE 0 END), 0) AS customersWithClosedLoans
     ${fromSql}
     ${whereSql}`,
    params
  );

  const [rows] = await conn.query(
    `SELECT
       c.id,
       c.customer_code,
       u.full_name,
       u.mobile_number,
       u.status AS customer_status,
       COALESCE(ls.total_loans, 0) AS total_loans,
       COALESCE(ls.total_borrowed, 0) AS total_borrowed,
       COALESCE(ls.outstanding_balance, 0) AS outstanding_balance
     ${fromSql}
     ${whereSql}
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT ? OFFSET ?`,
    [...params, safeLimit, offset]
  );

  const plainScope = scopeClause('company_id', companyId);
  const [collectorRows] = await conn.query(
    `SELECT id, full_name FROM users WHERE role = 'Collector' AND ${plainScope.sql} ORDER BY status ASC, full_name ASC`,
    plainScope.params
  );

  const total = Number(aggRow?.totalCustomers || 0);
  return {
    summary: {
      totalCustomers: total,
      activeBorrowers: Number(aggRow?.activeBorrowers || 0),
      customersWithActiveLoans: Number(aggRow?.customersWithActiveLoans || 0),
      customersWithClosedLoans: Number(aggRow?.customersWithClosedLoans || 0),
    },
    items: rows.map((r) => ({
      id: r.id,
      customerCode: r.customer_code,
      customerName: r.full_name,
      mobileNumber: r.mobile_number,
      totalLoans: Number(r.total_loans || 0),
      totalBorrowed: Number(r.total_borrowed || 0),
      outstandingBalance: Number(r.outstanding_balance || 0),
      customerStatus: r.customer_status,
    })),
    metadata: {
      collectors: scopeCollectorId
        ? []
        : collectorRows.map((c) => ({ id: c.id, fullName: c.full_name })),
    },
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function getCollectorPerformanceReportData(
  {
    companyId = undefined,
    dateFrom = '',
    dateTo = '',
    selectedCollectorId = 'all',
    scopeCollectorId = null,
    today,
    page = 1,
    limit = 20,
  },
  conn = pool
) {
  const safeLimit = Math.min(Math.max(Number(limit) || 20, 1), 10000);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const targetCollectorId = scopeCollectorId
    ? Number(scopeCollectorId)
    : selectedCollectorId && selectedCollectorId !== 'all'
      ? Number(selectedCollectorId)
      : null;

  const plainScope = scopeClause('company_id', companyId);
  const loanScope = scopeClause('l.company_id', companyId);
  const colScope = scopeClause('col.company_id', companyId);
  const userScope = scopeClause('u.company_id', companyId);

  const schedDateWhere = ["l.status IN ('Active', 'Closed')"];
  const schedParams = [];
  const subPaidConds = [];
  const subPaidParams = [];

  if (loanScope.hasScope) {
    schedDateWhere.push(loanScope.sql);
    schedParams.push(...loanScope.params);
  }
  if (plainScope.hasScope) {
    subPaidConds.push(plainScope.sql);
    subPaidParams.push(...plainScope.params);
  }

  if (dateFrom) {
    schedDateWhere.push('s.due_date >= ?');
    schedParams.push(dateFrom);
    subPaidConds.push('payment_date >= ?');
    subPaidParams.push(dateFrom);
  }
  if (dateTo) {
    schedDateWhere.push('s.due_date <= ?');
    schedParams.push(dateTo);
    subPaidConds.push('payment_date <= ?');
    subPaidParams.push(dateTo);
  }
  const subPaidWhereSql =
    subPaidConds.length > 0 ? `WHERE ${subPaidConds.join(' AND ')}` : '';

  const colWhere = [];
  const colParams = [];
  if (colScope.hasScope) {
    colWhere.push(colScope.sql);
    colParams.push(...colScope.params);
  }
  if (dateFrom) {
    colWhere.push('col.payment_date >= ?');
    colParams.push(dateFrom);
  }
  if (dateTo) {
    colWhere.push('col.payment_date <= ?');
    colParams.push(dateTo);
  }
  const colWhereSql =
    colWhere.length > 0 ? `WHERE ${colWhere.join(' AND ')}` : '';

  const collectorWhere = ["u.role = 'Collector'"];
  const collectorParams = [];
  if (userScope.hasScope) {
    collectorWhere.push(userScope.sql);
    collectorParams.push(...userScope.params);
  }
  if (targetCollectorId) {
    collectorWhere.push('u.id = ?');
    collectorParams.push(targetCollectorId);
  }

  const csExtraSql = plainScope.hasScope ? `AND ${plainScope.sql}` : '';
  const lsExtraSql = loanScope.hasScope ? `AND ${loanScope.sql}` : '';

  const [perfRows] = await conn.query(
    `SELECT
       u.id AS collector_id,
       u.full_name AS collector_name,
       u.status AS collector_status,
       COALESCE(cs.assigned_customers, 0) AS assigned_customers,
       COALESCE(ls.active_loans, 0) AS assigned_active_loans,
       COALESCE(ss.total_due, 0) AS total_amount_due,
       COALESCE(cols.total_collected, 0) AS total_amount_collected,
       COALESCE(ss.pending_collection, 0) AS pending_collection,
       COALESCE(ss.overdue_collection, 0) AS overdue_collection
     FROM users u
     LEFT JOIN (
       SELECT assigned_collector_id AS collector_id, COUNT(DISTINCT customer_id) AS assigned_customers
       FROM loans
       WHERE assigned_collector_id IS NOT NULL ${csExtraSql}
       GROUP BY assigned_collector_id
     ) cs ON cs.collector_id = u.id
     LEFT JOIN (
       SELECT ${EFFECTIVE_LOAN_COLLECTOR_EXPR} AS collector_id, COUNT(*) AS active_loans
       FROM loans l
       INNER JOIN customers c ON l.customer_id = c.id
       WHERE l.status = 'Active' AND ${EFFECTIVE_LOAN_COLLECTOR_EXPR} IS NOT NULL ${lsExtraSql}
       GROUP BY ${EFFECTIVE_LOAN_COLLECTOR_EXPR}
     ) ls ON ls.collector_id = u.id
     LEFT JOIN (
       SELECT
         ${EFFECTIVE_LOAN_COLLECTOR_EXPR} AS collector_id,
         COALESCE(SUM(s.remaining_amount + COALESCE(tp.paid_on_sched, 0)), 0) AS total_due,
         COALESCE(SUM(CASE WHEN l.status = 'Active' AND s.remaining_amount > 0 AND s.due_date >= ? THEN s.remaining_amount ELSE 0 END), 0) AS pending_collection,
         COALESCE(SUM(CASE WHEN l.status = 'Active' AND s.remaining_amount > 0 AND s.due_date < ? THEN s.remaining_amount ELSE 0 END), 0) AS overdue_collection
       FROM loan_repayment_schedules s
       INNER JOIN loans l ON s.loan_id = l.id
       INNER JOIN customers c ON l.customer_id = c.id
       LEFT JOIN (
         SELECT schedule_id, SUM(amount_paid) AS paid_on_sched
         FROM collections
         ${subPaidWhereSql}
         GROUP BY schedule_id
       ) tp ON tp.schedule_id = s.id
       WHERE ${schedDateWhere.join(' AND ')} AND ${EFFECTIVE_LOAN_COLLECTOR_EXPR} IS NOT NULL
       GROUP BY ${EFFECTIVE_LOAN_COLLECTOR_EXPR}
     ) ss ON ss.collector_id = u.id
     LEFT JOIN (
       SELECT
         ${EFFECTIVE_COLLECTION_COLLECTOR_EXPR} AS collector_id,
         COALESCE(SUM(col.amount_paid), 0) AS total_collected
       FROM collections col
       INNER JOIN loans l ON col.loan_id = l.id
       INNER JOIN customers c ON col.customer_id = c.id
       ${colWhereSql}
       GROUP BY ${EFFECTIVE_COLLECTION_COLLECTOR_EXPR}
     ) cols ON cols.collector_id = u.id
     WHERE ${collectorWhere.join(' AND ')}
     ORDER BY total_amount_collected DESC, u.full_name ASC`,
    [
      ...plainScope.params,
      ...loanScope.params,
      today,
      today,
      ...subPaidParams,
      ...schedParams,
      ...colParams,
      ...collectorParams,
    ]
  );

  // Detailed collection records when a specific collector is selected (or logged in as Collector)
  let detailRecords = [];
  let detailTotal = 0;
  if (targetCollectorId) {
    const detailConds = [`${EFFECTIVE_COLLECTION_COLLECTOR_EXPR} = ?`];
    const detailParams = [targetCollectorId];
    if (colScope.hasScope) {
      detailConds.push(colScope.sql);
      detailParams.push(...colScope.params);
    }
    if (dateFrom) {
      detailConds.push('col.payment_date >= ?');
      detailParams.push(dateFrom);
    }
    if (dateTo) {
      detailConds.push('col.payment_date <= ?');
      detailParams.push(dateTo);
    }
    const detailWhereSql = `WHERE ${detailConds.join(' AND ')}`;
    const detailFrom = `
      FROM collections col
      INNER JOIN loans l ON col.loan_id = l.id
      INNER JOIN customers c ON col.customer_id = c.id
      INNER JOIN users cu ON c.user_id = cu.id
    `;

    const [[detailCountRow]] = await conn.query(
      `SELECT COUNT(*) AS total ${detailFrom} ${detailWhereSql}`,
      detailParams
    );
    detailTotal = Number(detailCountRow?.total || 0);

    const [detailRows] = await conn.query(
      `SELECT
         col.id,
         col.payment_date,
         cu.full_name AS customer_name,
         col.loan_code,
         col.installment_number,
         col.amount_paid,
         col.payment_method_name
       ${detailFrom}
       ${detailWhereSql}
       ORDER BY col.payment_date DESC, col.id DESC
       LIMIT ? OFFSET ?`,
      [...detailParams, safeLimit, offset]
    );

    detailRecords = detailRows.map((d) => ({
      id: d.id,
      paymentDate: formatDateOnly(d.payment_date),
      customerName: d.customer_name,
      loanCode: d.loan_code,
      installmentNumber: Number(d.installment_number),
      amountCollected: Number(d.amount_paid || 0),
      paymentMethod: d.payment_method_name,
    }));
  }

  const [allCollectorRows] = await conn.query(
    `SELECT id, full_name FROM users WHERE role = 'Collector' AND ${plainScope.sql} ORDER BY status ASC, full_name ASC`,
    plainScope.params
  );

  const items = perfRows.map((r) => ({
    collectorId: r.collector_id,
    collectorName: r.collector_name,
    collectorStatus: r.collector_status,
    assignedCustomers: Number(r.assigned_customers || 0),
    assignedActiveLoans: Number(r.assigned_active_loans || 0),
    totalAmountDue: Number(r.total_amount_due || 0),
    totalAmountCollected: Number(r.total_amount_collected || 0),
    pendingCollection: Number(r.pending_collection || 0),
    overdueCollection: Number(r.overdue_collection || 0),
  }));

  const summary = items.reduce(
    (acc, item) => ({
      totalCollectors: acc.totalCollectors + 1,
      assignedCustomers: acc.assignedCustomers + item.assignedCustomers,
      assignedActiveLoans: acc.assignedActiveLoans + item.assignedActiveLoans,
      totalAmountDue: Number((acc.totalAmountDue + item.totalAmountDue).toFixed(2)),
      totalAmountCollected: Number(
        (acc.totalAmountCollected + item.totalAmountCollected).toFixed(2)
      ),
      pendingCollection: Number(
        (acc.pendingCollection + item.pendingCollection).toFixed(2)
      ),
      overdueCollection: Number(
        (acc.overdueCollection + item.overdueCollection).toFixed(2)
      ),
    }),
    {
      totalCollectors: 0,
      assignedCustomers: 0,
      assignedActiveLoans: 0,
      totalAmountDue: 0,
      totalAmountCollected: 0,
      pendingCollection: 0,
      overdueCollection: 0,
    }
  );

  return {
    summary,
    items,
    selectedCollectorId: targetCollectorId || null,
    detailRecords,
    detailPagination: {
      page: safePage,
      limit: safeLimit,
      total: detailTotal,
      totalPages: Math.max(1, Math.ceil(detailTotal / safeLimit)),
    },
    metadata: {
      collectors: scopeCollectorId
        ? []
        : allCollectorRows.map((c) => ({ id: c.id, fullName: c.full_name })),
    },
    pagination: {
      page: 1,
      limit: items.length || 20,
      total: items.length,
      totalPages: 1,
    },
  };
}

module.exports = {
  getLoanReportData,
  getCollectionReportData,
  getPendingOverdueReportData,
  getIncomeReportData,
  getExpenseReportData,
  getProfitLossReportData,
  getCustomerReportData,
  getCollectorPerformanceReportData,
};
