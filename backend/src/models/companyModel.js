const { pool } = require('../config/db');

async function findPrimaryCompany(conn = pool) {
  const [rows] = await conn.query(
    `SELECT id, company_name, branch_name, mobile_number, email, address, logo_mime_type,
            primary_admin_user_id, status, suspended_at, archived_at, archive_recovery_until,
            status_reason, closed_at, closed_by_super_admin_id, retention_days,
            retention_expires_at, legal_hold, legal_hold_reason,
            last_export_generated_at, last_export_verified_at, last_export_checksum,
            permanently_deleted_at, permanently_deleted_by_super_admin_id, is_setup_completed
     FROM companies
     ORDER BY id ASC
     LIMIT 1`
  );
  return rows[0] || null;
}

async function findCompanyById(companyId, conn = pool) {
  if (!companyId) return null;
  const [rows] = await conn.query(
    `SELECT id, company_name, branch_name, mobile_number, email, address, logo_mime_type,
            primary_admin_user_id, status, suspended_at, archived_at, archive_recovery_until,
            status_reason, closed_at, closed_by_super_admin_id, retention_days,
            retention_expires_at, legal_hold, legal_hold_reason,
            last_export_generated_at, last_export_verified_at, last_export_checksum,
            permanently_deleted_at, permanently_deleted_by_super_admin_id, is_setup_completed
     FROM companies
     WHERE id = ?
     LIMIT 1`,
    [companyId]
  );
  return rows[0] || null;
}

async function findPrimaryCompanyWithLogo(conn = pool) {
  const [rows] = await conn.query(
    `SELECT id, company_name, branch_name, mobile_number, email, address, logo_data, logo_mime_type, is_setup_completed
     FROM companies
     ORDER BY id ASC
     LIMIT 1`
  );
  return rows[0] || null;
}

async function findCompanyWithLogo(companyId, conn = pool) {
  if (!companyId) return null;
  const [rows] = await conn.query(
    `SELECT id, company_name, branch_name, mobile_number, email, address, logo_data, logo_mime_type, is_setup_completed
     FROM companies
     WHERE id = ?
     LIMIT 1`,
    [companyId]
  );
  return rows[0] || null;
}

async function listCompanies(conn = pool) {
  const [rows] = await conn.query(
    `SELECT id, company_name, branch_name, mobile_number, email, address,
            primary_admin_user_id, status, is_setup_completed, created_at
     FROM companies
     ORDER BY id ASC`
  );
  return rows;
}

async function setPrimaryAdminUserId(companyId, adminUserId, conn = pool) {
  if (!companyId || !adminUserId) return;
  await conn.query(
    `UPDATE companies
     SET primary_admin_user_id = ?
     WHERE id = ? AND primary_admin_user_id IS NULL`,
    [adminUserId, companyId]
  );
}

async function transferPrimaryAdminUserId(
  companyId,
  newPrimaryAdminUserId,
  conn = pool
) {
  if (!companyId || !newPrimaryAdminUserId) return false;
  const [result] = await conn.query(
    `UPDATE companies
     SET primary_admin_user_id = ?
     WHERE id = ?`,
    [newPrimaryAdminUserId, companyId]
  );
  return result.affectedRows > 0;
}

async function updateCompanyById(
  companyId,
  { companyName, address, mobileNumber, email },
  conn = pool
) {
  if (!companyId) return null;
  const [result] = await conn.query(
    `UPDATE companies
     SET company_name = ?,
         address = ?,
         mobile_number = ?,
         email = ?
     WHERE id = ?`,
    [companyName, address, mobileNumber, email || null, companyId]
  );
  if (result.affectedRows === 0) return null;
  return findCompanyById(companyId, conn);
}

async function updatePrimaryCompany(
  { companyName, address, mobileNumber, email },
  conn = pool
) {
  const primary = await findPrimaryCompany(conn);
  if (!primary) return null;
  return updateCompanyById(
    primary.id,
    { companyName, address, mobileNumber, email },
    conn
  );
}

async function createCompany(
  { companyName, branchName, mobileNumber, address, logoData, logoMimeType },
  conn = pool
) {
  const [result] = await conn.query(
    `INSERT INTO companies (
      company_name, branch_name, mobile_number, address, logo_data, logo_mime_type, is_setup_completed
    ) VALUES (?, ?, ?, ?, ?, ?, 1)`,
    [
      companyName,
      branchName || null,
      mobileNumber,
      address ?? '',
      logoData || null,
      logoMimeType || null,
    ]
  );
  return result.insertId;
}

module.exports = {
  findPrimaryCompany,
  findCompanyById,
  findPrimaryCompanyWithLogo,
  findCompanyWithLogo,
  listCompanies,
  createCompany,
  setPrimaryAdminUserId,
  transferPrimaryAdminUserId,
  updateCompanyById,
  updatePrimaryCompany,
};
