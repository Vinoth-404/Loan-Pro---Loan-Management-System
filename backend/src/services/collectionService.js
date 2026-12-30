const crypto = require('crypto');
const { pool } = require('../config/db');
const accountModel = require('../models/accountModel');
const collectionModel = require('../models/collectionModel');
const companyModel = require('../models/companyModel');
const customerModel = require('../models/customerModel');
const loanModel = require('../models/loanModel');
const notificationModel = require('../models/notificationModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const collectorFieldOpsService = require('./collectorFieldOpsService');
const loanService = require('./loanService');
const {
  formatPaise,
  parseDecimalToScaledBigInt,
  parseYmdDate,
} = require('../utils/loanCalculator');
const { buildPaymentReceiptPdfBuffer } = require('../utils/customerPdfExporter');
const { AppError } = require('../utils/validation');
const {
  assertSameCompany,
  buildCompanyWhereClause,
  normalizeCompanyId,
} = require('../utils/tenantScope');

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

function trimOptional(val, maxLen = 120) {
  if (val === undefined || val === null) return '';
  return String(val).trim().slice(0, maxLen);
}

async function resolveScopeFilters(auth, conn = pool) {
  if (!auth) {
    throw new AppError('Authentication required.', 401);
  }

  const companyId = normalizeCompanyId(auth.companyId);
  let collectorUserId = null;
  let customerIdFilter = null;

  if (auth.role === 'Customer') {
    const ownCustomer = await customerModel.findCustomerByUserId(
      auth.userId,
      conn,
      { companyId }
    );
    if (!ownCustomer) {
      throw new AppError('Customer profile not found.', 404);
    }
    customerIdFilter = ownCustomer.id;
  } else if (auth.role === 'Collector') {
    collectorUserId = auth.userId;
  }

  return { collectorUserId, customerIdFilter, companyId };
}

function assertLoanPaymentScope(row, auth) {
  if (!auth) {
    throw new AppError('Authentication required.', 401);
  }
  if (auth.companyId !== undefined) {
    const rowCompanyId = row.company_id !== undefined ? row.company_id : row.companyId;
    assertSameCompany(rowCompanyId, auth.companyId, 'Record not found.');
  }
  if (auth.role === 'Admin') return;

  if (auth.role === 'Customer') {
    if (Number(row.customer_user_id) !== Number(auth.userId)) {
      throw new AppError(
        'Access denied. You can only view your own collection receipts.',
        403
      );
    }
    return;
  }

  if (auth.role === 'Collector') {
    const uid = Number(auth.userId);
    const effectiveCollectorId = row.loan_collector_id || null;
    if (!effectiveCollectorId || Number(effectiveCollectorId) !== uid) {
      throw new AppError(
        'Access denied. You can only access collections assigned to you.',
        403
      );
    }
  }
}

function normalizeFrequencyFilter(raw) {
  const val = String(raw || '').trim().toUpperCase();
  if (!val || val === 'ALL') return null;
  if (val === 'DAILY' || val === 'WEEKLY' || val === 'MONTHLY') return val;
  throw new AppError(
    'Repayment frequency filter must be Daily, Weekly, or Monthly.',
    400
  );
}

function formatUtcYmd(dt) {
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getPeriodBounds(todayYmd, frequency) {
  const [y, m, d] = todayYmd.split('-').map(Number);
  if (frequency === 'WEEKLY') {
    const dt = new Date(Date.UTC(y, m - 1, d));
    const dow = dt.getUTCDay(); // 0=Sun..6=Sat
    const diffToMon = dow === 0 ? -6 : 1 - dow;
    const startDt = new Date(Date.UTC(y, m - 1, d + diffToMon));
    const endDt = new Date(Date.UTC(y, m - 1, d + diffToMon + 6));
    return {
      periodStart: formatUtcYmd(startDt),
      periodEnd: formatUtcYmd(endDt),
    };
  }
  if (frequency === 'MONTHLY') {
    const startDt = new Date(Date.UTC(y, m - 1, 1));
    const endDt = new Date(Date.UTC(y, m, 0));
    return {
      periodStart: formatUtcYmd(startDt),
      periodEnd: formatUtcYmd(endDt),
    };
  }
  return { periodStart: todayYmd, periodEnd: todayYmd };
}

async function getOverview({ query = {}, auth }) {
  const scope = await resolveScopeFilters(auth);
  const today = getTodayYmd();
  const frequency = normalizeFrequencyFilter(query.frequency);
  const { periodStart, periodEnd } = getPeriodBounds(today, frequency);

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 50);

  const [summary, metadata, dailyCollections] = await Promise.all([
    collectionModel.getCollectionsSummary({
      ...scope,
      today,
      periodStart,
      periodEnd,
      frequency,
    }),
    collectionModel.getCollectionMetadata(pool, scope.companyId),
    collectionModel.listDailyCollections({
      search: String(query.search || '').trim(),
      dueDate: String(query.dueDate || '').trim(),
      status: String(query.status || 'all').trim(),
      assignedCollectorId: String(query.assignedCollectorId || 'all').trim(),
      frequency,
      today,
      periodStart,
      periodEnd,
      page,
      limit,
      ...scope,
    }),
  ]);

  return {
    today,
    frequency: frequency || 'ALL',
    periodStart,
    periodEnd,
    summary,
    metadata,
    ...dailyCollections,
  };
}

async function getOverdueInstallments({ query = {}, auth }) {
  const scope = await resolveScopeFilters(auth);
  const today = getTodayYmd();

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 50);

  const list = await collectionModel.listOverdueInstallments({
    search: String(query.search || '').trim(),
    assignedCollectorId: String(query.assignedCollectorId || 'all').trim(),
    today,
    page,
    limit,
    ...scope,
  });

  return { today, ...list };
}

