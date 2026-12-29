const { pool } = require('../config/db');
const { formatDateOnly, getKolkataTodayYmd } = require('../utils/kolkataTime');

function buildFullAddress(row) {
  const parts = [
    row.door_number,
    row.street,
    row.area_village,
    row.city,
    row.district,
    row.state,
    row.pin_code,
  ]
    .map((v) => String(v || '').trim())
    .filter(Boolean);
  return parts.join(', ');
}

function safeParseJson(val, fallback = null) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function mapVisitRow(row) {
  return {
    id: row.id,
    companyId: row.company_id,
    collectorId: row.collector_id,
    collectorName: row.collector_name || '',
    customerId: row.customer_id,
    customerCode: row.customer_code || '',
    customerName: row.customer_name || '',
    customerMobile: row.customer_mobile || '',
    customerAddress: buildFullAddress(row),
    loanId: row.loan_id || null,
    loanCode: row.loan_code || '',
    loanStatus: row.loan_status || '',
    loanOutstandingAmount:
      row.loan_outstanding_amount !== null && row.loan_outstanding_amount !== undefined
        ? Number(row.loan_outstanding_amount)
        : null,
    scheduleId: row.schedule_id || null,
    visitAt: row.visit_at,
    visitDate: formatDateOnly(row.visit_date),
    outcome: row.outcome,
    notes: row.notes || '',
    nextFollowUpDate: formatDateOnly(row.next_follow_up_date),
    followUpCompleted: Boolean(row.follow_up_completed),
    followUpCompletedAt: row.follow_up_completed_at || null,
    locationConsented: Boolean(row.location_consented),
    latitude:
      row.latitude !== null && row.latitude !== undefined ? Number(row.latitude) : null,
    longitude:
      row.longitude !== null && row.longitude !== undefined ? Number(row.longitude) : null,
    locationAccuracyM:
      row.location_accuracy_m !== null && row.location_accuracy_m !== undefined
        ? Number(row.location_accuracy_m)
        : null,
    locationLabel: row.location_label || '',
    createdAt: row.created_at,
  };
}

