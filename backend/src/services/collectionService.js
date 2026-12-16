const crypto = require('crypto');
const { pool } = require('../config/db');
const accountModel = require('../models/accountModel');
const collectionModel = require('../models/collectionModel');
const companyModel = require('../models/companyModel');
const customerModel = require('../models/customerModel');
const loanModel = require('../models/loanModel');
const rolePermissionModel = require('../models/rolePermissionModel');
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

function trimOptional(val, maxLen = 120) {
  if (val === undefined || val === null) return '';
  return String(val).trim().slice(0, maxLen);
}

async function resolveScopeFilters(auth, conn = pool) {
  if (!auth) {
    throw new AppError('Authentication required.', 401);
  }

  let collectorUserId = null;
  let customerIdFilter = null;

  if (auth.role === 'Customer') {
    const ownCustomer = await customerModel.findCustomerByUserId(auth.userId, conn);
    if (!ownCustomer) {
      throw new AppError('Customer profile not found.', 404);
    }
    customerIdFilter = ownCustomer.id;
  } else if (auth.role === 'Collector') {
    collectorUserId = auth.userId;
  }

  return { collectorUserId, customerIdFilter };
}

function assertLoanPaymentScope(row, auth) {
  if (!auth) {
    throw new AppError('Authentication required.', 401);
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
    const effectiveCollectorId =
      row.loan_collector_id || row.customer_collector_id || null;
    if (Number(effectiveCollectorId) !== uid) {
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

async function getActorCollectionPermissions(auth) {
  if (!auth) {
    return { canCreate: false, canEdit: false, canExport: false };
  }
  if (auth.role === 'Admin') {
    return { canCreate: true, canEdit: true, canExport: true };
  }
  if (auth.role === 'Customer') {
    return { canCreate: false, canEdit: false, canExport: false };
  }
  const granted = new Set(await rolePermissionModel.getGrantedPermissionKeys(auth.role));
  return {
    canCreate: granted.has('collections.create'),
    canEdit: granted.has('collections.edit'),
    canExport: granted.has('collections.export'),
  };
}

async function getOverview({ query = {}, auth }) {
  const scope = await resolveScopeFilters(auth);
  const today = getTodayYmd();
  const frequency = normalizeFrequencyFilter(query.frequency);
  const { periodStart, periodEnd } = getPeriodBounds(today, frequency);

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 50);

  const [summary, metadata, dailyCollections, actorPermissions] = await Promise.all([
    collectionModel.getCollectionsSummary({
      ...scope,
      today,
      periodStart,
      periodEnd,
      frequency,
    }),
    collectionModel.getCollectionMetadata(),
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
    getActorCollectionPermissions(auth),
  ]);

  return {
    today,
    frequency: frequency || 'ALL',
    periodStart,
    periodEnd,
    summary,
    metadata,
    actorPermissions,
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

  return collectionModel.listPaymentHistory({
    search: String(query.search || '').trim(),
    customerId: String(query.customerId || '').trim(),
    loanCode: String(query.loanCode || '').trim(),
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
  const found = await collectionModel.findReceiptById(parsedId);
  if (!found) {
    throw new AppError('Payment receipt not found.', 404);
  }
  assertLoanPaymentScope(
    {
      customer_user_id: found.scope.customerUserId,
      loan_collector_id: found.scope.loanCollectorId,
      customer_collector_id: found.scope.customerCollectorId,
    },
    auth
  );
  return { receipt: found.receipt };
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
  const today = getTodayYmd();

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (idempotencyKey) {
      const [existingKeyRows] = await conn.query(
        'SELECT id, receipt_number FROM collections WHERE idempotency_key = ? LIMIT 1',
        [idempotencyKey]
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
      conn
    );
    if (!row) {
      throw new AppError('Repayment installment not found.', 404);
    }

    assertLoanPaymentScope(row, auth);

    if (row.loan_status !== 'Active') {
      throw new AppError(
        `Payments can only be recorded for Active loans (current status: ${row.loan_status}).`,
        400
      );
    }

    const [[pmRow]] = await conn.query(
      `SELECT id, name
       FROM master_payment_methods
       WHERE id = ? AND is_active = 1
       LIMIT 1`,
      [paymentMethodId]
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
    if (paymentPaise > remainingPaise) {
      throw new AppError(
        `Payment amount (₹${formatPaise(paymentPaise)}) cannot exceed the remaining installment balance (₹${formatPaise(remainingPaise)}).`,
        400
      );
    }

    const prevPaidPaise = parseDecimalToScaledBigInt(
      row.amount_paid,
      2,
      'Previous Paid Amount'
    );
    const interestDuePaise = parseDecimalToScaledBigInt(
      row.interest_due,
      2,
      'Interest Due'
    );

    const [[priorSplit]] = await conn.query(
      `SELECT
         COALESCE(SUM(interest_paid), 0) AS prevInterestPaid
       FROM collections
       WHERE schedule_id = ?`,
      [scheduleId]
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
      paymentPaise <= interestRemainingPaise
        ? paymentPaise
        : interestRemainingPaise;
    const principalPaidPaise = paymentPaise - interestPaidPaise;

    const nextSchedulePaidPaise = prevPaidPaise + paymentPaise;
    const nextScheduleRemainingPaise = remainingPaise - paymentPaise;
    const nextScheduleStatus =
      nextScheduleRemainingPaise === 0n ? 'Paid' : 'Partial';

    const company = await companyModel.findPrimaryCompany();
    const companyName = company?.company_name || 'Loan Pro Management';
    const effectiveCollectorId =
      row.loan_collector_id || row.customer_collector_id || null;

    const tempReceipt = `TMP-${crypto.randomUUID()}`.slice(0, 40);
    const [insertRes] = await conn.query(
      `INSERT INTO collections (
        receipt_number, loan_id, schedule_id, customer_id, payment_method_id,
        loan_code, payment_method_name, installment_number, payment_date,
        principal_paid, interest_paid, penalty_paid, amount_paid, total_paid,
        remaining_installment_balance, remaining_loan_balance,
        transaction_reference, idempotency_key, recorded_by,
        collector_id_snapshot, company_name_snapshot
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0.00, ?, ?, ?, 0.00, ?, ?, ?, ?, ?)`,
      [
        tempReceipt,
        row.loan_id,
        scheduleId,
        row.customer_id,
        pmRow.id,
        row.loan_code,
        pmRow.name,
        row.installment_number,
        paymentDate,
        formatPaise(principalPaidPaise),
        formatPaise(interestPaidPaise),
        formatPaise(paymentPaise),
        formatPaise(paymentPaise),
        formatPaise(nextScheduleRemainingPaise),
        transactionReference || null,
        idempotencyKey || null,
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
        scheduleId,
      ]
    );

    if (typeof _afterInsertHook === 'function') {
      await _afterInsertHook(conn);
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

    await conn.query(
      `UPDATE collections
       SET receipt_number = ?,
           remaining_loan_balance = ?
       WHERE id = ?`,
      [receiptNumber, formatPaise(loanOutstandingPaise), collectionId]
    );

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

    await loanModel.insertAuditLog(
      {
        loanId: row.loan_id,
        actorUserId: auth.userId,
        eventType: 'COLLECTION_PAYMENT_RECORDED',
        previousStatus: 'Active',
        nextStatus: nextLoanStatus,
        summary: `Collected ₹${formatPaise(paymentPaise)} on installment #${row.installment_number} (${receiptNumber}) via ${pmRow.name}.`,
        details: {
          collectionId,
          receiptNumber,
          scheduleId,
          installmentNumber: Number(row.installment_number),
          paymentAmount: Number(formatPaise(paymentPaise)),
          principalPaid: Number(formatPaise(principalPaidPaise)),
          interestPaid: Number(formatPaise(interestPaidPaise)),
          paymentMethod: pmRow.name,
          transactionReference: transactionReference || null,
          remainingInstallmentBalance: Number(formatPaise(nextScheduleRemainingPaise)),
          remainingLoanBalance: Number(formatPaise(loanOutstandingPaise)),
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    const ledgerAccount = await accountModel.resolveFinancialAccount(
      { paymentMethodId: pmRow.id },
      conn
    );
    if (ledgerAccount) {
      if (principalPaidPaise > 0n) {
        await accountModel.insertLedgerEntry(
          {
            transactionDate: paymentDate,
            transactionType: 'Principal Repayment',
            category: 'Principal Repayment',
            description: `Principal repayment ${row.loan_code} #${row.installment_number} (${receiptNumber})`,
            amountDecimal: formatPaise(principalPaidPaise),
            paymentMethodId: pmRow.id,
            paymentMethodName: pmRow.name,
            accountId: ledgerAccount.id,
            sourceType: 'collection_principal',
            sourceId: collectionId,
            recordedBy: auth.userId,
            ipAddress,
            userAgent,
          },
          conn
        );
      }

      if (interestPaidPaise > 0n) {
        await accountModel.insertLedgerEntry(
          {
            transactionDate: paymentDate,
            transactionType: 'Income',
            category: 'Loan Interest Received',
            description: `Interest collected ${row.loan_code} #${row.installment_number} (${receiptNumber})`,
            amountDecimal: formatPaise(interestPaidPaise),
            paymentMethodId: pmRow.id,
            paymentMethodName: pmRow.name,
            accountId: ledgerAccount.id,
            sourceType: 'collection_interest',
            sourceId: collectionId,
            recordedBy: auth.userId,
            ipAddress,
            userAgent,
          },
          conn
        );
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
        summary: `Payment ₹${formatPaise(paymentPaise)} recorded for ${row.loan_code} (Receipt ${receiptNumber}).`,
        details: {
          receiptNumber,
          loanId: row.loan_id,
          loanCode: row.loan_code,
          installmentNumber: Number(row.installment_number),
          paymentAmount: Number(formatPaise(paymentPaise)),
          paymentMethod: pmRow.name,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();

    const created = await collectionModel.findReceiptById(collectionId);
    return {
      receipt: created.receipt,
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
      (await rolePermissionModel.hasRolePermission(auth.role, 'collections.edit')));
  if (!canEditCollections) {
    throw new AppError(
      'Only authorized Admin or permitted Manager users can assign collection responsibility.',
      403
    );
  }

  const parsedLoanId = parsePositiveId(loanId, 'Loan ID');
  const parsedCollectorId = parsePositiveId(collectorId, 'Staff User');
  const cleanReason =
    trimOptional(reason, 255) || 'Loan collection responsibility updated';

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [loanRows] = await conn.query(
      `SELECT id, loan_code, status, customer_id, assigned_collector_id
       FROM loans
       WHERE id = ?
       LIMIT 1
       FOR UPDATE`,
      [parsedLoanId]
    );
    const loan = loanRows[0];
    if (!loan) {
      throw new AppError('Loan record not found.', 404);
    }

    const staff = await customerModel.findCollectorById(parsedCollectorId, conn);
    if (!staff || staff.role === 'Customer') {
      throw new AppError(
        'Selected user must be an active Staff account.',
        400
      );
    }
    if (staff.status !== 'Active') {
      throw new AppError(
        `Staff member "${staff.full_name}" is ${staff.status.toLowerCase()} and cannot be assigned.`,
        400
      );
    }

    await conn.query(
      `UPDATE loans
       SET assigned_collector_id = ?,
           updated_by = ?
       WHERE id = ?`,
      [parsedCollectorId, auth.userId, parsedLoanId]
    );

    await loanModel.insertAuditLog(
      {
        loanId: parsedLoanId,
        actorUserId: auth.userId,
        eventType: 'LOAN_COLLECTOR_ASSIGNED',
        previousStatus: loan.status,
        nextStatus: loan.status,
        summary: `Assigned collection responsibility for ${loan.loan_code} to ${staff.full_name} (${staff.role}) — ${cleanReason}`,
        details: {
          collectorId: staff.id,
          collectorName: staff.full_name,
          collectorRole: staff.role,
          previousCollectorId: loan.assigned_collector_id || null,
          reason: cleanReason,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
    return {
      loanId: parsedLoanId,
      loanCode: loan.loan_code,
      assignedCollectorId: staff.id,
      assignedCollectorName: staff.full_name,
      assignedCollectorRole: staff.role,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  getOverview,
  getOverdueInstallments,
  getPaymentHistory,
  getReceipt,
  recordPayment,
  assignLoanCollector,
};