async function getPaymentHistory({ query = {}, auth }) {
  const scope = await resolveScopeFilters(auth);
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 50);

  const frequency = normalizeFrequencyFilter(query.frequency);
  const dateFrom = String(query.dateFrom || '').trim();
  const dateTo = String(query.dateTo || '').trim();
  if (dateFrom) parseYmdDate(dateFrom, 'From Date');
  if (dateTo) parseYmdDate(dateTo, 'To Date');

  const loanId =
    query.loanId !== undefined && String(query.loanId).trim() !== ''
      ? parsePositiveId(query.loanId, 'Loan ID')
      : '';
  const paymentMethodId =
    query.paymentMethodId !== undefined && String(query.paymentMethodId).trim() !== ''
      ? parsePositiveId(query.paymentMethodId, 'Payment Method ID')
      : '';
  const paymentMethod = String(query.paymentMethod || '').trim();

  return collectionModel.listPaymentHistory({
    search: String(query.search || '').trim(),
    customerId: String(query.customerId || '').trim(),
    loanId,
    loanCode: String(query.loanCode || '').trim(),
    paymentMethodId,
    paymentMethod,
    frequency,
    dateFrom,
    dateTo,
    page,
    limit,
    ...scope,
  });
}

async function getReceipt({ receiptId, auth }) {
  const parsedId = parsePositiveId(receiptId, 'Receipt ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const found = await collectionModel.findReceiptById(parsedId, pool, cid);
  if (!found) {
    throw new AppError('Payment receipt not found.', 404);
  }
  assertLoanPaymentScope(
    {
      company_id: found.scope.companyId,
      customer_user_id: found.scope.customerUserId,
      loan_collector_id: found.scope.loanCollectorId,
    },
    auth
  );
  return { receipt: found.receipt };
}

async function getReceiptPdf({ receiptId, auth }) {
  const parsedId = parsePositiveId(receiptId, 'Receipt ID');
  const cid = normalizeCompanyId(auth?.companyId);
  const found = await collectionModel.findReceiptById(parsedId, pool, cid);
  if (!found) {
    throw new AppError('Payment receipt not found.', 404);
  }
  assertLoanPaymentScope(
    {
      company_id: found.scope.companyId,
      customer_user_id: found.scope.customerUserId,
      loan_collector_id: found.scope.loanCollectorId,
    },
    auth
  );
  const company = found.scope.companyId
    ? await companyModel.findCompanyById(found.scope.companyId)
    : null;
  const buffer = buildPaymentReceiptPdfBuffer({
    receipt: found.receipt,
    company: company || {},
  });
  const safeCode = String(found.receipt.receiptNumber || `REC-${parsedId}`).replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );
  return {
    buffer,
    fileName: `Payment_Receipt_${safeCode}.pdf`,
  };
}

