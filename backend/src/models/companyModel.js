const { pool } = require('../config/db');

async function findPrimaryCompany(conn = pool) {
  const [rows] = await conn.query(
    `SELECT id, company_name, branch_name, mobile_number, email, address, logo_mime_type, is_setup_completed
     FROM companies
     ORDER BY id ASC
     LIMIT 1`
  );
  return rows[0] || null;
}

async function updatePrimaryCompany(
  { companyName, address, mobileNumber, email },
  conn = pool
) {
  const primary = await findPrimaryCompany(conn);
  if (!primary) return null;

  await conn.query(
    `UPDATE companies
     SET company_name = ?,
         address = ?,
         mobile_number = ?,
         email = ?
     WHERE id = ?`,
    [companyName, address, mobileNumber, email || null, primary.id]
  );
  return findPrimaryCompany(conn);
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
      address,
      logoData || null,
      logoMimeType || null,
    ]
  );
  return result.insertId;
}

module.exports = {
  findPrimaryCompany,
  createCompany,
  updatePrimaryCompany,
};
