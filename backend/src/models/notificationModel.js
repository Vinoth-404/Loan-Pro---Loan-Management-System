const { pool } = require('../config/db');
const { formatDateOnly, getKolkataTodayYmd } = require('../utils/kolkataTime');

const LOCK_DEADLOCK_CODES = new Set(['ER_LOCK_DEADLOCK', 'ER_LOCK_WAIT_TIMEOUT']);

async function withDeadlockRetry(fn, maxAttempts = 3) {
  let attempt = 0;
  while (true) {
    attempt += 1;
    try {
      return await fn();
    } catch (error) {
      if (attempt < maxAttempts && LOCK_DEADLOCK_CODES.has(error?.code)) {
        await new Promise((resolve) => setTimeout(resolve, 25 * attempt));
        continue;
      }
      throw error;
    }
  }
}

function mapNotificationRow(row) {
  return {
    id: row.id,
    companyId: row.company_id,
    recipientUserId: row.recipient_user_id,
    recipientRole: row.recipient_role,
    notificationType: row.notification_type,
    loanId: row.loan_id || null,
    repaymentScheduleId: row.repayment_schedule_id || null,
    paymentId: row.payment_id || null,
    supportRequestId: row.support_request_id || null,
    customerId: row.customer_id || null,
    installmentNumber:
      row.installment_number !== null && row.installment_number !== undefined
        ? Number(row.installment_number)
        : null,
    loanCode: row.loan_code || '',
    customerName: row.customer_name,
    title: row.title,
    message: row.message,
    outstandingAmount: Number(row.outstanding_amount || 0),
    dueDate: row.due_date ? formatDateOnly(row.due_date) : null,
    reminderDate: formatDateOnly(row.reminder_date),
    isRead: Boolean(row.is_read),
    status: row.status,
    createdAt: row.created_at,
    readAt: row.read_at || null,
    resolvedAt: row.resolved_at || null,
  };
}

/**
 * Resolves settled/closed/cancelled/reassigned notifications, refreshes partial-payment
 * balances on active rows, and inserts missing DUE_TODAY / OVERDUE reminders for one company.
 * Safe under concurrent execution via UNIQUE(recipient_user_id, repayment_schedule_id, notification_type, reminder_date).
 */
