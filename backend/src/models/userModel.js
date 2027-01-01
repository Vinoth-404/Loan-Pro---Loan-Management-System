const { pool } = require('../config/db');

async function findAdminExists({ forUpdate = false } = {}, conn = pool) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT id FROM users WHERE role = 'Admin' LIMIT 1${lockClause}`
  );
  return rows.length > 0;
}

async function findUserByIdentifier(identifier, normalizedMobile, conn = pool) {
  if (normalizedMobile) {
    const [rows] = await conn.query(
      `(SELECT u.id, u.company_id, u.staff_code, u.full_name, u.username, u.mobile_number, u.email,
               u.password_hash, u.role, u.status, u.force_password_change, u.last_password_reset_at, u.token_version,
               c.status AS company_status, 0 AS match_priority
        FROM users u
        LEFT JOIN companies c ON c.id = u.company_id
        WHERE u.username = ?
        LIMIT 1)
       UNION ALL
       (SELECT u.id, u.company_id, u.staff_code, u.full_name, u.username, u.mobile_number, u.email,
               u.password_hash, u.role, u.status, u.force_password_change, u.last_password_reset_at, u.token_version,
               c.status AS company_status, 1 AS match_priority
        FROM users u
        LEFT JOIN companies c ON c.id = u.company_id
        WHERE u.mobile_number = ?
        LIMIT 1)
       ORDER BY match_priority ASC, id ASC
       LIMIT 1`,
      [identifier, normalizedMobile]
    );
    return rows[0] || null;
  }

  const [rows] = await conn.query(
    `SELECT u.id, u.company_id, u.staff_code, u.full_name, u.username, u.mobile_number, u.email,
            u.password_hash, u.role, u.status, u.force_password_change, u.last_password_reset_at, u.token_version,
            c.status AS company_status
     FROM users u
     LEFT JOIN companies c ON c.id = u.company_id
     WHERE u.username = ?
     LIMIT 1`,
    [identifier]
  );
  return rows[0] || null;
}

async function findUserById(id, conn = pool) {
  const [rows] = await conn.query(
    `SELECT id, company_id, staff_code, full_name, username, mobile_number, email,
            role, status, force_password_change, last_password_reset_at, token_version
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [id]
  );
  return rows[0] || null;
}

async function findUserWithCompanyById(id, conn = pool) {
  const [rows] = await conn.query(
    `SELECT
       u.id, u.company_id, u.staff_code, u.full_name, u.username, u.mobile_number, u.email,
       u.role, u.status, u.force_password_change, u.last_password_reset_at, u.token_version,
       c.status AS company_status
     FROM users u
     LEFT JOIN companies c ON c.id = u.company_id
     WHERE u.id = ?
     LIMIT 1`,
    [id]
  );
  return rows[0] || null;
}

async function findUserAuthById(id, conn = pool) {
  const [rows] = await conn.query(
    `SELECT id, company_id, staff_code, full_name, username, mobile_number, email,
            password_hash, role, status, force_password_change, last_password_reset_at, token_version
     FROM users
     WHERE id = ?
     LIMIT 1`,
    [id]
  );
  return rows[0] || null;
}

async function updateUserPassword(userId, passwordHash, conn = pool) {
  const [result] = await conn.query(
    'UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 0) + 1 WHERE id = ?',
    [passwordHash, userId]
  );
  return result.affectedRows > 0;
}

async function updatePasswordAndClearForce({ userId, passwordHash }, conn = pool) {
  const [result] = await conn.query(
    `UPDATE users
     SET password_hash = ?,
         force_password_change = 0,
         last_password_reset_at = NOW(),
         token_version = COALESCE(token_version, 0) + 1
     WHERE id = ?`,
    [passwordHash, userId]
  );
  return result.affectedRows > 0;
}

async function createUser(
  {
    companyId,
    fullName,
    username,
    mobileNumber,
    passwordHash,
    role = 'Customer',
    status = 'Active',
    forcePasswordChange = false,
  },
  conn = pool
) {
  const [result] = await conn.query(
    `INSERT INTO users (
      company_id, full_name, username, mobile_number, password_hash, role, status, force_password_change
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      companyId || null,
      fullName,
      username,
      mobileNumber,
      passwordHash,
      role,
      status,
      forcePasswordChange ? 1 : 0,
    ]
  );
  return result.insertId;
}

async function updateLastLogin(userId, conn = pool) {
  await conn.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [
    userId,
  ]);
}

async function clearCustomerForcePasswordChange(userId, conn = pool) {
  const [result] = await conn.query(
    `UPDATE users
     SET force_password_change = 0
     WHERE id = ? AND role = 'Customer' AND force_password_change = 1`,
    [userId]
  );
  return result.affectedRows > 0;
}

async function listUsers(conn = pool, companyId = null) {
  const params = [];
  let whereSql = '';
  if (companyId) {
    whereSql = 'WHERE company_id = ?';
    params.push(Number(companyId));
  }
  const [rows] = await conn.query(
    `SELECT id, company_id, full_name, username, mobile_number, role, status, created_at
     FROM users
     ${whereSql}
     ORDER BY id ASC`,
    params
  );
  return rows.map((row) => ({
    id: row.id,
    companyId: row.company_id || null,
    fullName: row.full_name,
    username: row.username,
    mobileNumber: row.mobile_number,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
  }));
}

async function countActiveAdmins(conn = pool, companyId = null) {
  const params = [];
  let whereSql = `role = 'Admin' AND status = 'Active'`;
  if (companyId) {
    whereSql += ' AND company_id = ?';
    params.push(Number(companyId));
  }
  const [[row]] = await conn.query(
    `SELECT COUNT(*) AS cnt FROM users WHERE ${whereSql}`,
    params
  );
  return Number(row?.cnt || 0);
}

async function updateUserRole(userId, roleName, conn = pool) {
  const [result] = await conn.query(
    'UPDATE users SET role = ? WHERE id = ?',
    [roleName, userId]
  );
  return result.affectedRows > 0;
}

module.exports = {
  findAdminExists,
  findUserByIdentifier,
  findUserById,
  findUserWithCompanyById,
  findUserAuthById,
  createUser,
  updateLastLogin,
  clearCustomerForcePasswordChange,
  listUsers,
  countActiveAdmins,
  updateUserRole,
  updateUserPassword,
  updatePasswordAndClearForce,
};
