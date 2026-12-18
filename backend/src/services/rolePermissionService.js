const { pool } = require('../config/db');
const {
  PERMISSION_MODULES,
  SYSTEM_ROLE_NAMES,
} = require('../config/permissionCatalog');
const rolePermissionModel = require('../models/rolePermissionModel');
const userModel = require('../models/userModel');
const { AppError } = require('../utils/validation');

function validateCustomRoleFields({ roleName, description }) {
  const normalizedName = String(roleName || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!normalizedName) {
    throw new AppError('Role name is required.', 400);
  }
  if (normalizedName.length < 2 || normalizedName.length > 60) {
    throw new AppError(
      'Role name must be between 2 and 60 characters.',
      400
    );
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9\s\-_/&().]*$/.test(normalizedName)) {
    throw new AppError(
      'Role name must start with a letter or number and use standard text characters only.',
      400
    );
  }

  const normalizedDesc =
    description !== undefined && description !== null
      ? String(description).trim()
      : '';
  if (normalizedDesc.length > 255) {
    throw new AppError('Description must not exceed 255 characters.', 400);
  }

  return {
    roleName: normalizedName,
    description: normalizedDesc,
  };
}

function deriveRoleCodeBase(roleName) {
  const slug = String(roleName || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);

  if (slug.length >= 2) {
    return slug;
  }
  return (slug ? `${slug}_ROLE` : 'CUSTOM_ROLE').slice(0, 64);
}

async function resolveUniqueRoleCode(roleName, conn) {
  const baseCode = deriveRoleCodeBase(roleName);
  let candidate = baseCode;
  let suffix = 2;

  while (
    SYSTEM_ROLE_NAMES.has(candidate.toLowerCase()) ||
    (await rolePermissionModel.roleCodeExists(candidate, null, conn))
  ) {
    const suffixTag = `_${suffix}`;
    candidate = `${baseCode.slice(0, 75 - suffixTag.length)}${suffixTag}`;
    suffix += 1;
  }

  return candidate;
}

async function requireExistingRole(roleIdentifier, conn = pool) {
  const role = await rolePermissionModel.findRoleByIdentifier(
    roleIdentifier,
    conn
  );
  if (!role) {
    throw new AppError(`Role "${roleIdentifier}" was not found.`, 404);
  }
  return role;
}

async function resolveValidatedPermissionIds(grantedKeys, conn = pool) {
  if (!Array.isArray(grantedKeys)) {
    throw new AppError('grantedKeys must be an array of permission keys.', 400);
  }

  const allPermissions = await rolePermissionModel.listAllPermissions(conn);
  const keyToId = new Map(
    allPermissions.map((p) => [p.permission_key, p.id])
  );

  const nextGrantedSet = new Set();
  const grantedIdSet = new Set();
  for (const key of grantedKeys) {
    const normalized = String(key || '').trim();
    const permId = keyToId.get(normalized);
    if (!permId) {
      throw new AppError(`Unknown permission key: ${normalized}`, 400);
    }
    nextGrantedSet.add(normalized);
    grantedIdSet.add(permId);
  }

  return { allPermissions, keyToId, nextGrantedSet, grantedIdSet };
}

async function getRolesOverview() {
  const [roles, auditLogs] = await Promise.all([
    rolePermissionModel.listRolesWithStats(),
    rolePermissionModel.listSecurityAuditLogs(15),
  ]);

  return { roles, auditLogs };
}

async function getRolePermissionMatrix(roleIdentifier) {
  const role = await requireExistingRole(roleIdentifier);
  const [userCounts, permissionRows] = await Promise.all([
    rolePermissionModel.countUsersAssignedToRole(role.roleName),
    rolePermissionModel.getRolePermissions(role.roleName),
  ]);

  const grantedCount = permissionRows.filter((r) => r.isGranted).length;

  return {
    role: {
      ...role,
      assignedUsersCount: userCounts.totalUsers,
      activeUsersCount: userCounts.activeUsers,
      grantedCount,
      totalCount: permissionRows.length,
    },
    modules: PERMISSION_MODULES,
    permissions: permissionRows,
  };
}