async function syncCompanyNotifications(
  { companyId, todayYmd = getKolkataTodayYmd() },
  targetPool = pool
) {
  if (!companyId) return { synced: false };

  return withDeadlockRetry(async () => {
    // 1. Resolve active notifications whose installment is paid, waived, non-active loan, or reassigned collector
    await targetPool.query(
      `UPDATE user_notifications un
       INNER JOIN loan_repayment_schedules s ON un.repayment_schedule_id = s.id
       INNER JOIN loans l ON un.loan_id = l.id
       INNER JOIN users u ON un.recipient_user_id = u.id
       SET un.status = 'RESOLVED',
           un.outstanding_amount = GREATEST(0.00, COALESCE(s.remaining_amount, 0.00)),
           un.resolved_at = COALESCE(un.resolved_at, NOW())
       WHERE un.company_id = ?
         AND un.notification_type IN ('DUE_TODAY', 'OVERDUE')
         AND un.status = 'ACTIVE'
         AND (
           s.remaining_amount <= 0
           OR s.status = 'Waived'
           OR l.status <> 'Active'
           OR u.status <> 'Active'
           OR (
             un.recipient_role = 'Collector'
             AND COALESCE(l.assigned_collector_id, 0) <> un.recipient_user_id
           )
         )`,
      [companyId]
    );

    // 2. Keep active notification outstanding amount & message synchronized after partial payments
    await targetPool.query(
      `UPDATE user_notifications un
       INNER JOIN loan_repayment_schedules s ON un.repayment_schedule_id = s.id
       INNER JOIN loans l ON un.loan_id = l.id
       SET un.outstanding_amount = s.remaining_amount,
           un.message = CASE
             WHEN un.recipient_role = 'Customer' AND un.notification_type = 'DUE_TODAY' THEN CONCAT(
               un.loan_code, ' Installment #', un.installment_number,
               ' is due today. Remaining: ₹', FORMAT(s.remaining_amount, 2)
             )
             WHEN un.recipient_role = 'Customer' THEN CONCAT(
               un.loan_code, ' Installment #', un.installment_number,
               ' was due on ', DATE_FORMAT(s.due_date, '%d %b %Y'),
               '. Remaining: ₹', FORMAT(s.remaining_amount, 2)
             )
             WHEN un.notification_type = 'DUE_TODAY' THEN CONCAT(
               un.customer_name, ' (', un.loan_code, ' #', un.installment_number,
               ') is due today. Remaining: ₹', FORMAT(s.remaining_amount, 2)
             )
             ELSE CONCAT(
               un.customer_name, ' (', un.loan_code, ' #', un.installment_number,
               ') overdue since ', DATE_FORMAT(s.due_date, '%d %b %Y'),
               '. Remaining: ₹', FORMAT(s.remaining_amount, 2)
             )
           END
       WHERE un.company_id = ?
         AND un.notification_type IN ('DUE_TODAY', 'OVERDUE')
         AND un.status = 'ACTIVE'
         AND l.status = 'Active'
         AND s.remaining_amount > 0
         AND un.outstanding_amount <> s.remaining_amount`,
      [companyId]
    );

    // 3a. Admin & Manager company-wide reminders (Due Today & Overdue only)
    await targetPool.query(
      `INSERT IGNORE INTO user_notifications (
         company_id, recipient_user_id, recipient_role, notification_type,
         loan_id, repayment_schedule_id, customer_id, installment_number,
         loan_code, customer_name, title, message, outstanding_amount,
         due_date, reminder_date
       )
       SELECT
         l.company_id,
         u.id,
         u.role,
         CASE WHEN s.due_date = ? THEN 'DUE_TODAY' ELSE 'OVERDUE' END AS notification_type,
         l.id,
         s.id,
         c.id,
         s.installment_number,
         l.loan_code,
         cu.full_name,
         CASE
           WHEN s.due_date = ? THEN CONCAT('Due Today · ', l.loan_code, ' #', s.installment_number)
           ELSE CONCAT('Overdue · ', l.loan_code, ' #', s.installment_number)
         END AS title,
         CASE
           WHEN s.due_date = ? THEN CONCAT(
             cu.full_name, ' (', l.loan_code, ' #', s.installment_number,
             ') is due today. Remaining: ₹', FORMAT(s.remaining_amount, 2)
           )
           ELSE CONCAT(
             cu.full_name, ' (', l.loan_code, ' #', s.installment_number,
             ') overdue since ', DATE_FORMAT(s.due_date, '%d %b %Y'),
             '. Remaining: ₹', FORMAT(s.remaining_amount, 2)
           )
         END AS message,
         s.remaining_amount,
         s.due_date,
         ?
       FROM loan_repayment_schedules s
       INNER JOIN loans l ON s.loan_id = l.id
       INNER JOIN customers c ON l.customer_id = c.id
       INNER JOIN users cu ON c.user_id = cu.id
       INNER JOIN users u
         ON u.company_id = l.company_id
        AND u.role IN ('Admin', 'Manager')
        AND u.status = 'Active'
       WHERE l.company_id = ?
         AND l.status = 'Active'
         AND s.remaining_amount > 0
         AND s.status <> 'Waived'
         AND s.due_date <= ?`,
      [todayYmd, todayYmd, todayYmd, todayYmd, companyId, todayYmd]
    );

    // 3b. Collector reminders strictly for assigned loans (never unassigned)
    await targetPool.query(
      `INSERT IGNORE INTO user_notifications (
         company_id, recipient_user_id, recipient_role, notification_type,
         loan_id, repayment_schedule_id, customer_id, installment_number,
         loan_code, customer_name, title, message, outstanding_amount,
         due_date, reminder_date
       )
       SELECT
         l.company_id,
         u.id,
         u.role,
         CASE WHEN s.due_date = ? THEN 'DUE_TODAY' ELSE 'OVERDUE' END AS notification_type,
         l.id,
         s.id,
         c.id,
         s.installment_number,
         l.loan_code,
         cu.full_name,
         CASE
           WHEN s.due_date = ? THEN CONCAT('Due Today · ', l.loan_code, ' #', s.installment_number)
           ELSE CONCAT('Overdue · ', l.loan_code, ' #', s.installment_number)
         END AS title,
         CASE
           WHEN s.due_date = ? THEN CONCAT(
             cu.full_name, ' (', l.loan_code, ' #', s.installment_number,
             ') is due today. Remaining: ₹', FORMAT(s.remaining_amount, 2)
           )
           ELSE CONCAT(
             cu.full_name, ' (', l.loan_code, ' #', s.installment_number,
             ') overdue since ', DATE_FORMAT(s.due_date, '%d %b %Y'),
             '. Remaining: ₹', FORMAT(s.remaining_amount, 2)
           )
         END AS message,
         s.remaining_amount,
         s.due_date,
         ?
       FROM loan_repayment_schedules s
       INNER JOIN loans l ON s.loan_id = l.id
       INNER JOIN customers c ON l.customer_id = c.id
       INNER JOIN users cu ON c.user_id = cu.id
       INNER JOIN users u
         ON u.id = l.assigned_collector_id
        AND u.company_id = l.company_id
        AND u.role = 'Collector'
        AND u.status = 'Active'
       WHERE l.company_id = ?
         AND l.status = 'Active'
         AND s.remaining_amount > 0
         AND s.status <> 'Waived'
         AND s.due_date <= ?`,
      [todayYmd, todayYmd, todayYmd, todayYmd, companyId, todayYmd]
    );

    // 3c. Customer self-reminders strictly for own active installments
    await targetPool.query(
      `INSERT IGNORE INTO user_notifications (
         company_id, recipient_user_id, recipient_role, notification_type,
         loan_id, repayment_schedule_id, customer_id, installment_number,
         loan_code, customer_name, title, message, outstanding_amount,
         due_date, reminder_date
       )
       SELECT
         l.company_id,
         u.id,
         u.role,
         CASE WHEN s.due_date = ? THEN 'DUE_TODAY' ELSE 'OVERDUE' END AS notification_type,
         l.id,
         s.id,
         c.id,
         s.installment_number,
         l.loan_code,
         cu.full_name,
         CASE
           WHEN s.due_date = ? THEN CONCAT('Due Today · ', l.loan_code, ' #', s.installment_number)
           ELSE CONCAT('Overdue · ', l.loan_code, ' #', s.installment_number)
         END AS title,
         CASE
           WHEN s.due_date = ? THEN CONCAT(
             l.loan_code, ' Installment #', s.installment_number,
             ' is due today. Remaining: ₹', FORMAT(s.remaining_amount, 2)
           )
           ELSE CONCAT(
             l.loan_code, ' Installment #', s.installment_number,
             ' was due on ', DATE_FORMAT(s.due_date, '%d %b %Y'),
             '. Remaining: ₹', FORMAT(s.remaining_amount, 2)
           )
         END AS message,
         s.remaining_amount,
         s.due_date,
         ?
       FROM loan_repayment_schedules s
       INNER JOIN loans l ON s.loan_id = l.id
       INNER JOIN customers c ON l.customer_id = c.id
       INNER JOIN users cu ON c.user_id = cu.id
       INNER JOIN users u
         ON u.id = c.user_id
        AND u.company_id = l.company_id
        AND u.role = 'Customer'
        AND u.status = 'Active'
       WHERE l.company_id = ?
         AND l.status = 'Active'
         AND s.remaining_amount > 0
         AND s.status <> 'Waived'
         AND s.due_date <= ?`,
      [todayYmd, todayYmd, todayYmd, todayYmd, companyId, todayYmd]
    );

    return { synced: true, reminderDate: todayYmd };
  });
}