async function recordPayment({
  payload,
  auth,
  ipAddress,
  userAgent,
  _afterInsertHook = null,
}) {
  if (!auth || auth.role === 'Customer') {
    throw new AppError('Access denied. Customers cannot record payments.', 403);
  }

  const scheduleId = parsePositiveId(payload?.scheduleId, 'Installment');
  const paymentMethodId = parsePositiveId(
    payload?.paymentMethodId,
    'Payment Method'
  );
  const { ymd: paymentDate } = parseYmdDate(
    payload?.paymentDate || getTodayYmd(),
    'Payment Date'
  );

  const paymentPaise = parseDecimalToScaledBigInt(
    payload?.paymentAmount,
    2,
    'Payment Amount'
  );
  if (paymentPaise <= 0n) {
    throw new AppError('Payment amount must be greater than zero.', 400);
  }

  const transactionReference = trimOptional(payload?.transactionReference, 120);
  const idempotencyKey = trimOptional(payload?.idempotencyKey, 100);
  const allowAdvanceAllocation = Boolean(payload?.allowAdvanceAllocation);
  const today = getTodayYmd();

  const cid = normalizeCompanyId(auth?.companyId);
  const idempCompanyScope = buildCompanyWhereClause('company_id', cid);

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (idempotencyKey) {
      const [existingKeyRows] = await conn.query(
        `SELECT id, receipt_number FROM collections WHERE ${idempCompanyScope.clause} AND idempotency_key = ? LIMIT 1`,
        [...idempCompanyScope.params, idempotencyKey]
      );
      if (existingKeyRows.length > 0) {
        throw new AppError(
          `Duplicate payment submission detected (Receipt ${existingKeyRows[0].receipt_number}).`,
          409
        );
      }
    }

    const row = await collectionModel.lockScheduleAndLoanForPayment(
      scheduleId,
      conn,
      cid
    );
    if (!row) {
      throw new AppError('Repayment installment not found.', 404);
    }

    assertLoanPaymentScope(row, auth);
    const effectiveCompanyId = row.company_id ?? cid;
    const pmScope = buildCompanyWhereClause('company_id', effectiveCompanyId);

    if (row.loan_status !== 'Active') {
      throw new AppError(
        `Payments can only be recorded for Active loans (current status: ${row.loan_status}).`,
        400
      );
    }

    const [[pmRow]] = await conn.query(
      `SELECT id, name
       FROM master_payment_methods
       WHERE id = ? AND is_active = 1 AND ${pmScope.clause}
       LIMIT 1`,
      [paymentMethodId, ...pmScope.params]
    );
    if (!pmRow) {
      throw new AppError('Selected Payment Method is invalid or inactive.', 400);
    }

    const remainingPaise = parseDecimalToScaledBigInt(
      row.remaining_amount,
      2,
      'Remaining Balance'
    );
    if (remainingPaise <= 0n || row.schedule_status === 'Paid') {
      throw new AppError(
        `Installment #${row.installment_number} is already paid in full.`,
        409
      );
    }

    let targetSchedules = [row];
    if (!allowAdvanceAllocation) {
      if (paymentPaise > remainingPaise) {
        throw new AppError(
          `Payment amount (₹${formatPaise(paymentPaise)}) cannot exceed the remaining installment balance (₹${formatPaise(remainingPaise)}).`,
          400
        );
      }
    } else {
      const [candidateSchedules] = await conn.query(
        `SELECT
           id AS schedule_id,
           installment_number,
           due_date,
           principal_due,
           interest_due,
           total_due,
           amount_paid,
           remaining_amount,
           status AS schedule_status
         FROM loan_repayment_schedules
         WHERE loan_id = ?
           AND installment_number >= ?
           AND remaining_amount > 0
           AND status <> 'Paid'
         ORDER BY installment_number ASC
         FOR UPDATE`,
        [row.loan_id, row.installment_number]
      );
      targetSchedules = candidateSchedules;
      const maxAllocatablePaise = targetSchedules.reduce(
        (sum, sched) =>
          sum +
          parseDecimalToScaledBigInt(
            sched.remaining_amount,
            2,
            'Remaining Balance'
          ),
        0n
      );
      if (paymentPaise > maxAllocatablePaise) {
        throw new AppError(
          `Payment amount (₹${formatPaise(paymentPaise)}) cannot exceed remaining balance across upcoming installments (₹${formatPaise(maxAllocatablePaise)}).`,
          400
        );
      }
    }

    const company = effectiveCompanyId
      ? await companyModel.findCompanyById(effectiveCompanyId, conn)
      : await companyModel.findPrimaryCompany(conn);
    const companyName = company?.company_name || 'Loan Pro Management';
    const effectiveCollectorId = row.loan_collector_id || null;

    const allocatedRecords = [];
    let remainingToAllocatePaise = paymentPaise;

    for (let idx = 0; idx < targetSchedules.length && remainingToAllocatePaise > 0n; idx += 1) {
      const sched = targetSchedules[idx];
      const schedRemainingPaise = parseDecimalToScaledBigInt(
        sched.remaining_amount,
        2,
        'Remaining Balance'
      );
      if (schedRemainingPaise <= 0n) continue;

      const allocPaise =
        remainingToAllocatePaise <= schedRemainingPaise
          ? remainingToAllocatePaise
          : schedRemainingPaise;
      const prevPaidPaise = parseDecimalToScaledBigInt(
        sched.amount_paid,
        2,
        'Previous Paid Amount'
      );
      const interestDuePaise = parseDecimalToScaledBigInt(
        sched.interest_due,
        2,
        'Interest Due'
      );

      const [[priorSplit]] = await conn.query(
        `SELECT
           COALESCE(SUM(interest_paid), 0) AS prevInterestPaid
         FROM collections
         WHERE schedule_id = ?`,
        [sched.schedule_id]
      );
      const prevInterestPaidPaise = parseDecimalToScaledBigInt(
        priorSplit?.prevInterestPaid ?? '0.00',
        2,
        'Prior Interest Paid'
      );
      const interestRemainingPaise =
        interestDuePaise > prevInterestPaidPaise
          ? interestDuePaise - prevInterestPaidPaise
          : 0n;
      const interestPaidPaise =
        allocPaise <= interestRemainingPaise
          ? allocPaise
          : interestRemainingPaise;
      const principalPaidPaise = allocPaise - interestPaidPaise;

      const nextSchedulePaidPaise = prevPaidPaise + allocPaise;
      const nextScheduleRemainingPaise = schedRemainingPaise - allocPaise;
      const nextScheduleStatus =
        nextScheduleRemainingPaise === 0n ? 'Paid' : 'Partial';

      const tempReceipt = `TMP-${crypto.randomUUID()}`.slice(0, 40);
      const [insertRes] = await conn.query(
        `INSERT INTO collections (
          receipt_number, company_id, loan_id, schedule_id, customer_id, payment_method_id,
          loan_code, payment_method_name, installment_number, payment_date,
          principal_paid, interest_paid, penalty_paid, amount_paid, total_paid,
          remaining_installment_balance, remaining_loan_balance,
          transaction_reference, idempotency_key, recorded_by,
          collector_id_snapshot, company_name_snapshot
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.00, ?, ?, ?, 0.00, ?, ?, ?, ?, ?)`,
        [
          tempReceipt,
          effectiveCompanyId,
          row.loan_id,
          sched.schedule_id,
          row.customer_id,
          pmRow.id,
          row.loan_code,
          pmRow.name,
          sched.installment_number,
          paymentDate,
          formatPaise(principalPaidPaise),
          formatPaise(interestPaidPaise),
          formatPaise(allocPaise),
          formatPaise(allocPaise),
          formatPaise(nextScheduleRemainingPaise),
          transactionReference || null,
          allocatedRecords.length === 0 ? idempotencyKey || null : null,
          auth.userId,
          effectiveCollectorId,
          companyName,
        ]
      );

      const collectionId = insertRes.insertId;
      const receiptNumber = `RCP-${String(collectionId).padStart(5, '0')}`;

      await conn.query(
        `UPDATE loan_repayment_schedules
         SET amount_paid = ?,
             remaining_amount = ?,
             status = ?
         WHERE id = ?`,
        [
          formatPaise(nextSchedulePaidPaise),
          formatPaise(nextScheduleRemainingPaise),
          nextScheduleStatus,
          sched.schedule_id,
        ]
      );

      if (allocatedRecords.length === 0 && typeof _afterInsertHook === 'function') {
        await _afterInsertHook(conn);
      }

      allocatedRecords.push({
        collectionId,
        receiptNumber,
        scheduleId: sched.schedule_id,
        installmentNumber: Number(sched.installment_number),
        allocPaise,
        principalPaidPaise,
        interestPaidPaise,
        nextScheduleRemainingPaise,
      });
      remainingToAllocatePaise -= allocPaise;
    }

    const [[loanAgg]] = await conn.query(
      `SELECT
         COALESCE(SUM(amount_paid), 0) AS totalPaid,
         COALESCE(SUM(remaining_amount), 0) AS outstandingAmount,
         COALESCE(SUM(
           CASE
             WHEN due_date < ? AND remaining_amount > 0 THEN remaining_amount
             ELSE 0
           END
         ), 0) AS overdueAmount
       FROM loan_repayment_schedules
       WHERE loan_id = ?`,
      [today, row.loan_id]
    );

    const loanTotalPaidPaise = parseDecimalToScaledBigInt(
      loanAgg.totalPaid,
      2,
      'Loan Total Paid'
    );
    const loanOutstandingPaise = parseDecimalToScaledBigInt(
      loanAgg.outstandingAmount,
      2,
      'Loan Outstanding Amount'
    );
    const loanOverduePaise = parseDecimalToScaledBigInt(
      loanAgg.overdueAmount,
      2,
      'Loan Overdue Amount'
    );

    const isLoanClosed = loanOutstandingPaise === 0n;
    const nextLoanStatus = isLoanClosed ? 'Closed' : 'Active';

    let runningLoanBalancePaise = loanOutstandingPaise + paymentPaise;
    for (const rec of allocatedRecords) {
      runningLoanBalancePaise -= rec.allocPaise;
      await conn.query(
        `UPDATE collections
         SET receipt_number = ?,
             remaining_loan_balance = ?
         WHERE id = ?`,
        [
          rec.receiptNumber,
          formatPaise(runningLoanBalancePaise),
          rec.collectionId,
        ]
      );
    }

    await conn.query(
      `UPDATE loans
       SET total_paid = ?,
           outstanding_amount = ?,
           overdue_amount = ?,
           status = ?,
           updated_by = ?
       WHERE id = ?`,
      [
        formatPaise(loanTotalPaidPaise),
        formatPaise(loanOutstandingPaise),
        formatPaise(loanOverduePaise),
        nextLoanStatus,
        auth.userId,
        row.loan_id,
      ]
    );

    const primaryRecord = allocatedRecords[0];
    await collectorFieldOpsService.applyConfirmedPaymentToPromisesInTx(
      {
        companyId: effectiveCompanyId,
        loanId: row.loan_id,
        paymentAmountPaise: paymentPaise,
        primaryCollectionId: primaryRecord.collectionId,
      },
      conn
    );
    const receiptSummaryList = allocatedRecords
      .map((r) => `#${r.installmentNumber} (${r.receiptNumber})`)
      .join(', ');

    await loanModel.insertAuditLog(
      {
        loanId: row.loan_id,
        actorUserId: auth.userId,
        eventType: 'COLLECTION_PAYMENT_RECORDED',
        previousStatus: 'Active',
        nextStatus: nextLoanStatus,
        summary:
          allocatedRecords.length > 1
            ? `Collected ₹${formatPaise(paymentPaise)} across ${allocatedRecords.length} installments (${receiptSummaryList}) via ${pmRow.name}.`
            : `Collected ₹${formatPaise(paymentPaise)} on installment #${primaryRecord.installmentNumber} (${primaryRecord.receiptNumber}) via ${pmRow.name}.`,
        details: {
          collectionId: primaryRecord.collectionId,
          receiptNumber: primaryRecord.receiptNumber,
          scheduleId: primaryRecord.scheduleId,
          installmentNumber: primaryRecord.installmentNumber,
          paymentAmount: Number(formatPaise(paymentPaise)),
          principalPaid: Number(
            formatPaise(
              allocatedRecords.reduce((s, r) => s + r.principalPaidPaise, 0n)
            )
          ),
          interestPaid: Number(
            formatPaise(
              allocatedRecords.reduce((s, r) => s + r.interestPaidPaise, 0n)
            )
          ),
          paymentMethod: pmRow.name,
          transactionReference: transactionReference || null,
          remainingInstallmentBalance: Number(
            formatPaise(primaryRecord.nextScheduleRemainingPaise)
          ),
          remainingLoanBalance: Number(formatPaise(loanOutstandingPaise)),
          allocations: allocatedRecords.map((r) => ({
            collectionId: r.collectionId,
            receiptNumber: r.receiptNumber,
            scheduleId: r.scheduleId,
            installmentNumber: r.installmentNumber,
            amountPaid: Number(formatPaise(r.allocPaise)),
            remainingInstallmentBalance: Number(
              formatPaise(r.nextScheduleRemainingPaise)
            ),
          })),
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    const ledgerAccount = await accountModel.resolveFinancialAccount(
      { paymentMethodId: pmRow.id, companyId: effectiveCompanyId },
      conn
    );
    if (ledgerAccount) {
      for (const rec of allocatedRecords) {
        if (rec.principalPaidPaise > 0n) {
          await accountModel.insertLedgerEntry(
            {
              companyId: effectiveCompanyId,
              transactionDate: paymentDate,
              transactionType: 'Principal Repayment',
              category: 'Principal Repayment',
              description: `Principal repayment ${row.loan_code} #${rec.installmentNumber} (${rec.receiptNumber})`,
              amountDecimal: formatPaise(rec.principalPaidPaise),
              paymentMethodId: pmRow.id,
              paymentMethodName: pmRow.name,
              accountId: ledgerAccount.id,
              sourceType: 'collection_principal',
              sourceId: rec.collectionId,
              recordedBy: auth.userId,
              ipAddress,
              userAgent,
            },
            conn
          );
        }

        if (rec.interestPaidPaise > 0n) {
          await accountModel.insertLedgerEntry(
            {
              companyId: effectiveCompanyId,
              transactionDate: paymentDate,
              transactionType: 'Income',
              category: 'Loan Interest Received',
              description: `Interest collected ${row.loan_code} #${rec.installmentNumber} (${rec.receiptNumber})`,
              amountDecimal: formatPaise(rec.interestPaidPaise),
              paymentMethodId: pmRow.id,
              paymentMethodName: pmRow.name,
              accountId: ledgerAccount.id,
              sourceType: 'collection_interest',
              sourceId: rec.collectionId,
              recordedBy: auth.userId,
              ipAddress,
              userAgent,
            },
            conn
          );
        }
      }
    }

    if (isLoanClosed) {
      await loanModel.insertAuditLog(
        {
          loanId: row.loan_id,
          actorUserId: auth.userId,
          eventType: 'LOAN_CLOSED',
          previousStatus: 'Active',
          nextStatus: 'Closed',
          summary: `Loan ${row.loan_code} paid in full and closed.`,
          ipAddress,
          userAgent,
        },
        conn
      );
    }

    await customerModel.createCustomerAuditLog(
      {
        customerId: row.customer_id,
        actorUserId: auth.userId,
        eventType: 'COLLECTION_PAYMENT_RECORDED',
        summary:
          allocatedRecords.length > 1
            ? `Payment ₹${formatPaise(paymentPaise)} recorded across ${allocatedRecords.length} installments for ${row.loan_code} (${receiptSummaryList}).`
            : `Payment ₹${formatPaise(paymentPaise)} recorded for ${row.loan_code} (Receipt ${primaryRecord.receiptNumber}).`,
        details: {
          receiptNumber: primaryRecord.receiptNumber,
          loanId: row.loan_id,
          loanCode: row.loan_code,
          installmentNumber: primaryRecord.installmentNumber,
          paymentAmount: Number(formatPaise(paymentPaise)),
          paymentMethod: pmRow.name,
          allocatedInstallmentsCount: allocatedRecords.length,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await notificationModel.syncScheduleNotificationsInTx(
      {
        companyId: effectiveCompanyId,
        scheduleIds: allocatedRecords.map((r) => r.scheduleId),
      },
      conn
    );

    if (row.customer_user_id) {
      await notificationModel.insertCustomerEventNotificationInTx(
        {
          companyId: effectiveCompanyId,
          recipientUserId: row.customer_user_id,
          notificationType: 'PAYMENT_CONFIRMATION',
          loanId: row.loan_id,
          paymentId: primaryRecord.collectionId,
          customerId: row.customer_id,
          installmentNumber: primaryRecord.installmentNumber,
          loanCode: row.loan_code,
          customerName: row.customer_name,
          title: `Payment Confirmed · ${row.loan_code} (${primaryRecord.receiptNumber})`,
          message: `Payment of ₹${formatPaise(paymentPaise)} received via ${pmRow.name} (Receipt ${primaryRecord.receiptNumber}). Remaining balance: ₹${formatPaise(loanOutstandingPaise)}.`,
          outstandingAmount: Number(formatPaise(loanOutstandingPaise)),
          eventKey: `pay:${primaryRecord.collectionId}`,
        },
        conn
      );

      if (isLoanClosed) {
        await notificationModel.insertCustomerEventNotificationInTx(
          {
            companyId: effectiveCompanyId,
            recipientUserId: row.customer_user_id,
            notificationType: 'LOAN_STATUS_UPDATE',
            loanId: row.loan_id,
            customerId: row.customer_id,
            loanCode: row.loan_code,
            customerName: row.customer_name,
            title: `Loan Closed · ${row.loan_code}`,
            message: `Congratulations! Your loan ${row.loan_code} has been paid in full and closed.`,
            outstandingAmount: 0,
            eventKey: `loan:${row.loan_id}:Closed`,
          },
          conn
        );
      }
    }

    await conn.commit();

    const receiptResults = await Promise.all(
      allocatedRecords.map((rec) =>
        collectionModel.findReceiptById(rec.collectionId)
      )
    );
    const receipts = receiptResults
      .map((item) => item?.receipt)
      .filter(Boolean);
    return {
      receipt: receipts[0],
      receipts,
      allocatedInstallmentsCount: receipts.length,
      loanClosed: isLoanClosed,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw new AppError('Duplicate payment submission detected.', 409);
    }
    throw error;
  } finally {
    conn.release();
  }
}

async function assignLoanCollector({
  loanId,
  collectorId,
  reason,
  auth,
  ipAddress,
  userAgent,
}) {
  if (!auth) {
    throw new AppError('Authentication required.', 401);
  }
  const canEditCollections =
    auth.role === 'Admin' ||
    (auth.role !== 'Collector' &&
      auth.role !== 'Customer' &&
      (await rolePermissionModel.hasRolePermission(
        auth.role,
        'collections.edit',
        undefined,
        normalizeCompanyId(auth?.companyId)
      )));
  if (!canEditCollections) {
    throw new AppError(
      'Only authorized Admin or permitted Manager users can assign collection responsibility.',
      403
    );
  }

  const updated = await loanService.assignLoanCollector({
    loanId,
    assignedCollectorId: collectorId,
    remarks: reason,
    auth,
    ipAddress,
    userAgent,
  });

  return {
    loanId: updated.loan.id,
    loanCode: updated.loan.loanCode,
    assignedCollectorId: updated.loan.assignedCollectorId,
    assignedCollectorName: updated.loan.assignedCollectorName || '',
    assignedCollectorRole: updated.loan.assignedCollectorId ? 'Collector' : '',
    loan: updated.loan,
    auditLogs: updated.auditLogs,
  };
}

module.exports = {
  getOverview,
  getOverdueInstallments,
  getPaymentHistory,
  getReceipt,
  getReceiptPdf,
  recordPayment,
  assignLoanCollector,
};
