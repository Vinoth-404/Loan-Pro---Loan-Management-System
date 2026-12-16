const bcrypt = require('bcrypt');
const { pool } = require('../config/db');
const { PERMISSION_MODULES } = require('../config/permissionCatalog');
const companyModel = require('../models/companyModel');
const refreshTokenModel = require('../models/refreshTokenModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const staffModel = require('../models/staffModel');
const {
  decryptStaffCredential,
  encryptStaffCredential,
  isStaffCredentialRevealEnabled,
} = require('../utils/staffCredentialCrypto');
const {
  AppError,
  generateStrongTemporaryPassword,
  normalizeIndianMobile,
  validateStrongPassword,
  validateUsername,
} = require('../utils/validation');

const BCRYPT_SALT_ROUNDS = 12;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function validateStaffEmail(value) {
  const trimmed = String(value || '').trim().toLowerCase();
  if (!trimmed) {
    throw new AppError('Email address is required.', 400);
  }
  if (trimmed.length > 150 || !EMAIL_REGEX.test(trimmed)) {
    throw new AppError('Enter a valid email address.', 400);
  }
  return trimmed;
}

function validateStaffBaseFields(payload) {
  const fullName = String(payload?.fullName || '').trim();
  if (fullName.length < 2 || fullName.length > 120) {
    throw new AppError('Full name must be between 2 and 120 characters.', 400);
  }

  const mobileNumber = normalizeIndianMobile(payload?.mobileNumber);
  if (!mobileNumber) {
    throw new AppError('Enter a valid 10-digit Indian mobile number.', 400);
  }

  const email = validateStaffEmail(payload?.email);

  const usernameCheck = validateUsername(payload?.username);
  if (!usernameCheck.valid) {
    throw new AppError(usernameCheck.message, 400);
  }

  const roleName = String(payload?.role || '').trim();
  if (!roleName) {
    throw new AppError('Role is required.', 400);
  }

  return {
    fullName,
    mobileNumber,
    email,
    username: usernameCheck.value,
    role: roleName,
  };
}

async function resolveAssignableStaffRole(roleName, { allowCurrentRole = null } = {}, conn = pool) {
  const roleDef = await rolePermissionModel.findRoleByIdentifier(roleName, conn);
  if (!roleDef) {
    throw new AppError(`Role "${roleName}" was not found.`, 404);
  }
  if (roleDef.roleName === 'Admin') {
    throw new AppError(
      'The Admin role cannot be assigned or overwritten through Staff Management.',
      403
    );
  }
  if (roleDef.roleName === 'Customer') {
    throw new AppError(
      'Customer is not a staff role and cannot be assigned here.',
      400
    );
  }
  const keepingSameRole =
    allowCurrentRole && allowCurrentRole === roleDef.roleName;
  if (!roleDef.isActive && !keepingSameRole) {
    throw new AppError(
      `Role "${roleDef.roleName}" is inactive and cannot be assigned.`,
      400
    );
  }
  return roleDef;
}

function throwConflictError(conflict, { username, email, mobileNumber }) {
  if (!conflict) return;
  if (
    conflict.username &&
    String(conflict.username).toLowerCase() === String(username).toLowerCase()
  ) {
    throw new AppError('Username is already in use.', 409);
  }
  if (
    conflict.email &&
    String(conflict.email).toLowerCase() === String(email).toLowerCase()
  ) {
    throw new AppError('Email address is already in use.', 409);
  }
  if (conflict.mobile_number === mobileNumber) {
    throw new AppError('Mobile number is already in use.', 409);
  }
  throw new AppError('A user with these details already exists.', 409);
}

function mapMysqlDuplicateError(error) {
  const msg = String(error?.message || '');
  if (msg.includes('uq_users_email')) {
    return new AppError('Email address is already in use.', 409);
  }
  if (msg.includes('uq_users_username')) {
    return new AppError('Username is already in use.', 409);
  }
  if (msg.includes('uq_users_mobile_number')) {
    return new AppError('Mobile number is already in use.', 409);
  }
  return new AppError('Username, email address, or mobile number already exists.', 409);
}

async function getActorStaffPermissions(auth) {
  if (auth?.role === 'Admin') {
    return {
      canView: true,
      canCreate: true,
      canEdit: true,
      canToggleStatus: true,
      canManageCredentials: true,
    };
  }

  const [canCreate, canEdit, canToggleStatus] = await Promise.all([
    rolePermissionModel.hasRolePermission(auth.role, 'staff.create'),
    rolePermissionModel.hasRolePermission(auth.role, 'staff.edit'),
    rolePermissionModel.hasRolePermission(auth.role, 'staff.toggle_status'),
  ]);

  return {
    canView: true,
    canCreate,
    canEdit,
    canToggleStatus,
    canManageCredentials: false,
  };
}

async function buildCredentialReveal(staff, auth, conn = pool) {
  if (!auth || auth.role !== 'Admin' || staff?.isPermanentAdmin) {
    return {
      revealEnabled: false,
      hasStoredTestingPassword: false,
      testingPassword: null,
      unavailableReason: null,
    };
  }

  if (!isStaffCredentialRevealEnabled()) {
    return {
      revealEnabled: false,
      hasStoredTestingPassword: false,
      testingPassword: null,
      unavailableReason: 'Password display is disabled in production.',
    };
  }

  const encrypted = await staffModel.findEncryptedTestingCredential(
    staff.id,
    conn
  );
  const decrypted = encrypted ? decryptStaffCredential(encrypted) : null;

  if (!decrypted) {
    return {
      revealEnabled: true,
      hasStoredTestingPassword: false,
      testingPassword: null,
      unavailableReason:
        'Password not available — Reset password to set a new testing password.',
    };
  }

  return {
    revealEnabled: true,
    hasStoredTestingPassword: true,
    testingPassword: decrypted,
    unavailableReason: null,
  };
}

async function listStaff({ search, role, status, page, limit, auth }) {
  const [listResult, staffRoles, permissions] = await Promise.all([
    staffModel.listStaff({ search, role, status, page, limit }),
    staffModel.listStaffRoles(),
    getActorStaffPermissions(auth),
  ]);

  return {
    items: listResult.items,
    pagination: listResult.pagination,
    roles: staffRoles,
    assignableRoles: staffRoles.filter((r) => r.isAssignable),
    permissions,
  };
}

async function getStaffDetails({ staffId, auth }) {
  const parsedId = Number(staffId);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    throw new AppError('Invalid staff ID.', 400);
  }

  const staff = await staffModel.findStaffById(parsedId);
  if (!staff) {
    throw new AppError('Staff member not found.', 404);
  }

  const [roleMeta, rolePermissions, actorPermissions, credentialAccess] =
    await Promise.all([
      rolePermissionModel.findRoleByIdentifier(staff.role),
      rolePermissionModel.getRolePermissions(staff.role),
      getActorStaffPermissions(auth),
      buildCredentialReveal(staff, auth),
    ]);

  return {
    staff,
    roleMeta,
    modules: PERMISSION_MODULES,
    permissions: rolePermissions,
    actorPermissions,
    credentialAccess,
  };
}