/**
 * Synchronizes active notification rows right after collection payments commit inside
 * the payment DB transaction (`conn`), resolving settled installments immediately
 * and updating partial-payment balances atomically.
 */
async function syncScheduleNotificationsInTx(
  { companyId, scheduleIds = [] },
  conn
) {
  const uniqueIds = Array.from(
    new Set(scheduleIds.map((id) => Number(id)).filter((id) => Number.isInteger(id) && id > 0))
  );
  if (!companyId || uniqueIds.length === 0) return;

  const placeholders = uniqueIds.map(() => '?').join(', ');

  // Resolve settled, waived, or non-active loan schedules
  await conn.query(
    `UPDATE user_notifications un
     INNER JOIN loan_repayment_schedules s ON un.repayment_schedule_id = s.id
     INNER JOIN loans l ON un.loan_id = l.id
     SET un.status = 'RESOLVED',
         un.outstanding_amount = GREATEST(0.00, COALESCE(s.remaining_amount, 0.00)),
         un.resolved_at = COALESCE(un.resolved_at, NOW())
     WHERE un.company_id = ?
       AND un.repayment_schedule_id IN (${placeholders})
       AND un.status = 'ACTIVE'
       AND (
         s.remaining_amount <= 0
         OR s.status = 'Waived'
         OR l.status <> 'Active'
       )`,
    [companyId, ...uniqueIds]
  );

  // Update remaining balance on partially paid still-active notifications
  await conn.query(
    `UPDATE user_notifications un
     INNER JOIN loan_repayment_schedules s ON un.repayment_schedule_id = s.id
     INNER JOIN loans l ON un.loan_id = l.id
     SET un.outstanding_amount = s.remaining_amount,
         un.message = CASE
           WHEN un.recipient_role = 'Customer' AND un.notification_type = 'DUE_TODAY' THEN CONCAT(
             un.loan_code, ' Installment #', un.installment_number,
             ' is due today. Remaining: ₹', FORMAT(s.remaining_amount, 2)
           )
           WHEN un.recipient_role = 'Customer' THEN CONCAT(
             un.loan_code, ' Installment #', un.installment_number,
             ' was due on ', DATE_FORMAT(s.due_date, '%d %b %Y'),
             '. Remaining: ₹', FORMAT(s.remaining_amount, 2)
           )
           WHEN un.notification_type = 'DUE_TODAY' THEN CONCAT(
             un.customer_name, ' (', un.loan_code, ' #', un.installment_number,
             ') is due today. Remaining: ₹', FORMAT(s.remaining_amount, 2)
           )
           ELSE CONCAT(
             un.customer_name, ' (', un.loan_code, ' #', un.installment_number,
             ') overdue since ', DATE_FORMAT(s.due_date, '%d %b %Y'),
             '. Remaining: ₹', FORMAT(s.remaining_amount, 2)
           )
         END
     WHERE un.company_id = ?
       AND un.repayment_schedule_id IN (${placeholders})
       AND un.status = 'ACTIVE'
       AND l.status = 'Active'
       AND s.remaining_amount > 0`,
    [companyId, ...uniqueIds]
  );
}

