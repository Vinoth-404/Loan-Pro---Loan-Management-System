const { pool } = require('../config/db');
const { formatDateOnly } = require('./loanModel');
const { buildCompanyWhereClause } = require('../utils/tenantScope');

const EFFECTIVE_COLLECTOR_EXPR = 'l.assigned_collector_id';
const LOAN_FREQUENCY_EXPR =
  "UPPER(COALESCE(NULLIF(mrf.code, ''), l.repayment_frequency_code))";

function appendFrequencyCondition({ conditions, params, frequency = null }) {
  if (frequency) {
    conditions.push(`${LOAN_FREQUENCY_EXPR} = ?`);
    params.push(frequency);
  }
}

function computeEffectiveInstallmentStatus({
  dueDateYmd,
  amountPaid,
  remainingAmount,
  persistedStatus,
  lastPaymentDateYmd = null,
  todayYmd,
}) {
  if (persistedStatus === 'Waived') return 'Waived';
  if (Number(remainingAmount) <= 0) {
    if (lastPaymentDateYmd && dueDateYmd && lastPaymentDateYmd < dueDateYmd) {
      return 'Paid in Advance';
    }
    return 'Paid';
  }
  if (Number(amountPaid) > 0) {
    if (dueDateYmd && dueDateYmd < todayYmd) {
      return 'Partially Paid Overdue';
    }
    return 'Partially Paid';
  }
  if (dueDateYmd && dueDateYmd < todayYmd) return 'Overdue';
  if (dueDateYmd && dueDateYmd === todayYmd) return 'Due Today';
  return 'Upcoming';
}

function appendScopeConditions({
  conditions,
  params,
  collectorUserId = null,
  customerIdFilter = null,
  companyId = undefined,
}) {
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('l.company_id', companyId);
    conditions.push(scope.clause);
    params.push(...scope.params);
  }
  if (collectorUserId) {
    conditions.push(`${EFFECTIVE_COLLECTOR_EXPR} = ?`);
    params.push(collectorUserId);
  }
  if (customerIdFilter) {
    conditions.push('l.customer_id = ?');
    params.push(customerIdFilter);
  }
}

async function getCollectionsSummary(
  {
    collectorUserId = null,
    customerIdFilter = null,
    companyId = undefined,
    today,
    periodStart = today,
    periodEnd = today,
    frequency = null,
  },
  conn = pool
) {
  const schedConditions = ["l.status IN ('Active', 'Closed')"];
  const schedParams = [
    periodStart,
    periodEnd,
    periodStart,
    periodEnd,
    today,
    periodStart,
    periodEnd,
    today,
  ];
  appendScopeConditions({
    conditions: schedConditions,
    params: schedParams,
    collectorUserId,
    customerIdFilter,
    companyId,
  });
  appendFrequencyCondition({ conditions: schedConditions, params: schedParams, frequency });

  const colConditions = ['col.payment_date BETWEEN ? AND ?'];
  const colParams = [periodStart, periodEnd];
  appendScopeConditions({
    conditions: colConditions,
    params: colParams,
    collectorUserId,
    customerIdFilter,
    companyId,
  });
  appendFrequencyCondition({ conditions: colConditions, params: colParams, frequency });

  const [[schedResult], [paidResult]] = await Promise.all([
    conn.query(
      `SELECT
         COALESCE(SUM(
           CASE
             WHEN s.due_date BETWEEN ? AND ? THEN s.total_due
             ELSE 0
           END
         ), 0) AS periodDue,
         COALESCE(SUM(
           CASE
             WHEN l.status = 'Active' AND s.due_date BETWEEN ? AND ? AND s.remaining_amount > 0 THEN s.remaining_amount
             ELSE 0
           END
         ), 0) AS pendingCollection,
         COALESCE(SUM(
           CASE
             WHEN l.status = 'Active' AND s.due_date < ? AND s.remaining_amount > 0 THEN s.remaining_amount
             ELSE 0
           END
         ), 0) AS overdueAmount,
         COUNT(
           CASE
             WHEN l.status = 'Active' AND s.due_date BETWEEN ? AND ? AND s.remaining_amount > 0 THEN 1
             ELSE NULL
           END
         ) AS periodPendingCount,
         COUNT(
           CASE
             WHEN l.status = 'Active' AND s.due_date < ? AND s.remaining_amount > 0 THEN 1
             ELSE NULL
           END
         ) AS overdueCount
       FROM loan_repayment_schedules s
       INNER JOIN loans l ON s.loan_id = l.id
       INNER JOIN customers c ON l.customer_id = c.id
       LEFT JOIN master_repayment_frequencies mrf ON l.repayment_frequency_id = mrf.id
       WHERE ${schedConditions.join(' AND ')}`,
      schedParams
    ),
    conn.query(
      `SELECT
         COALESCE(SUM(col.amount_paid), 0) AS collectedInPeriod,
         COALESCE(SUM(
           CASE
             WHEN s.due_date > ? THEN col.amount_paid
             ELSE 0
           END
         ), 0) AS advancePayments
       FROM collections col
       INNER JOIN loan_repayment_schedules s ON col.schedule_id = s.id
       INNER JOIN loans l ON col.loan_id = l.id
       INNER JOIN customers c ON l.customer_id = c.id
       LEFT JOIN master_repayment_frequencies mrf ON l.repayment_frequency_id = mrf.id
       WHERE ${colConditions.join(' AND ')}`,
      [periodEnd, ...colParams]
    ),
  ]);

  const schedAgg = schedResult[0] || {};
  const paidAgg = paidResult[0] || {};

  const periodDue = Number(schedAgg?.periodDue || 0);
  const collectedInPeriod = Number(paidAgg?.collectedInPeriod || 0);
  const advancePayments = Number(paidAgg?.advancePayments || 0);

  return {
    frequency: frequency || 'ALL',
    periodStart,
    periodEnd,
    periodDue,
    collectedInPeriod,
    advancePayments,
    todaysDue: periodDue,
    collectedToday: collectedInPeriod,
    pendingCollection: Number(schedAgg?.pendingCollection || 0),
    overdueAmount: Number(schedAgg?.overdueAmount || 0),
    todaysPendingCount: Number(schedAgg?.periodPendingCount || 0),
    overdueCount: Number(schedAgg?.overdueCount || 0),
  };
}