async function createStaff({
  payload,
  actorUserId,
  actorCompanyId,
  ipAddress,
  userAgent,
}) {
  const validated = validateStaffBaseFields(payload);

  const password = String(payload?.password || '');
  const passwordError = validateStrongPassword(password);
  if (passwordError) {
    throw new AppError(passwordError, 400);
  }
  if (
    payload?.confirmPassword !== undefined &&
    String(payload.confirmPassword) !== password
  ) {
    throw new AppError('Passwords do not match.', 400);
  }

  const forcePasswordChange = Boolean(
    payload?.forcePasswordChange || payload?.isGeneratedPassword
  );

  const roleDef = await resolveAssignableStaffRole(validated.role);
  const passwordHash = await bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
  const encryptedTestingPassword = encryptStaffCredential(password);

  const conn = await pool.getConnection();
  let createdStaff;
  try {
    await conn.beginTransaction();

    const conflict = await staffModel.findUserConflict(
      {
        username: validated.username,
        email: validated.email,
        mobileNumber: validated.mobileNumber,
      },
      conn
    );
    throwConflictError(conflict, validated);

    let resolvedCompanyId = actorCompanyId || null;
    if (!resolvedCompanyId) {
      const company = await companyModel.findPrimaryCompany(conn);
      resolvedCompanyId = company?.id || null;
    }

    const newStaffId = await staffModel.createStaffUser(
      {
        companyId: resolvedCompanyId,
        fullName: validated.fullName,
        username: validated.username,
        mobileNumber: validated.mobileNumber,
        email: validated.email,
        passwordHash,
        forcePasswordChange,
        role: roleDef.roleName,
      },
      conn
    );

    if (encryptedTestingPassword) {
      await staffModel.upsertTestingCredential(
        {
          userId: newStaffId,
          encryptedPassword: encryptedTestingPassword,
          actorUserId,
        },
        conn
      );
    }

    createdStaff = await staffModel.findStaffById(newStaffId, conn);

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId,
        eventType: 'STAFF_CREATED',
        targetRole: createdStaff.role,
        summary: `Created staff account ${createdStaff.staffCode} (${createdStaff.username}) with role "${createdStaff.role}".`,
        details: {
          staffId: createdStaff.id,
          staffCode: createdStaff.staffCode,
          username: createdStaff.username,
          role: createdStaff.role,
          forcePasswordChange,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw mapMysqlDuplicateError(error);
    }
    throw error;
  } finally {
    conn.release();
  }

  return { staff: createdStaff };
}