/**
 * Resolves stale Collector notifications when a loan's collector is changed or unassigned,
 * or resolves all active notifications if a loan is cancelled/closed.
 */
async function syncLoanScopeNotificationsInTx(
  { companyId, loanId, resolveAll = false, activeCollectorId = null },
  conn
) {
  if (!companyId || !loanId) return;

  if (resolveAll) {
    await conn.query(
      `UPDATE user_notifications
       SET status = 'RESOLVED',
           resolved_at = COALESCE(resolved_at, NOW())
       WHERE company_id = ?
         AND loan_id = ?
         AND notification_type IN ('DUE_TODAY', 'OVERDUE')
         AND status = 'ACTIVE'`,
      [companyId, loanId]
    );
    return;
  }

  await conn.query(
    `UPDATE user_notifications
     SET status = 'RESOLVED',
         resolved_at = COALESCE(resolved_at, NOW())
     WHERE company_id = ?
       AND loan_id = ?
       AND notification_type IN ('DUE_TODAY', 'OVERDUE')
       AND recipient_role = 'Collector'
       AND status = 'ACTIVE'
       AND recipient_user_id <> ?`,
    [companyId, loanId, activeCollectorId ? Number(activeCollectorId) : 0]
  );
}

/**
 * Inserts an idempotent customer portal event notification (PAYMENT_CONFIRMATION,
 * LOAN_STATUS_UPDATE, SUPPORT_UPDATE) using recipient_user_id + event_key.
 */
