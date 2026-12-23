const crypto = require('crypto');
const fs = require('fs/promises');
const path = require('path');
const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const companyModel = require('../models/companyModel');
const companyClosureModel = require('../models/companyClosureModel');
const refreshTokenModel = require('../models/refreshTokenModel');
const superAdminModel = require('../models/superAdminModel');
const { deletePrivateFileQuietly } = require('../utils/secureFileStorage');
const { AppError } = require('../utils/validation');

const KYC_STORAGE_ROOT = path.resolve(__dirname, '../../storage/kyc');
const AADHAAR_STORAGE_ROOT = path.resolve(
  __dirname,
  '../../storage/kyc/aadhaar'
);
const COLLATERAL_STORAGE_ROOT = path.resolve(
  __dirname,
  '../../storage/loan-collaterals'
);
const DISBURSEMENT_STORAGE_ROOT = path.resolve(
  __dirname,
  '../../storage/loan-disbursements'
);

const ALLOWED_CLOSURE_REQUEST_STATUSES = new Set([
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

function resolveContainedFile(rootDir, storageKey) {
  const normalizedRoot = path.resolve(rootDir);
  const fullPath = path.resolve(normalizedRoot, String(storageKey || ''));
  if (!fullPath.startsWith(normalizedRoot + path.sep)) {
    return null;
  }
  return fullPath;
}

async function cleanupStorageRoots(storageTargets) {
  const groups = [
    [KYC_STORAGE_ROOT, storageTargets.kycKeys || []],
    [AADHAAR_STORAGE_ROOT, storageTargets.aadhaarKeys || []],
    [COLLATERAL_STORAGE_ROOT, storageTargets.collateralKeys || []],
    [DISBURSEMENT_STORAGE_ROOT, storageTargets.disbursementKeys || []],
  ];

  const parentDirs = new Set();
  for (const [root, keys] of groups) {
    for (const key of keys) {
      const fullPath = resolveContainedFile(root, key);
      if (fullPath) {
        parentDirs.add(path.dirname(fullPath));
      }
      await deletePrivateFileQuietly(root, key);
    }
  }

  for (const dir of parentDirs) {
    await fs.rmdir(dir).catch(() => {});
  }
}

async function assertPrimaryCompanyAdmin(auth, conn = pool) {
  if (!auth?.userId) {
    throw new AppError('Authentication required.', 401);
  }
  if (auth.role !== 'Admin') {
    throw new AppError(
      'Only the Primary Company Admin can manage company account closure.',
      403
    );
  }
  if (!auth.companyId) {
    throw new AppError('Company workspace context is required.', 403);
  }

  const company = await companyModel.findCompanyById(auth.companyId, conn);
  if (!company) {
    throw new AppError('Company record not found.', 404);
  }

  const isPrimaryAdmin =
    company.primary_admin_user_id !== null &&
    company.primary_admin_user_id !== undefined &&
    Number(company.primary_admin_user_id) === Number(auth.userId);

  if (!isPrimaryAdmin) {
    throw new AppError(
      'Only the Primary Registered Company Admin is authorized for company closure operations.',
      403
    );
  }

  return company;
}

function assertNoClosureSpoofing(payload, auth) {
  const spoofedUserIds = [
    payload?.userId,
    payload?.requestedByUserId,
    payload?.actorUserId,
  ];
  for (const candidate of spoofedUserIds) {
    if (
      candidate !== undefined &&
      candidate !== null &&
      String(candidate).trim() !== '' &&
      Number(candidate) !== Number(auth.userId)
    ) {
      throw new AppError(
        'Cannot submit a company closure request on behalf of another user.',
        403
      );
    }
  }
  if (
    payload?.companyId !== undefined &&
    payload?.companyId !== null &&
    String(payload.companyId).trim() !== '' &&
    Number(payload.companyId) !== Number(auth.companyId)
  ) {
    throw new AppError(
      'Cross-company closure requests are not permitted.',
      403
    );
  }
}

async function getCompanyClosureWorkspace({ auth }) {
  if (!auth?.userId || !auth?.companyId) {
    throw new AppError('Authentication required.', 401);
  }
  if (auth.role !== 'Admin') {
    throw new AppError(
      'Only Company Admin users can view company closure details.',
      403
    );
  }

  const company = await companyModel.findCompanyById(auth.companyId);
  if (!company) {
    throw new AppError('Company record not found.', 404);
  }

  const isPrimaryAdmin =
    company.primary_admin_user_id !== null &&
    company.primary_admin_user_id !== undefined &&
    Number(company.primary_admin_user_id) === Number(auth.userId);

  const [primaryAdminRows, summary, latestRequest, history, retentionPolicyDays] =
    await Promise.all([
      company.primary_admin_user_id
        ? pool.query(
            `SELECT id, full_name, username, mobile_number, email, status
             FROM users WHERE id = ? LIMIT 1`,
            [company.primary_admin_user_id]
          )
        : Promise.resolve([[]]),
      companyClosureModel.getCompanyOperationalSummary(company.id),
      companyClosureModel.findLatestByCompanyId(company.id),
      companyClosureModel.listHistoryByCompanyId(company.id, 10),
      companyClosureModel.getRetentionPolicyDays(),
    ]);

  const pa = primaryAdminRows[0]?.[0] || null;
  const effectiveStatus =
    company.status === 'Active' && latestRequest?.status === 'Pending'
      ? 'Closure Requested'
      : company.status;

  return {
    isPrimaryAdmin,
    retentionPolicyDays,
    company: {
      id: company.id,
      companyName: company.company_name,
      mobileNumber: company.mobile_number,
      email: company.email || '',
      status: company.status,
      effectiveStatus,
      lastExportVerifiedAt: company.last_export_verified_at || null,
      primaryAdmin: pa
        ? {
            id: pa.id,
            fullName: pa.full_name,
            username: pa.username,
            mobileNumber: pa.mobile_number,
            email: pa.email || '',
            status: pa.status,
          }
        : null,
    },
    stats: summary,
    latestRequest,
    history,
  };
}

async function submitClosureRequest({
  auth,
  payload = {},
  ipAddress = null,
  userAgent = null,
}) {
  assertNoClosureSpoofing(payload, auth);

  const reason = String(payload?.reason ?? '')
    .trim()
    .replace(/\s+/g, ' ');
  const confirmedCompanyName = String(
    payload?.confirmedCompanyName ?? ''
  ).trim();
  const currentPassword = String(payload?.currentPassword || '');
  const confirmAcknowledged = payload?.confirmAcknowledged === true;

  if (reason.length < 10 || reason.length > 500) {
    throw new AppError(
      'Closure reason must be between 10 and 500 characters.',
      400
    );
  }
  if (!confirmedCompanyName) {
    throw new AppError(
      'Please type your exact company name to confirm closure.',
      400
    );
  }
  if (!currentPassword) {
    throw new AppError('Current Admin password is required.', 400);
  }
  if (!confirmAcknowledged) {
    throw new AppError(
      'You must acknowledge the consequences before submitting a company closure request.',
      400
    );
  }

  const conn = await pool.getConnection();
  let createdId;
  try {
    await conn.beginTransaction();

    const company = await assertPrimaryCompanyAdmin(auth, conn);

    // Lock company row
    const [[lockedCompany]] = await conn.query(
      `SELECT id, company_name, status
       FROM companies
       WHERE id = ?
       LIMIT 1 FOR UPDATE`,
      [company.id]
    );
    if (!lockedCompany || lockedCompany.status !== 'Active') {
      throw new AppError(
        `Company closure can only be requested when status is Active (current: ${lockedCompany?.status || 'Unknown'}).`,
        409
      );
    }

    if (confirmedCompanyName !== lockedCompany.company_name) {
      throw new AppError(
        'Confirmed company name does not match your registered company name.',
        400
      );
    }

    const [userRows] = await conn.query(
      `SELECT id, password_hash, role, status
       FROM users
       WHERE id = ? AND company_id = ?
       LIMIT 1 FOR UPDATE`,
      [auth.userId, company.id]
    );
    const adminUser = userRows[0];
    if (!adminUser || adminUser.status !== 'Active' || adminUser.role !== 'Admin') {
      throw new AppError('Active Primary Company Admin account not found.', 403);
    }

    const matches = await bcrypt.compare(currentPassword, adminUser.password_hash);
    if (!matches) {
      throw new AppError('Current password is incorrect.', 401);
    }

    const existingPending = await companyClosureModel.findPendingByCompanyId(
      company.id,
      conn,
      { forUpdate: true }
    );
    if (existingPending) {
      throw new AppError(
        'A pending company closure request already exists for your company.',
        409
      );
    }

    const summary = await companyClosureModel.getCompanyOperationalSummary(
      company.id,
      conn
    );

    createdId = await companyClosureModel.createClosureRequest(
      {
        companyId: company.id,
        requestedByUserId: auth.userId,
        requestReason: reason,
        confirmedCompanyName,
        summary,
      },
      conn
    );

    await companyClosureModel.insertClosureAuditLog(
      {
        companyId: company.id,
        action: 'CLOSURE_REQUEST_SUBMITTED',
        actorUserId: auth.userId,
        actorRole: 'Company Admin',
        previousStatus: lockedCompany.status,
        nextStatus: 'Closure Requested',
        summary: `Primary Admin submitted company closure request #${createdId}.`,
        details: { requestId: createdId, reason },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error?.code === 'ER_DUP_ENTRY') {
      throw new AppError(
        'A pending company closure request already exists for your company.',
        409
      );
    }
    throw error;
  } finally {
    conn.release();
  }

  return companyClosureModel.findById(createdId);
}

async function withdrawClosureRequest({
  requestId,
  auth,
  ipAddress = null,
  userAgent = null,
}) {
  const parsedId = parsePositiveId(requestId, 'Request ID');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const company = await assertPrimaryCompanyAdmin(auth, conn);

    const request = await companyClosureModel.findById(parsedId, conn, {
      forUpdate: true,
    });
    if (!request || Number(request.companyId) !== Number(company.id)) {
      throw new AppError('Company closure request not found.', 404);
    }
    if (request.status !== 'Pending') {
      throw new AppError(
        `Only pending requests can be withdrawn (current status: ${request.status}).`,
        409
      );
    }

    const updated = await companyClosureModel.markWithdrawn(parsedId, conn);
    if (!updated) {
      throw new AppError('Unable to withdraw closure request.', 409);
    }

    await companyClosureModel.insertClosureAuditLog(
      {
        companyId: company.id,
        action: 'CLOSURE_REQUEST_WITHDRAWN',
        actorUserId: auth.userId,
        actorRole: 'Company Admin',
        previousStatus: 'Closure Requested',
        nextStatus: company.status,
        summary: `Primary Admin withdrew company closure request #${parsedId}.`,
        details: { requestId: parsedId },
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

  return companyClosureModel.findById(parsedId);
}

async function acknowledgeRejection({ requestId, auth }) {
  const parsedId = parsePositiveId(requestId, 'Request ID');
  const company = await assertPrimaryCompanyAdmin(auth);
  const ok = await companyClosureModel.acknowledgeRejection(parsedId, company.id);
  if (!ok) {
    throw new AppError('Rejected closure request not found.', 404);
  }
  return companyClosureModel.findById(parsedId);
}

async function generateCompanyDataExport({
  companyId,
  actorUserId = null,
  actorSuperAdminId = null,
  actorRole,
  ipAddress = null,
  userAgent = null,
}) {
  const company = await companyModel.findCompanyById(companyId);
  if (!company) {
    throw new AppError('Company record not found.', 404);
  }
  if (company.status === 'Permanently Deleted') {
    throw new AppError(
      'Data export is unavailable because this company has been permanently deleted.',
      409
    );
  }

  const exportPayload = await companyClosureModel.collectSanitizedCompanyExportData(
    company.id
  );
  const jsonString = JSON.stringify(exportPayload, null, 2);
  const checksum = crypto
    .createHash('sha256')
    .update(jsonString, 'utf8')
    .digest('hex');

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query(
      `UPDATE companies
       SET last_export_generated_at = NOW(),
           last_export_verified_at = NOW(),
           last_export_checksum = ?
       WHERE id = ?`,
      [checksum, company.id]
    );

    await companyClosureModel.insertClosureAuditLog(
      {
        companyId: company.id,
        action: 'COMPANY_DATA_EXPORT_GENERATED',
        actorUserId,
        actorSuperAdminId,
        actorRole,
        previousStatus: company.status,
        nextStatus: company.status,
        summary: `Verified company data export generated (SHA-256: ${checksum.slice(0, 12)}...).`,
        details: {
          checksum,
          byteSize: Buffer.byteLength(jsonString, 'utf8'),
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    if (actorSuperAdminId) {
      await superAdminModel.insertSuperAdminAuditLog(
        {
          superAdminId: actorSuperAdminId,
          companyId: company.id,
          eventType: 'COMPANY_DATA_EXPORT_GENERATED',
          summary: `Generated & verified company data export for "${company.company_name}".`,
          details: { checksum },
          ipAddress,
          userAgent,
        },
        conn
      );
    }

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  const safeSlug = String(company.company_name || `company-${company.id}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || `company-${company.id}`;

  return {
    fileName: `loan-pro-company-export-${safeSlug}-${company.id}.json`,
    checksum,
    generatedAt: exportPayload.exportedAt,
    payload: exportPayload,
    jsonString,
  };
}

async function exportCompanyDataForAdmin({
  auth,
  ipAddress = null,
  userAgent = null,
}) {
  const company = await assertPrimaryCompanyAdmin(auth);
  return generateCompanyDataExport({
    companyId: company.id,
    actorUserId: auth.userId,
    actorRole: 'Company Admin',
    ipAddress,
    userAgent,
  });
}

async function exportCompanyDataForSuperAdmin({
  companyId,
  superAdmin,
  ipAddress = null,
  userAgent = null,
}) {
  const parsedId = parsePositiveId(companyId, 'Company ID');
  return generateCompanyDataExport({
    companyId: parsedId,
    actorSuperAdminId: superAdmin.id,
    actorRole: 'Super Admin',
    ipAddress,
    userAgent,
  });
}

// ---------- Super Admin Review & Lifecycle Management ----------

async function listClosureRequestsForSuperAdmin(query = {}) {
  const status = String(query.status || 'all').trim();
  if (!ALLOWED_CLOSURE_REQUEST_STATUSES.has(status)) {
    throw new AppError('Invalid closure request status filter.', 400);
  }
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(Math.max(1, Number(query.limit) || 15), 100);
  const search = String(query.search || '').trim();

  const data = await companyClosureModel.listForSuperAdmin({
    status,
    search,
    page,
    limit,
  });
  const retentionPolicyDays = await companyClosureModel.getRetentionPolicyDays();
  return { ...data, retentionPolicyDays };
}

async function getClosureRequestDetailForSuperAdmin(requestId) {
  const parsedId = parsePositiveId(requestId, 'Request ID');
  const request = await companyClosureModel.findById(parsedId);
  if (!request) {
    throw new AppError('Company closure request not found.', 404);
  }

  const [summary, retentionPolicyDays, auditLogs] = await Promise.all([
    companyClosureModel.getCompanyOperationalSummary(request.companyId),
    companyClosureModel.getRetentionPolicyDays(),
    companyClosureModel.listClosureAuditLogs(request.companyId, 25),
  ]);

  const warnings = [];
  if (summary.activeUsers > 0) {
    warnings.push({
      code: 'ACTIVE_USERS',
      label: `${summary.activeUsers} active user(s) will immediately lose access.`,
    });
  }
  if (summary.activeLoansCount > 0 || summary.outstandingLoanAmount > 0) {
    warnings.push({
      code: 'OUTSTANDING_LOANS',
      label: `${summary.activeLoansCount} active loan(s) with ₹${summary.outstandingLoanAmount.toFixed(2)} outstanding.`,
    });
  }
  if (summary.unpaidInstallmentsCount > 0) {
    warnings.push({
      code: 'UNPAID_COLLECTIONS',
      label: `${summary.unpaidInstallmentsCount} unpaid collection installment(s) (₹${summary.unpaidInstallmentsAmount.toFixed(2)} remaining).`,
    });
  }
  if (summary.pendingPipelineLoansCount > 0) {
    warnings.push({
      code: 'PENDING_LOANS',
      label: `${summary.pendingPipelineLoansCount} loan application(s)/disbursement(s) pending completion.`,
    });
  }
  if (summary.financialAccountsBalance !== 0) {
    warnings.push({
      code: 'ACCOUNT_BALANCES',
      label: `Ledger accounts hold a combined recorded balance of ₹${summary.financialAccountsBalance.toFixed(2)}.`,
    });
  }

  return {
    request,
    summary,
    warnings,
    retentionPolicyDays,
    auditLogs,
  };
}

async function rejectClosureRequest({
  requestId,
  superAdmin,
  payload = {},
  ipAddress = null,
  userAgent = null,
}) {
  const parsedId = parsePositiveId(requestId, 'Request ID');
  const rejectionReason = String(
    payload?.rejectionReason ?? payload?.reason ?? ''
  )
    .trim()
    .replace(/\s+/g, ' ');

  if (rejectionReason.length < 5 || rejectionReason.length > 500) {
    throw new AppError(
      'Rejection reason is required (5 to 500 characters).',
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const request = await companyClosureModel.findById(parsedId, conn, {
      forUpdate: true,
    });
    if (!request) {
      throw new AppError('Company closure request not found.', 404);
    }
    if (request.status !== 'Pending') {
      throw new AppError(
        `Cannot reject a request that is already ${request.status}.`,
        409
      );
    }

    const updated = await companyClosureModel.markRejected(
      {
        requestId: parsedId,
        reviewedBySuperAdminId: superAdmin.id,
        rejectionReason,
      },
      conn
    );
    if (!updated) {
      throw new AppError('Closure request status changed concurrently.', 409);
    }

    await companyClosureModel.insertClosureAuditLog(
      {
        companyId: request.companyId,
        action: 'CLOSURE_REQUEST_REJECTED',
        actorSuperAdminId: superAdmin.id,
        actorRole: 'Super Admin',
        previousStatus: 'Closure Requested',
        nextStatus: request.company.status || 'Active',
        summary: `Super Admin rejected closure request #${parsedId}: ${rejectionReason}`,
        details: { requestId: parsedId, rejectionReason },
        ipAddress,
        userAgent,
      },
      conn
    );

    await superAdminModel.insertSuperAdminAuditLog(
      {
        superAdminId: superAdmin.id,
        companyId: request.companyId,
        eventType: 'COMPANY_CLOSURE_REJECTED',
        summary: `Rejected closure request #${parsedId} for "${request.company.companyName}".`,
        details: { requestId: parsedId, rejectionReason },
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

  return companyClosureModel.findById(parsedId);
}

async function approveClosureRequest({
  requestId,
  superAdmin,
  payload = {},
  ipAddress = null,
  userAgent = null,
}) {
  const parsedId = parsePositiveId(requestId, 'Request ID');
  const approvalNote = String(
    payload?.approvalNote ?? payload?.note ?? payload?.reason ?? ''
  )
    .trim()
    .replace(/\s+/g, ' ');
  const confirmAcknowledged = payload?.confirmAcknowledged === true;

  if (approvalNote.length < 5 || approvalNote.length > 500) {
    throw new AppError(
      'Approval note is required (5 to 500 characters).',
      400
    );
  }
  if (!confirmAcknowledged) {
    throw new AppError(
      'Explicit confirmation is required before approving company closure.',
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const request = await companyClosureModel.findById(parsedId, conn, {
      forUpdate: true,
    });
    if (!request) {
      throw new AppError('Company closure request not found.', 404);
    }
    if (request.status !== 'Pending') {
      throw new AppError(
        `Cannot approve a request that is already ${request.status}.`,
        409
      );
    }

    const [[companyRow]] = await conn.query(
      `SELECT id, company_name, status
       FROM companies
       WHERE id = ?
       LIMIT 1 FOR UPDATE`,
      [request.companyId]
    );
    if (!companyRow) {
      throw new AppError('Company record not found.', 404);
    }
    if (
      companyRow.status === 'Closed' ||
      companyRow.status === 'Permanently Deleted'
    ) {
      throw new AppError(
        `Company is already ${companyRow.status}.`,
        409
      );
    }

    const configuredRetentionDays =
      await companyClosureModel.getRetentionPolicyDays(conn);

    const updatedReq = await companyClosureModel.markApproved(
      {
        requestId: parsedId,
        reviewedBySuperAdminId: superAdmin.id,
        approvalNote,
      },
      conn
    );
    if (!updatedReq) {
      throw new AppError('Closure request status changed concurrently.', 409);
    }

    if (configuredRetentionDays) {
      await conn.query(
        `UPDATE companies
         SET status = 'Closed',
             status_reason = ?,
             closed_at = NOW(),
             closed_by_super_admin_id = ?,
             retention_days = ?,
             retention_expires_at = DATE_ADD(NOW(), INTERVAL ? DAY)
         WHERE id = ?`,
        [
          approvalNote,
          superAdmin.id,
          configuredRetentionDays,
          configuredRetentionDays,
          companyRow.id,
        ]
      );
    } else {
      await conn.query(
        `UPDATE companies
         SET status = 'Closed',
             status_reason = ?,
             closed_at = NOW(),
             closed_by_super_admin_id = ?,
             retention_days = NULL,
             retention_expires_at = NULL
         WHERE id = ?`,
        [approvalNote, superAdmin.id, companyRow.id]
      );
    }

    // Revoke all refresh tokens & bump token_version for all company users
    await superAdminModel.revokeCompanyUserRefreshTokens(companyRow.id, conn);
    await conn.query(
      `UPDATE users
       SET token_version = token_version + 1
       WHERE company_id = ?`,
      [companyRow.id]
    );

    // Resolve active EMI notifications cleanly without deleting historical data
    await conn.query(
      `UPDATE user_notifications
       SET status = 'RESOLVED',
           resolved_at = COALESCE(resolved_at, NOW())
       WHERE company_id = ? AND status = 'ACTIVE'`,
      [companyRow.id]
    );

    await companyClosureModel.insertClosureAuditLog(
      {
        companyId: companyRow.id,
        action: 'CLOSURE_REQUEST_APPROVED',
        actorSuperAdminId: superAdmin.id,
        actorRole: 'Super Admin',
        previousStatus: companyRow.status,
        nextStatus: 'Closed',
        summary: `Super Admin approved closure request #${parsedId}: ${approvalNote}`,
        details: {
          requestId: parsedId,
          approvalNote,
          retentionDays: configuredRetentionDays,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await companyClosureModel.insertClosureAuditLog(
      {
        companyId: companyRow.id,
        action: 'COMPANY_ACCESS_DISABLED',
        actorSuperAdminId: superAdmin.id,
        actorRole: 'Super Admin',
        previousStatus: companyRow.status,
        nextStatus: 'Closed',
        summary: `All user sessions revoked and workspace access disabled for Closed company.`,
        details: { requestId: parsedId },
        ipAddress,
        userAgent,
      },
      conn
    );

    await superAdminModel.insertSuperAdminAuditLog(
      {
        superAdminId: superAdmin.id,
        companyId: companyRow.id,
        eventType: 'COMPANY_CLOSURE_APPROVED',
        summary: `Approved closure for "${companyRow.company_name}" (#${companyRow.id}).`,
        details: {
          requestId: parsedId,
          approvalNote,
          retentionDays: configuredRetentionDays,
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

  return companyClosureModel.findById(parsedId);
}

async function getRetentionPolicy() {
  const retentionDays = await companyClosureModel.getRetentionPolicyDays();
  return {
    configured: retentionDays !== null,
    retentionDays,
  };
}

async function updateRetentionPolicy({
  superAdmin,
  payload = {},
  ipAddress = null,
  userAgent = null,
}) {
  const rawDays = payload?.retentionDays;
  const days = Number(rawDays);
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    throw new AppError(
      'Retention period must be a whole number between 1 and 3650 days.',
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await companyClosureModel.setRetentionPolicyDays(days, conn);

    // Update retention schedule only for Closed companies without an explicit expiry yet
    await conn.query(
      `UPDATE companies
       SET retention_days = ?,
           retention_expires_at = DATE_ADD(closed_at, INTERVAL ? DAY)
       WHERE status = 'Closed'
         AND closed_at IS NOT NULL
         AND retention_expires_at IS NULL`,
      [days, days]
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  return {
    configured: true,
    retentionDays: days,
    updatedBy: superAdmin.username,
    ipAddress,
    userAgent,
  };
}

async function evaluateDeletionEligibility(companyId, conn = pool) {
  const [[company]] = await conn.query(
    `SELECT id, company_name, status, closed_at, retention_days,
            retention_expires_at, legal_hold, legal_hold_reason,
            last_export_generated_at, last_export_verified_at,
            last_export_checksum, permanently_deleted_at,
            NOW() AS db_now
     FROM companies
     WHERE id = ?
     LIMIT 1`,
    [companyId]
  );
  if (!company) {
    throw new AppError('Company record not found.', 404);
  }

  const configuredPolicyDays =
    await companyClosureModel.getRetentionPolicyDays(conn);
  const effectiveRetentionDays =
    company.retention_days !== null && company.retention_days !== undefined
      ? Number(company.retention_days)
      : configuredPolicyDays;

  let effectiveRetentionExpiresAt = company.retention_expires_at
    ? new Date(company.retention_expires_at)
    : null;
  if (
    !effectiveRetentionExpiresAt &&
    company.closed_at &&
    effectiveRetentionDays
  ) {
    effectiveRetentionExpiresAt = new Date(
      new Date(company.closed_at).getTime() +
        effectiveRetentionDays * 24 * 60 * 60 * 1000
    );
  }

  const dbNow = company.db_now ? new Date(company.db_now) : new Date();
  const blockers = [];

  if (company.status === 'Permanently Deleted') {
    blockers.push('This company has already been permanently deleted.');
  } else if (company.status !== 'Closed') {
    blockers.push(
      `Company must be in Closed status before permanent deletion (current status: ${company.status}).`
    );
  }

  if (!effectiveRetentionDays || !effectiveRetentionExpiresAt) {
    blockers.push(
      'Data retention period is not configured in Super Admin Settings.'
    );
  } else if (dbNow < effectiveRetentionExpiresAt) {
    blockers.push(
      `Data retention period has not expired yet (eligible on ${effectiveRetentionExpiresAt.toISOString()}).`
    );
  }

  if (Boolean(company.legal_hold)) {
    blockers.push(
      company.legal_hold_reason
        ? `Legal / administrative hold active: ${company.legal_hold_reason}`
        : 'Legal or administrative hold is currently active.'
    );
  }

  const exportVerified = Boolean(
    company.last_export_verified_at && company.last_export_checksum
  );
  if (!exportVerified && company.status !== 'Permanently Deleted') {
    blockers.push(
      'Required verified company data export has not been generated yet.'
    );
  }

  const summary =
    company.status === 'Permanently Deleted'
      ? null
      : await companyClosureModel.getCompanyOperationalSummary(company.id, conn);

  const warnings = [];
  if (summary) {
    if (summary.outstandingLoanAmount > 0) {
      warnings.push(
        `Historical outstanding loan balance recorded at closure: ₹${summary.outstandingLoanAmount.toFixed(2)}.`
      );
    }
    if (summary.customersCount > 0 || summary.loansCount > 0) {
      warnings.push(
        `Permanent deletion will erase ${summary.customersCount} customer(s), ${summary.loansCount} loan(s), ${summary.collectionsCount} collection(s), and all associated documents.`
      );
    }
  }

  return {
    companyId: company.id,
    companyName: company.company_name,
    status: company.status,
    closedAt: company.closed_at || null,
    retentionDays: effectiveRetentionDays || null,
    retentionExpiresAt: effectiveRetentionExpiresAt
      ? effectiveRetentionExpiresAt.toISOString()
      : null,
    legalHold: Boolean(company.legal_hold),
    legalHoldReason: company.legal_hold_reason || '',
    exportGeneratedAt: company.last_export_generated_at || null,
    exportVerified,
    exportChecksum: company.last_export_checksum || null,
    permanentlyDeletedAt: company.permanently_deleted_at || null,
    eligible: blockers.length === 0,
    blockers,
    warnings,
    summary,
  };
}

async function inspectCompanyDeletionEligibility(companyId) {
  const parsedId = parsePositiveId(companyId, 'Company ID');
  const [eligibility, auditLogs] = await Promise.all([
    evaluateDeletionEligibility(parsedId),
    companyClosureModel.listClosureAuditLogs(parsedId, 25),
  ]);
  return { eligibility, auditLogs };
}

async function updateCompanyLegalHold({
  companyId,
  superAdmin,
  payload = {},
  ipAddress = null,
  userAgent = null,
}) {
  const parsedId = parsePositiveId(companyId, 'Company ID');
  const legalHold = payload?.legalHold === true;
  const reason = String(payload?.reason ?? '')
    .trim()
    .replace(/\s+/g, ' ');

  if (reason.length < 5 || reason.length > 500) {
    throw new AppError(
      'Reason for updating legal hold is required (5 to 500 characters).',
      400
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[company]] = await conn.query(
      `SELECT id, company_name, status, legal_hold
       FROM companies
       WHERE id = ?
       LIMIT 1 FOR UPDATE`,
      [parsedId]
    );
    if (!company) {
      throw new AppError('Company record not found.', 404);
    }
    if (company.status !== 'Closed') {
      throw new AppError(
        `Legal hold can only be updated on Closed companies (current status: ${company.status}).`,
        409
      );
    }

    await conn.query(
      `UPDATE companies
       SET legal_hold = ?,
           legal_hold_reason = ?
       WHERE id = ?`,
      [legalHold ? 1 : 0, legalHold ? reason : null, parsedId]
    );

    await companyClosureModel.insertClosureAuditLog(
      {
        companyId: parsedId,
        action: legalHold ? 'LEGAL_HOLD_PLACED' : 'LEGAL_HOLD_RELEASED',
        actorSuperAdminId: superAdmin.id,
        actorRole: 'Super Admin',
        previousStatus: company.status,
        nextStatus: company.status,
        summary: legalHold
          ? `Legal hold placed: ${reason}`
          : `Legal hold removed: ${reason}`,
        details: { legalHold, reason },
        ipAddress,
        userAgent,
      },
      conn
    );

    await superAdminModel.insertSuperAdminAuditLog(
      {
        superAdminId: superAdmin.id,
        companyId: parsedId,
        eventType: legalHold
          ? 'COMPANY_LEGAL_HOLD_PLACED'
          : 'COMPANY_LEGAL_HOLD_RELEASED',
        summary: `${legalHold ? 'Placed' : 'Removed'} legal hold for "${company.company_name}".`,
        details: { legalHold, reason },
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

  return inspectCompanyDeletionEligibility(parsedId);
}

async function permanentlyDeleteCompany({
  companyId,
  superAdmin,
  payload = {},
  ipAddress = null,
  userAgent = null,
  _testAfterSqlHook = null,
}) {
  const parsedId = parsePositiveId(companyId, 'Company ID');
  const confirmedCompanyName = String(
    payload?.confirmedCompanyName ?? ''
  ).trim();
  const password = String(payload?.password || '');
  const finalConfirm = payload?.finalConfirm === true;

  if (!confirmedCompanyName) {
    throw new AppError(
      'Exact company name confirmation is required.',
      400
    );
  }
  if (!password) {
    throw new AppError(
      'Super Admin password re-authentication is required.',
      400
    );
  }
  if (!finalConfirm) {
    throw new AppError(
      'Final irreversible deletion confirmation is required.',
      400
    );
  }

  const saAuth = await superAdminModel.findSuperAdminAuthById(superAdmin.id);
  if (!saAuth || saAuth.status !== 'Active') {
    throw new AppError('Active Super Admin account not found.', 403);
  }
  const passwordValid = await bcrypt.compare(password, saAuth.password_hash);
  if (!passwordValid) {
    throw new AppError('Super Admin password verification failed.', 401);
  }

  let storageTargets = null;
  let deletedCounts = null;
  let originalCompanyName = '';

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    // Lock company row inside transaction for TOCTOU-safe eligibility enforcement
    const [[lockedCompany]] = await conn.query(
      `SELECT id, company_name, status
       FROM companies
       WHERE id = ?
       LIMIT 1 FOR UPDATE`,
      [parsedId]
    );
    if (!lockedCompany) {
      throw new AppError('Company record not found.', 404);
    }
    originalCompanyName = lockedCompany.company_name;

    if (confirmedCompanyName !== lockedCompany.company_name) {
      throw new AppError(
        'Confirmed company name does not match the target company.',
        400
      );
    }

    const eligibility = await evaluateDeletionEligibility(parsedId, conn);
    if (!eligibility.eligible) {
      throw new AppError(
        eligibility.blockers[0] || 'Company is not eligible for permanent deletion.',
        409
      );
    }

    await companyClosureModel.insertClosureAuditLog(
      {
        companyId: parsedId,
        action: 'PERMANENT_DELETION_REQUESTED',
        actorSuperAdminId: superAdmin.id,
        actorRole: 'Super Admin',
        previousStatus: lockedCompany.status,
        nextStatus: 'Permanently Deleted',
        summary: `Permanent data deletion initiated for Company #${parsedId}.`,
        details: {
          retentionDays: eligibility.retentionDays,
          exportChecksum: eligibility.exportChecksum,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    storageTargets = await companyClosureModel.collectCompanyStorageTargets(
      parsedId,
      conn
    );

    deletedCounts = await companyClosureModel.permanentlyDeleteCompanyDataInTx(
      {
        companyId: parsedId,
        superAdminId: superAdmin.id,
        testAfterSqlHook: _testAfterSqlHook,
      },
      conn
    );

    await companyClosureModel.insertClosureAuditLog(
      {
        companyId: parsedId,
        action: 'PERMANENT_DELETION_COMPLETED',
        actorSuperAdminId: superAdmin.id,
        actorRole: 'Super Admin',
        previousStatus: 'Closed',
        nextStatus: 'Permanently Deleted',
        summary: `All tenant data and uploaded documents permanently deleted for Company #${parsedId}.`,
        details: { deletedCounts },
        ipAddress,
        userAgent,
      },
      conn
    );

    await superAdminModel.insertSuperAdminAuditLog(
      {
        superAdminId: superAdmin.id,
        companyId: parsedId,
        eventType: 'COMPANY_PERMANENTLY_DELETED',
        summary: `Permanently deleted tenant data for Company #${parsedId}.`,
        details: { deletedCounts },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && (!error.statusCode || error.statusCode >= 500)) {
      await companyClosureModel
        .insertClosureAuditLog({
          companyId: parsedId,
          action: 'PERMANENT_DELETION_FAILED',
          actorSuperAdminId: superAdmin.id,
          actorRole: 'Super Admin',
          previousStatus: 'Closed',
          nextStatus: 'Closed',
          summary: `Permanent data deletion failed cleanly for Company #${parsedId}; transaction rolled back.`,
          details: { errorCode: error.code || 'DELETE_ERROR' },
          ipAddress,
          userAgent,
        })
        .catch(() => {});
    }
    throw error;
  } finally {
    conn.release();
  }

  // Delete physical documents only AFTER DB transaction commits cleanly
  if (storageTargets) {
    await cleanupStorageRoots(storageTargets);
  }

  return {
    message: `Company #${parsedId} (${originalCompanyName}) has been permanently deleted.`,
    companyId: parsedId,
    status: 'Permanently Deleted',
    deletedCounts,
  };
}

module.exports = {
  getCompanyClosureWorkspace,
  submitClosureRequest,
  withdrawClosureRequest,
  acknowledgeRejection,
  exportCompanyDataForAdmin,
  listClosureRequestsForSuperAdmin,
  getClosureRequestDetailForSuperAdmin,
  rejectClosureRequest,
  approveClosureRequest,
  getRetentionPolicy,
  updateRetentionPolicy,
  exportCompanyDataForSuperAdmin,
  inspectCompanyDeletionEligibility,
  updateCompanyLegalHold,
  permanentlyDeleteCompany,
};
