const { pool } = require('../config/db');
const collectorFieldOpsModel = require('../models/collectorFieldOpsModel');
const customerModel = require('../models/customerModel');
const loanModel = require('../models/loanModel');
const { getKolkataTodayYmd, formatDateOnly } = require('../utils/kolkataTime');
const {
  formatPaise,
  parseDecimalToScaledBigInt,
  parseYmdDate,
} = require('../utils/loanCalculator');
const { AppError } = require('../utils/validation');
const { assertSameCompany, normalizeCompanyId } = require('../utils/tenantScope');

const ALLOWED_VISIT_OUTCOMES = new Set([
  'Payment Collected',
  'Customer Unavailable',
  'Customer Not Responding',
  'Payment Promised',
  'Follow-up Required',
  'Other',
]);

const ALLOWED_PROMISE_FILTERS = new Set([
  'all',
  'Pending',
  'Partially Fulfilled',
  'Fulfilled',
  'Missed',
  'Cancelled',
]);

const ALLOWED_SETTLEMENT_STATUSES = new Set([
  'all',
  'Draft',
  'Submitted',
  'Under Review',
  'Approved',
  'Rejected',
  'Reconciliation Required',
]);

function parsePositiveId(raw, label = 'ID') {
  const num = Number(raw);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}.`, 400);
  }
  return num;
}

function assertStaffContext(auth) {
  if (!auth || !auth.userId) {
    throw new AppError('Authentication required.', 401);
  }
  if (!auth.role || auth.role === 'Customer' || auth.role === 'Super Admin') {
    throw new AppError(
      'Access denied. Field operations are restricted to authorized staff.',
      403
    );
  }
  const companyId = normalizeCompanyId(auth.companyId);
  if (!companyId) {
    throw new AppError('Company workspace context is required.', 403);
  }
  return {
    companyId,
    userId: Number(auth.userId),
    role: auth.role,
  };
}

async function validateOptionalScheduleId(
  { scheduleId, loanId, companyId },
  conn = pool
) {
  if (scheduleId === undefined || scheduleId === null || scheduleId === '') {
    return null;
  }
  const parsedScheduleId = parsePositiveId(scheduleId, 'Schedule ID');
  if (!loanId) {
    throw new AppError(
      'Loan ID is required when linking an installment schedule.',
      400
    );
  }
  const [[schedRow]] = await conn.query(
    `SELECT s.id
     FROM loan_repayment_schedules s
     INNER JOIN loans l ON l.id = s.loan_id
     WHERE s.id = ? AND s.loan_id = ? AND l.company_id = ?
     LIMIT 1`,
    [parsedScheduleId, loanId, companyId]
  );
  if (!schedRow) {
    throw new AppError(
      'Selected installment schedule does not belong to this loan.',
      400
    );
  }
  return parsedScheduleId;
}

function validateYmd(raw, label = 'Date') {
  const str = String(raw || '').trim();
  const parsed = parseYmdDate(str);
  if (!parsed) {
    throw new AppError(`${label} must be in YYYY-MM-DD format.`, 400);
  }
  return str;
}

function formatMysqlDateTimeKolkata(dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (Number.isNaN(d.getTime())) {
    throw new AppError('Invalid visit date/time.', 400);
  }
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const map = Object.create(null);
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  const dateYmd = `${map.year}-${map.month}-${map.day}`;
  return {
    visitDate: dateYmd,
    visitAtSql: `${dateYmd} ${hour}:${map.minute}:${map.second}`,
  };
}

async function assertAuthorizedCustomerAndLoan(
  { companyId, auth, customerId, loanId = null, requireLoan = false },
  conn = pool
) {
  const customer = await customerModel.findCustomerById(customerId, conn, {
    companyId,
  });
  if (!customer) {
    throw new AppError('Customer not found.', 404);
  }
  assertSameCompany(customer.companyId, companyId, 'Customer not found.');

  if (auth.role === 'Collector') {
    const hasAccess = await customerModel.collectorHasCustomerAccess(
      {
        customerId,
        collectorUserId: auth.userId,
        companyId,
      },
      conn
    );
    if (!hasAccess) {
      throw new AppError(
        'Access denied. You can only manage records for customers assigned to you.',
        403
      );
    }
  }

  let loan = null;
  if (loanId || requireLoan) {
    const parsedLoanId = parsePositiveId(loanId, 'Loan ID');
    const detail = await loanModel.findLoanById(parsedLoanId, { companyId }, conn);
    loan = detail?.loan || null;
    if (!loan) {
      throw new AppError('Loan record not found.', 404);
    }
    assertSameCompany(loan.companyId, companyId, 'Loan record not found.');
    if (Number(loan.customerId) !== Number(customerId)) {
      throw new AppError('Selected loan does not belong to this customer.', 400);
    }
    if (
      auth.role === 'Collector' &&
      Number(loan.assignedCollectorId) !== Number(auth.userId)
    ) {
      throw new AppError(
        'Access denied. This loan is not assigned to you.',
        403
      );
    }
  }

  return { customer, loan };
}

// ---------- Field Visit Management ----------

async function listVisits({ query = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const outcome = String(query.outcome || 'all').trim();
  if (outcome !== 'all' && !ALLOWED_VISIT_OUTCOMES.has(outcome)) {
    throw new AppError('Invalid visit outcome filter.', 400);
  }

  const collectorIdFilter =
    role === 'Collector'
      ? userId
      : query.collectorId && query.collectorId !== 'all'
        ? parsePositiveId(query.collectorId, 'Collector ID')
        : null;

  const customerIdFilter = query.customerId
    ? parsePositiveId(query.customerId, 'Customer ID')
    : null;
  const loanIdFilter = query.loanId
    ? parsePositiveId(query.loanId, 'Loan ID')
    : null;

  if (role === 'Collector' && customerIdFilter) {
    await assertAuthorizedCustomerAndLoan({
      companyId,
      auth,
      customerId: customerIdFilter,
    });
  }

  const dateFrom = query.dateFrom ? validateYmd(query.dateFrom, 'From Date') : '';
  const dateTo = query.dateTo ? validateYmd(query.dateTo, 'To Date') : '';

  return collectorFieldOpsModel.listFieldVisits({
    companyId,
    collectorId: collectorIdFilter,
    customerId: customerIdFilter,
    loanId: loanIdFilter,
    outcome,
    dateFrom,
    dateTo,
    pendingFollowUpOnly: query.pendingFollowUpOnly === 'true' || query.pendingFollowUpOnly === true,
    search: String(query.search || '').trim(),
    page: Math.max(1, Number(query.page) || 1),
    limit: Math.min(Math.max(1, Number(query.limit) || 15), 100),
  });
}

async function createVisit({ payload = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);

  const customerId = parsePositiveId(payload.customerId, 'Customer ID');
  const loanId = payload.loanId ? parsePositiveId(payload.loanId, 'Loan ID') : null;
  const outcome = String(payload.outcome || '').trim();
  if (!ALLOWED_VISIT_OUTCOMES.has(outcome)) {
    throw new AppError('Select a valid field visit outcome.', 400);
  }

  const notes = String(payload.notes || '').trim();
  if (notes.length > 1000) {
    throw new AppError('Visit notes cannot exceed 1000 characters.', 400);
  }

  const { visitDate, visitAtSql } = formatMysqlDateTimeKolkata(payload.visitAt);

  let nextFollowUpDate = null;
  if (payload.nextFollowUpDate) {
    nextFollowUpDate = validateYmd(payload.nextFollowUpDate, 'Next Follow-up Date');
    if (nextFollowUpDate < visitDate) {
      throw new AppError(
        'Next follow-up date cannot be earlier than the visit date.',
        400
      );
    }
  }

  // Optional location capture requires explicit user consent
  const locationConsented = payload.locationConsented === true;
  let latitude = null;
  let longitude = null;
  let locationAccuracyM = null;
  let locationLabel = '';

  const hasCoords =
    payload.latitude !== undefined &&
    payload.latitude !== null &&
    payload.latitude !== '' ||
    (payload.longitude !== undefined &&
      payload.longitude !== null &&
      payload.longitude !== '');

  if (hasCoords) {
    if (!locationConsented) {
      throw new AppError(
        'Location coordinates cannot be stored without explicit user permission and consent.',
        400
      );
    }
    latitude = Number(payload.latitude);
    longitude = Number(payload.longitude);
    if (
      !Number.isFinite(latitude) ||
      latitude < -90 ||
      latitude > 90 ||
      !Number.isFinite(longitude) ||
      longitude < -180 ||
      longitude > 180
    ) {
      throw new AppError('Invalid GPS coordinates.', 400);
    }
    if (payload.locationAccuracyM !== undefined && payload.locationAccuracyM !== null && payload.locationAccuracyM !== '') {
      const acc = Number(payload.locationAccuracyM);
      if (!Number.isFinite(acc) || acc < 0 || acc > 50000) {
        throw new AppError('Invalid location accuracy value.', 400);
      }
      locationAccuracyM = Number(acc.toFixed(2));
    }
    locationLabel = String(payload.locationLabel || '').trim().slice(0, 200);
  }

  // Determine owning collectorId for the visit
  let visitCollectorId = userId;
  if (role !== 'Collector' && payload.collectorId) {
    const requestedColId = parsePositiveId(payload.collectorId, 'Collector ID');
    const [[colUser]] = await pool.query(
      "SELECT id FROM users WHERE id = ? AND company_id = ? AND role = 'Collector' LIMIT 1",
      [requestedColId, companyId]
    );
    if (!colUser) {
      throw new AppError('Target collector not found in this company.', 404);
    }
    visitCollectorId = requestedColId;
  }

  await assertAuthorizedCustomerAndLoan({
    companyId,
    auth,
    customerId,
    loanId,
  });

  const validatedScheduleId = await validateOptionalScheduleId({
    scheduleId: payload.scheduleId,
    loanId,
    companyId,
  });

  const visit = await collectorFieldOpsModel.createFieldVisit({
    companyId,
    collectorId: visitCollectorId,
    customerId,
    loanId,
    scheduleId: validatedScheduleId,
    visitAt: visitAtSql,
    visitDate,
    outcome,
    notes,
    nextFollowUpDate,
    locationConsented,
    latitude,
    longitude,
    locationAccuracyM,
    locationLabel,
    createdBy: userId,
  });

  return {
    message: 'Field visit recorded successfully.',
    visit,
  };
}

async function completeVisitFollowUp({ visitId, payload = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const parsedId = parsePositiveId(visitId, 'Visit ID');
  const existing = await collectorFieldOpsModel.findFieldVisitById(parsedId, companyId);
  if (!existing) {
    throw new AppError('Field visit record not found.', 404);
  }

  if (role === 'Collector' && Number(existing.collectorId) !== userId) {
    throw new AppError(
      'Access denied. You can only update your own field visits.',
      403
    );
  }

  const completed = payload.completed !== false;
  const visit = await collectorFieldOpsModel.markFollowUpCompleted({
    visitId: parsedId,
    companyId,
    completed,
  });

  return {
    message: completed ? 'Follow-up marked completed.' : 'Follow-up reopened.',
    visit,
  };
}

// ---------- Promise-to-Pay (PTP) Tracking ----------

async function listPromises({ query = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const status = String(query.status || 'all').trim();
  if (!ALLOWED_PROMISE_FILTERS.has(status)) {
    throw new AppError('Invalid promise status filter.', 400);
  }

  const collectorIdFilter =
    role === 'Collector'
      ? userId
      : query.collectorId && query.collectorId !== 'all'
        ? parsePositiveId(query.collectorId, 'Collector ID')
        : null;

  const customerIdFilter = query.customerId
    ? parsePositiveId(query.customerId, 'Customer ID')
    : null;
  const loanIdFilter = query.loanId
    ? parsePositiveId(query.loanId, 'Loan ID')
    : null;

  const todayKolkataYmd = getKolkataTodayYmd();
  await collectorFieldOpsModel.syncMissedPromisesForCompany(companyId, todayKolkataYmd);

  return collectorFieldOpsModel.listPromises({
    companyId,
    collectorId: collectorIdFilter,
    isCollectorScope: role === 'Collector',
    customerId: customerIdFilter,
    loanId: loanIdFilter,
    status,
    search: String(query.search || '').trim(),
    page: Math.max(1, Number(query.page) || 1),
    limit: Math.min(Math.max(1, Number(query.limit) || 15), 100),
  });
}

async function createPromise({ payload = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);

  // Never permit pre-setting Fulfilled without confirmed collections
  if (
    payload.status !== undefined &&
    String(payload.status).trim() !== 'Pending'
  ) {
    throw new AppError(
      'Promise-to-Pay always begins in Pending status and is fulfilled only by confirmed payment records.',
      400
    );
  }

  const customerId = parsePositiveId(payload.customerId, 'Customer ID');
  const loanId = parsePositiveId(payload.loanId, 'Loan ID');
  const promisedAmountPaise = parseDecimalToScaledBigInt(
    payload.promisedAmount,
    2,
    'Promised Amount'
  );
  if (promisedAmountPaise <= 0n) {
    throw new AppError('Promised amount must be greater than zero.', 400);
  }

  const todayYmd = getKolkataTodayYmd();
  const promisedDate = validateYmd(payload.promisedDate, 'Promised Date');
  if (promisedDate < todayYmd) {
    throw new AppError('Promised date cannot be in the past.', 400);
  }

  const notes = String(payload.notes || '').trim();
  if (notes.length > 500) {
    throw new AppError('Promise notes cannot exceed 500 characters.', 400);
  }

  const { loan } = await assertAuthorizedCustomerAndLoan({
    companyId,
    auth,
    customerId,
    loanId,
    requireLoan: true,
  });

  if (loan.status !== 'Active') {
    throw new AppError(
      `Promise-to-Pay can only be created for Active loans (current status: ${loan.status}).`,
      400
    );
  }

  const outstandingPaise = parseDecimalToScaledBigInt(
    loan.outstandingAmount ?? '0.00',
    2,
    'Loan Outstanding Amount'
  );
  if (promisedAmountPaise > outstandingPaise) {
    throw new AppError(
      `Promised amount (₹${formatPaise(promisedAmountPaise)}) cannot exceed loan outstanding balance (₹${formatPaise(outstandingPaise)}).`,
      400
    );
  }

  let collectorId = userId;
  if (role !== 'Collector') {
    if (payload.collectorId) {
      collectorId = parsePositiveId(payload.collectorId, 'Collector ID');
    } else if (loan.assignedCollectorId) {
      collectorId = Number(loan.assignedCollectorId);
    }
  }

  const visitId = payload.visitId ? parsePositiveId(payload.visitId, 'Visit ID') : null;
  if (visitId) {
    const visit = await collectorFieldOpsModel.findFieldVisitById(visitId, companyId);
    if (!visit || Number(visit.customerId) !== Number(customerId)) {
      throw new AppError('Referenced field visit does not belong to this customer.', 400);
    }
  }

  const validatedScheduleId = await validateOptionalScheduleId({
    scheduleId: payload.scheduleId,
    loanId,
    companyId,
  });

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Mark any expired overdue active promises on this company missed first before duplicate check
    await collectorFieldOpsModel.syncMissedPromisesForCompany(companyId, todayYmd, conn);

    const [[existingActive]] = await conn.query(
      `SELECT id FROM collector_promises_to_pay
       WHERE company_id = ? AND loan_id = ? AND status IN ('Pending', 'Partially Fulfilled')
       LIMIT 1 FOR UPDATE`,
      [companyId, loanId]
    );
    if (existingActive) {
      throw new AppError(
        'An active Promise-to-Pay already exists for this loan. Wait for fulfillment or cancel the existing promise first.',
        409
      );
    }

    const promise = await collectorFieldOpsModel.createPromise(
      {
        companyId,
        customerId,
        loanId,
        scheduleId: validatedScheduleId,
        collectorId,
        visitId,
        promisedAmountDecimal: formatPaise(promisedAmountPaise),
        promisedDate,
        notes,
        createdBy: userId,
      },
      conn
    );

    await conn.commit();
    return {
      message: 'Promise-to-Pay recorded successfully.',
      promise,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError(
        'An active Promise-to-Pay already exists for this loan.',
        409
      );
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function cancelPromise({ promiseId, payload = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const parsedId = parsePositiveId(promiseId, 'Promise ID');
  const cancelReason = String(payload.reason || payload.cancelReason || '').trim().slice(0, 255);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await collectorFieldOpsModel.findPromiseById(parsedId, companyId, conn, {
      forUpdate: true,
    });
    if (!existing) {
      throw new AppError('Promise-to-Pay record not found.', 404);
    }
    if (
      role === 'Collector' &&
      Number(existing.loanAssignedCollectorId) !== userId
    ) {
      throw new AppError(
        'Access denied. You can only cancel Promise-to-Pay records for loans currently assigned to you.',
        403
      );
    }
    if (existing.status !== 'Pending' && existing.status !== 'Partially Fulfilled') {
      throw new AppError(
        `Cannot cancel a Promise-to-Pay in ${existing.status} status.`,
        409
      );
    }

    await collectorFieldOpsModel.cancelPromise(
      {
        promiseId: parsedId,
        companyId,
        cancelledBy: userId,
        cancelReason,
      },
      conn
    );

    const updated = await collectorFieldOpsModel.findPromiseById(parsedId, companyId, conn);
    await conn.commit();
    return {
      message: 'Promise-to-Pay cancelled.',
      promise: updated,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

/**
 * Transactional hook invoked inside `collectionService.recordPayment` so active
 * Promises-to-Pay are partially paid or fulfilled ONLY when real payments commit.
 */
async function applyConfirmedPaymentToPromisesInTx(
  { companyId, loanId, paymentAmountPaise, primaryCollectionId },
  conn
) {
  if (!companyId || !loanId || paymentAmountPaise <= 0n) return;

  const [activeRows] = await conn.query(
    `SELECT id, promised_amount, amount_paid, status
     FROM collector_promises_to_pay
     WHERE company_id = ?
       AND loan_id = ?
       AND status IN ('Pending', 'Partially Fulfilled')
     ORDER BY created_at ASC, id ASC
     FOR UPDATE`,
    [companyId, loanId]
  );

  for (const row of activeRows) {
    const promisedPaise = parseDecimalToScaledBigInt(row.promised_amount, 2, 'Promised Amount');
    const prevPaidPaise = parseDecimalToScaledBigInt(row.amount_paid, 2, 'Amount Paid');
    const nextPaidPaise = prevPaidPaise + paymentAmountPaise;
    const cappedPaidPaise = nextPaidPaise > promisedPaise ? promisedPaise : nextPaidPaise;
    const fulfilled = cappedPaidPaise >= promisedPaise;

    await conn.query(
      `UPDATE collector_promises_to_pay
       SET amount_paid = ?,
           status = ?,
           pending_loan_key = ?,
           fulfilled_at = CASE WHEN ? = 1 THEN COALESCE(fulfilled_at, NOW()) ELSE NULL END,
           last_collection_id = ?
       WHERE id = ? AND company_id = ?`,
      [
        formatPaise(cappedPaidPaise),
        fulfilled ? 'Fulfilled' : 'Partially Fulfilled',
        fulfilled ? null : loanId,
        fulfilled ? 1 : 0,
        primaryCollectionId,
        row.id,
        companyId,
      ]
    );
  }
}

// ---------- Daily Targets & Performance ----------

async function listTargets({ query = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const referenceDate = query.date
    ? validateYmd(query.date, 'Reference Date')
    : getKolkataTodayYmd();

  const items = await collectorFieldOpsModel.listCollectorsWithTargets({
    companyId,
    referenceDate,
  });

  return {
    referenceDate,
    items:
      role === 'Collector'
        ? items.filter((item) => Number(item.collectorId) === userId)
        : items,
  };
}

async function setTarget({ payload = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  if (role === 'Collector') {
    throw new AppError(
      'Access denied. Only Admin or authorized Manager can configure daily collection targets.',
      403
    );
  }

  const collectorId = parsePositiveId(payload.collectorId, 'Collector ID');
  const [[colUser]] = await pool.query(
    "SELECT id, status FROM users WHERE id = ? AND company_id = ? AND role = 'Collector' LIMIT 1",
    [collectorId, companyId]
  );
  if (!colUser) {
    throw new AppError('Collector not found in this company.', 404);
  }

  const targetPaise = parseDecimalToScaledBigInt(
    payload.targetAmount,
    2,
    'Target Amount'
  );
  if (targetPaise < 0n) {
    throw new AppError('Daily target amount cannot be negative.', 400);
  }

  let targetCollectionsCount = null;
  if (
    payload.targetCollectionsCount !== undefined &&
    payload.targetCollectionsCount !== null &&
    payload.targetCollectionsCount !== ''
  ) {
    const cnt = Number(payload.targetCollectionsCount);
    if (!Number.isInteger(cnt) || cnt < 0 || cnt > 10000) {
      throw new AppError('Target collections count must be a whole number >= 0.', 400);
    }
    targetCollectionsCount = cnt;
  }

  const effectiveDate = payload.effectiveDate
    ? validateYmd(payload.effectiveDate, 'Effective Date')
    : getKolkataTodayYmd();
  const notes = String(payload.notes || '').trim().slice(0, 255);

  const target = await collectorFieldOpsModel.upsertCollectorTarget({
    companyId,
    collectorId,
    effectiveDate,
    targetAmountDecimal: formatPaise(targetPaise),
    targetCollectionsCount,
    notes,
    configuredBy: userId,
  });

  return {
    message: 'Collector daily target saved successfully.',
    target,
  };
}

async function getPerformanceOverview({ query = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const businessDate = query.date
    ? validateYmd(query.date, 'Business Date')
    : getKolkataTodayYmd();

  const collectorId =
    role === 'Collector'
      ? userId
      : query.collectorId && query.collectorId !== 'all'
        ? parsePositiveId(query.collectorId, 'Collector ID')
        : null;

  await collectorFieldOpsModel.syncMissedPromisesForCompany(companyId, getKolkataTodayYmd());

  const [metrics, collectors] = await Promise.all([
    collectorFieldOpsModel.getDailyPerformanceMetrics({
      companyId,
      collectorId,
      businessDate,
    }),
    collectorFieldOpsModel.listCollectorsWithTargets({
      companyId,
      referenceDate: businessDate,
    }),
  ]);

  return {
    metrics,
    collectors:
      role === 'Collector'
        ? collectors.filter((c) => Number(c.collectorId) === userId)
        : collectors,
  };
}

async function getPerformanceReport({ query = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const today = getKolkataTodayYmd();
  const dateTo = query.dateTo ? validateYmd(query.dateTo, 'To Date') : today;

  let dateFrom;
  if (query.dateFrom) {
    dateFrom = validateYmd(query.dateFrom, 'From Date');
  } else {
    const [y, m, d] = dateTo.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d - 13));
    dateFrom = formatDateOnly(dt);
  }

  if (dateFrom > dateTo) {
    throw new AppError('From Date cannot be later than To Date.', 400);
  }

  const collectorId =
    role === 'Collector'
      ? userId
      : query.collectorId && query.collectorId !== 'all'
        ? parsePositiveId(query.collectorId, 'Collector ID')
        : null;

  return collectorFieldOpsModel.getPerformanceReportData({
    companyId,
    collectorId,
    dateFrom,
    dateTo,
  });
}

// ---------- Daily Collection Settlement ----------

async function getSettlementPreview({ query = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const businessDate = query.businessDate || query.date
    ? validateYmd(query.businessDate || query.date, 'Business Date')
    : getKolkataTodayYmd();

  const collectorId =
    role === 'Collector'
      ? userId
      : query.collectorId
        ? parsePositiveId(query.collectorId, 'Collector ID')
        : userId;

  const [expected, existing] = await Promise.all([
    collectorFieldOpsModel.computeExpectedCollectionsForSettlement({
      companyId,
      collectorId,
      businessDate,
    }),
    collectorFieldOpsModel.findSettlementByCollectorDate({
      companyId,
      collectorId,
      businessDate,
    }),
  ]);

  const auditLogs = existing
    ? await collectorFieldOpsModel.listSettlementAuditLogs(existing.id, companyId)
    : [];

  return {
    businessDate,
    collectorId,
    expected,
    settlement: existing,
    auditLogs,
  };
}

async function listSettlements({ query = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const status = String(query.status || 'all').trim();
  if (!ALLOWED_SETTLEMENT_STATUSES.has(status)) {
    throw new AppError('Invalid settlement status filter.', 400);
  }

  const collectorId =
    role === 'Collector'
      ? userId
      : query.collectorId && query.collectorId !== 'all'
        ? parsePositiveId(query.collectorId, 'Collector ID')
        : null;

  const dateFrom = query.dateFrom ? validateYmd(query.dateFrom, 'From Date') : '';
  const dateTo = query.dateTo ? validateYmd(query.dateTo, 'To Date') : '';

  return collectorFieldOpsModel.listSettlements({
    companyId,
    collectorId,
    status,
    dateFrom,
    dateTo,
    page: Math.max(1, Number(query.page) || 1),
    limit: Math.min(Math.max(1, Number(query.limit) || 15), 100),
  });
}

async function getSettlementDetails({ settlementId, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const parsedId = parsePositiveId(settlementId, 'Settlement ID');
  const settlement = await collectorFieldOpsModel.findSettlementById(parsedId, companyId);
  if (!settlement) {
    throw new AppError('Settlement record not found.', 404);
  }
  if (role === 'Collector' && Number(settlement.collectorId) !== userId) {
    throw new AppError(
      'Access denied. You can only view your own collection settlements.',
      403
    );
  }

  const [liveExpected, auditLogs] = await Promise.all([
    collectorFieldOpsModel.computeExpectedCollectionsForSettlement({
      companyId,
      collectorId: settlement.collectorId,
      businessDate: settlement.businessDate,
    }),
    collectorFieldOpsModel.listSettlementAuditLogs(settlement.id, companyId),
  ]);

  return {
    settlement,
    liveExpected,
    auditLogs,
  };
}

async function saveOrSubmitSettlement({ payload = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  const todayYmd = getKolkataTodayYmd();
  const businessDate = payload.businessDate
    ? validateYmd(payload.businessDate, 'Business Date')
    : todayYmd;
  if (businessDate > todayYmd) {
    throw new AppError('Settlement business date cannot be in the future.', 400);
  }

  let collectorId;
  if (role === 'Collector') {
    collectorId = userId;
  } else {
    if (
      payload.collectorId === undefined ||
      payload.collectorId === null ||
      String(payload.collectorId).trim() === ''
    ) {
      throw new AppError(
        'Collector ID is required when creating or submitting a settlement.',
        400
      );
    }
    collectorId = parsePositiveId(payload.collectorId, 'Collector ID');
    const [[colUser]] = await pool.query(
      "SELECT id, status FROM users WHERE id = ? AND company_id = ? AND role = 'Collector' LIMIT 1",
      [collectorId, companyId]
    );
    if (!colUser) {
      throw new AppError('Collector not found in this company.', 404);
    }
    if (colUser.status !== 'Active') {
      throw new AppError(
        'Selected collector must be Active to create or submit a settlement.',
        400
      );
    }
  }

  const action = String(payload.action || 'submit').trim().toLowerCase();
  if (action !== 'draft' && action !== 'submit') {
    throw new AppError('Settlement action must be draft or submit.', 400);
  }

  const actualCashPaise = parseDecimalToScaledBigInt(
    payload.actualCashHandedOver ?? '0',
    2,
    'Actual Cash Handed Over'
  );
  const hasExplicitNonCash =
    payload.actualNonCashReconciled !== undefined &&
    payload.actualNonCashReconciled !== null &&
    String(payload.actualNonCashReconciled).trim() !== '';
  const explicitNonCashPaise = hasExplicitNonCash
    ? parseDecimalToScaledBigInt(
        payload.actualNonCashReconciled,
        2,
        'Actual Non-Cash Reconciled'
      )
    : null;
  if (
    actualCashPaise < 0n ||
    (explicitNonCashPaise !== null && explicitNonCashPaise < 0n)
  ) {
    throw new AppError('Submitted settlement amounts cannot be negative.', 400);
  }

  const discrepancyReason = String(payload.discrepancyReason || '').trim().slice(0, 500);
  const collectorNotes = String(payload.collectorNotes || '').trim().slice(0, 500);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await collectorFieldOpsModel.findSettlementByCollectorDate(
      { companyId, collectorId, businessDate },
      conn,
      { forUpdate: true }
    );

    if (existing) {
      if (existing.status === 'Approved') {
        throw new AppError(
          'This settlement is already Approved and locked. An authorized Admin/Manager adjustment is required for changes.',
          409
        );
      }
      if (
        (existing.status === 'Submitted' || existing.status === 'Under Review') &&
        role === 'Collector'
      ) {
        throw new AppError(
          `Settlement for ${businessDate} is already ${existing.status} and cannot be duplicated.`,
          409
        );
      }
    }

    // Recompute expected totals directly from confirmed `collections` (source of truth)
    const expected = await collectorFieldOpsModel.computeExpectedCollectionsForSettlement(
      { companyId, collectorId, businessDate },
      conn
    );

    const expCashPaise = parseDecimalToScaledBigInt(
      expected.expectedCashAmount,
      2,
      'Expected Cash'
    );
    const expNonCashPaise = parseDecimalToScaledBigInt(
      expected.expectedNonCashAmount,
      2,
      'Expected Non-Cash'
    );
    const actualNonCashPaise =
      explicitNonCashPaise !== null ? explicitNonCashPaise : expNonCashPaise;
    const expTotalPaise = expCashPaise + expNonCashPaise;
    const actualTotalPaise = actualCashPaise + actualNonCashPaise;

    const cashDiscPaise = actualCashPaise - expCashPaise;
    const nonCashDiscPaise = actualNonCashPaise - expNonCashPaise;
    const totalDiscPaise = actualTotalPaise - expTotalPaise;

    const hasMismatch =
      cashDiscPaise !== 0n || nonCashDiscPaise !== 0n || totalDiscPaise !== 0n;

    if (action === 'submit' && hasMismatch && discrepancyReason.length < 5) {
      throw new AppError(
        'A discrepancy explanation (minimum 5 characters) is required when submitted cash or non-cash totals differ from expected collections.',
        400
      );
    }

    const nextStatus = action === 'draft' ? 'Draft' : 'Submitted';
    const breakdownJson = JSON.stringify({
      byCategory: expected.byCategory,
      byMethod: expected.byMethod,
    });

    let settlementId;
    if (!existing) {
      const [insRes] = await conn.query(
        `INSERT INTO collector_daily_settlements (
          company_id, collector_id, business_date,
          expected_total_amount, expected_cash_amount, expected_non_cash_amount,
          expected_collections_count, method_breakdown_json,
          actual_cash_handed_over, actual_non_cash_reconciled, actual_total_submitted,
          cash_discrepancy, non_cash_discrepancy, total_discrepancy,
          discrepancy_reason, collector_notes, status, submitted_at, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          companyId,
          collectorId,
          businessDate,
          formatPaise(expTotalPaise),
          formatPaise(expCashPaise),
          formatPaise(expNonCashPaise),
          expected.expectedCollectionsCount,
          breakdownJson,
          formatPaise(actualCashPaise),
          formatPaise(actualNonCashPaise),
          formatPaise(actualTotalPaise),
          formatPaise(cashDiscPaise),
          formatPaise(nonCashDiscPaise),
          formatPaise(totalDiscPaise),
          discrepancyReason || null,
          collectorNotes || null,
          nextStatus,
          nextStatus === 'Submitted' ? new Date() : null,
          userId,
        ]
      );
      settlementId = insRes.insertId;
    } else {
      settlementId = existing.id;
      await conn.query(
        `UPDATE collector_daily_settlements
         SET expected_total_amount = ?,
             expected_cash_amount = ?,
             expected_non_cash_amount = ?,
             expected_collections_count = ?,
             method_breakdown_json = ?,
             actual_cash_handed_over = ?,
             actual_non_cash_reconciled = ?,
             actual_total_submitted = ?,
             cash_discrepancy = ?,
             non_cash_discrepancy = ?,
             total_discrepancy = ?,
             discrepancy_reason = ?,
             collector_notes = ?,
             status = ?,
             submitted_at = CASE WHEN ? = 'Submitted' THEN NOW() ELSE submitted_at END
         WHERE id = ? AND company_id = ?`,
        [
          formatPaise(expTotalPaise),
          formatPaise(expCashPaise),
          formatPaise(expNonCashPaise),
          expected.expectedCollectionsCount,
          breakdownJson,
          formatPaise(actualCashPaise),
          formatPaise(actualNonCashPaise),
          formatPaise(actualTotalPaise),
          formatPaise(cashDiscPaise),
          formatPaise(nonCashDiscPaise),
          formatPaise(totalDiscPaise),
          discrepancyReason || null,
          collectorNotes || null,
          nextStatus,
          nextStatus,
          settlementId,
          companyId,
        ]
      );
    }

    await collectorFieldOpsModel.insertSettlementAuditLog(
      {
        settlementId,
        companyId,
        action: nextStatus === 'Draft' ? 'SETTLEMENT_DRAFT_SAVED' : 'SETTLEMENT_SUBMITTED',
        actorUserId: userId,
        actorRole: role,
        previousStatus: existing ? existing.status : null,
        nextStatus,
        summary:
          nextStatus === 'Draft'
            ? `Saved settlement draft for ${businessDate}.`
            : `Submitted settlement for ${businessDate} (Expected ₹${formatPaise(expTotalPaise)}, Submitted ₹${formatPaise(actualTotalPaise)}).`,
        details: {
          expectedTotal: Number(formatPaise(expTotalPaise)),
          actualTotal: Number(formatPaise(actualTotalPaise)),
          totalDiscrepancy: Number(formatPaise(totalDiscPaise)),
        },
      },
      conn
    );

    const saved = await collectorFieldOpsModel.findSettlementById(settlementId, companyId, conn);
    await conn.commit();
    return {
      message:
        nextStatus === 'Draft'
          ? 'Settlement draft saved.'
          : 'Daily settlement submitted for review.',
      settlement: saved,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError(
        `A settlement record already exists for ${businessDate}.`,
        409
      );
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function reviewSettlement({ settlementId, payload = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  if (role === 'Collector') {
    throw new AppError(
      'Access denied. Only authorized Admin or Manager users can review settlements.',
      403
    );
  }

  const parsedId = parsePositiveId(settlementId, 'Settlement ID');
  const nextStatus = String(payload.status || '').trim();
  const reviewableTargets = new Set([
    'Under Review',
    'Approved',
    'Rejected',
    'Reconciliation Required',
  ]);
  if (!reviewableTargets.has(nextStatus)) {
    throw new AppError(
      'Settlement review status must be Under Review, Approved, Rejected, or Reconciliation Required.',
      400
    );
  }

  const reviewNotes = String(payload.reviewNotes || payload.reason || '').trim().slice(0, 500);
  if (
    (nextStatus === 'Rejected' || nextStatus === 'Reconciliation Required') &&
    reviewNotes.length < 5
  ) {
    throw new AppError(
      `Review notes (minimum 5 characters) are required when marking a settlement as ${nextStatus}.`,
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await collectorFieldOpsModel.findSettlementById(parsedId, companyId, conn, {
      forUpdate: true,
    });
    if (!existing) {
      throw new AppError('Settlement record not found.', 404);
    }

    if (existing.status === 'Approved') {
      throw new AppError(
        'Approved settlements cannot be re-reviewed directly. Use the authorized adjustment workflow if reconciliation changed.',
        409
      );
    }
    if (existing.status === 'Draft') {
      throw new AppError(
        'Draft settlements must be submitted by the collector before review.',
        409
      );
    }

    // Re-verify live expected collections against stored snapshot when approving
    const liveExpected = await collectorFieldOpsModel.computeExpectedCollectionsForSettlement(
      {
        companyId,
        collectorId: existing.collectorId,
        businessDate: existing.businessDate,
      },
      conn
    );

    if (
      nextStatus === 'Approved' &&
      Number(liveExpected.expectedTotalAmount.toFixed(2)) !==
        Number(existing.expectedTotalAmount.toFixed(2))
    ) {
      throw new AppError(
        'Confirmed collections changed since submission. Mark as Reconciliation Required so figures can be reconciled before approval.',
        409
      );
    }

    await conn.query(
      `UPDATE collector_daily_settlements
       SET status = ?,
           reviewed_by = ?,
           reviewed_at = NOW(),
           review_notes = ?
       WHERE id = ? AND company_id = ?`,
      [nextStatus, userId, reviewNotes || null, parsedId, companyId]
    );

    await collectorFieldOpsModel.insertSettlementAuditLog(
      {
        settlementId: parsedId,
        companyId,
        action: `SETTLEMENT_${nextStatus.toUpperCase().replace(/\s+/g, '_')}`,
        actorUserId: userId,
        actorRole: role,
        previousStatus: existing.status,
        nextStatus,
        summary: `Settlement #${parsedId} marked ${nextStatus} by ${role}.`,
        details: { reviewNotes: reviewNotes || null },
      },
      conn
    );

    const updated = await collectorFieldOpsModel.findSettlementById(parsedId, companyId, conn);
    await conn.commit();
    return {
      message: `Settlement updated to ${nextStatus}.`,
      settlement: updated,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

async function adjustApprovedSettlement({ settlementId, payload = {}, auth }) {
  const { companyId, userId, role } = assertStaffContext(auth);
  if (role === 'Collector') {
    throw new AppError(
      'Access denied. Only authorized Admin or Manager users can adjust approved settlements.',
      403
    );
  }

  const parsedId = parsePositiveId(settlementId, 'Settlement ID');
  const adjustmentReason = String(payload.adjustmentReason || '').trim().slice(0, 500);
  if (adjustmentReason.length < 10) {
    throw new AppError(
      'An authorized adjustment reason (minimum 10 characters) is required.',
      400
    );
  }

  const actualCashPaise = parseDecimalToScaledBigInt(
    payload.actualCashHandedOver,
    2,
    'Adjusted Cash Handed Over'
  );
  const hasExplicitAdjustNonCash =
    payload.actualNonCashReconciled !== undefined &&
    payload.actualNonCashReconciled !== null &&
    String(payload.actualNonCashReconciled).trim() !== '';
  const explicitAdjustNonCashPaise = hasExplicitAdjustNonCash
    ? parseDecimalToScaledBigInt(
        payload.actualNonCashReconciled,
        2,
        'Adjusted Non-Cash Reconciled'
      )
    : null;
  if (
    actualCashPaise < 0n ||
    (explicitAdjustNonCashPaise !== null && explicitAdjustNonCashPaise < 0n)
  ) {
    throw new AppError('Adjusted settlement amounts cannot be negative.', 400);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await collectorFieldOpsModel.findSettlementById(parsedId, companyId, conn, {
      forUpdate: true,
    });
    if (!existing) {
      throw new AppError('Settlement record not found.', 404);
    }
    if (existing.status !== 'Approved') {
      throw new AppError(
        'Authorized adjustment applies only to Approved settlements.',
        409
      );
    }

    const expected = await collectorFieldOpsModel.computeExpectedCollectionsForSettlement(
      {
        companyId,
        collectorId: existing.collectorId,
        businessDate: existing.businessDate,
      },
      conn
    );

    const expCashPaise = parseDecimalToScaledBigInt(expected.expectedCashAmount, 2, 'Expected Cash');
    const expNonCashPaise = parseDecimalToScaledBigInt(
      expected.expectedNonCashAmount,
      2,
      'Expected Non-Cash'
    );
    const actualNonCashPaise =
      explicitAdjustNonCashPaise !== null ? explicitAdjustNonCashPaise : expNonCashPaise;
    const expTotalPaise = expCashPaise + expNonCashPaise;
    const actualTotalPaise = actualCashPaise + actualNonCashPaise;

    const cashDiscPaise = actualCashPaise - expCashPaise;
    const nonCashDiscPaise = actualNonCashPaise - expNonCashPaise;
    const totalDiscPaise = actualTotalPaise - expTotalPaise;

    const nextStatus =
      payload.reopenForReconciliation === true ? 'Reconciliation Required' : 'Approved';

    await conn.query(
      `UPDATE collector_daily_settlements
       SET expected_total_amount = ?,
           expected_cash_amount = ?,
           expected_non_cash_amount = ?,
           expected_collections_count = ?,
           method_breakdown_json = ?,
           actual_cash_handed_over = ?,
           actual_non_cash_reconciled = ?,
           actual_total_submitted = ?,
           cash_discrepancy = ?,
           non_cash_discrepancy = ?,
           total_discrepancy = ?,
           adjustment_count = adjustment_count + 1,
           last_adjusted_by = ?,
           last_adjusted_at = NOW(),
           adjustment_reason = ?,
           status = ?
       WHERE id = ? AND company_id = ?`,
      [
        formatPaise(expTotalPaise),
        formatPaise(expCashPaise),
        formatPaise(expNonCashPaise),
        expected.expectedCollectionsCount,
        JSON.stringify({ byCategory: expected.byCategory, byMethod: expected.byMethod }),
        formatPaise(actualCashPaise),
        formatPaise(actualNonCashPaise),
        formatPaise(actualTotalPaise),
        formatPaise(cashDiscPaise),
        formatPaise(nonCashDiscPaise),
        formatPaise(totalDiscPaise),
        userId,
        adjustmentReason,
        nextStatus,
        parsedId,
        companyId,
      ]
    );

    await collectorFieldOpsModel.insertSettlementAuditLog(
      {
        settlementId: parsedId,
        companyId,
        action: 'SETTLEMENT_AUTHORIZED_ADJUSTMENT',
        actorUserId: userId,
        actorRole: role,
        previousStatus: existing.status,
        nextStatus,
        summary: `Authorized adjustment #${existing.adjustmentCount + 1}: ${adjustmentReason}`,
        details: {
          previousActualTotal: existing.actualTotalSubmitted,
          newActualTotal: Number(formatPaise(actualTotalPaise)),
          totalDiscrepancy: Number(formatPaise(totalDiscPaise)),
        },
      },
      conn
    );

    const updated = await collectorFieldOpsModel.findSettlementById(parsedId, companyId, conn);
    await conn.commit();
    return {
      message: 'Authorized settlement adjustment recorded.',
      settlement: updated,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  listVisits,
  createVisit,
  completeVisitFollowUp,
  listPromises,
  createPromise,
  cancelPromise,
  applyConfirmedPaymentToPromisesInTx,
  listTargets,
  setTarget,
  getPerformanceOverview,
  getPerformanceReport,
  getSettlementPreview,
  listSettlements,
  getSettlementDetails,
  saveOrSubmitSettlement,
  reviewSettlement,
  adjustApprovedSettlement,
};
