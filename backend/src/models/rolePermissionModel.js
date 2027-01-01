const { pool } = require('../config/db');
const {
  CUSTOMER_OWN_DATA_PERMISSIONS,
  PERMISSION_DEFINITIONS,
} = require('../config/permissionCatalog');
const { buildCompanyWhereClause, normalizeCompanyId } = require('../utils/tenantScope');

function mapRoleRow(row, totalPermissions = PERMISSION_DEFINITIONS.length) {
  let grantedCount = Number(row.granted_count || 0);
  if (row.role_name === 'Admin') {
    grantedCount = totalPermissions;
  } else if (row.role_name === 'Customer') {
    grantedCount = CUSTOMER_OWN_DATA_PERMISSIONS.size;
  }

  return {
    roleName: row.role_name,
    roleCode: row.role_code || '',
    description: row.description || '',
    isSystem: Boolean(row.is_system),
    isConfigurable: Boolean(row.is_configurable),
    isActive: Boolean(row.is_active),
    assignedUsersCount: Number(row.assigned_users_count || 0),
    activeUsersCount: Number(row.active_users_count || 0),
    grantedCount,
    totalCount: totalPermissions,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listRolesWithStats(conn = pool, companyId = null) {
  const cid = normalizeCompanyId(companyId);
  const userScope = buildCompanyWhereClause('company_id', cid);
  const roleScope =
    cid === null ? 'r.is_system = 1 OR r.company_id IS NULL' : '(r.is_system = 1 OR r.company_id = ?)';
  const rpTableSubquery = cid
    ? `SELECT
         p_role.role_name,
         SUM(CASE WHEN COALESCE(crp.is_granted, rp.is_granted, 0) = 1 THEN 1 ELSE 0 END) AS granted_count
       FROM (SELECT role_name FROM roles WHERE is_system = 1 OR company_id = ?) p_role
       CROSS JOIN permissions p
       LEFT JOIN company_role_permissions crp
         ON crp.company_id = ? AND crp.role_name = p_role.role_name AND crp.permission_id = p.id
       LEFT JOIN role_permissions rp
         ON rp.role_name = p_role.role_name AND rp.permission_id = p.id
       GROUP BY p_role.role_name`
    : `SELECT role_name, SUM(CASE WHEN is_granted = 1 THEN 1 ELSE 0 END) AS granted_count
       FROM role_permissions
       GROUP BY role_name`;

  const queryParams = [];
  if (cid) queryParams.push(cid, cid);
  queryParams.push(...userScope.params);
  if (cid) queryParams.push(cid);

  const [roleRows] = await conn.query(
    `SELECT
       r.role_name,
       r.role_code,
       r.company_id,
       r.description,
       r.is_system,
       r.is_configurable,
       r.is_active,
       r.created_at,
       r.updated_at,
       COALESCE(rp_stats.granted_count, 0) AS granted_count,
       COALESCE(user_stats.assigned_users_count, 0) AS assigned_users_count,
       COALESCE(user_stats.active_users_count, 0) AS active_users_count
     FROM roles r
     LEFT JOIN (${rpTableSubquery}) rp_stats ON rp_stats.role_name = r.role_name
     LEFT JOIN (
       SELECT
         role AS role_name,
         COUNT(*) AS assigned_users_count,
         SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END) AS active_users_count
       FROM users
       WHERE ${userScope.clause}
       GROUP BY role
     ) user_stats ON user_stats.role_name = r.role_name
     WHERE ${roleScope}
     ORDER BY
       CASE WHEN r.is_system = 1 THEN 0 ELSE 1 END ASC,
       FIELD(r.role_name, 'Admin', 'Manager', 'Collector', 'Customer'),
       r.created_at ASC,
       r.role_name ASC`,
    queryParams
  );

  const totalPermissions = PERMISSION_DEFINITIONS.length;
  return roleRows.map((row) => mapRoleRow(row, totalPermissions));
}

async function findRoleByIdentifier(identifier, conn = pool, companyId = null) {
  const value = String(identifier || '').trim();
  if (!value) return null;

  const cid = normalizeCompanyId(companyId);
  const roleScope =
    cid === null ? '1=1' : '(r.is_system = 1 OR r.company_id = ?)';
  const params = [value, value.toUpperCase()];
  if (cid !== null) params.push(cid);

  const [rows] = await conn.query(
    `SELECT
       r.role_name,
       r.role_code,
       r.company_id,
       r.description,
       r.is_system,
       r.is_configurable,
       r.is_active,
       r.created_at,
       r.updated_at
     FROM roles r
     WHERE (r.role_name = ? OR r.role_code = ?) AND ${roleScope}
     LIMIT 1`,
    params
  );

  if (!rows[0]) return null;
  return mapRoleRow(rows[0]);
}

async function roleNameExists(roleName, excludeRoleName = null, conn = pool) {
  const params = [roleName];
  let sql = 'SELECT role_name FROM roles WHERE LOWER(role_name) = LOWER(?)';
  if (excludeRoleName) {
    sql += ' AND role_name <> ?';
    params.push(excludeRoleName);
  }
  sql += ' LIMIT 1';
  const [rows] = await conn.query(sql, params);
  return rows.length > 0;
}

async function roleCodeExists(roleCode, excludeRoleName = null, conn = pool) {
  const params = [roleCode];
  let sql = 'SELECT role_name FROM roles WHERE role_code = ?';
  if (excludeRoleName) {
    sql += ' AND role_name <> ?';
    params.push(excludeRoleName);
  }
  sql += ' LIMIT 1';
  const [rows] = await conn.query(sql, params);
  return rows.length > 0;
}

async function countUsersAssignedToRole(roleName, conn = pool, companyId = null) {
  const userScope = buildCompanyWhereClause('company_id', companyId);
  const [[row]] = await conn.query(
    `SELECT
       COUNT(*) AS total_users,
       COALESCE(SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END), 0) AS active_users
     FROM users
     WHERE role = ? AND ${userScope.clause}`,
    [roleName, ...userScope.params]
  );

  return {
    totalUsers: Number(row?.total_users || 0),
    activeUsers: Number(row?.active_users || 0),
  };
}

async function createCustomRole(
  { roleName, roleCode, description, companyId = null },
  conn = pool
) {
  await conn.query(
    `INSERT INTO roles (
      role_name, role_code, company_id, description, is_system, is_configurable, is_active
    ) VALUES (?, ?, ?, ?, 0, 1, 1)`,
    [roleName, roleCode, normalizeCompanyId(companyId), description || '']
  );
}

async function seedZeroPermissionsForRole(
  { roleName, permissionIds, grantedIdSet = new Set(), actorId, companyId = null },
  conn = pool
) {
  const cid = normalizeCompanyId(companyId);
  for (const permissionId of permissionIds) {
    const isGranted = grantedIdSet.has(permissionId) ? 1 : 0;
    if (cid) {
      await conn.query(
        `INSERT IGNORE INTO company_role_permissions (company_id, role_name, permission_id, is_granted, is_default, updated_by)
         VALUES (?, ?, ?, ?, 0, ?)`,
        [cid, roleName, permissionId, isGranted, actorId || null]
      );
    } else {
      await conn.query(
        `INSERT IGNORE INTO role_permissions (role_name, permission_id, is_granted, is_default, updated_by)
         VALUES (?, ?, ?, 0, ?)`,
        [roleName, permissionId, isGranted, actorId || null]
      );
    }
  }
}

async function updateCustomRole(
  { currentRoleName, nextRoleName, description, companyId = null },
  conn = pool
) {
  const scope = buildCompanyWhereClause('company_id', companyId);
  const [result] = await conn.query(
    `UPDATE roles
     SET role_name = ?, description = ?
     WHERE role_name = ? AND is_system = 0 AND ${scope.clause}`,
    [nextRoleName, description || '', currentRoleName, ...scope.params]
  );
  return result.affectedRows > 0;
}

async function updateCustomRoleStatus({ roleName, isActive, companyId = null }, conn = pool) {
  const scope = buildCompanyWhereClause('company_id', companyId);
  const [result] = await conn.query(
    `UPDATE roles
     SET is_active = ?
     WHERE role_name = ? AND is_system = 0 AND ${scope.clause}`,
    [isActive ? 1 : 0, roleName, ...scope.params]
  );
  return result.affectedRows > 0;
}

async function deleteCustomRole(roleName, conn = pool, companyId = null) {
  const scope = buildCompanyWhereClause('company_id', companyId);
  const [result] = await conn.query(
    `DELETE FROM roles WHERE role_name = ? AND is_system = 0 AND ${scope.clause}`,
    [roleName, ...scope.params]
  );
  return result.affectedRows > 0;
}

async function getRolePermissions(roleName, conn = pool, companyId = null) {
  const cid = normalizeCompanyId(companyId);
  const [rows] = cid
    ? await conn.query(
        `SELECT
           p.id,
           p.permission_key,
           p.module_key,
           p.module_label,
           p.action_key,
           p.action_label,
           p.display_order,
           COALESCE(crp.is_granted, rp.is_granted, 0) AS is_granted,
           COALESCE(crp.is_default, rp.is_default, 0) AS is_default,
           COALESCE(crp.updated_at, rp.updated_at) AS updated_at
         FROM permissions p
         LEFT JOIN company_role_permissions crp
           ON crp.permission_id = p.id AND crp.role_name = ? AND crp.company_id = ?
         LEFT JOIN role_permissions rp
           ON rp.permission_id = p.id AND rp.role_name = ?
         ORDER BY p.display_order ASC`,
        [roleName, cid, roleName]
      )
    : await conn.query(
        `SELECT
           p.id,
           p.permission_key,
           p.module_key,
           p.module_label,
           p.action_key,
           p.action_label,
           p.display_order,
           COALESCE(rp.is_granted, 0) AS is_granted,
           COALESCE(rp.is_default, 0) AS is_default,
           rp.updated_at
         FROM permissions p
         LEFT JOIN role_permissions rp
           ON rp.permission_id = p.id AND rp.role_name = ?
         ORDER BY p.display_order ASC`,
        [roleName]
      );

  return rows.map((row) => ({
    id: row.id,
    permissionKey: row.permission_key,
    moduleKey: row.module_key,
    moduleLabel: row.module_label,
    actionKey: row.action_key,
    actionLabel: row.action_label,
    isGranted:
      roleName === 'Admin'
        ? true
        : roleName === 'Customer'
          ? CUSTOMER_OWN_DATA_PERMISSIONS.has(row.permission_key)
          : Boolean(row.is_granted),
    isDefault: Boolean(row.is_default),
    updatedAt: row.updated_at,
  }));
}

async function getGrantedPermissionKeys(roleName, conn = pool, companyId = null) {
  if (roleName === 'Admin') {
    return PERMISSION_DEFINITIONS.map((p) => p.permissionKey);
  }
  if (roleName === 'Customer') {
    return Array.from(CUSTOMER_OWN_DATA_PERMISSIONS);
  }

  const cid = normalizeCompanyId(companyId);
  const [rows] = cid
    ? await conn.query(
        `SELECT p.permission_key
         FROM permissions p
         LEFT JOIN company_role_permissions crp
           ON crp.permission_id = p.id AND crp.role_name = ? AND crp.company_id = ?
         LEFT JOIN role_permissions rp
           ON rp.permission_id = p.id AND rp.role_name = ?
         WHERE COALESCE(crp.is_granted, rp.is_granted, 0) = 1
         ORDER BY p.display_order ASC`,
        [roleName, cid, roleName]
      )
    : await conn.query(
        `SELECT p.permission_key
         FROM permissions p
         INNER JOIN role_permissions rp
           ON rp.permission_id = p.id AND rp.role_name = ? AND rp.is_granted = 1
         ORDER BY p.display_order ASC`,
        [roleName]
      );

  return rows.map((row) => row.permission_key);
}

async function hasRolePermission(roleName, permissionKey, conn = pool, companyId = null) {
  const cid = normalizeCompanyId(companyId);
  if (cid) {
    const [rows] = await conn.query(
      `SELECT COALESCE(crp.is_granted, rp.is_granted, 0) AS is_granted
       FROM roles r
       INNER JOIN permissions p ON p.permission_key = ?
       LEFT JOIN company_role_permissions crp
         ON crp.company_id = ? AND crp.role_name = r.role_name AND crp.permission_id = p.id
       LEFT JOIN role_permissions rp
         ON rp.role_name = r.role_name AND rp.permission_id = p.id
       WHERE r.role_name = ? AND r.is_active = 1 AND (r.is_system = 1 OR r.company_id = ?)
       LIMIT 1`,
      [permissionKey, cid, roleName, cid]
    );
    return Boolean(rows[0]?.is_granted);
  }

  const [rows] = await conn.query(
    `SELECT rp.is_granted
     FROM role_permissions rp
     INNER JOIN roles r ON rp.role_name = r.role_name
     INNER JOIN permissions p ON rp.permission_id = p.id
     WHERE rp.role_name = ? AND r.is_active = 1 AND p.permission_key = ?
     LIMIT 1`,
    [roleName, permissionKey]
  );
  return Boolean(rows[0]?.is_granted);
}

async function listAllPermissions(conn = pool) {
  const [rows] = await conn.query(
    'SELECT id, permission_key FROM permissions ORDER BY display_order ASC'
  );
  return rows;
}

async function upsertRolePermissionGrant(
  { roleName, permissionId, isGranted, actorId, companyId = null },
  conn = pool
) {
  const cid = normalizeCompanyId(companyId);
  if (cid) {
    await conn.query(
      `INSERT INTO company_role_permissions (company_id, role_name, permission_id, is_granted, is_default, updated_by)
       VALUES (?, ?, ?, ?, 0, ?)
       ON DUPLICATE KEY UPDATE
         is_granted = VALUES(is_granted),
         updated_by = VALUES(updated_by)`,
      [cid, roleName, permissionId, isGranted ? 1 : 0, actorId]
    );
    return;
  }

  await conn.query(
    `INSERT INTO role_permissions (role_name, permission_id, is_granted, is_default, updated_by)
     VALUES (?, ?, ?, 0, ?)
     ON DUPLICATE KEY UPDATE
       is_granted = VALUES(is_granted),
       updated_by = VALUES(updated_by)`,
    [roleName, permissionId, isGranted ? 1 : 0, actorId]
  );
}

async function restoreDefaultGrants(roleName, actorId, conn = pool, companyId = null) {
  const cid = normalizeCompanyId(companyId);
  if (cid) {
    await conn.query(
      `UPDATE company_role_permissions
       SET is_granted = is_default, updated_by = ?
       WHERE company_id = ? AND role_name = ?`,
      [actorId, cid, roleName]
    );
    return;
  }

  await conn.query(
    `UPDATE role_permissions
     SET is_granted = is_default, updated_by = ?
     WHERE role_name = ?`,
    [actorId, roleName]
  );
}

async function createSecurityAuditLog(
  { companyId = null, actorUserId, eventType, targetRole, summary, details, ipAddress, userAgent },
  conn = pool
) {
  const [result] = await conn.query(
    `INSERT INTO security_audit_logs (
      company_id, actor_user_id, event_type, target_role, summary, details_json, ip_address, user_agent
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      normalizeCompanyId(companyId),
      actorUserId || null,
      eventType,
      targetRole ? String(targetRole).slice(0, 80) : null,
      summary,
      details ? JSON.stringify(details) : null,
      ipAddress ? String(ipAddress).slice(0, 45) : null,
      userAgent ? String(userAgent).slice(0, 255) : null,
    ]
  );
  return result.insertId;
}

async function listSecurityAuditLogs(limit = 15, conn = pool, companyId = null) {
  const safeLimit = Math.min(Math.max(Number(limit) || 15, 1), 100);
  const scope = buildCompanyWhereClause('a.company_id', companyId);
  const [rows] = await conn.query(
    `SELECT
       a.id,
       a.event_type,
       a.target_role,
       a.summary,
       a.details_json,
       a.ip_address,
       a.created_at,
       u.full_name AS actor_name,
       u.username AS actor_username
     FROM security_audit_logs a
     LEFT JOIN users u ON a.actor_user_id = u.id
     WHERE ${scope.clause}
     ORDER BY a.created_at DESC, a.id DESC
     LIMIT ?`,
    [...scope.params, safeLimit]
  );

  return rows.map((row) => ({
    id: row.id,
    eventType: row.event_type,
    targetRole: row.target_role,
    summary: row.summary,
    details:
      typeof row.details_json === 'string'
        ? JSON.parse(row.details_json)
        : row.details_json || null,
    actorName: row.actor_name || 'System',
    actorUsername: row.actor_username || '',
    createdAt: row.created_at,
  }));
}

module.exports = {
  listRolesWithStats,
  findRoleByIdentifier,
  roleNameExists,
  roleCodeExists,
  countUsersAssignedToRole,
  createCustomRole,
  seedZeroPermissionsForRole,
  updateCustomRole,
  updateCustomRoleStatus,
  deleteCustomRole,
  getRolePermissions,
  getGrantedPermissionKeys,
  hasRolePermission,
  listAllPermissions,
  upsertRolePermissionGrant,
  restoreDefaultGrants,
  createSecurityAuditLog,
  listSecurityAuditLogs,
};