async function createCustomRole({
  roleName,
  description,
  grantedKeys = [],
  actorUserId,
  ipAddress,
  userAgent,
}) {
  const normalized = validateCustomRoleFields({ roleName, description });

  if (SYSTEM_ROLE_NAMES.has(normalized.roleName.toLowerCase())) {
    throw new AppError(
      `Role "${normalized.roleName}" is a reserved system role and cannot be duplicated.`,
      409
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (
      await rolePermissionModel.roleNameExists(normalized.roleName, null, conn)
    ) {
      throw new AppError(
        `A role named "${normalized.roleName}" already exists.`,
        409
      );
    }

    const { allPermissions, nextGrantedSet, grantedIdSet } =
      await resolveValidatedPermissionIds(grantedKeys, conn);

    const roleCode = await resolveUniqueRoleCode(normalized.roleName, conn);
    const effectiveDescription =
      normalized.description || 'Custom role with Admin-configured access.';

    await rolePermissionModel.createCustomRole(
      {
        roleName: normalized.roleName,
        roleCode,
        description: effectiveDescription,
      },
      conn
    );

    await rolePermissionModel.seedZeroPermissionsForRole(
      {
        roleName: normalized.roleName,
        permissionIds: allPermissions.map((p) => p.id),
        grantedIdSet,
        actorId: actorUserId,
      },
      conn
    );

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId,
        eventType: 'CUSTOM_ROLE_CREATED',
        targetRole: normalized.roleName,
        summary: `Created custom role "${normalized.roleName}" (${roleCode}) with ${nextGrantedSet.size} active permissions.`,
        details: {
          roleName: normalized.roleName,
          roleCode,
          granted: [...nextGrantedSet],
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

  const [overview, matrix] = await Promise.all([
    getRolesOverview(),
    getRolePermissionMatrix(normalized.roleName),
  ]);

  return {
    ...matrix,
    roles: overview.roles,
    auditLogs: overview.auditLogs,
  };
}

async function updateCustomRole({
  roleIdentifier,
  roleName,
  description,
  actorUserId,
  ipAddress,
  userAgent,
}) {
  const existingRole = await requireExistingRole(roleIdentifier);
  if (existingRole.isSystem) {
    throw new AppError('System roles cannot be renamed or modified.', 403);
  }

  const normalized = validateCustomRoleFields({ roleName, description });

  if (SYSTEM_ROLE_NAMES.has(normalized.roleName.toLowerCase())) {
    throw new AppError(
      `Role name "${normalized.roleName}" is reserved by a system role.`,
      409
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (
      await rolePermissionModel.roleNameExists(
        normalized.roleName,
        existingRole.roleName,
        conn
      )
    ) {
      throw new AppError(
        `A role named "${normalized.roleName}" already exists.`,
        409
      );
    }

    const effectiveDescription =
      normalized.description || 'Custom role with Admin-configured access.';

    await rolePermissionModel.updateCustomRole(
      {
        currentRoleName: existingRole.roleName,
        nextRoleName: normalized.roleName,
        description: effectiveDescription,
      },
      conn
    );

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId,
        eventType: 'CUSTOM_ROLE_UPDATED',
        targetRole: normalized.roleName,
        summary:
          existingRole.roleName === normalized.roleName
            ? `Updated details for custom role "${normalized.roleName}".`
            : `Renamed custom role "${existingRole.roleName}" to "${normalized.roleName}".`,
        details: {
          previousName: existingRole.roleName,
          nextName: normalized.roleName,
          description: effectiveDescription,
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

  const [overview, matrix] = await Promise.all([
    getRolesOverview(),
    getRolePermissionMatrix(normalized.roleName),
  ]);

  return {
    ...matrix,
    roles: overview.roles,
    auditLogs: overview.auditLogs,
  };
}

async function updateCustomRoleStatus({
  roleIdentifier,
  isActive,
  actorUserId,
  ipAddress,
  userAgent,
}) {
  if (typeof isActive !== 'boolean') {
    throw new AppError('isActive boolean value is required.', 400);
  }

  const existingRole = await requireExistingRole(roleIdentifier);
  if (existingRole.isSystem) {
    throw new AppError(
      'System roles cannot be deactivated or modified.',
      403
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    if (!isActive) {
      const { activeUsers } =
        await rolePermissionModel.countUsersAssignedToRole(
          existingRole.roleName,
          conn
        );
      if (activeUsers > 0) {
        throw new AppError(
          `Cannot deactivate "${existingRole.roleName}" while ${activeUsers} active ${
            activeUsers === 1 ? 'user is' : 'users are'
          } assigned to it. Reassign those users first.`,
          409
        );
      }
    }

    await rolePermissionModel.updateCustomRoleStatus(
      { roleName: existingRole.roleName, isActive },
      conn
    );

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId,
        eventType: 'CUSTOM_ROLE_STATUS_UPDATED',
        targetRole: existingRole.roleName,
        summary: `${isActive ? 'Activated' : 'Deactivated'} custom role "${existingRole.roleName}".`,
        details: { isActive },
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

  const [overview, matrix] = await Promise.all([
    getRolesOverview(),
    getRolePermissionMatrix(existingRole.roleName),
  ]);

  return {
    ...matrix,
    roles: overview.roles,
    auditLogs: overview.auditLogs,
  };
}

async function deleteCustomRole({
  roleIdentifier,
  actorUserId,
  ipAddress,
  userAgent,
}) {
  const existingRole = await requireExistingRole(roleIdentifier);
  if (existingRole.isSystem) {
    throw new AppError('System roles cannot be deleted.', 403);
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const { totalUsers } = await rolePermissionModel.countUsersAssignedToRole(
      existingRole.roleName,
      conn
    );
    if (totalUsers > 0) {
      throw new AppError(
        `Cannot delete "${existingRole.roleName}" because ${totalUsers} ${
          totalUsers === 1 ? 'user is' : 'users are'
        } assigned to it. Reassign them first.`,
        409
      );
    }

    await rolePermissionModel.deleteCustomRole(existingRole.roleName, conn);

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId,
        eventType: 'CUSTOM_ROLE_DELETED',
        targetRole: existingRole.roleName,
        summary: `Deleted unused custom role "${existingRole.roleName}".`,
        details: {
          roleName: existingRole.roleName,
          roleCode: existingRole.roleCode,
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

  const overview = await getRolesOverview();
  return overview;
}

async function updateRolePermissions({
  roleIdentifier,
  grantedKeys,
  actorUserId,
  ipAddress,
  userAgent,
}) {
  const roleDef = await requireExistingRole(roleIdentifier);
  if (!roleDef.isConfigurable) {
    throw new AppError(
      `Permissions for the ${roleDef.roleName} role are fixed and cannot be modified.`,
      403
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const { keyToId, nextGrantedSet } = await resolveValidatedPermissionIds(
      grantedKeys,
      conn
    );

    if (roleDef.roleName === 'Manager') {
      const attemptedMasterData = [...nextGrantedSet].find((k) =>
        k.startsWith('master_data.')
      );
      if (attemptedMasterData) {
        throw new AppError(
          'Master Data is an Admin-only module and cannot be enabled for the Manager role.',
          403
        );
      }
    }

    const currentRows = await rolePermissionModel.getRolePermissions(
      roleDef.roleName,
      conn
    );
    const currentGrantedSet = new Set(
      currentRows.filter((r) => r.isGranted).map((r) => r.permissionKey)
    );

    const added = [...nextGrantedSet].filter((k) => !currentGrantedSet.has(k));
    const removed = [...currentGrantedSet].filter(
      (k) => !nextGrantedSet.has(k)
    );

    for (const [key, permissionId] of keyToId.entries()) {
      await rolePermissionModel.upsertRolePermissionGrant(
        {
          roleName: roleDef.roleName,
          permissionId,
          isGranted: nextGrantedSet.has(key),
          actorId: actorUserId,
        },
        conn
      );
    }

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId,
        eventType: 'ROLE_PERMISSIONS_UPDATED',
        targetRole: roleDef.roleName,
        summary: `Updated ${roleDef.roleName} permissions (+${added.length}, -${removed.length}; ${nextGrantedSet.size} active).`,
        details: {
          added,
          removed,
          totalGranted: nextGrantedSet.size,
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

  const [overview, matrix] = await Promise.all([
    getRolesOverview(),
    getRolePermissionMatrix(roleDef.roleName),
  ]);

  return {
    ...matrix,
    roles: overview.roles,
    auditLogs: overview.auditLogs,
  };
}

async function restoreDefaultPermissions({
  roleIdentifier,
  actorUserId,
  ipAddress,
  userAgent,
}) {
  const roleDef = await requireExistingRole(roleIdentifier);
  if (!roleDef.isConfigurable) {
    throw new AppError(
      `Permissions for the ${roleDef.roleName} role are fixed and cannot be restored.`,
      403
    );
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await rolePermissionModel.restoreDefaultGrants(
      roleDef.roleName,
      actorUserId,
      conn
    );

    const restoredRows = await rolePermissionModel.getRolePermissions(
      roleDef.roleName,
      conn
    );
    const grantedCount = restoredRows.filter((r) => r.isGranted).length;

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId,
        eventType: 'ROLE_PERMISSIONS_RESTORED',
        targetRole: roleDef.roleName,
        summary: `Restored default permissions for ${roleDef.roleName} (${grantedCount} active).`,
        details: { totalGranted: grantedCount },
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

  const [overview, matrix] = await Promise.all([
    getRolesOverview(),
    getRolePermissionMatrix(roleDef.roleName),
  ]);

  return {
    ...matrix,
    roles: overview.roles,
    auditLogs: overview.auditLogs,
  };
}

async function listUsersForRoleAssignment() {
  const users = await userModel.listUsers();
  return { users };
}

async function assignUserRole({
  userId,
  roleName,
  actorUserId,
  ipAddress,
  userAgent,
}) {
  const parsedUserId = Number(userId);
  if (!Number.isInteger(parsedUserId) || parsedUserId <= 0) {
    throw new AppError('Invalid user ID.', 400);
  }

  const targetRole = await requireExistingRole(roleName);
  if (!targetRole.isActive) {
    throw new AppError(
      `Cannot assign inactive role "${targetRole.roleName}" to a user.`,
      400
    );
  }

  const conn = await pool.getConnection();
  let updatedUser;
  try {
    await conn.beginTransaction();

    const user = await userModel.findUserById(parsedUserId, conn);
    if (!user) {
      throw new AppError('User account not found.', 404);
    }

    if (
      user.role === 'Admin' &&
      user.status === 'Active' &&
      targetRole.roleName !== 'Admin'
    ) {
      const adminCount = await userModel.countActiveAdmins(conn);
      if (adminCount <= 1) {
        throw new AppError(
          'Cannot reassign the last active Admin account.',
          409
        );
      }
    }

    await userModel.updateUserRole(parsedUserId, targetRole.roleName, conn);
    updatedUser = await userModel.findUserById(parsedUserId, conn);

    await rolePermissionModel.createSecurityAuditLog(
      {
        actorUserId,
        eventType: 'USER_ROLE_ASSIGNED',
        targetRole: targetRole.roleName,
        summary: `Assigned role "${targetRole.roleName}" to user ${user.username} (was "${user.role}").`,
        details: {
          userId: user.id,
          username: user.username,
          previousRole: user.role,
          nextRole: targetRole.roleName,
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

  const overview = await getRolesOverview();
  return {
    user: {
      id: updatedUser.id,
      companyId: updatedUser.company_id || null,
      fullName: updatedUser.full_name,
      username: updatedUser.username,
      mobileNumber: updatedUser.mobile_number,
      role: updatedUser.role,
      status: updatedUser.status,
    },
    roles: overview.roles,
    auditLogs: overview.auditLogs,
  };
}

module.exports = {
  getRolesOverview,
  getRolePermissionMatrix,
  createCustomRole,
  updateCustomRole,
  updateCustomRoleStatus,
  deleteCustomRole,
  updateRolePermissions,
  restoreDefaultPermissions,
  listUsersForRoleAssignment,
  assignUserRole,
};