async function updateStaff({
  staffId,
  payload,
  actorUserId,
  ipAddress,
  userAgent,
}) {
  const parsedId = Number(staffId);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    throw new AppError('Invalid staff ID.', 400);
  }

  const validated = validateStaffBaseFields(payload);

  const conn = await pool.getConnection();
  let updatedStaff;
  try {
    await conn.beginTransaction();

    const existing = await staffModel.findStaffById(parsedId, conn, {
      forUpdate: true,
    });
    if (!existing) {
      throw new AppError('Staff member not found.', 404);
    }
    if (existing.isPermanentAdmin) {
      throw new AppError(
        'The permanent Admin account cannot be modified through Staff Management.',
        403
      );
    }

    const roleDef = await resolveAssignableStaffRole(
      validated.role,
      { allowCurrentRole: existing.role },
      conn
    );

    const conflict = await staffModel.findUserConflict(
      {
        username: validated.username,
        email: validated.email,
        mobileNumber: validated.mobileNumber,
        excludeUserId: existing.id,
      },
      conn
    );
    throwConflictError(conflict, validated);

    await staffModel.updateStaffUser(
      existing.id,
      {
        fullName: validated.fullName,
        username: validated.username,
        mobileNumber: validated.mobileNumber,
        email: validated.email,
        role: roleDef.roleName,
      },
      conn
    );

    updatedStaff = await staffModel.findStaffById(existing.id, conn);

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId,
        eventType: 'STAFF_UPDATED',
        targetRole: updatedStaff.role,
        summary: `Updated staff account ${updatedStaff.staffCode} (${updatedStaff.username}).`,
        details: {
          staffId: updatedStaff.id,
          staffCode: updatedStaff.staffCode,
          previousRole: existing.role,
          nextRole: updatedStaff.role,
          previousUsername: existing.username,
          nextUsername: updatedStaff.username,
        },
        ipAddress,
        userAgent,
      },
      conn
    );

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error && error.code === 'ER_DUP_ENTRY') {
      throw mapMysqlDuplicateError(error);
    }
    throw error;
  } finally {
    conn.release();
  }

  return { staff: updatedStaff };
}

