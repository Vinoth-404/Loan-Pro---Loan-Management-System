const notificationModel = require('../models/notificationModel');
const { getKolkataTodayYmd } = require('../utils/kolkataTime');
const { normalizeCompanyId } = require('../utils/tenantScope');
const { AppError } = require('../utils/validation');

const VALID_FILTERS = new Set([
  'all',
  'due_today',
  'overdue',
  'payment',
  'loan',
  'support',
  'pending',
  'read',
  'unread',
  'resolved',
]);

const VALID_TYPES = new Set([
  'all',
  'DUE_TODAY',
  'OVERDUE',
  'PAYMENT_CONFIRMATION',
  'LOAN_STATUS_UPDATE',
  'SUPPORT_UPDATE',
]);

// Coalesce simultaneous sync calls for the same company & Kolkata day to prevent lock contention.
const inFlightSyncs = new Map();

function parsePositiveId(rawId, label = 'ID') {
  const num = Number(rawId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}.`, 400);
  }
  return num;
}

function assertTenantAuth(auth) {
  if (!auth || !auth.userId) {
    throw new AppError('Authentication required.', 401);
  }
  const companyId = normalizeCompanyId(auth.companyId);
  if (!companyId) {
    throw new AppError('Company workspace context is required.', 403);
  }
  return {
    companyId,
    recipientUserId: Number(auth.userId),
    role: auth.role,
  };
}

async function ensureCompanyNotificationsSynced(
  companyId,
  { todayYmd = getKolkataTodayYmd() } = {}
) {
  const normalizedCompanyId = normalizeCompanyId(companyId);
  if (!normalizedCompanyId) return { synced: false };

  const key = `${normalizedCompanyId}:${todayYmd}`;
  if (inFlightSyncs.has(key)) {
    return inFlightSyncs.get(key);
  }

  const syncPromise = notificationModel
    .syncCompanyNotifications({
      companyId: normalizedCompanyId,
      todayYmd,
    })
    .finally(() => {
      if (inFlightSyncs.get(key) === syncPromise) {
        inFlightSyncs.delete(key);
      }
    });

  inFlightSyncs.set(key, syncPromise);
  return syncPromise;
}

async function listNotifications({ query = {}, auth, referenceDate } = {}) {
  const { companyId, recipientUserId } = assertTenantAuth(auth);
  const rawFilter = String(query.filter || 'all').trim().toLowerCase();
  if (!VALID_FILTERS.has(rawFilter)) {
    throw new AppError('Invalid notification filter.', 400);
  }

  const rawType = String(query.type || 'all').trim();
  const normalizedType = rawType.toLowerCase() === 'all' ? 'all' : rawType.toUpperCase();
  if (!VALID_TYPES.has(normalizedType)) {
    throw new AppError('Invalid notification type.', 400);
  }

  const rawPage = query.page === undefined || query.page === '' ? 1 : Number(query.page);
  const rawLimit = query.limit === undefined || query.limit === '' ? 15 : Number(query.limit);
  if (!Number.isInteger(rawPage) || rawPage < 1) {
    throw new AppError('Invalid page number.', 400);
  }
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 50) {
    throw new AppError('Invalid page limit (must be between 1 and 50).', 400);
  }

  const todayYmd = getKolkataTodayYmd(referenceDate || new Date());
  await ensureCompanyNotificationsSynced(companyId, { todayYmd });

  return notificationModel.listNotificationsForRecipient({
    companyId,
    recipientUserId,
    filter: rawFilter,
    type: normalizedType,
    todayYmd,
    page: rawPage,
    limit: rawLimit,
  });
}

async function getUnreadCount({ auth, referenceDate } = {}) {
  const { companyId, recipientUserId } = assertTenantAuth(auth);
  const todayYmd = getKolkataTodayYmd(referenceDate || new Date());
  await ensureCompanyNotificationsSynced(companyId, { todayYmd });

  return notificationModel.getNotificationSummaryForRecipient({
    companyId,
    recipientUserId,
    todayYmd,
  });
}

async function markAsRead({ notificationId, auth } = {}) {
  const { companyId, recipientUserId } = assertTenantAuth(auth);
  const parsedId = parsePositiveId(notificationId, 'Notification ID');

  const updated = await notificationModel.markNotificationAsRead({
    notificationId: parsedId,
    companyId,
    recipientUserId,
  });
  if (!updated) {
    throw new AppError('Notification not found.', 404);
  }

  const summary = await notificationModel.getNotificationSummaryForRecipient({
    companyId,
    recipientUserId,
  });

  return { notification: updated, summary };
}

async function markAllAsRead({ auth } = {}) {
  const { companyId, recipientUserId } = assertTenantAuth(auth);
  const updatedCount = await notificationModel.markAllNotificationsAsRead({
    companyId,
    recipientUserId,
  });
  const summary = await notificationModel.getNotificationSummaryForRecipient({
    companyId,
    recipientUserId,
  });

  return { updatedCount, summary };
}

module.exports = {
  ensureCompanyNotificationsSynced,
  listNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
};