async function insertCustomerEventNotificationInTx(
  {
    companyId,
    recipientUserId,
    notificationType,
    loanId = null,
    paymentId = null,
    supportRequestId = null,
    customerId = null,
    installmentNumber = null,
    loanCode = null,
    customerName = 'Customer',
    title,
    message,
    outstandingAmount = 0,
    dueDate = null,
    reminderDate = getKolkataTodayYmd(),
    eventKey,
  },
  conn = pool
) {
  if (!companyId || !recipientUserId || !eventKey) return null;

  const [res] = await conn.query(
    `INSERT IGNORE INTO user_notifications (
       company_id, recipient_user_id, recipient_role, notification_type,
       loan_id, repayment_schedule_id, payment_id, support_request_id,
       customer_id, installment_number, loan_code, customer_name,
       title, message, outstanding_amount, due_date, reminder_date,
       event_key, is_read, status
     ) VALUES (?, ?, 'Customer', ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'ACTIVE')`,
    [
      companyId,
      recipientUserId,
      notificationType,
      loanId || null,
      paymentId || null,
      supportRequestId || null,
      customerId || null,
      installmentNumber !== null && installmentNumber !== undefined
        ? Number(installmentNumber)
        : null,
      loanCode || null,
      String(customerName || 'Customer').slice(0, 150),
      String(title || '').slice(0, 180),
      String(message || '').slice(0, 500),
      Number(outstandingAmount || 0).toFixed(2),
      dueDate || null,
      reminderDate,
      String(eventKey).slice(0, 120),
    ]
  );

  return res.insertId || null;
}

async function getNotificationSummaryForRecipient(
  { companyId, recipientUserId, todayYmd = getKolkataTodayYmd() },
  conn = pool
) {
  const [[row]] = await conn.query(
    `SELECT
       COUNT(*) AS total_count,
       COALESCE(SUM(CASE WHEN is_read = 0 AND status = 'ACTIVE' THEN 1 ELSE 0 END), 0) AS unread_count,
       COALESCE(SUM(CASE WHEN status = 'ACTIVE' AND notification_type = 'DUE_TODAY' AND due_date = ? THEN 1 ELSE 0 END), 0) AS pending_due_today_count,
       COALESCE(SUM(CASE WHEN status = 'ACTIVE' AND notification_type = 'OVERDUE' THEN 1 ELSE 0 END), 0) AS pending_overdue_count,
       COALESCE(SUM(CASE WHEN is_read = 1 THEN 1 ELSE 0 END), 0) AS read_count,
       COALESCE(SUM(CASE WHEN status = 'RESOLVED' THEN 1 ELSE 0 END), 0) AS resolved_count
     FROM user_notifications
     WHERE company_id = ?
       AND recipient_user_id = ?`,
    [todayYmd, companyId, recipientUserId]
  );

  return {
    totalCount: Number(row?.total_count || 0),
    unreadCount: Number(row?.unread_count || 0),
    pendingDueTodayCount: Number(row?.pending_due_today_count || 0),
    pendingOverdueCount: Number(row?.pending_overdue_count || 0),
    readCount: Number(row?.read_count || 0),
    resolvedCount: Number(row?.resolved_count || 0),
  };
}

