const crypto = require('crypto');
const { pool } = require('../config/db');
const customerModel = require('../models/customerModel');
const customerSupportModel = require('../models/customerSupportModel');
const notificationModel = require('../models/notificationModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const { normalizeCompanyId } = require('../utils/tenantScope');
const { AppError } = require('../utils/validation');

function parsePositiveId(rawId, label = 'ID') {
  const num = Number(rawId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}.`, 400);
  }
  return num;
}

function trimOptional(value, maxLen = 500) {
  if (value === undefined || value === null) return '';
  const trimmed = String(value).trim();
  if (!trimmed) return '';
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}

const CATEGORY_SET = new Set(customerSupportModel.SUPPORT_CATEGORIES);
const STATUS_SET = new Set(customerSupportModel.SUPPORT_STATUSES);

function assertCompanyAuth(auth) {
  if (!auth || !auth.userId) {
    throw new AppError('Authentication required.', 401);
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

async function assertStaffSupportPermission(auth, permissionKey) {
  const { role, companyId } = assertCompanyAuth(auth);
  if (role === 'Admin') return true;
  if (role === 'Collector' || role === 'Customer') {
    throw new AppError('Access denied. Staff permission required.', 403);
  }
  const hasPerm = await rolePermissionModel.hasRolePermission(role, permissionKey, pool, companyId);
  if (!hasPerm) {
    throw new AppError(`Access denied. Missing "${permissionKey}" permission.`, 403);
  }
  return true;
}

function generateTicketCode() {
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const ts = String(Date.now()).slice(-6);
  return `TKT-${ts}-${suffix}`;
}

async function listSupportRequests({ query = {}, auth }) {
  const { companyId, userId, role } = assertCompanyAuth(auth);
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 20), 50);

  const rawStatus = trimOptional(query.status, 30) || 'all';
  if (rawStatus !== 'all' && !STATUS_SET.has(rawStatus)) {
    throw new AppError('Invalid support status filter.', 400);
  }

  const rawCategory = trimOptional(query.category, 60) || 'all';
  if (rawCategory !== 'all' && !CATEGORY_SET.has(rawCategory)) {
    throw new AppError('Invalid support category filter.', 400);
  }

  const search = trimOptional(query.search, 100);

  if (role === 'Customer') {
    const customer = await customerModel.findCustomerByUserId(userId, pool, { companyId });
    if (!customer) {
      throw new AppError('Customer profile not found.', 404);
    }

    const result = await customerSupportModel.listSupportRequests({
      companyId,
      customerId: customer.id,
      status: rawStatus,
      category: rawCategory,
      search,
      page,
      limit,
    });

    return {
      ...result,
      categories: customerSupportModel.SUPPORT_CATEGORIES,
      statuses: customerSupportModel.SUPPORT_STATUSES,
      actorPermissions: {
        canCreate: true,
        canRespond: false,
      },
    };
  }

  await assertStaffSupportPermission(auth, 'customers.view');
  const canRespond =
    role === 'Admin' ||
    (await rolePermissionModel.hasRolePermission(role, 'customers.edit', pool, companyId));

  const result = await customerSupportModel.listSupportRequests({
    companyId,
    status: rawStatus,
    category: rawCategory,
    search,
    page,
    limit,
  });

  return {
    ...result,
    categories: customerSupportModel.SUPPORT_CATEGORIES,
    statuses: customerSupportModel.SUPPORT_STATUSES,
    actorPermissions: {
      canCreate: false,
      canRespond: Boolean(canRespond),
    },
  };
}

async function createSupportRequest({ payload = {}, auth }) {
  const { companyId, userId, role } = assertCompanyAuth(auth);
  if (role !== 'Customer') {
    throw new AppError('Only customer accounts can submit customer support requests.', 403);
  }

  const category = trimOptional(payload.category, 60) || 'Other';
  if (!CATEGORY_SET.has(category)) {
    throw new AppError('Please select a valid support category.', 400);
  }

  const subject = trimOptional(payload.subject, 180);
  if (!subject || subject.length < 3) {
    throw new AppError('Subject is required (at least 3 characters).', 400);
  }

  const description = trimOptional(payload.description, 2000);
  if (!description || description.length < 10) {
    throw new AppError('Description is required (at least 10 characters).', 400);
  }

  const customer = await customerModel.findCustomerByUserId(userId, pool, { companyId });
  if (!customer) {
    throw new AppError('Customer profile not found.', 404);
  }

  const supportRequest = await customerSupportModel.createSupportRequest({
    companyId,
    customerId: customer.id,
    userId,
    ticketCode: generateTicketCode(),
    category,
    subject,
    description,
  });

  return {
    message: `Support request ${supportRequest.ticketCode} submitted successfully.`,
    supportRequest,
  };
}

async function getSupportRequestDetails({ requestId, auth }) {
  const { companyId, userId, role } = assertCompanyAuth(auth);
  const parsedId = parsePositiveId(requestId, 'Support Request ID');

  if (role === 'Customer') {
    const customer = await customerModel.findCustomerByUserId(userId, pool, { companyId });
    if (!customer) {
      throw new AppError('Customer profile not found.', 404);
    }
    const item = await customerSupportModel.findSupportRequestById(parsedId, {
      companyId,
      customerId: customer.id,
    });
    if (!item) {
      throw new AppError('Support request not found.', 404);
    }
    return { supportRequest: item };
  }

  await assertStaffSupportPermission(auth, 'customers.view');
  const item = await customerSupportModel.findSupportRequestById(parsedId, { companyId });
  if (!item) {
    throw new AppError('Support request not found.', 404);
  }
  return { supportRequest: item };
}

async function updateSupportRequest({ requestId, payload = {}, auth }) {
  const { companyId, userId } = assertCompanyAuth(auth);
  await assertStaffSupportPermission(auth, 'customers.edit');

  const parsedId = parsePositiveId(requestId, 'Support Request ID');
  const nextStatus = trimOptional(payload.status, 30);
  if (!nextStatus || !STATUS_SET.has(nextStatus)) {
    throw new AppError('Valid support status is required (Open, In Progress, Resolved, Closed).', 400);
  }

  const staffResponse = trimOptional(payload.staffResponse, 2000);
  if ((nextStatus === 'Resolved' || nextStatus === 'Closed') && !staffResponse) {
    throw new AppError('Please provide a response message before marking a request Resolved or Closed.', 400);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const existing = await customerSupportModel.findSupportRequestById(
      parsedId,
      { companyId, forUpdate: true },
      conn
    );
    if (!existing) {
      throw new AppError('Support request not found.', 404);
    }

    const updated = await customerSupportModel.updateSupportRequestInTx(
      {
        requestId: parsedId,
        companyId,
        status: nextStatus,
        staffResponse: staffResponse || existing.staffResponse || null,
        respondedBy: userId,
      },
      conn
    );

    const responseSuffix = updated.staffResponse
      ? ` Note: ${updated.staffResponse.slice(0, 180)}`
      : '';
    await notificationModel.insertCustomerEventNotificationInTx(
      {
        companyId,
        recipientUserId: updated.userId,
        notificationType: 'SUPPORT_UPDATE',
        supportRequestId: updated.id,
        customerId: updated.customerId,
        customerName: updated.customerName,
        title: `Support ${updated.ticketCode} · ${updated.status}`,
        message: `Your support request "${updated.subject}" status is now ${updated.status}.${responseSuffix}`,
        eventKey: `support:${updated.id}:${updated.status}:${Date.now()}`,
      },
      conn
    );

    await conn.commit();
    return {
      message: `Support request ${updated.ticketCode} updated to ${updated.status}.`,
      supportRequest: updated,
    };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
}

module.exports = {
  listSupportRequests,
  createSupportRequest,
  getSupportRequestDetails,
  updateSupportRequest,
};
