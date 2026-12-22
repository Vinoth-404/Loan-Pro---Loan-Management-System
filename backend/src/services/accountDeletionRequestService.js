const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const accountDeletionRequestModel = require('../models/accountDeletionRequestModel');
const companyModel = require('../models/companyModel');
const refreshTokenModel = require('../models/refreshTokenModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const superAdminModel = require('../models/superAdminModel');
const { AppError } = require('../utils/validation');

const ALLOWED_REQUEST_STATUSES = new Set([
  'all',
  'Pending',
  'Approved',
  'Rejected',
  'Cancelled',
]);

function parsePositiveId(rawId, label = 'ID') {
  const num = Number(rawId);
  if (!Number.isInteger(num) || num <= 0) {
    throw new AppError(`Invalid ${label}.`, 400);
  }
  return num;
}

function assertTenantAdmin(auth) {
  if (!auth?.userId) {
    throw new AppError('Authentication required.', 401);
  }
  if (auth.role !== 'Admin') {
    throw new AppError(
      'Only Company Admin accounts can submit or manage Admin account deletion requests.',
      403
    );
  }
}

function assertNoIdentitySpoofing(payload, auth) {
  const spoofedUserIds = [
    payload?.userId,
    payload?.requestedByUserId,
    payload?.targetUserId,
  ];
  for (const candidate of spoofedUserIds) {
    if (
      candidate !== undefined &&
      candidate !== null &&
      String(candidate).trim() !== '' &&
      Number(candidate) !== Number(auth.userId)
    ) {
      throw new AppError(
        'You can only submit an account deletion request for your own account.',
        403
      );
    }
  }

  if (
    payload?.companyId !== undefined &&
    payload?.companyId !== null &&
    String(payload.companyId).trim() !== '' &&
    auth.companyId &&
    Number(payload.companyId) !== Number(auth.companyId)
  ) {
    throw new AppError(
      'Cross-company account deletion requests are not permitted.',
      403
    );
  }
}

async function submitDeletionRequest({
  auth,
  payload = {},
  ipAddress = null,
  userAgent = null,
}) {
  assertTenantAdmin(auth);
  assertNoIdentitySpoofing(payload, auth);

  const currentPassword = String(payload?.currentPassword || '');
  const reason = String(payload?.reason ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  const confirmAcknowledged = payload?.confirmAcknowledged === true;

  if (!currentPassword) {
    throw new AppError('Current password is required.', 400);
  }
  if (reason.length < 10 || reason.length > 500) {
    throw new AppError(
      'Deletion reason must be between 10 and 500 characters.',
      400
    );
  }
  if (!confirmAcknowledged) {
    throw new AppError(
      'Please confirm that you understand the consequences of account deletion.',
      400
    );
  }

  const conn = await pool.getConnection();
  let createdRequestId;
  try {
    await conn.beginTransaction();

    const [userRows] = await conn.query(
      `SELECT id, company_id, full_name, username, role, status, password_hash
       FROM users
       WHERE id = ?
       LIMIT 1 FOR UPDATE`,
      [Number(auth.userId)]
    );
    const user = userRows[0] || null;
    if (!user) {
      throw new AppError('Admin account not found.', 404);
    }
    if (user.role !== 'Admin') {
      throw new AppError(
        'Only Company Admin accounts can submit deletion requests.',
        403
      );
    }
    if (user.status !== 'Active') {
      throw new AppError(
        'Only active Admin accounts can submit deletion requests.',
        403
      );
    }

    const companyId = Number(user.company_id || auth.companyId || 0);
    if (!companyId) {
      throw new AppError(
        'Account is not assigned to a company workspace.',
        403
      );
    }
    if (auth.companyId && Number(auth.companyId) !== companyId) {
      throw new AppError('Company workspace mismatch.', 403);
    }

    const passwordValid = await bcrypt.compare(
      currentPassword,
      user.password_hash
    );
    if (!passwordValid) {
      throw new AppError('Current password is incorrect.', 401);
    }

    const existingPending =
      await accountDeletionRequestModel.findPendingByUserId(user.id, conn, {
        forUpdate: true,
      });
    if (existingPending) {
      throw new AppError(
        'You already have a pending account deletion request.',
        409
      );
    }

    createdRequestId = await accountDeletionRequestModel.createDeletionRequest(
      {
        requestedByUserId: user.id,
        companyId,
        requestReason: reason,
      },
      conn
    );

    await rolePermissionModel.createSecurityAuditLog(
      {
        companyId,
        actorUserId: user.id,
        eventType: 'ADMIN_DELETION_REQUEST_SUBMITTED',
        targetRole: 'Admin',
        summary: `Admin "${user.username}" submitted an account deletion request (#${createdRequestId}).`,
        details: {
          requestId: createdRequestId,
          requestedByUserId: user.id,
          reason,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (
      error &&
      error.code === 'ER_DUP_ENTRY' &&
      String(error.message || '').includes('uq_admin_del_req_pending_user')
    ) {
      throw new AppError(
        'You already have a pending account deletion request.',
        409
      );
    }
    throw error;
  } finally {
    conn.release();
  }

  const request =
    await accountDeletionRequestModel.findById(createdRequestId);
  return {
    message:
      'Your account deletion request has been submitted to Super Admin for review.',
    request,
  };
}

async function getMyDeletionRequest({ auth }) {
  assertTenantAdmin(auth);
  const companyId = parsePositiveId(auth.companyId, 'company ID');
  const [request, history] = await Promise.all([
    accountDeletionRequestModel.findLatestByUserId(
      Number(auth.userId),
      companyId
    ),
    accountDeletionRequestModel.listHistoryByUserId(
      Number(auth.userId),
      companyId,
      10
    ),
  ]);

  return {
    request,
    history,
  };
}

async function cancelMyDeletionRequest({
  requestId: rawRequestId,
  auth,
  ipAddress = null,
  userAgent = null,
}) {
  assertTenantAdmin(auth);
  const requestId = parsePositiveId(rawRequestId, 'request ID');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await accountDeletionRequestModel.findById(
      requestId,
      conn,
      { forUpdate: true }
    );
    if (!existing) {
      throw new AppError('Account deletion request not found.', 404);
    }
    if (
      Number(existing.requestedByUserId) !== Number(auth.userId) ||
      Number(existing.companyId) !== Number(auth.companyId)
    ) {
      throw new AppError(
        'You can only cancel your own account deletion request.',
        403
      );
    }
    if (existing.status !== 'Pending') {
      throw new AppError(
        `Cannot cancel a request that is already ${existing.status}.`,
        409
      );
    }

    const updatedOk = await accountDeletionRequestModel.markCancelled(
      requestId,
      conn
    );
    if (!updatedOk) {
      throw new AppError(
        'Unable to cancel account deletion request. Refresh and try again.',
        409
      );
    }

    await rolePermissionModel.createSecurityAuditLog(
      {
        companyId: existing.companyId,
        actorUserId: Number(auth.userId),
        eventType: 'ADMIN_DELETION_REQUEST_CANCELLED',
        targetRole: 'Admin',
        summary: `Admin "${existing.requestedAdmin.username}" cancelled account deletion request #${requestId}.`,
        details: {
          requestId,
          previousStatus: existing.status,
          nextStatus: 'Cancelled',
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  const request = await accountDeletionRequestModel.findById(requestId);
  return {
    message: 'Account deletion request cancelled successfully.',
    request,
  };
}

async function listDeletionRequestsForSuperAdmin(query = {}) {
  const status = String(query.status || 'all').trim();
  if (!ALLOWED_REQUEST_STATUSES.has(status)) {
    throw new AppError('Invalid deletion request status filter.', 400);
  }

  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 100);
  const search = String(query.search || '').trim();

  return accountDeletionRequestModel.listRequestsForSuperAdmin({
    search,
    status,
    page,
    limit,
  });
}

async function getDeletionRequestDetailForSuperAdmin(rawRequestId) {
  const requestId = parsePositiveId(rawRequestId, 'request ID');
  const request = await accountDeletionRequestModel.findById(requestId);
  if (!request) {
    throw new AppError('Account deletion request not found.', 404);
  }

  const eligibleReplacementAdmins =
    await accountDeletionRequestModel.listEligibleReplacementAdmins(
      request.companyId,
      request.requestedByUserId
    );

  return {
    request,
    eligibleReplacementAdmins,
  };
}

async function approveDeletionRequest({
  requestId: rawRequestId,
  payload = {},
  superAdmin,
  ipAddress = null,
  userAgent = null,
}) {
  const requestId = parsePositiveId(rawRequestId, 'request ID');
  const reviewReason =
    String(payload?.reviewReason ?? payload?.reason ?? '')
      .trim()
      .replace(/\s+/g, ' ')
      .slice(0, 500) || null;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await accountDeletionRequestModel.findById(
      requestId,
      conn,
      { forUpdate: true }
    );
    if (!existing) {
      throw new AppError('Account deletion request not found.', 404);
    }
    if (existing.status !== 'Pending') {
      throw new AppError(
        `This deletion request has already been ${existing.status.toLowerCase()}.`,
        409
      );
    }

    const [companyRows] = await conn.query(
      `SELECT id, company_name, primary_admin_user_id, status
       FROM companies
       WHERE id = ?
       LIMIT 1 FOR UPDATE`,
      [existing.companyId]
    );
    const company = companyRows[0] || null;
    if (!company) {
      throw new AppError('Company record not found.', 404);
    }

    const [userRows] = await conn.query(
      `SELECT id, company_id, full_name, username, role, status
       FROM users
       WHERE id = ?
       LIMIT 1 FOR UPDATE`,
      [existing.requestedByUserId]
    );
    const targetUser = userRows[0] || null;
    if (!targetUser) {
      throw new AppError('Requested Admin user account not found.', 404);
    }
    if (
      targetUser.role !== 'Admin' ||
      Number(targetUser.company_id) !== Number(company.id)
    ) {
      throw new AppError(
        'Requested account is not an Admin in this company.',
        409
      );
    }

    const isPrimaryAdmin =
      company.primary_admin_user_id !== null &&
      company.primary_admin_user_id !== undefined &&
      Number(company.primary_admin_user_id) === Number(targetUser.id);

    let replacementPrimaryAdminId = null;
    let replacementSummary = null;

    if (isPrimaryAdmin) {
      const parsedReplacementId = Number(payload?.replacementAdminId);
      if (!Number.isInteger(parsedReplacementId) || parsedReplacementId <= 0) {
        throw new AppError(
          'Primary Admin ownership transfer is required before approving this request. Select an eligible Active Admin from the same company.',
          400
        );
      }
      if (parsedReplacementId === Number(targetUser.id)) {
        throw new AppError(
          'The requesting Primary Admin cannot be selected as their own replacement.',
          400
        );
      }

      const [replacementRows] = await conn.query(
        `SELECT id, company_id, full_name, username, role, status
         FROM users
         WHERE id = ?
         LIMIT 1 FOR UPDATE`,
        [parsedReplacementId]
      );
      const replacement = replacementRows[0] || null;
      if (!replacement) {
        throw new AppError(
          'Selected replacement Admin account was not found.',
          404
        );
      }
      if (Number(replacement.company_id) !== Number(company.id)) {
        throw new AppError(
          'Replacement Admin must belong to the same company.',
          403
        );
      }
      if (replacement.role !== 'Admin' || replacement.status !== 'Active') {
        throw new AppError(
          'Selected replacement user must be an Active Admin in the same company.',
          400
        );
      }

      const transferred = await companyModel.transferPrimaryAdminUserId(
        company.id,
        replacement.id,
        conn
      );
      if (!transferred) {
        throw new AppError(
          'Failed to transfer primary Admin ownership.',
          500
        );
      }

      replacementPrimaryAdminId = replacement.id;
      replacementSummary = {
        id: replacement.id,
        fullName: replacement.full_name,
        username: replacement.username,
      };

      await superAdminModel.insertSuperAdminAuditLog(
        {
          superAdminId: superAdmin.id,
          companyId: company.id,
          eventType: 'PRIMARY_ADMIN_TRANSFERRED',
          summary: `Transferred primary Admin ownership of "${company.company_name}" from @${targetUser.username} to @${replacement.username}.`,
          details: {
            requestId,
            previousPrimaryAdminId: targetUser.id,
            newPrimaryAdminId: replacement.id,
          },
          ipAddress,
          userAgent,
        },
        conn
      );

      await rolePermissionModel.createSecurityAuditLog(
        {
          companyId: company.id,
          actorUserId: null,
          eventType: 'PRIMARY_ADMIN_TRANSFERRED',
          targetRole: 'Admin',
          summary: `Primary Admin ownership transferred from "${targetUser.username}" to "${replacement.username}" via Super Admin approval (#${requestId}).`,
          details: {
            requestId,
            reviewedBySuperAdminId: superAdmin.id,
            previousPrimaryAdminId: targetUser.id,
            newPrimaryAdminId: replacement.id,
          },
          ipAddress,
          userAgent,
        },
        conn
      );
    }

    const deactivated =
      await accountDeletionRequestModel.deactivateAdminAccount(
        targetUser.id,
        company.id,
        conn
      );
    if (!deactivated) {
      throw new AppError('Failed to deactivate Admin account.', 500);
    }

    await refreshTokenModel.revokeAllUserRefreshTokens(targetUser.id, conn);

    const marked = await accountDeletionRequestModel.markApproved(
      {
        requestId,
        reviewedBySuperAdminId: superAdmin.id,
        reviewReason,
        replacementPrimaryAdminId,
      },
      conn
    );
    if (!marked) {
      throw new AppError(
        'Deletion request state changed concurrently. Please refresh.',
        409
      );
    }

    await superAdminModel.insertSuperAdminAuditLog(
      {
        superAdminId: superAdmin.id,
        companyId: company.id,
        eventType: 'ADMIN_DELETION_APPROVED',
        summary: `Approved Admin deletion request #${requestId} and deactivated @${targetUser.username}.`,
        details: {
          requestId,
          deactivatedAdminId: targetUser.id,
          deactivatedUsername: targetUser.username,
          replacementPrimaryAdmin: replacementSummary,
          reviewReason,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await rolePermissionModel.createSecurityAuditLog(
      {
        companyId: company.id,
        actorUserId: null,
        eventType: 'ADMIN_ACCOUNT_DEACTIVATED',
        targetRole: 'Admin',
        summary: `Admin account "${targetUser.username}" deactivated after Super Admin deletion request #${requestId} approval.`,
        details: {
          requestId,
          reviewedBySuperAdminId: superAdmin.id,
          deactivatedUserId: targetUser.id,
          replacementPrimaryAdminId,
          reviewReason,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  const request = await accountDeletionRequestModel.findById(requestId);
  return {
    message: `Account deletion request #${requestId} approved and Admin account deactivated.`,
    request,
  };
}

async function rejectDeletionRequest({
  requestId: rawRequestId,
  payload = {},
  superAdmin,
  ipAddress = null,
  userAgent = null,
}) {
  const requestId = parsePositiveId(rawRequestId, 'request ID');
  const reason = String(payload?.reason ?? payload?.reviewReason ?? '')
    .trim()
    .replace(/\s+/g, ' ');

  if (reason.length < 5 || reason.length > 500) {
    throw new AppError(
      'Rejection reason must be between 5 and 500 characters.',
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const existing = await accountDeletionRequestModel.findById(
      requestId,
      conn,
      { forUpdate: true }
    );
    if (!existing) {
      throw new AppError('Account deletion request not found.', 404);
    }
    if (existing.status !== 'Pending') {
      throw new AppError(
        `This deletion request has already been ${existing.status.toLowerCase()}.`,
        409
      );
    }

    const marked = await accountDeletionRequestModel.markRejected(
      {
        requestId,
        reviewedBySuperAdminId: superAdmin.id,
        reviewReason: reason,
      },
      conn
    );
    if (!marked) {
      throw new AppError(
        'Deletion request state changed concurrently. Please refresh.',
        409
      );
    }

    await superAdminModel.insertSuperAdminAuditLog(
      {
        superAdminId: superAdmin.id,
        companyId: existing.companyId,
        eventType: 'ADMIN_DELETION_REJECTED',
        summary: `Rejected Admin deletion request #${requestId} for @${existing.requestedAdmin.username}.`,
        details: {
          requestId,
          requestedAdminId: existing.requestedByUserId,
          reason,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await rolePermissionModel.createSecurityAuditLog(
      {
        companyId: existing.companyId,
        actorUserId: null,
        eventType: 'ADMIN_DELETION_REQUEST_REJECTED',
        targetRole: 'Admin',
        summary: `Admin account deletion request #${requestId} for "${existing.requestedAdmin.username}" was rejected.`,
        details: {
          requestId,
          reviewedBySuperAdminId: superAdmin.id,
          requestedByUserId: existing.requestedByUserId,
          reason,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  const request = await accountDeletionRequestModel.findById(requestId);
  return {
    message: `Account deletion request #${requestId} rejected.`,
    request,
  };
}

module.exports = {
  submitDeletionRequest,
  getMyDeletionRequest,
  cancelMyDeletionRequest,
  listDeletionRequestsForSuperAdmin,
  getDeletionRequestDetailForSuperAdmin,
  approveDeletionRequest,
  rejectDeletionRequest,
};
