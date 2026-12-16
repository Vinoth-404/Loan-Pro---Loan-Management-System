const { pool } = require('../config/db');

function formatStaffCode(row) {
  return row.staff_code || `STF-${String(row.id).padStart(5, '0')}`;
}

function mapStaffRow(row) {
  return {
    id: row.id,
    staffCode: formatStaffCode(row),
    companyId: row.company_id || null,
    fullName: row.full_name,
    username: row.username,
    mobileNumber: row.mobile_number,
    email: row.email || '',
    role: row.role,
    status: row.status,
    isPermanentAdmin: row.role === 'Admin',
    passwordStatus:
      row.password_status === 'Set' ? 'Set' : 'Not Set',
    forcePasswordChange: Boolean(row.force_password_change),
    lastPasswordResetAt: row.last_password_reset_at || null,
    lastLoginAt: row.last_login_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listStaffRoles(conn = pool) {
  const [rows] = await conn.query(
    `SELECT role_name, role_code, is_system, is_configurable, is_active
     FROM roles
     WHERE role_name <> 'Customer'
     ORDER BY
       CASE WHEN is_system = 1 THEN 0 ELSE 1 END ASC,
       FIELD(role_name, 'Admin', 'Manager', 'Collector'),
       role_name ASC`
  );

  return rows.map((row) => ({
    roleName: row.role_name,
    roleCode: row.role_code || '',
    isSystem: Boolean(row.is_system),
    isConfigurable: Boolean(row.is_configurable),
    isActive: Boolean(row.is_active),
    isAssignable: row.role_name !== 'Admin' && Boolean(row.is_active),
  }));
}

async function listStaff(
  { search = '', role = 'all', status = 'all', page = 1, limit = 15 },
  conn = pool
) {
  const safeLimit = Math.min(Math.max(Number(limit) || 15, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const whereParts = ["u.role <> 'Customer'"];
  const params = [];

  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    const likePattern = `%${trimmedSearch}%`;
    whereParts.push(
      "(COALESCE(u.staff_code, CONCAT('STF-', LPAD(u.id, 5, '0'))) LIKE ? OR u.full_name LIKE ? OR u.mobile_number LIKE ? OR COALESCE(u.email, '') LIKE ? OR u.username LIKE ?)"
    );
    params.push(likePattern, likePattern, likePattern, likePattern, likePattern);
  }

  if (role && role !== 'all') {
    whereParts.push('u.role = ?');
    params.push(role);
  }

  if (status && status !== 'all') {
    whereParts.push('u.status = ?');
    params.push(status);
  }

  const whereSql = `WHERE ${whereParts.join(' AND ')}`;

  const [[countRow]] = await conn.query(
    `SELECT COUNT(*) AS total FROM users u ${whereSql}`,
    params
  );
  const total = Number(countRow?.total || 0);
  const totalPages = Math.max(Math.ceil(total / safeLimit), 1);

  const [rows] = await conn.query(
    `SELECT
       u.id,
       u.company_id,
       u.staff_code,
       u.full_name,
       u.username,
       u.mobile_number,
       u.email,
       u.role,
       u.status,
       CASE
         WHEN u.password_hash IS NOT NULL
          AND TRIM(u.password_hash) <> ''
          AND u.password_hash LIKE '$2%' THEN 'Set'
         ELSE 'Not Set'
       END AS password_status,
       u.force_password_change,
       u.last_password_reset_at,
       u.last_login_at,
       u.created_at,
       u.updated_at
     FROM users u
     ${whereSql}
     ORDER BY u.id DESC
     LIMIT ? OFFSET ?`,
    [...params, safeLimit, offset]
  );

  return {
    items: rows.map(mapStaffRow),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages,
    },
  };
}

async function findStaffById(id, conn = pool, { forUpdate = false } = {}) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT
       id,
       company_id,
       staff_code,
       full_name,
       username,
       mobile_number,
       email,
       role,
       status,
       CASE
         WHEN password_hash IS NOT NULL
          AND TRIM(password_hash) <> ''
          AND password_hash LIKE '$2%' THEN 'Set'
         ELSE 'Not Set'
       END AS password_status,
       force_password_change,
       last_password_reset_at,
       last_login_at,
       created_at,
       updated_at
     FROM users
     WHERE id = ? AND role <> 'Customer'
     LIMIT 1${lockClause}`,
    [id]
  );
  return rows[0] ? mapStaffRow(rows[0]) : null;
}

async function findUserConflict(
  { username, email, mobileNumber, excludeUserId = null },
  conn = pool
) {
  const conditions = [];
  const params = [];

  if (username) {
    conditions.push('LOWER(username) = LOWER(?)');
    params.push(username);
  }
  if (email) {
    conditions.push('LOWER(email) = LOWER(?)');
    params.push(email);
  }
  if (mobileNumber) {
    conditions.push('mobile_number = ?');
    params.push(mobileNumber);
  }

  if (conditions.length === 0) return null;

  let sql = `SELECT id, username, email, mobile_number FROM users WHERE (${conditions.join(' OR ')})`;
  if (excludeUserId) {
    sql += ' AND id <> ?';
    params.push(excludeUserId);
  }
  sql += ' LIMIT 1';

  const [rows] = await conn.query(sql, params);
  return rows[0] || null;
}

async function createStaffUser(
  {
    companyId,
    fullName,
    username,
    mobileNumber,
    email,
    passwordHash,
    role,
    forcePasswordChange = false,
  },
  conn = pool
) {
  const [result] = await conn.query(
    `INSERT INTO users (
      company_id, full_name, username, mobile_number, email, password_hash, force_password_change, role, status
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Active')`,
    [
      companyId || null,
      fullName,
      username,
      mobileNumber,
      email,
      passwordHash,
      forcePasswordChange ? 1 : 0,
      role,
    ]
  );

  const staffId = result.insertId;
  await conn.query(
    `UPDATE users SET staff_code = CONCAT('STF-', LPAD(id, 5, '0')) WHERE id = ?`,
    [staffId]
  );

  return staffId;
}

async function resetStaffPassword(
  id,
  { passwordHash, actorUserId },
  conn = pool
) {
  const [result] = await conn.query(
    `UPDATE users
     SET password_hash = ?,
         force_password_change = 1,
         token_version = COALESCE(token_version, 0) + 1,
         last_password_reset_at = NOW(),
         last_password_reset_by = ?
     WHERE id = ? AND role <> 'Customer' AND role <> 'Admin'`,
    [passwordHash, actorUserId || null, id]
  );
  return result.affectedRows > 0;
}

async function upsertTestingCredential(
  { userId, encryptedPassword, actorUserId },
  conn = pool
) {
  if (!encryptedPassword) return false;
  await conn.query(
    `INSERT INTO staff_testing_credentials (user_id, encrypted_password, updated_by)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE
       encrypted_password = VALUES(encrypted_password),
       updated_by = VALUES(updated_by)`,
    [userId, encryptedPassword, actorUserId || null]
  );
  return true;
}

async function findEncryptedTestingCredential(userId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT encrypted_password
     FROM staff_testing_credentials
     WHERE user_id = ?
     LIMIT 1`,
    [userId]
  );
  return rows[0]?.encrypted_password || null;
}

async function updateStaffUser(
  id,
  { fullName, username, mobileNumber, email, role },
  conn = pool
) {
  const [result] = await conn.query(
    `UPDATE users
     SET full_name = ?, username = ?, mobile_number = ?, email = ?, role = ?,
         staff_code = COALESCE(staff_code, CONCAT('STF-', LPAD(id, 5, '0')))
     WHERE id = ? AND role <> 'Customer' AND role <> 'Admin'`,
    [fullName, username, mobileNumber, email, role, id]
  );
  return result.affectedRows > 0;
}

async function updateStaffStatus(id, status, conn = pool) {
  const [result] = await conn.query(
    `UPDATE users
     SET status = ?
     WHERE id = ? AND role <> 'Customer' AND role <> 'Admin'`,
    [status, id]
  );
  return result.affectedRows > 0;
}

module.exports = {
  listStaffRoles,
  listStaff,
  findStaffById,
  findUserConflict,
  createStaffUser,
  updateStaffUser,
  updateStaffStatus,
  resetStaffPassword,
  upsertTestingCredential,
  findEncryptedTestingCredential,
};