async function getCollectionMetadata(conn = pool, companyId = undefined) {
  const scope =
    companyId !== undefined
      ? buildCompanyWhereClause('company_id', companyId)
      : { clause: '1=1', params: [] };
  const [[paymentMethodRows], [staffRows]] = await Promise.all([
    conn.query(
      `SELECT id, name, code
       FROM master_payment_methods
       WHERE is_active = 1 AND ${scope.clause}
       ORDER BY name ASC`,
      scope.params
    ),
    conn.query(
      `SELECT id, full_name, username, mobile_number, role
       FROM users
       WHERE role = 'Collector' AND status = 'Active' AND ${scope.clause}
       ORDER BY full_name ASC`,
      scope.params
    ),
  ]);

  return {
    paymentMethods: paymentMethodRows.map((row) => ({
      id: row.id,
      name: row.name,
      code: row.code,
    })),
    collectors: staffRows.map((row) => ({
      id: row.id,
      fullName: row.full_name,
      username: row.username,
      mobileNumber: row.mobile_number,
      role: row.role,
    })),
  };
}

async function listDailyCollections(
  {
    search = '',
    dueDate = '',
    status = 'all',
    assignedCollectorId = 'all',
    frequency = null,
    today,
    periodStart = today,
    periodEnd = today,
    page = 1,
    limit = 15,
    collectorUserId = null,
    customerIdFilter = null,
    companyId = undefined,
  },
  conn = pool
) {
  const conditions = ["l.status IN ('Active', 'Closed')"];
  const params = [];

  appendScopeConditions({
    conditions,
    params,
    collectorUserId,
    customerIdFilter,
    companyId,
  });
  appendFrequencyCondition({ conditions, params, frequency });

  if (search) {
    const like = `%${search}%`;
    conditions.push(
      '(cu.full_name LIKE ? OR cu.mobile_number LIKE ? OR l.loan_code LIKE ? OR c.customer_code LIKE ?)'
    );
    params.push(like, like, like, like);
  }

  if (dueDate) {
    conditions.push("l.status IN ('Active', 'Closed')");
    conditions.push('s.due_date = ?');
    params.push(dueDate);
  } else if (
    !status ||
    status === 'all' ||
    status === 'Paid' ||
    status === 'Paid in Advance'
  ) {
    conditions.push("l.status IN ('Active', 'Closed')");
  } else {
    conditions.push("l.status = 'Active'");
  }

  if (assignedCollectorId && assignedCollectorId !== 'all') {
    if (assignedCollectorId === 'unassigned') {
      conditions.push(`${EFFECTIVE_COLLECTOR_EXPR} IS NULL`);
    } else {
      conditions.push(`${EFFECTIVE_COLLECTOR_EXPR} = ?`);
      params.push(Number(assignedCollectorId));
    }
  }

  if (status && status !== 'all') {
    if (status === 'Paid') {
      conditions.push(
        's.remaining_amount <= 0 AND (lp.last_payment_date IS NULL OR lp.last_payment_date >= s.due_date)'
      );
    } else if (status === 'Paid in Advance') {
      conditions.push(
        's.remaining_amount <= 0 AND lp.last_payment_date IS NOT NULL AND lp.last_payment_date < s.due_date'
      );
    } else if (status === 'Partially Paid') {
      conditions.push(
        "s.remaining_amount > 0 AND s.amount_paid > 0 AND s.due_date >= ? AND l.status = 'Active'"
      );
      params.push(today);
    } else if (status === 'Partially Paid Overdue') {
      conditions.push(
        "s.remaining_amount > 0 AND s.amount_paid > 0 AND s.due_date < ? AND l.status = 'Active'"
      );
      params.push(today);
    } else if (status === 'Partial') {
      conditions.push("s.remaining_amount > 0 AND s.amount_paid > 0 AND l.status = 'Active'");
    } else if (status === 'Overdue') {
      conditions.push(
        "s.remaining_amount > 0 AND s.amount_paid = 0 AND s.due_date < ? AND l.status = 'Active'"
      );
      params.push(today);
    } else if (status === 'Due Today') {
      conditions.push(
        "s.remaining_amount > 0 AND s.amount_paid = 0 AND s.due_date = ? AND l.status = 'Active'"
      );
      params.push(today);
    } else if (status === 'Upcoming') {
      conditions.push(
        "s.remaining_amount > 0 AND s.amount_paid = 0 AND s.due_date > ? AND l.status = 'Active'"
      );
      params.push(today);
    }
  }

  const whereSql = `WHERE ${conditions.join(' AND ')}`;
  const offset = (page - 1) * limit;
  const needsLpInWhere = status === 'Paid' || status === 'Paid in Advance';
  const lpScope =
    companyId !== undefined
      ? `WHERE ${buildCompanyWhereClause('company_id', companyId).clause}`
      : '';
  const lpScopeParams =
    companyId !== undefined
      ? buildCompanyWhereClause('company_id', companyId).params
      : [];

  const lpJoinSql = needsLpInWhere
    ? `LEFT JOIN (
      SELECT schedule_id, MAX(payment_date) AS last_payment_date
      FROM collections
      ${lpScope}
      GROUP BY schedule_id
    ) lp ON lp.schedule_id = s.id`
    : '';

  const baseFrom = `
    FROM loan_repayment_schedules s
    INNER JOIN loans l ON s.loan_id = l.id
    INNER JOIN customers c ON l.customer_id = c.id
    INNER JOIN users cu ON c.user_id = cu.id
    LEFT JOIN master_repayment_frequencies mrf ON l.repayment_frequency_id = mrf.id
    LEFT JOIN users col ON ${EFFECTIVE_COLLECTOR_EXPR} = col.id
    ${lpJoinSql}
  `;

  const queryParams = [...(needsLpInWhere ? lpScopeParams : []), ...params];
  const [countRes, rowsRes] = await Promise.all([
    conn.query(`SELECT COUNT(*) AS total ${baseFrom} ${whereSql}`, queryParams),
    conn.query(
      `SELECT
         s.id AS schedule_id,
         s.loan_id,
         s.installment_number,
         s.due_date,
         ${needsLpInWhere ? 'lp.last_payment_date,' : 'NULL AS last_payment_date,'}
         s.principal_due,
         s.interest_due,
         s.total_due,
         s.amount_paid,
         s.remaining_amount,
         s.status AS persisted_status,
         l.loan_code,
         l.status AS loan_status,
         l.outstanding_amount AS loan_outstanding_amount,
         l.total_paid AS loan_total_paid,
         ${LOAN_FREQUENCY_EXPR} AS repayment_frequency_code,
         mrf.name AS repayment_frequency_name,
         c.id AS customer_id,
         c.customer_code,
         cu.full_name AS customer_name,
         cu.mobile_number AS customer_mobile,
         ${EFFECTIVE_COLLECTOR_EXPR} AS effective_collector_id,
         col.full_name AS assigned_collector_name,
         col.role AS assigned_collector_role
       ${baseFrom}
       ${whereSql}
       ORDER BY
         CASE
           WHEN l.status = 'Active' AND s.remaining_amount > 0 AND s.due_date < ? THEN 0
           ELSE 1
         END ASC,
         s.due_date ASC,
         l.id ASC,
         s.installment_number ASC
       LIMIT ? OFFSET ?`,
      [...queryParams, today, limit, offset]
    ),
  ]);

  const countRow = countRes[0]?.[0];
  let rows = rowsRes[0] || [];

  if (!needsLpInWhere && rows.length > 0) {
    const scheduleIds = rows.map((r) => r.schedule_id);
    const [lpRows] = await conn.query(
      `SELECT schedule_id, MAX(payment_date) AS last_payment_date
       FROM collections
       WHERE schedule_id IN (?)
       GROUP BY schedule_id`,
      [scheduleIds]
    );
    const lpMap = new Map(lpRows.map((r) => [r.schedule_id, r.last_payment_date]));
    rows = rows.map((r) => ({
      ...r,
      last_payment_date: lpMap.get(r.schedule_id) || null,
    }));
  }

  const total = Number(countRow?.total || 0);
  return {
    items: rows.map((row) => {
      const dueDateYmd = formatDateOnly(row.due_date);
      const lastPaymentDateYmd = row.last_payment_date
        ? formatDateOnly(row.last_payment_date)
        : null;
      const effectiveStatus = computeEffectiveInstallmentStatus({
        dueDateYmd,
        amountPaid: row.amount_paid,
        remainingAmount: row.remaining_amount,
        persistedStatus: row.persisted_status,
        lastPaymentDateYmd,
        todayYmd: today,
      });
      return {
        scheduleId: row.schedule_id,
        loanId: row.loan_id,
        loanCode: row.loan_code,
        loanStatus: row.loan_status,
        loanOutstandingAmount: Number(row.loan_outstanding_amount || 0),
        repaymentFrequencyCode: row.repayment_frequency_code,
        repaymentFrequencyName: row.repayment_frequency_name || row.repayment_frequency_code,
        customerId: row.customer_id,
        customerCode: row.customer_code,
        customerName: row.customer_name,
        customerMobile: row.customer_mobile,
        installmentNumber: Number(row.installment_number),
        dueDate: dueDateYmd,
        actualPaymentDate: lastPaymentDateYmd,
        installmentAmount: Number(row.total_due),
        principalDue: Number(row.principal_due),
        interestDue: Number(row.interest_due),
        paidAmount: Number(row.amount_paid),
        balanceAmount: Number(row.remaining_amount),
        status: effectiveStatus,
        assignedCollectorId: row.effective_collector_id || null,
        assignedCollectorName: row.assigned_collector_name || 'Unassigned',
        assignedCollectorRole: row.assigned_collector_role || '',
      };
    }),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

async function listOverdueInstallments(
  {
    search = '',
    assignedCollectorId = 'all',
    today,
    page = 1,
    limit = 15,
    collectorUserId = null,
    customerIdFilter = null,
    companyId = undefined,
  },
  conn = pool
) {
  const conditions = [
    "l.status = 'Active'",
    's.due_date < ?',
    's.remaining_amount > 0',
  ];
  const params = [today];

  appendScopeConditions({
    conditions,
    params,
    collectorUserId,
    customerIdFilter,
    companyId,
  });

  if (search) {
    const like = `%${search}%`;
    conditions.push(
      '(cu.full_name LIKE ? OR cu.mobile_number LIKE ? OR l.loan_code LIKE ? OR c.customer_code LIKE ?)'
    );
    params.push(like, like, like, like);
  }

  if (assignedCollectorId && assignedCollectorId !== 'all') {
    if (assignedCollectorId === 'unassigned') {
      conditions.push(`${EFFECTIVE_COLLECTOR_EXPR} IS NULL`);
    } else {
      conditions.push(`${EFFECTIVE_COLLECTOR_EXPR} = ?`);
      params.push(Number(assignedCollectorId));
    }
  }

  const whereSql = `WHERE ${conditions.join(' AND ')}`;
  const offset = (page - 1) * limit;

  const baseFrom = `
    FROM loan_repayment_schedules s
    INNER JOIN loans l ON s.loan_id = l.id
    INNER JOIN customers c ON l.customer_id = c.id
    INNER JOIN users cu ON c.user_id = cu.id
    LEFT JOIN users col ON ${EFFECTIVE_COLLECTOR_EXPR} = col.id
  `;

  const [[countRow]] = await conn.query(
    `SELECT COUNT(*) AS total ${baseFrom} ${whereSql}`,
    params
  );

  const [rows] = await conn.query(
    `SELECT
       s.id AS schedule_id,
       s.loan_id,
       s.installment_number,
       s.due_date,
       DATEDIFF(?, s.due_date) AS days_overdue,
       s.total_due,
       s.amount_paid,
       s.remaining_amount,
       l.loan_code,
       c.id AS customer_id,
       c.customer_code,
       cu.full_name AS customer_name,
       cu.mobile_number AS customer_mobile,
       ${EFFECTIVE_COLLECTOR_EXPR} AS effective_collector_id,
       col.full_name AS assigned_collector_name
     ${baseFrom}
     ${whereSql}
     ORDER BY days_overdue DESC, s.due_date ASC, l.id ASC, s.installment_number ASC
     LIMIT ? OFFSET ?`,
    [today, ...params, limit, offset]
  );

  const total = Number(countRow?.total || 0);
  return {
    items: rows.map((row) => ({
      scheduleId: row.schedule_id,
      loanId: row.loan_id,
      loanCode: row.loan_code,
      customerId: row.customer_id,
      customerCode: row.customer_code,
      customerName: row.customer_name,
      customerMobile: row.customer_mobile,
      installmentNumber: Number(row.installment_number),
      dueDate: formatDateOnly(row.due_date),
      daysOverdue: Math.max(1, Number(row.days_overdue || 0)),
      installmentAmount: Number(row.total_due),
      paidAmount: Number(row.amount_paid),
      outstandingAmount: Number(row.remaining_amount),
      status:
        Number(row.amount_paid) > 0 ? 'Partially Paid Overdue' : 'Overdue',
      assignedCollectorId: row.effective_collector_id || null,
      assignedCollectorName: row.assigned_collector_name || 'Unassigned',
    })),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

function mapReceiptRow(row) {
  return {
    id: row.id,
    receiptNumber: row.receipt_number,
    loanId: row.loan_id,
    loanCode: row.loan_code,
    scheduleId: row.schedule_id,
    customerId: row.customer_id,
    customerCode: row.customer_code,
    customerName: row.customer_name,
    customerMobile: row.customer_mobile,
    installmentNumber: Number(row.installment_number),
    paymentDate: formatDateOnly(row.payment_date),
    principalPaid: Number(row.principal_paid),
    interestPaid: Number(row.interest_paid),
    penaltyPaid: Number(row.penalty_paid),
    paymentAmount: Number(row.amount_paid),
    paymentMethodId: row.payment_method_id,
    paymentMethod: row.payment_method_name,
    remainingInstallmentBalance: Number(row.remaining_installment_balance),
    remainingLoanBalance: Number(row.remaining_loan_balance),
    transactionReference: row.transaction_reference || '',
    recordedById: row.recorded_by || null,
    recordedByName: row.recorded_by_name || 'System',
    recordedByUsername: row.recorded_by_username || '',
    companyName: row.company_name_snapshot || 'Loan Pro Management',
    paymentStatus: 'Confirmed',
    createdAt: row.created_at,
  };
}

async function listPaymentHistory(
  {
    search = '',
    customerId = '',
    loanId = '',
    loanCode = '',
    paymentMethodId = '',
    paymentMethod = '',
    frequency = null,
    dateFrom = '',
    dateTo = '',
    page = 1,
    limit = 15,
    collectorUserId = null,
    customerIdFilter = null,
    companyId = undefined,
  },
  conn = pool
) {
  const conditions = [];
  const params = [];

  appendScopeConditions({
    conditions,
    params,
    collectorUserId,
    customerIdFilter,
    companyId,
  });
  appendFrequencyCondition({ conditions, params, frequency });

  if (search) {
    const like = `%${search}%`;
    conditions.push(
      '(col.receipt_number LIKE ? OR cu.full_name LIKE ? OR cu.mobile_number LIKE ? OR col.loan_code LIKE ?)'
    );
    params.push(like, like, like, like);
  }

  if (customerId) {
    conditions.push('col.customer_id = ?');
    params.push(Number(customerId));
  }

  if (loanId) {
    conditions.push('col.loan_id = ?');
    params.push(Number(loanId));
  }

  if (loanCode) {
    conditions.push('col.loan_code LIKE ?');
    params.push(`%${loanCode}%`);
  }

  if (paymentMethodId) {
    conditions.push('col.payment_method_id = ?');
    params.push(Number(paymentMethodId));
  } else if (paymentMethod) {
    conditions.push('LOWER(col.payment_method_name) = LOWER(?)');
    params.push(paymentMethod);
  }

  if (dateFrom) {
    conditions.push('col.payment_date >= ?');
    params.push(dateFrom);
  }

  if (dateTo) {
    conditions.push('col.payment_date <= ?');
    params.push(dateTo);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const offset = (page - 1) * limit;

  const baseFrom = `
    FROM collections col
    INNER JOIN loans l ON col.loan_id = l.id
    INNER JOIN customers c ON col.customer_id = c.id
    INNER JOIN users cu ON c.user_id = cu.id
    LEFT JOIN master_repayment_frequencies mrf ON l.repayment_frequency_id = mrf.id
    LEFT JOIN users rec ON col.recorded_by = rec.id
  `;

  const [[countRow]] = await conn.query(
    `SELECT COUNT(*) AS total ${baseFrom} ${whereSql}`,
    params
  );

  const [rows] = await conn.query(
    `SELECT
       col.*,
       c.customer_code,
       cu.full_name AS customer_name,
       cu.mobile_number AS customer_mobile,
       rec.full_name AS recorded_by_name,
       rec.username AS recorded_by_username
     ${baseFrom}
     ${whereSql}
     ORDER BY col.payment_date DESC, col.id DESC
     LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );

  const total = Number(countRow?.total || 0);
  return {
    items: rows.map(mapReceiptRow),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
  };
}

async function findReceiptById(collectionId, conn = pool, companyId = undefined) {
  const params = [collectionId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('col.company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `SELECT
       col.*,
       c.customer_code,
       c.user_id AS customer_user_id,
       l.assigned_collector_id AS loan_collector_id,
       cu.full_name AS customer_name,
       cu.mobile_number AS customer_mobile,
       rec.full_name AS recorded_by_name,
       rec.username AS recorded_by_username
     FROM collections col
     INNER JOIN loans l ON col.loan_id = l.id
     INNER JOIN customers c ON col.customer_id = c.id
     INNER JOIN users cu ON c.user_id = cu.id
     LEFT JOIN users rec ON col.recorded_by = rec.id
     WHERE col.id = ?${companyClause}
     LIMIT 1`,
    params
  );
  if (!rows[0]) return null;
  return {
    receipt: mapReceiptRow(rows[0]),
    scope: {
      companyId: rows[0].company_id || null,
      customerUserId: rows[0].customer_user_id,
      loanCollectorId: rows[0].loan_collector_id || null,
    },
  };
}

async function lockScheduleAndLoanForPayment(scheduleId, conn, companyId = undefined) {
  const params = [scheduleId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('l.company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `SELECT
       s.id AS schedule_id,
       s.loan_id,
       s.installment_number,
       s.due_date,
       s.principal_due,
       s.interest_due,
       s.total_due,
       s.amount_paid,
       s.remaining_amount,
       s.status AS schedule_status,
       l.company_id,
       l.loan_code,
       l.customer_id,
       l.status AS loan_status,
       l.assigned_collector_id AS loan_collector_id,
       l.outstanding_amount AS loan_outstanding_amount,
       l.total_paid AS loan_total_paid,
       c.customer_code,
       c.user_id AS customer_user_id,
       cu.full_name AS customer_name,
       cu.mobile_number AS customer_mobile
     FROM loan_repayment_schedules s
     INNER JOIN loans l ON s.loan_id = l.id
     INNER JOIN customers c ON l.customer_id = c.id
     INNER JOIN users cu ON c.user_id = cu.id
     WHERE s.id = ?${companyClause}
     LIMIT 1
     FOR UPDATE`,
    params
  );
  return rows[0] || null;
}

module.exports = {
  getCollectionsSummary,
  getCollectionMetadata,
  listDailyCollections,
  listOverdueInstallments,
  listPaymentHistory,
  findReceiptById,
  lockScheduleAndLoanForPayment,
};