async function listNotificationsForRecipient(
  {
    companyId,
    recipientUserId,
    filter = 'all',
    type = 'all',
    todayYmd = getKolkataTodayYmd(),
    page = 1,
    limit = 15,
  },
  conn = pool
) {
  const conditions = ['company_id = ?', 'recipient_user_id = ?'];
  const params = [companyId, recipientUserId];

  if (filter === 'due_today') {
    conditions.push("status = 'ACTIVE'", "notification_type = 'DUE_TODAY'", 'due_date = ?');
    params.push(todayYmd);
  } else if (filter === 'overdue') {
    conditions.push("status = 'ACTIVE'", "notification_type = 'OVERDUE'");
  } else if (filter === 'payment') {
    conditions.push("notification_type = 'PAYMENT_CONFIRMATION'");
  } else if (filter === 'loan') {
    conditions.push("notification_type = 'LOAN_STATUS_UPDATE'");
  } else if (filter === 'support') {
    conditions.push("notification_type = 'SUPPORT_UPDATE'");
  } else if (filter === 'pending') {
    conditions.push("status = 'ACTIVE'");
  } else if (filter === 'read') {
    conditions.push('is_read = 1');
  } else if (filter === 'unread') {
    conditions.push('is_read = 0', "status = 'ACTIVE'");
  } else if (filter === 'resolved') {
    conditions.push("status = 'RESOLVED'");
  }

  if (
    type === 'DUE_TODAY' ||
    type === 'OVERDUE' ||
    type === 'PAYMENT_CONFIRMATION' ||
    type === 'LOAN_STATUS_UPDATE' ||
    type === 'SUPPORT_UPDATE'
  ) {
    conditions.push('notification_type = ?');
    params.push(type);
  }

  const whereSql = conditions.join(' AND ');
  const offset = (page - 1) * limit;

  const [[[countRow]], [rows], summary] = await Promise.all([
    conn.query(
      `SELECT COUNT(*) AS total FROM user_notifications WHERE ${whereSql}`,
      params
    ),
    conn.query(
      `SELECT *
       FROM user_notifications
       WHERE ${whereSql}
       ORDER BY (status = 'ACTIVE') DESC, is_read ASC, reminder_date DESC, id DESC
       LIMIT ? OFFSET ?`,
      [...params, limit, offset]
    ),
    getNotificationSummaryForRecipient({ companyId, recipientUserId, todayYmd }, conn),
  ]);

  const total = Number(countRow?.total || 0);

  return {
    items: rows.map(mapNotificationRow),
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    },
    summary,
  };
}

async function markNotificationAsRead(
  { notificationId, companyId, recipientUserId },
  conn = pool
) {
  const [res] = await conn.query(
    `UPDATE user_notifications
     SET is_read = 1,
         read_at = COALESCE(read_at, NOW())
     WHERE id = ?
       AND company_id = ?
       AND recipient_user_id = ?`,
    [notificationId, companyId, recipientUserId]
  );

  if (res.affectedRows === 0) {
    return null;
  }

  const [[row]] = await conn.query(
    `SELECT *
     FROM user_notifications
     WHERE id = ?
       AND company_id = ?
       AND recipient_user_id = ?
     LIMIT 1`,
    [notificationId, companyId, recipientUserId]
  );
  return row ? mapNotificationRow(row) : null;
}

async function markAllNotificationsAsRead(
  { companyId, recipientUserId },
  conn = pool
) {
  const [res] = await conn.query(
    `UPDATE user_notifications
     SET is_read = 1,
         read_at = COALESCE(read_at, NOW())
     WHERE company_id = ?
       AND recipient_user_id = ?
       AND is_read = 0`,
    [companyId, recipientUserId]
  );
  return Number(res.affectedRows || 0);
}

module.exports = {
  syncCompanyNotifications,
  syncScheduleNotificationsInTx,
  syncLoanScopeNotificationsInTx,
  insertCustomerEventNotificationInTx,
  getNotificationSummaryForRecipient,
  listNotificationsForRecipient,
  markNotificationAsRead,
  markAllNotificationsAsRead,
};