function mapPromiseRow(row) {
  const promisedAmount = Number(row.promised_amount || 0);
  const amountPaid = Number(row.amount_paid || 0);
  const remainingAmount = Math.max(0, Number((promisedAmount - amountPaid).toFixed(2)));
  return {
    id: row.id,
    companyId: row.company_id,
    customerId: row.customer_id,
    customerCode: row.customer_code || '',
    customerName: row.customer_name || '',
    customerMobile: row.customer_mobile || '',
    loanId: row.loan_id,
    loanCode: row.loan_code || '',
    loanStatus: row.loan_status || '',
    loanAssignedCollectorId: row.loan_assigned_collector_id || null,
    loanOutstandingAmount: Number(row.loan_outstanding_amount || 0),
    scheduleId: row.schedule_id || null,
    collectorId: row.collector_id,
    collectorName: row.collector_name || '',
    visitId: row.visit_id || null,
    promisedAmount,
    promisedDate: formatDateOnly(row.promised_date),
    amountPaid,
    remainingAmount,
    status: row.status,
    notes: row.notes || '',
    fulfilledAt: row.fulfilled_at || null,
    lastCollectionId: row.last_collection_id || null,
    cancelledAt: row.cancelled_at || null,
    cancelReason: row.cancel_reason || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapSettlementRow(row) {
  return {
    id: row.id,
    companyId: row.company_id,
    collectorId: row.collector_id,
    collectorName: row.collector_name || '',
    collectorUsername: row.collector_username || '',
    businessDate: formatDateOnly(row.business_date),
    expectedTotalAmount: Number(row.expected_total_amount || 0),
    expectedCashAmount: Number(row.expected_cash_amount || 0),
    expectedNonCashAmount: Number(row.expected_non_cash_amount || 0),
    expectedCollectionsCount: Number(row.expected_collections_count || 0),
    methodBreakdown: safeParseJson(row.method_breakdown_json, {}),
    actualCashHandedOver: Number(row.actual_cash_handed_over || 0),
    actualNonCashReconciled: Number(row.actual_non_cash_reconciled || 0),
    actualTotalSubmitted: Number(row.actual_total_submitted || 0),
    cashDiscrepancy: Number(row.cash_discrepancy || 0),
    nonCashDiscrepancy: Number(row.non_cash_discrepancy || 0),
    totalDiscrepancy: Number(row.total_discrepancy || 0),
    discrepancyReason: row.discrepancy_reason || '',
    collectorNotes: row.collector_notes || '',
    status: row.status,
    submittedAt: row.submitted_at || null,
    reviewedBy: row.reviewed_by || null,
    reviewedByName: row.reviewer_name || '',
    reviewedAt: row.reviewed_at || null,
    reviewNotes: row.review_notes || '',
    adjustmentCount: Number(row.adjustment_count || 0),
    lastAdjustedBy: row.last_adjusted_by || null,
    lastAdjustedAt: row.last_adjusted_at || null,
    adjustmentReason: row.adjustment_reason || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// ---------- Field Visits ----------

async function listFieldVisits(
  {
    companyId,
    collectorId = null,
    customerId = null,
    loanId = null,
    outcome = 'all',
    dateFrom = '',
    dateTo = '',
    pendingFollowUpOnly = false,
    search = '',
    page = 1,
    limit = 15,
  },
  conn = pool
) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(Math.max(1, Number(limit) || 15), 100);
  const offset = (safePage - 1) * safeLimit;

  const where = ['v.company_id = ?'];
  const params = [companyId];

  if (collectorId) {
    where.push('v.collector_id = ?');
    params.push(collectorId);
  }
  if (customerId) {
    where.push('v.customer_id = ?');
    params.push(customerId);
  }
  if (loanId) {
    where.push('v.loan_id = ?');
    params.push(loanId);
  }
  if (outcome && outcome !== 'all') {
    where.push('v.outcome = ?');
    params.push(outcome);
  }
  if (dateFrom) {
    where.push('v.visit_date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    where.push('v.visit_date <= ?');
    params.push(dateTo);
  }
  if (pendingFollowUpOnly) {
    where.push('v.next_follow_up_date IS NOT NULL AND v.follow_up_completed = 0');
  }
  if (search) {
    const like = `%${search}%`;
    where.push(
      '(cu.full_name LIKE ? OR c.customer_code LIKE ? OR cu.mobile_number LIKE ? OR COALESCE(l.loan_code, "") LIKE ? OR COALESCE(v.notes, "") LIKE ?)'
    );
    params.push(like, like, like, like, like);
  }

  const fromSql = `
    FROM collector_field_visits v
    INNER JOIN customers c ON c.id = v.customer_id
    INNER JOIN users cu ON cu.id = c.user_id
    INNER JOIN users colu ON colu.id = v.collector_id
    LEFT JOIN loans l ON l.id = v.loan_id
    WHERE ${where.join(' AND ')}
  `;

  const [[countRes], [rows]] = await Promise.all([
    conn.query(`SELECT COUNT(*) AS total ${fromSql}`, params),
    conn.query(
      `SELECT
         v.*,
         c.customer_code,
         c.door_number,
         c.street,
         c.area_village,
         c.city,
         c.district,
         c.state,
         c.pin_code,
         cu.full_name AS customer_name,
         cu.mobile_number AS customer_mobile,
         colu.full_name AS collector_name,
         l.loan_code,
         l.status AS loan_status,
         l.outstanding_amount AS loan_outstanding_amount
       ${fromSql}
       ORDER BY v.visit_at DESC, v.id DESC
       LIMIT ? OFFSET ?`,
      [...params, safeLimit, offset]
    ),
  ]);

  const total = Number(countRes[0]?.total || 0);
  return {
    items: rows.map(mapVisitRow),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function createFieldVisit(
  {
    companyId,
    collectorId,
    customerId,
    loanId = null,
    scheduleId = null,
    visitAt,
    visitDate,
    outcome,
    notes = '',
    nextFollowUpDate = null,
    locationConsented = false,
    latitude = null,
    longitude = null,
    locationAccuracyM = null,
    locationLabel = '',
    createdBy,
  },
  conn = pool
) {
  const [res] = await conn.query(
    `INSERT INTO collector_field_visits (
      company_id, collector_id, customer_id, loan_id, schedule_id,
      visit_at, visit_date, outcome, notes, next_follow_up_date,
      location_consented, latitude, longitude, location_accuracy_m,
      location_label, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      companyId,
      collectorId,
      customerId,
      loanId || null,
      scheduleId || null,
      visitAt,
      visitDate,
      outcome,
      notes || null,
      nextFollowUpDate || null,
      locationConsented ? 1 : 0,
      latitude,
      longitude,
      locationAccuracyM,
      locationLabel || null,
      createdBy,
    ]
  );
  return findFieldVisitById(res.insertId, companyId, conn);
}

async function findFieldVisitById(visitId, companyId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT
       v.*,
       c.customer_code,
       c.door_number,
       c.street,
       c.area_village,
       c.city,
       c.district,
       c.state,
       c.pin_code,
       cu.full_name AS customer_name,
       cu.mobile_number AS customer_mobile,
       colu.full_name AS collector_name,
       l.loan_code,
       l.status AS loan_status,
       l.outstanding_amount AS loan_outstanding_amount
     FROM collector_field_visits v
     INNER JOIN customers c ON c.id = v.customer_id
     INNER JOIN users cu ON cu.id = c.user_id
     INNER JOIN users colu ON colu.id = v.collector_id
     LEFT JOIN loans l ON l.id = v.loan_id
     WHERE v.id = ? AND v.company_id = ?
     LIMIT 1`,
    [visitId, companyId]
  );
  return rows[0] ? mapVisitRow(rows[0]) : null;
}

async function markFollowUpCompleted({ visitId, companyId, completed = true }, conn = pool) {
  await conn.query(
    `UPDATE collector_field_visits
     SET follow_up_completed = ?,
         follow_up_completed_at = CASE WHEN ? = 1 THEN NOW() ELSE NULL END
     WHERE id = ? AND company_id = ?`,
    [completed ? 1 : 0, completed ? 1 : 0, visitId, companyId]
  );
  return findFieldVisitById(visitId, companyId, conn);
}

// ---------- Promise-to-Pay (PTP) ----------

async function syncMissedPromisesForCompany(companyId, todayKolkataYmd, conn = pool) {
  const [res] = await conn.query(
    `UPDATE collector_promises_to_pay
     SET status = 'Missed',
         pending_loan_key = NULL
     WHERE company_id = ?
       AND status IN ('Pending', 'Partially Fulfilled')
       AND promised_date < ?
       AND amount_paid < promised_amount`,
    [companyId, todayKolkataYmd]
  );
  return Number(res?.affectedRows || 0);
}

async function listPromises(
  {
    companyId,
    collectorId = null,
    isCollectorScope = false,
    customerId = null,
    loanId = null,
    status = 'all',
    search = '',
    page = 1,
    limit = 15,
  },
  conn = pool
) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(Math.max(1, Number(limit) || 15), 100);
  const offset = (safePage - 1) * safeLimit;

  const where = ['p.company_id = ?'];
  const params = [companyId];

  if (collectorId) {
    if (isCollectorScope) {
      where.push(
        "((p.status IN ('Pending', 'Partially Fulfilled') AND l.assigned_collector_id = ?) OR (p.status NOT IN ('Pending', 'Partially Fulfilled') AND p.collector_id = ?))"
      );
      params.push(collectorId, collectorId);
    } else {
      where.push('p.collector_id = ?');
      params.push(collectorId);
    }
  }
  if (customerId) {
    where.push('p.customer_id = ?');
    params.push(customerId);
  }
  if (loanId) {
    where.push('p.loan_id = ?');
    params.push(loanId);
  }
  if (status === 'Pending') {
    where.push("p.status IN ('Pending', 'Partially Fulfilled')");
  } else if (status && status !== 'all') {
    where.push('p.status = ?');
    params.push(status);
  }
  if (search) {
    const like = `%${search}%`;
    where.push(
      '(cu.full_name LIKE ? OR c.customer_code LIKE ? OR cu.mobile_number LIKE ? OR l.loan_code LIKE ?)'
    );
    params.push(like, like, like, like);
  }

  const fromSql = `
    FROM collector_promises_to_pay p
    INNER JOIN customers c ON c.id = p.customer_id
    INNER JOIN users cu ON cu.id = c.user_id
    INNER JOIN loans l ON l.id = p.loan_id
    INNER JOIN users colu ON colu.id = p.collector_id
    WHERE ${where.join(' AND ')}
  `;

  const countsWhere = ['p.company_id = ?'];
  const countsParams = [companyId];
  if (collectorId) {
    if (isCollectorScope) {
      countsWhere.push(
        "((p.status IN ('Pending', 'Partially Fulfilled') AND l.assigned_collector_id = ?) OR (p.status NOT IN ('Pending', 'Partially Fulfilled') AND p.collector_id = ?))"
      );
      countsParams.push(collectorId, collectorId);
    } else {
      countsWhere.push('p.collector_id = ?');
      countsParams.push(collectorId);
    }
  }

  const [[countRes], [rows], [statusAgg]] = await Promise.all([
    conn.query(`SELECT COUNT(*) AS total ${fromSql}`, params),
    conn.query(
      `SELECT
         p.*,
         c.customer_code,
         cu.full_name AS customer_name,
         cu.mobile_number AS customer_mobile,
         l.loan_code,
         l.status AS loan_status,
         l.assigned_collector_id AS loan_assigned_collector_id,
         l.outstanding_amount AS loan_outstanding_amount,
         colu.full_name AS collector_name
       ${fromSql}
       ORDER BY (p.status IN ('Pending', 'Partially Fulfilled')) DESC, p.promised_date ASC, p.id DESC
       LIMIT ? OFFSET ?`,
      [...params, safeLimit, offset]
    ),
    conn.query(
      `SELECT
         COUNT(*) AS allCount,
         COALESCE(SUM(CASE WHEN p.status IN ('Pending', 'Partially Fulfilled') THEN 1 ELSE 0 END), 0) AS pendingCount,
         COALESCE(SUM(CASE WHEN p.status = 'Partially Fulfilled' THEN 1 ELSE 0 END), 0) AS partialCount,
         COALESCE(SUM(CASE WHEN p.status = 'Fulfilled' THEN 1 ELSE 0 END), 0) AS fulfilledCount,
         COALESCE(SUM(CASE WHEN p.status = 'Missed' THEN 1 ELSE 0 END), 0) AS missedCount,
         COALESCE(SUM(CASE WHEN p.status = 'Cancelled' THEN 1 ELSE 0 END), 0) AS cancelledCount
       FROM collector_promises_to_pay p
       INNER JOIN loans l ON l.id = p.loan_id
       WHERE ${countsWhere.join(' AND ')}`,
      countsParams
    ),
  ]);

  const total = Number(countRes[0]?.total || 0);
  const sc = statusAgg[0] || {};
  return {
    items: rows.map(mapPromiseRow),
    counts: {
      all: Number(sc.allCount || 0),
      Pending: Number(sc.pendingCount || 0),
      'Partially Fulfilled': Number(sc.partialCount || 0),
      Fulfilled: Number(sc.fulfilledCount || 0),
      Missed: Number(sc.missedCount || 0),
      Cancelled: Number(sc.cancelledCount || 0),
    },
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function findPromiseById(promiseId, companyId, conn = pool, { forUpdate = false } = {}) {
  const lock = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT
       p.*,
       c.customer_code,
       cu.full_name AS customer_name,
       cu.mobile_number AS customer_mobile,
       l.loan_code,
       l.status AS loan_status,
       l.assigned_collector_id AS loan_assigned_collector_id,
       l.outstanding_amount AS loan_outstanding_amount,
       colu.full_name AS collector_name
     FROM collector_promises_to_pay p
     INNER JOIN customers c ON c.id = p.customer_id
     INNER JOIN users cu ON cu.id = c.user_id
     INNER JOIN loans l ON l.id = p.loan_id
     INNER JOIN users colu ON colu.id = p.collector_id
     WHERE p.id = ? AND p.company_id = ?
     LIMIT 1${lock}`,
    [promiseId, companyId]
  );
  return rows[0] ? mapPromiseRow(rows[0]) : null;
}

async function createPromise(
  {
    companyId,
    customerId,
    loanId,
    scheduleId = null,
    collectorId,
    visitId = null,
    promisedAmountDecimal,
    promisedDate,
    notes = '',
    createdBy,
  },
  conn = pool
) {
  const [res] = await conn.query(
    `INSERT INTO collector_promises_to_pay (
      company_id, customer_id, loan_id, schedule_id, collector_id, visit_id,
      promised_amount, promised_date, amount_paid, status, pending_loan_key,
      notes, created_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0.00, 'Pending', ?, ?, ?)`,
    [
      companyId,
      customerId,
      loanId,
      scheduleId || null,
      collectorId,
      visitId || null,
      promisedAmountDecimal,
      promisedDate,
      loanId,
      notes || null,
      createdBy,
    ]
  );
  return findPromiseById(res.insertId, companyId, conn);
}

async function cancelPromise({ promiseId, companyId, cancelledBy, cancelReason = '' }, conn = pool) {
  const [res] = await conn.query(
    `UPDATE collector_promises_to_pay
     SET status = 'Cancelled',
         pending_loan_key = NULL,
         cancelled_by = ?,
         cancelled_at = NOW(),
         cancel_reason = ?
     WHERE id = ? AND company_id = ? AND status IN ('Pending', 'Partially Fulfilled')`,
    [cancelledBy, cancelReason || null, promiseId, companyId]
  );
  return res.affectedRows > 0;
}

async function syncActivePromisesCollectorInTx(
  { companyId, loanIds = [], collectorId },
  conn = pool
) {
  const parsedLoanIds = Array.from(
    new Set(
      (Array.isArray(loanIds) ? loanIds : [])
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0)
    )
  );
  const parsedCollectorId = Number(collectorId);
  if (
    !companyId ||
    parsedLoanIds.length === 0 ||
    !Number.isInteger(parsedCollectorId) ||
    parsedCollectorId <= 0
  ) {
    return 0;
  }

  const [res] = await conn.query(
    `UPDATE collector_promises_to_pay
     SET collector_id = ?
     WHERE company_id = ?
       AND loan_id IN (?)
       AND status IN ('Pending', 'Partially Fulfilled')`,
    [parsedCollectorId, companyId, parsedLoanIds]
  );
  return Number(res?.affectedRows || 0);
}

// ---------- Daily Targets & Performance ----------

async function upsertCollectorTarget(
  { companyId, collectorId, effectiveDate, targetAmountDecimal, targetCollectionsCount = null, notes = '', configuredBy },
  conn = pool
) {
  await conn.query(
    `INSERT INTO collector_daily_targets (
      company_id, collector_id, effective_date, target_amount, target_collections_count, notes, configured_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      target_amount = VALUES(target_amount),
      target_collections_count = VALUES(target_collections_count),
      notes = VALUES(notes),
      configured_by = VALUES(configured_by)`,
    [
      companyId,
      collectorId,
      effectiveDate,
      targetAmountDecimal,
      targetCollectionsCount !== null && targetCollectionsCount !== undefined
        ? Number(targetCollectionsCount)
        : null,
      notes || null,
      configuredBy,
    ]
  );

  const [[row]] = await conn.query(
    `SELECT t.*, u.full_name AS collector_name, u.username AS collector_username
     FROM collector_daily_targets t
     INNER JOIN users u ON u.id = t.collector_id
     WHERE t.company_id = ? AND t.collector_id = ? AND t.effective_date = ?
     LIMIT 1`,
    [companyId, collectorId, effectiveDate]
  );
  return row
    ? {
        id: row.id,
        companyId: row.company_id,
        collectorId: row.collector_id,
        collectorName: row.collector_name,
        collectorUsername: row.collector_username,
        effectiveDate: formatDateOnly(row.effective_date),
        targetAmount: Number(row.target_amount || 0),
        targetCollectionsCount:
          row.target_collections_count !== null && row.target_collections_count !== undefined
            ? Number(row.target_collections_count)
            : null,
        notes: row.notes || '',
        updatedAt: row.updated_at,
      }
    : null;
}

async function listCollectorsWithTargets({ companyId, referenceDate }, conn = pool) {
  const [rows] = await conn.query(
    `SELECT
       u.id AS collector_id,
       u.full_name AS collector_name,
       u.username AS collector_username,
       u.mobile_number AS collector_mobile,
       u.status AS collector_status,
       (
         SELECT t.target_amount
         FROM collector_daily_targets t
         WHERE t.company_id = ? AND t.collector_id = u.id AND t.effective_date <= ?
         ORDER BY t.effective_date DESC, t.id DESC
         LIMIT 1
       ) AS effective_target_amount,
       (
         SELECT t.target_collections_count
         FROM collector_daily_targets t
         WHERE t.company_id = ? AND t.collector_id = u.id AND t.effective_date <= ?
         ORDER BY t.effective_date DESC, t.id DESC
         LIMIT 1
       ) AS effective_target_count,
       (
         SELECT t.effective_date
         FROM collector_daily_targets t
         WHERE t.company_id = ? AND t.collector_id = u.id AND t.effective_date <= ?
         ORDER BY t.effective_date DESC, t.id DESC
         LIMIT 1
       ) AS target_effective_date,
       (
         SELECT t.notes
         FROM collector_daily_targets t
         WHERE t.company_id = ? AND t.collector_id = u.id AND t.effective_date <= ?
         ORDER BY t.effective_date DESC, t.id DESC
         LIMIT 1
       ) AS target_notes
     FROM users u
     WHERE u.company_id = ? AND u.role = 'Collector'
     ORDER BY (u.status = 'Active') DESC, u.full_name ASC`,
    [
      companyId,
      referenceDate,
      companyId,
      referenceDate,
      companyId,
      referenceDate,
      companyId,
      referenceDate,
      companyId,
    ]
  );

  return rows.map((r) => ({
    collectorId: r.collector_id,
    collectorName: r.collector_name,
    collectorUsername: r.collector_username,
    collectorMobile: r.collector_mobile || '',
    collectorStatus: r.collector_status,
    targetAmount: r.effective_target_amount !== null ? Number(r.effective_target_amount) : 0,
    targetCollectionsCount:
      r.effective_target_count !== null && r.effective_target_count !== undefined
        ? Number(r.effective_target_count)
        : null,
    effectiveDate: formatDateOnly(r.target_effective_date),
    notes: r.target_notes || '',
  }));
}

async function getDailyPerformanceMetrics({ companyId, collectorId = null, businessDate }, conn = pool) {
  const todayKolkataYmd = getKolkataTodayYmd();
  const isCurrentOrFutureDate = businessDate >= todayKolkataYmd;
  const missedCutoffDate = isCurrentOrFutureDate ? todayKolkataYmd : businessDate;
  const missedDateOp = isCurrentOrFutureDate ? '<' : '<=';

  const targetCollectorWhere = collectorId ? 'AND collector_id = ?' : '';
  const loanCollectorWhere = collectorId ? 'AND l.assigned_collector_id = ?' : '';
  const colCollectorWhere = collectorId ? 'AND col.collector_id_snapshot = ?' : '';
  const custCollectorWhere = collectorId
    ? 'AND (c.assigned_collector_id = ? OR EXISTS (SELECT 1 FROM loans l2 WHERE l2.customer_id = c.id AND l2.assigned_collector_id = ?))'
    : '';
  const custParams = collectorId ? [companyId, collectorId, collectorId] : [companyId];
  const dueParams = collectorId ? [businessDate, companyId, collectorId] : [businessDate, companyId];
  const missedParams = collectorId
    ? [missedCutoffDate, companyId, collectorId]
    : [missedCutoffDate, companyId];
  const colParams = collectorId ? [companyId, businessDate, collectorId] : [companyId, businessDate];
  const followParams = collectorId ? [companyId, collectorId] : [companyId];
  const visitParams = collectorId ? [companyId, businessDate, collectorId] : [companyId, businessDate];

  const [
    [[custRow]],
    [[dueRow]],
    [[missedRow]],
    [[colRow]],
    [[visitRow]],
    [[followRow]],
    collectors,
  ] = await Promise.all([
    conn.query(
      `SELECT COUNT(DISTINCT c.id) AS assignedCustomersCount
       FROM customers c
       WHERE c.company_id = ? ${custCollectorWhere}`,
      custParams
    ),
    conn.query(
      `SELECT
         COALESCE(SUM(s.total_due), 0) AS dueTodayTotal,
         COALESCE(SUM(s.amount_paid), 0) AS dueTodayPaidTotal,
         COALESCE(SUM(CASE WHEN l.status = 'Active' AND s.remaining_amount > 0 THEN s.remaining_amount ELSE 0 END), 0) AS dueTodayRemaining,
         COUNT(CASE WHEN l.status = 'Active' AND s.remaining_amount > 0 THEN 1 ELSE NULL END) AS pendingInstallmentsCount,
         COUNT(DISTINCT s.id) AS dueInstallmentsCount
       FROM loan_repayment_schedules s
       INNER JOIN loans l ON l.id = s.loan_id
       WHERE s.due_date = ?
         AND l.company_id = ?
         AND l.status IN ('Active', 'Closed')
         ${loanCollectorWhere}`,
      dueParams
    ),
    conn.query(
      `SELECT COUNT(*) AS missedInstallmentsCount
       FROM loan_repayment_schedules s
       INNER JOIN loans l ON l.id = s.loan_id
       WHERE s.due_date ${missedDateOp} ?
         AND l.company_id = ?
         AND l.status = 'Active'
         AND s.remaining_amount > 0
         ${loanCollectorWhere}`,
      missedParams
    ),
    conn.query(
      `SELECT
         COALESCE(SUM(col.total_paid), 0) AS actualCollection,
         COALESCE(SUM(CASE WHEN s.due_date <= col.payment_date THEN col.total_paid ELSE 0 END), 0) AS dueAndOverdueCollected,
         COALESCE(SUM(CASE WHEN s.due_date = col.payment_date THEN col.total_paid ELSE 0 END), 0) AS dueTodayCollectedOnTime,
         COALESCE(SUM(CASE WHEN s.due_date > col.payment_date THEN col.total_paid ELSE 0 END), 0) AS advanceCollected,
         COUNT(DISTINCT col.id) AS successfulCollectionsCount
       FROM collections col
       INNER JOIN loan_repayment_schedules s ON s.id = col.schedule_id
       WHERE col.company_id = ?
         AND col.payment_date = ?
         ${colCollectorWhere}`,
      colParams
    ),
    conn.query(
      `SELECT COUNT(*) AS visitsCount
       FROM collector_field_visits
       WHERE company_id = ? AND visit_date = ? ${targetCollectorWhere}`,
      visitParams
    ),
    conn.query(
      `SELECT
         (SELECT COUNT(*) FROM collector_field_visits
          WHERE company_id = ? ${targetCollectorWhere}
            AND next_follow_up_date IS NOT NULL
            AND follow_up_completed = 0) AS pendingVisitFollowUps,
         (SELECT COUNT(*) FROM collector_promises_to_pay
          WHERE company_id = ? ${targetCollectorWhere}
            AND status IN ('Pending', 'Partially Fulfilled')) AS pendingPromisesCount`,
      [...followParams, ...followParams]
    ),
    listCollectorsWithTargets({ companyId, referenceDate: businessDate }, conn),
  ]);

  let targetAmount = 0;
  let targetCollectionsCount = null;
  if (collectorId) {
    const matched = collectors.find((c) => Number(c.collectorId) === Number(collectorId));
    targetAmount = Number(matched?.targetAmount || 0);
    targetCollectionsCount = matched?.targetCollectionsCount ?? null;
  } else {
    targetAmount = Number(
      collectors
        .filter((c) => c.collectorStatus === 'Active')
        .reduce((sum, c) => sum + Number(c.targetAmount || 0), 0)
        .toFixed(2)
    );
  }

  const todaysDueAmount = Number(dueRow?.dueTodayTotal || 0);
  const actualCollection = Number(colRow?.actualCollection || 0);
  const dueAndOverdueCollected = Number(colRow?.dueAndOverdueCollected || 0);
  const dueTodayCollectedOnTime = Number(colRow?.dueTodayCollectedOnTime || 0);
  const advanceCollected = Number(colRow?.advanceCollected || 0);
  const remainingTarget = Math.max(0, Number((targetAmount - actualCollection).toFixed(2)));
  const achievementPercentage =
    targetAmount > 0 ? Number(((actualCollection / targetAmount) * 100).toFixed(1)) : null;
  const dueFulfillmentPercentage =
    todaysDueAmount > 0
      ? Number(((dueTodayCollectedOnTime / todaysDueAmount) * 100).toFixed(1))
      : 0;

  return {
    businessDate,
    collectorId: collectorId || null,
    assignedCustomersCount: Number(custRow?.assignedCustomersCount || 0),
    todaysDueAmount,
    todaysDueRemaining: Number(dueRow?.dueTodayRemaining || 0),
    todaysTargetAmount: targetAmount,
    targetCollectionsCount,
    actualCollection,
    dueAndOverdueCollected,
    dueTodayCollectedOnTime,
    advanceCollected,
    remainingTarget,
    achievementPercentage,
    dueFulfillmentPercentage,
    successfulCollectionsCount: Number(colRow?.successfulCollectionsCount || 0),
    missedCollectionsCount: Number(missedRow?.missedInstallmentsCount || 0),
    pendingDueTodayCount: isCurrentOrFutureDate
      ? Number(dueRow?.pendingInstallmentsCount || 0)
      : 0,
    dueInstallmentsCount: Number(dueRow?.dueInstallmentsCount || 0),
    visitsCountToday: Number(visitRow?.visitsCount || 0),
    pendingVisitFollowUpsCount: Number(followRow?.pendingVisitFollowUps || 0),
    pendingPromisesCount: Number(followRow?.pendingPromisesCount || 0),
    pendingFollowUpsCount:
      Number(followRow?.pendingVisitFollowUps || 0) +
      Number(followRow?.pendingPromisesCount || 0),
    calculationNotes:
      'Actual collection sums confirmed payment records only. Due Fulfillment % excludes advance payments on future-dated installments.',
  };
}

async function getPerformanceReportData(
  { companyId, collectorId = null, dateFrom, dateTo },
  conn = pool
) {
  const collectors = await listCollectorsWithTargets({ companyId, referenceDate: dateTo }, conn);
  const filteredCollectors = collectorId
    ? collectors.filter((c) => Number(c.collectorId) === Number(collectorId))
    : collectors;

  const colWhere = ['col.company_id = ?', 'col.payment_date BETWEEN ? AND ?'];
  const colParams = [companyId, dateFrom, dateTo];
  if (collectorId) {
    colWhere.push('col.collector_id_snapshot = ?');
    colParams.push(collectorId);
  }

  const visitWhere = ['company_id = ?', 'visit_date BETWEEN ? AND ?'];
  const visitParams = [companyId, dateFrom, dateTo];
  if (collectorId) {
    visitWhere.push('collector_id = ?');
    visitParams.push(collectorId);
  }

  const dueWhere = [
    'l.company_id = ?',
    "l.status IN ('Active', 'Closed')",
    's.due_date BETWEEN ? AND ?',
    'l.assigned_collector_id IS NOT NULL',
  ];
  const todayKolkataYmd = getKolkataTodayYmd();
  const dueParams = [todayKolkataYmd, todayKolkataYmd, companyId, dateFrom, dateTo];
  if (collectorId) {
    dueWhere.push('l.assigned_collector_id = ?');
    dueParams.push(collectorId);
  }

  const [[colByCollectorDate], [dueByCollectorDate], [visitsByCollectorDate], [allTargets]] =
    await Promise.all([
      conn.query(
        `SELECT
           col.collector_id_snapshot AS collector_id,
           col.payment_date AS biz_date,
           COALESCE(SUM(col.total_paid), 0) AS actual_collection,
           COALESCE(SUM(CASE WHEN s.due_date <= col.payment_date THEN col.total_paid ELSE 0 END), 0) AS due_collected,
           COALESCE(SUM(CASE WHEN s.due_date > col.payment_date THEN col.total_paid ELSE 0 END), 0) AS advance_collected,
           COUNT(DISTINCT col.id) AS successful_count
         FROM collections col
         INNER JOIN loan_repayment_schedules s ON s.id = col.schedule_id
         WHERE ${colWhere.join(' AND ')}
           AND col.collector_id_snapshot IS NOT NULL
         GROUP BY col.collector_id_snapshot, col.payment_date`,
        colParams
      ),
      conn.query(
        `SELECT
           l.assigned_collector_id AS collector_id,
           s.due_date AS biz_date,
           COALESCE(SUM(s.total_due), 0) AS due_amount,
           COUNT(CASE WHEN s.due_date < ? AND l.status = 'Active' AND s.remaining_amount > 0 THEN 1 ELSE NULL END) AS missed_count,
           COUNT(CASE WHEN s.due_date >= ? AND l.status = 'Active' AND s.remaining_amount > 0 THEN 1 ELSE NULL END) AS pending_count
         FROM loan_repayment_schedules s
         INNER JOIN loans l ON l.id = s.loan_id
         WHERE ${dueWhere.join(' AND ')}
         GROUP BY l.assigned_collector_id, s.due_date`,
        dueParams
      ),
      conn.query(
        `SELECT
           collector_id,
           visit_date AS biz_date,
           COUNT(*) AS visits_count
         FROM collector_field_visits
         WHERE ${visitWhere.join(' AND ')}
         GROUP BY collector_id, visit_date`,
        visitParams
      ),
      conn.query(
        `SELECT collector_id, effective_date, target_amount
         FROM collector_daily_targets
         WHERE company_id = ? AND effective_date <= ?
         ORDER BY collector_id ASC, effective_date DESC, id DESC`,
        [companyId, dateTo]
      ),
    ]);

  const targetsByCollector = new Map();
  for (const row of allTargets) {
    const cid = Number(row.collector_id);
    if (!targetsByCollector.has(cid)) targetsByCollector.set(cid, []);
    targetsByCollector.get(cid).push({
      effectiveDate: formatDateOnly(row.effective_date),
      targetAmount: Number(row.target_amount || 0),
    });
  }

  function resolveTargetOnDate(cid, ymd) {
    const list = targetsByCollector.get(Number(cid)) || [];
    for (const entry of list) {
      if (entry.effectiveDate <= ymd) return entry.targetAmount;
    }
    return 0;
  }

  const rowMap = new Map();
  const ensureKey = (cid, ymd) => {
    const key = `${cid}:${ymd}`;
    if (!rowMap.has(key)) {
      const colInfo = filteredCollectors.find((c) => Number(c.collectorId) === Number(cid));
      rowMap.set(key, {
        collectorId: Number(cid),
        collectorName: colInfo?.collectorName || `Collector #${cid}`,
        businessDate: ymd,
        targetAmount: resolveTargetOnDate(cid, ymd),
        dueAmount: 0,
        actualCollection: 0,
        dueCollected: 0,
        advanceCollected: 0,
        successfulCount: 0,
        missedCount: 0,
        pendingCount: 0,
        visitsCount: 0,
      });
    }
    return rowMap.get(key);
  };

  for (const r of colByCollectorDate) {
    const entry = ensureKey(r.collector_id, formatDateOnly(r.biz_date));
    entry.actualCollection = Number(r.actual_collection || 0);
    entry.dueCollected = Number(r.due_collected || 0);
    entry.advanceCollected = Number(r.advance_collected || 0);
    entry.successfulCount = Number(r.successful_count || 0);
  }
  for (const r of dueByCollectorDate) {
    const entry = ensureKey(r.collector_id, formatDateOnly(r.biz_date));
    entry.dueAmount = Number(r.due_amount || 0);
    entry.missedCount = Number(r.missed_count || 0);
    entry.pendingCount = Number(r.pending_count || 0);
  }
  for (const r of visitsByCollectorDate) {
    const entry = ensureKey(r.collector_id, formatDateOnly(r.biz_date));
    entry.visitsCount = Number(r.visits_count || 0);
  }

  // Ensure every calendar day where a collector has an active target > 0 is included
  const [fy, fm, fd] = dateFrom.split('-').map(Number);
  const [ty, tm, td] = dateTo.split('-').map(Number);
  const startUtc = new Date(Date.UTC(fy, fm - 1, fd));
  const endUtc = new Date(Date.UTC(ty, tm - 1, td));
  let daySteps = 0;
  for (let dt = new Date(startUtc); dt <= endUtc && daySteps < 366; dt.setUTCDate(dt.getUTCDate() + 1), daySteps += 1) {
    const ymd = formatDateOnly(dt);
    for (const c of filteredCollectors) {
      if (resolveTargetOnDate(c.collectorId, ymd) > 0) {
        ensureKey(c.collectorId, ymd);
      }
    }
  }

  const dailyRows = Array.from(rowMap.values())
    .map((entry) => ({
      ...entry,
      remainingTarget: Math.max(0, Number((entry.targetAmount - entry.actualCollection).toFixed(2))),
      achievementPercentage:
        entry.targetAmount > 0
          ? Number(((entry.actualCollection / entry.targetAmount) * 100).toFixed(1))
          : null,
    }))
    .sort((a, b) => {
      const dateCmp = String(b.businessDate).localeCompare(String(a.businessDate));
      if (dateCmp !== 0) return dateCmp;
      return String(a.collectorName).localeCompare(String(b.collectorName));
    });

  // Aggregate collector-wise summary over the date range
  const collectorAgg = new Map();
  for (const c of filteredCollectors) {
    collectorAgg.set(Number(c.collectorId), {
      collectorId: Number(c.collectorId),
      collectorName: c.collectorName,
      collectorStatus: c.collectorStatus,
      currentDailyTarget: c.targetAmount,
      totalTargetAcrossActiveDays: 0,
      dueAmount: 0,
      actualCollection: 0,
      dueCollected: 0,
      advanceCollected: 0,
      successfulCount: 0,
      missedCount: 0,
      visitsCount: 0,
    });
  }
  for (const d of dailyRows) {
    if (!collectorAgg.has(d.collectorId)) {
      collectorAgg.set(d.collectorId, {
        collectorId: d.collectorId,
        collectorName: d.collectorName,
        collectorStatus: 'Active',
        currentDailyTarget: resolveTargetOnDate(d.collectorId, dateTo),
        totalTargetAcrossActiveDays: 0,
        dueAmount: 0,
        actualCollection: 0,
        dueCollected: 0,
        advanceCollected: 0,
        successfulCount: 0,
        missedCount: 0,
        visitsCount: 0,
      });
    }
    const agg = collectorAgg.get(d.collectorId);
    agg.totalTargetAcrossActiveDays = Number(
      (agg.totalTargetAcrossActiveDays + d.targetAmount).toFixed(2)
    );
    agg.dueAmount = Number((agg.dueAmount + d.dueAmount).toFixed(2));
    agg.actualCollection = Number((agg.actualCollection + d.actualCollection).toFixed(2));
    agg.dueCollected = Number((agg.dueCollected + d.dueCollected).toFixed(2));
    agg.advanceCollected = Number((agg.advanceCollected + d.advanceCollected).toFixed(2));
    agg.successfulCount += d.successfulCount;
    agg.missedCount += d.missedCount;
    agg.visitsCount += d.visitsCount;
  }

  const collectorRows = Array.from(collectorAgg.values()).map((c) => ({
    ...c,
    achievementPercentage:
      c.totalTargetAcrossActiveDays > 0
        ? Number(((c.actualCollection / c.totalTargetAcrossActiveDays) * 100).toFixed(1))
        : null,
  }));

  return {
    dateFrom,
    dateTo,
    dailyRows,
    collectorRows,
  };
}

// ---------- Daily Settlement & Reconciliation ----------

function classifyPaymentMethodCategory(code, name) {
  const c = String(code || '').trim().toUpperCase();
  const n = String(name || '').trim().toUpperCase();
  if (c === 'CASH' || n.includes('CASH')) return 'Cash';
  if (c === 'UPI' || n.includes('UPI')) return 'UPI';
  if (
    ['BANK', 'BANK_TRANSFER', 'NEFT', 'RTGS', 'IMPS', 'CHEQUE', 'CARD'].includes(c) ||
    n.includes('BANK') ||
    n.includes('TRANSFER') ||
    n.includes('NEFT') ||
    n.includes('RTGS') ||
    n.includes('IMPS') ||
    n.includes('CHEQUE') ||
    n.includes('CARD')
  ) {
    return 'Bank';
  }
  return 'Other';
}

async function computeExpectedCollectionsForSettlement(
  { companyId, collectorId, businessDate },
  conn = pool
) {
  const [rows] = await conn.query(
    `SELECT
       col.id,
       col.receipt_number,
       col.loan_id,
       col.loan_code,
       col.customer_id,
       cu.full_name AS customer_name,
       col.installment_number,
       col.payment_method_id,
       col.payment_method_name,
       mpm.code AS payment_method_code,
       col.total_paid,
       col.transaction_reference,
       col.created_at
     FROM collections col
     INNER JOIN customers c ON c.id = col.customer_id
     INNER JOIN users cu ON cu.id = c.user_id
     LEFT JOIN master_payment_methods mpm ON mpm.id = col.payment_method_id
     WHERE col.company_id = ?
       AND col.collector_id_snapshot = ?
       AND col.payment_date = ?
     ORDER BY col.created_at ASC, col.id ASC`,
    [companyId, collectorId, businessDate]
  );

  const byCategory = { Cash: 0, UPI: 0, Bank: 0, Other: 0 };
  const byMethodMap = new Map();
  let expectedTotalAmount = 0;

  const transactions = rows.map((row) => {
    const amount = Number(row.total_paid || 0);
    const category = classifyPaymentMethodCategory(
      row.payment_method_code,
      row.payment_method_name
    );
    byCategory[category] = Number((byCategory[category] + amount).toFixed(2));
    expectedTotalAmount = Number((expectedTotalAmount + amount).toFixed(2));

    const methodKey = `${category}:${row.payment_method_name}`;
    if (!byMethodMap.has(methodKey)) {
      byMethodMap.set(methodKey, {
        paymentMethodId: row.payment_method_id,
        paymentMethodName: row.payment_method_name,
        category,
        collectionsCount: 0,
        amount: 0,
      });
    }
    const mEntry = byMethodMap.get(methodKey);
    mEntry.collectionsCount += 1;
    mEntry.amount = Number((mEntry.amount + amount).toFixed(2));

    return {
      id: row.id,
      receiptNumber: row.receipt_number,
      loanId: row.loan_id,
      loanCode: row.loan_code,
      customerId: row.customer_id,
      customerName: row.customer_name,
      installmentNumber: Number(row.installment_number),
      paymentMethodName: row.payment_method_name,
      category,
      amount,
      transactionReference: row.transaction_reference || '',
      createdAt: row.created_at,
    };
  });

  const expectedCashAmount = Number(byCategory.Cash.toFixed(2));
  const expectedNonCashAmount = Number(
    (byCategory.UPI + byCategory.Bank + byCategory.Other).toFixed(2)
  );

  return {
    businessDate,
    collectorId,
    expectedTotalAmount,
    expectedCashAmount,
    expectedNonCashAmount,
    expectedCollectionsCount: transactions.length,
    byCategory,
    byMethod: Array.from(byMethodMap.values()),
    transactions,
  };
}

async function findSettlementByCollectorDate(
  { companyId, collectorId, businessDate },
  conn = pool,
  { forUpdate = false } = {}
) {
  const lock = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT
       s.*,
       u.full_name AS collector_name,
       u.username AS collector_username,
       ru.full_name AS reviewer_name
     FROM collector_daily_settlements s
     INNER JOIN users u ON u.id = s.collector_id
     LEFT JOIN users ru ON ru.id = s.reviewed_by
     WHERE s.company_id = ? AND s.collector_id = ? AND s.business_date = ?
     LIMIT 1${lock}`,
    [companyId, collectorId, businessDate]
  );
  return rows[0] ? mapSettlementRow(rows[0]) : null;
}

async function findSettlementById(
  settlementId,
  companyId,
  conn = pool,
  { forUpdate = false } = {}
) {
  const lock = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT
       s.*,
       u.full_name AS collector_name,
       u.username AS collector_username,
       ru.full_name AS reviewer_name
     FROM collector_daily_settlements s
     INNER JOIN users u ON u.id = s.collector_id
     LEFT JOIN users ru ON ru.id = s.reviewed_by
     WHERE s.id = ? AND s.company_id = ?
     LIMIT 1${lock}`,
    [settlementId, companyId]
  );
  return rows[0] ? mapSettlementRow(rows[0]) : null;
}

async function listSettlements(
  {
    companyId,
    collectorId = null,
    status = 'all',
    dateFrom = '',
    dateTo = '',
    page = 1,
    limit = 15,
  },
  conn = pool
) {
  const safePage = Math.max(1, Number(page) || 1);
  const safeLimit = Math.min(Math.max(1, Number(limit) || 15), 100);
  const offset = (safePage - 1) * safeLimit;

  const where = ['s.company_id = ?'];
  const params = [companyId];

  if (collectorId) {
    where.push('s.collector_id = ?');
    params.push(collectorId);
  }
  if (status && status !== 'all') {
    where.push('s.status = ?');
    params.push(status);
  }
  if (dateFrom) {
    where.push('s.business_date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    where.push('s.business_date <= ?');
    params.push(dateTo);
  }

  const fromSql = `
    FROM collector_daily_settlements s
    INNER JOIN users u ON u.id = s.collector_id
    LEFT JOIN users ru ON ru.id = s.reviewed_by
    WHERE ${where.join(' AND ')}
  `;

  const [[countRes], [rows]] = await Promise.all([
    conn.query(`SELECT COUNT(*) AS total ${fromSql}`, params),
    conn.query(
      `SELECT
         s.*,
         u.full_name AS collector_name,
         u.username AS collector_username,
         ru.full_name AS reviewer_name
       ${fromSql}
       ORDER BY s.business_date DESC, s.id DESC
       LIMIT ? OFFSET ?`,
      [...params, safeLimit, offset]
    ),
  ]);

  const total = Number(countRes[0]?.total || 0);
  return {
    items: rows.map(mapSettlementRow),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.max(1, Math.ceil(total / safeLimit)),
    },
  };
}

async function insertSettlementAuditLog(
  {
    settlementId,
    companyId,
    action,
    actorUserId,
    actorRole,
    previousStatus = null,
    nextStatus = null,
    summary,
    details = null,
  },
  conn = pool
) {
  await conn.query(
    `INSERT INTO collector_settlement_audit_logs (
      settlement_id, company_id, action, actor_user_id, actor_role,
      previous_status, next_status, summary, details_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      settlementId,
      companyId,
      action,
      actorUserId || null,
      actorRole,
      previousStatus,
      nextStatus,
      String(summary || '').slice(0, 255),
      details ? JSON.stringify(details) : null,
    ]
  );
}

async function listSettlementAuditLogs(settlementId, companyId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT l.*, u.full_name AS actor_name
     FROM collector_settlement_audit_logs l
     LEFT JOIN users u ON u.id = l.actor_user_id
     WHERE l.settlement_id = ? AND l.company_id = ?
     ORDER BY l.created_at DESC, l.id DESC`,
    [settlementId, companyId]
  );
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    actorRole: r.actor_role,
    actorName: r.actor_name || r.actor_role,
    previousStatus: r.previous_status || null,
    nextStatus: r.next_status || null,
    summary: r.summary,
    details: safeParseJson(r.details_json, null),
    createdAt: r.created_at,
  }));
}

module.exports = {
  listFieldVisits,
  createFieldVisit,
  findFieldVisitById,
  markFollowUpCompleted,
  syncMissedPromisesForCompany,
  listPromises,
  findPromiseById,
  createPromise,
  cancelPromise,
  syncActivePromisesCollectorInTx,
  upsertCollectorTarget,
  listCollectorsWithTargets,
  getDailyPerformanceMetrics,
  getPerformanceReportData,
  computeExpectedCollectionsForSettlement,
  findSettlementByCollectorDate,
  findSettlementById,
  listSettlements,
  insertSettlementAuditLog,
  listSettlementAuditLogs,
};