async function updateStaffStatus({
  staffId,
  status,
  actorUserId,
  ipAddress,
  userAgent,
}) {
  const parsedId = Number(staffId);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    throw new AppError('Invalid staff ID.', 400);
  }

  const nextStatus =
    status === 'Active' || status === 'Inactive' ? status : null;
  if (!nextStatus) {
    throw new AppError('Status must be either Active or Inactive.', 400);
  }

  const conn = await pool.getConnection();
  let updatedStaff;
  try {
    await conn.beginTransaction();

    const existing = await staffModel.findStaffById(parsedId, conn, {
      forUpdate: true,
    });
    if (!existing) {
      throw new AppError('Staff member not found.', 404);
    }
    if (existing.isPermanentAdmin) {
      throw new AppError(
        'The permanent Admin account cannot be deactivated or altered through Staff Management.',
        403
      );
    }
    if (existing.id === Number(actorUserId) && nextStatus === 'Inactive') {
      throw new AppError(
        'You cannot deactivate your own currently signed-in account.',
        409
      );
    }

    await staffModel.updateStaffStatus(existing.id, nextStatus, conn);
    if (nextStatus === 'Inactive') {
      await refreshTokenModel.revokeAllUserRefreshTokens(existing.id, conn);
    }

    updatedStaff = await staffModel.findStaffById(existing.id, conn);

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId,
        eventType:
          nextStatus === 'Active' ? 'STAFF_ACTIVATED' : 'STAFF_DEACTIVATED',
        targetRole: updatedStaff.role,
        summary: `${nextStatus === 'Active' ? 'Activated' : 'Deactivated'} staff account ${updatedStaff.staffCode} (${updatedStaff.username}).`,
        details: {
          staffId: updatedStaff.id,
          staffCode: updatedStaff.staffCode,
          previousStatus: existing.status,
          nextStatus,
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

  return { staff: updatedStaff };
}

function generateTemporaryPasswordOption({ auth }) {
  if (!auth || auth.role !== 'Admin') {
    throw new AppError(
      'Only authorized Admin accounts can generate staff credentials.',
      403
    );
  }
  return {
    password: generateStrongTemporaryPassword(12),
  };
}

async function resetStaffCredentials({
  staffId,
  mode = 'reset',
  auth,
  ipAddress,
  userAgent,
}) {
  if (!auth || auth.role !== 'Admin') {
    throw new AppError(
      'Only authorized Admin accounts can generate or reset staff credentials.',
      403
    );
  }

  const parsedId = Number(staffId);
  if (!Number.isInteger(parsedId) || parsedId <= 0) {
    throw new AppError('Invalid staff ID.', 400);
  }

  const normalizedMode =
    String(mode || 'reset').trim().toLowerCase() === 'temporary'
      ? 'temporary'
      : 'reset';
  const temporaryPassword = generateStrongTemporaryPassword(12);
  const passwordHash = await bcrypt.hash(temporaryPassword, BCRYPT_SALT_ROUNDS);
  const encryptedTestingPassword = encryptStaffCredential(temporaryPassword);

  const conn = await pool.getConnection();
  let updatedStaff;
  let credentialAccess;
  try {
    await conn.beginTransaction();

    const existing = await staffModel.findStaffById(parsedId, conn, {
      forUpdate: true,
    });
    if (!existing) {
      throw new AppError('Staff member not found.', 404);
    }
    if (existing.isPermanentAdmin) {
      throw new AppError(
        'The permanent Admin account credentials cannot be reset through Staff Management.',
        403
      );
    }

    await staffModel.resetStaffPassword(
      existing.id,
      { passwordHash, actorUserId: auth.userId },
      conn
    );
    if (encryptedTestingPassword) {
      await staffModel.upsertTestingCredential(
        {
          userId: existing.id,
          encryptedPassword: encryptedTestingPassword,
          actorUserId: auth.userId,
        },
        conn
      );
    }
    await refreshTokenModel.revokeAllUserRefreshTokens(existing.id, conn);

    updatedStaff = await staffModel.findStaffById(existing.id, conn);
    credentialAccess = await buildCredentialReveal(updatedStaff, auth, conn);

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId: auth.userId,
        eventType:
          normalizedMode === 'temporary'
            ? 'STAFF_TEMP_PASSWORD_GENERATED'
            : 'STAFF_PASSWORD_RESET',
        targetRole: updatedStaff.role,
        summary:
          normalizedMode === 'temporary'
            ? `Generated temporary login password for staff account ${updatedStaff.staffCode} (${updatedStaff.username}).`
            : `Reset login password for staff account ${updatedStaff.staffCode} (${updatedStaff.username}).`,
        details: {
          staffId: updatedStaff.id,
          staffCode: updatedStaff.staffCode,
          username: updatedStaff.username,
          forcePasswordChange: true,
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

  return {
    staff: updatedStaff,
    credentialAccess,
    temporaryPassword,
  };
}

module.exports = {
  listStaff,
  getStaffDetails,
  createStaff,
  updateStaff,
  updateStaffStatus,
  generateTemporaryPasswordOption,
  resetStaffCredentials,
};
