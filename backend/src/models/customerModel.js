const env = require('../config/env');
const { pool } = require('../config/db');
const collectorFieldOpsModel = require('./collectorFieldOpsModel');
const {
  decryptDocumentNumber,
  getDocumentTypeRule,
} = require('../utils/kycCrypto');
const { buildCompanyWhereClause, normalizeCompanyId } = require('../utils/tenantScope');
const { normalizeIndianMobile } = require('../utils/validation');

const BCRYPT_HASH_REGEX = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

function isBcryptHashConfigured(passwordHash) {
  return BCRYPT_HASH_REGEX.test(String(passwordHash || '').trim());
}

function mapCustomerSummaryRow(row) {
  const hasPasswordConfigured = isBcryptHashConfigured(row.password_hash);
  const hasValidMobile = Boolean(normalizeIndianMobile(row.mobile_number));
  const hasLoginCredentials = Boolean(
    row.user_id && hasPasswordConfigured && hasValidMobile
  );
  const forcePasswordChange = Boolean(row.force_password_change);
  const hasPendingTemporaryPassword = Boolean(
    hasLoginCredentials && forcePasswordChange && row.has_pending_credential
  );
  let credentialStatus = 'NOT_CONFIGURED';
  if (hasLoginCredentials) {
    credentialStatus = forcePasswordChange ? 'CHANGE_REQUIRED' : 'CONFIGURED';
  }

  return {
    id: row.id,
    userId: row.user_id,
    companyId: row.company_id || null,
    customerCode: row.customer_code,
    fullName: row.full_name,
    username: row.username,
    mobileNumber: row.mobile_number,
    email: row.email || '',
    accountStatus: row.account_status,
    kycStatus: row.kyc_status,
    hasLoginCredentials,
    hasPasswordConfigured,
    hasPendingTemporaryPassword,
    forcePasswordChange,
    credentialStatus,
    lastPasswordResetAt: row.last_password_reset_at || null,
    assignedCollectorId: row.assigned_collector_id || null,
    assignedCollectorName: row.collector_name || '',
    assignedCollectorUsername: row.collector_username || '',
    assignedAt: row.assigned_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function formatSqlDateOnly(val) {
  if (!val) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const s = String(val).trim();
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

function mapCustomerDetailRow(row) {
  return {
    ...mapCustomerSummaryRow(row),
    dateOfBirth: formatSqlDateOnly(row.date_of_birth),
    gender: row.gender || '',
    doorNumber: row.door_number || '',
    street: row.street || '',
    areaVillage: row.area_village || '',
    city: row.city || '',
    district: row.district || '',
    state: row.state || '',
    pinCode: row.pin_code || '',
    occupation: row.occupation || '',
    monthlyIncome:
      row.monthly_income !== null && row.monthly_income !== undefined
        ? Number(row.monthly_income)
        : null,
    notes: row.notes || '',
    assignedCollectorMobile: row.collector_mobile || '',
    lastLoginAt: row.last_login_at || null,
    createdByName: row.created_by_name || '',
    updatedByName: row.updated_by_name || '',
  };
}

const COLLECTOR_CUSTOMER_SCOPE_SQL = `(
  c.assigned_collector_id = ?
  OR EXISTS (
    SELECT 1
    FROM loans l
    WHERE l.customer_id = c.id
      AND l.assigned_collector_id = ?
  )
)`;

async function collectorHasCustomerAccess(
  { customerId, collectorUserId, companyId = undefined },
  conn = pool
) {
  const params = [customerId, collectorUserId, collectorUserId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('c.company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `SELECT c.id
     FROM customers c
     WHERE c.id = ?
       AND ${COLLECTOR_CUSTOMER_SCOPE_SQL}${companyClause}
     LIMIT 1`,
    params
  );
  return rows.length > 0;
}

async function getCustomerSummary(
  { collectorScopeUserId = null, companyId = undefined } = {},
  conn = pool
) {
  const params = [];
  let whereSql = "WHERE u.role = 'Customer'";
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('c.company_id', companyId);
    whereSql += ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  if (collectorScopeUserId) {
    whereSql += ` AND ${COLLECTOR_CUSTOMER_SCOPE_SQL}`;
    params.push(collectorScopeUserId, collectorScopeUserId);
  }

  const [[row]] = await conn.query(
    `SELECT
       COUNT(*) AS total_customers,
       COALESCE(SUM(CASE WHEN u.status = 'Active' THEN 1 ELSE 0 END), 0) AS active_customers,
       COALESCE(SUM(CASE WHEN u.status <> 'Active' THEN 1 ELSE 0 END), 0) AS inactive_customers,
       COALESCE(SUM(CASE WHEN c.assigned_collector_id IS NULL THEN 1 ELSE 0 END), 0) AS unassigned_customers,
       COALESCE(SUM(CASE WHEN c.kyc_status IN ('Not Submitted', 'Pending Verification', 'Pending', 'Processing', 'Manual Review') THEN 1 ELSE 0 END), 0) AS pending_kyc
     FROM customers c
     INNER JOIN users u ON c.user_id = u.id
     ${whereSql}`,
    params
  );

  return {
    totalCustomers: Number(row?.total_customers || 0),
    activeCustomers: Number(row?.active_customers || 0),
    inactiveCustomers: Number(row?.inactive_customers || 0),
    unassignedCustomers: Number(row?.unassigned_customers || 0),
    pendingKyc: Number(row?.pending_kyc || 0),
  };
}

async function listCustomers(
  {
    search = '',
    kycStatus = 'all',
    accountStatus = 'all',
    assignedCollectorId = 'all',
    assignmentStatus = 'all',
    collectorScopeUserId = null,
    companyId = undefined,
    page = 1,
    limit = 15,
  },
  conn = pool
) {
  const safeLimit = Math.min(Math.max(Number(limit) || 15, 1), 100);
  const safePage = Math.max(Number(page) || 1, 1);
  const offset = (safePage - 1) * safeLimit;

  const whereParts = ["u.role = 'Customer'"];
  const params = [];

  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('c.company_id', companyId);
    whereParts.push(scope.clause);
    params.push(...scope.params);
  }

  if (collectorScopeUserId) {
    whereParts.push(COLLECTOR_CUSTOMER_SCOPE_SQL);
    params.push(collectorScopeUserId, collectorScopeUserId);
  }

  const trimmedSearch = String(search || '').trim();
  if (trimmedSearch) {
    const likePattern = `%${trimmedSearch}%`;
    whereParts.push(
      '(u.full_name LIKE ? OR u.mobile_number LIKE ? OR u.username LIKE ? OR c.customer_code LIKE ?)'
    );
    params.push(likePattern, likePattern, likePattern, likePattern);
  }

  if (kycStatus && kycStatus !== 'all') {
    whereParts.push('c.kyc_status = ?');
    params.push(kycStatus);
  }

  if (accountStatus && accountStatus !== 'all') {
    whereParts.push('u.status = ?');
    params.push(accountStatus);
  }

  if (!collectorScopeUserId) {
    if (assignmentStatus === 'assigned') {
      whereParts.push('c.assigned_collector_id IS NOT NULL');
    } else if (assignmentStatus === 'unassigned') {
      whereParts.push('c.assigned_collector_id IS NULL');
    }

    if (assignedCollectorId && assignedCollectorId !== 'all') {
      if (assignedCollectorId === 'unassigned') {
        whereParts.push('c.assigned_collector_id IS NULL');
      } else {
        whereParts.push('c.assigned_collector_id = ?');
        params.push(Number(assignedCollectorId));
      }
    }
  }

  const whereSql = `WHERE ${whereParts.join(' AND ')}`;

  const [countRes, rowsRes] = await Promise.all([
    conn.query(
      `SELECT COUNT(*) AS total
       FROM customers c
       INNER JOIN users u ON c.user_id = u.id
       ${whereSql}`,
      params
    ),
    conn.query(
      `SELECT
         c.id,
         c.user_id,
         c.company_id,
         c.customer_code,
         c.email,
         c.kyc_status,
         c.assigned_collector_id,
         c.assigned_at,
         c.created_at,
         c.updated_at,
         u.full_name,
         u.username,
         u.mobile_number,
         u.password_hash,
         u.force_password_change,
         u.last_password_reset_at,
         u.status AS account_status,
         CASE WHEN cpc.id IS NOT NULL THEN 1 ELSE 0 END AS has_pending_credential,
         col.full_name AS collector_name,
         col.username AS collector_username
       FROM customers c
       INNER JOIN users u ON c.user_id = u.id
       LEFT JOIN customer_pending_credentials cpc ON cpc.customer_id = c.id
       LEFT JOIN users col ON c.assigned_collector_id = col.id
       ${whereSql}
       ORDER BY c.created_at DESC, c.id DESC
       LIMIT ? OFFSET ?`,
      [...params, safeLimit, offset]
    ),
  ]);

  const countRow = countRes[0]?.[0];
  const rows = rowsRes[0] || [];
  const total = Number(countRow?.total || 0);
  const totalPages = Math.max(Math.ceil(total / safeLimit), 1);

  return {
    items: rows.map(mapCustomerSummaryRow),
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages,
    },
  };
}

const DETAIL_SELECT_SQL = `
  SELECT
    c.id,
    c.user_id,
    c.company_id,
    c.customer_code,
    c.email,
    c.date_of_birth,
    c.gender,
    c.door_number,
    c.street,
    c.area_village,
    c.city,
    c.district,
    c.state,
    c.pin_code,
    c.occupation,
    c.monthly_income,
    c.notes,
    c.kyc_status,
    c.assigned_collector_id,
    c.assigned_at,
    c.created_at,
    c.updated_at,
    u.full_name,
    u.username,
    u.mobile_number,
    u.password_hash,
    u.force_password_change,
    u.last_password_reset_at,
    u.status AS account_status,
    u.last_login_at,
    CASE WHEN cpc.id IS NOT NULL THEN 1 ELSE 0 END AS has_pending_credential,
    col.full_name AS collector_name,
    col.username AS collector_username,
    col.mobile_number AS collector_mobile,
    cu.full_name AS created_by_name,
    uu.full_name AS updated_by_name
  FROM customers c
  INNER JOIN users u ON c.user_id = u.id
  LEFT JOIN customer_pending_credentials cpc ON cpc.customer_id = c.id
  LEFT JOIN users col ON c.assigned_collector_id = col.id
  LEFT JOIN users cu ON c.created_by = cu.id
  LEFT JOIN users uu ON c.updated_by = uu.id
`;

async function findCustomerById(customerId, conn = pool, { companyId = undefined } = {}) {
  const params = [customerId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('c.company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `${DETAIL_SELECT_SQL} WHERE c.id = ?${companyClause} LIMIT 1`,
    params
  );
  return rows[0] ? mapCustomerDetailRow(rows[0]) : null;
}

async function findCustomerByUserId(userId, conn = pool, { companyId = undefined } = {}) {
  const params = [userId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('c.company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `${DETAIL_SELECT_SQL} WHERE c.user_id = ?${companyClause} LIMIT 1`,
    params
  );
  return rows[0] ? mapCustomerDetailRow(rows[0]) : null;
}

async function findCustomerForCredentialLock(customerId, conn, companyId = undefined) {
  const params = [customerId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('c.company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `SELECT
       c.id,
       c.user_id,
       c.company_id,
       c.customer_code,
       u.full_name,
       u.username,
       u.mobile_number,
       u.password_hash,
       u.role,
       u.status,
       u.force_password_change
     FROM customers c
     INNER JOIN users u ON c.user_id = u.id
     WHERE c.id = ? AND u.role = 'Customer'${companyClause}
     LIMIT 1 FOR UPDATE`,
    params
  );
  return rows[0] || null;
}

async function updateCustomerLoginCredentials(
  { userId, username, mobileNumber, passwordHash, actorUserId },
  conn = pool
) {
  const [result] = await conn.query(
    `UPDATE users
     SET username = ?,
         mobile_number = ?,
         password_hash = ?,
         force_password_change = 1,
         last_password_reset_at = NOW(),
         last_password_reset_by = ?,
         token_version = COALESCE(token_version, 0) + 1
     WHERE id = ? AND role = 'Customer'`,
    [username, mobileNumber, passwordHash, actorUserId || null, userId]
  );
  return result.affectedRows > 0;
}

async function upsertPendingCredential(
  { customerId, userId, encryptedPassword, actorUserId },
  conn = pool
) {
  await conn.query(
    `INSERT INTO customer_pending_credentials (
       customer_id, user_id, encrypted_password, created_by
     ) VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       encrypted_password = VALUES(encrypted_password),
       created_by = VALUES(created_by),
       updated_at = NOW()`,
    [customerId, userId, encryptedPassword, actorUserId || null]
  );
}

async function findPendingCredentialByCustomerId(customerId, conn = pool, companyId = undefined) {
  const params = [customerId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('c.company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `SELECT
       c.id AS customer_id,
       c.user_id,
       c.company_id,
       c.customer_code,
       u.full_name,
       u.username,
       u.mobile_number,
       u.password_hash,
       u.force_password_change,
       u.last_password_reset_at,
       cpc.encrypted_password
     FROM customers c
     INNER JOIN users u ON c.user_id = u.id
     LEFT JOIN customer_pending_credentials cpc ON cpc.customer_id = c.id
     WHERE c.id = ? AND u.role = 'Customer'${companyClause}
     LIMIT 1`,
    params
  );
  return rows[0] || null;
}

async function deletePendingCredentialByUserId(userId, conn = pool) {
  const [result] = await conn.query(
    'DELETE FROM customer_pending_credentials WHERE user_id = ?',
    [userId]
  );
  return result.affectedRows > 0;
}

async function findDuplicateUserFields(
  { username = null, mobileNumber, excludeUserId = null },
  conn = pool
) {
  const params = [];
  const orConditions = [];

  if (username) {
    orConditions.push('LOWER(username) = LOWER(?)');
    params.push(username);
  }
  if (mobileNumber) {
    orConditions.push('mobile_number = ?');
    params.push(mobileNumber);
  }

  if (orConditions.length === 0) return null;

  let sql = `SELECT id, username, mobile_number FROM users WHERE (${orConditions.join(' OR ')})`;
  if (excludeUserId) {
    sql += ' AND id <> ?';
    params.push(excludeUserId);
  }
  sql += ' LIMIT 1';

  const [rows] = await conn.query(sql, params);
  return rows[0] || null;
}

async function usernameExists(username, conn = pool) {
  const [rows] = await conn.query(
    'SELECT id FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1',
    [username]
  );
  return rows.length > 0;
}

async function createCustomerProfile(
  {
    userId,
    companyId = null,
    personal = {},
    address = {},
    additional = {},
    assignedCollectorId = null,
    actorId = null,
  },
  conn
) {
  const tempCode = `TMP_${Date.now()}_${Math.floor(Math.random() * 100000)}`;
  const [result] = await conn.query(
    `INSERT INTO customers (
      user_id,
      company_id,
      customer_code,
      email,
      date_of_birth,
      gender,
      door_number,
      street,
      area_village,
      city,
      district,
      state,
      pin_code,
      occupation,
      monthly_income,
      notes,
      kyc_status,
      assigned_collector_id,
      assigned_at,
      created_by,
      updated_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Not Submitted', ?, ?, ?, ?)`,
    [
      userId,
      normalizeCompanyId(companyId),
      tempCode,
      personal.email || null,
      personal.dateOfBirth || null,
      personal.gender || null,
      address.doorNumber || null,
      address.street || null,
      address.areaVillage || null,
      address.city || null,
      address.district || null,
      address.state || null,
      address.pinCode || null,
      additional.occupation || null,
      additional.monthlyIncome !== undefined ? additional.monthlyIncome : null,
      additional.notes || null,
      assignedCollectorId || null,
      assignedCollectorId ? new Date() : null,
      actorId || null,
      actorId || null,
    ]
  );

  const customerId = result.insertId;
  const customerCode = `CUST-${String(customerId).padStart(5, '0')}`;
  await conn.query('UPDATE customers SET customer_code = ? WHERE id = ?', [
    customerCode,
    customerId,
  ]);

  return { customerId, customerCode };
}

async function updateCustomerRecord(
  { customerId, userId, personal, address, additional, actorId },
  conn
) {
  await conn.query(
    `UPDATE users
     SET full_name = ?, username = ?, mobile_number = ?
     WHERE id = ?`,
    [personal.fullName, personal.username, personal.mobileNumber, userId]
  );

  await conn.query(
    `UPDATE customers
     SET email = ?,
         date_of_birth = ?,
         gender = ?,
         door_number = ?,
         street = ?,
         area_village = ?,
         city = ?,
         district = ?,
         state = ?,
         pin_code = ?,
         occupation = ?,
         monthly_income = ?,
         notes = CASE WHEN ? = 1 THEN ? ELSE notes END,
         updated_by = ?
     WHERE id = ?`,
    [
      personal.email || null,
      personal.dateOfBirth || null,
      personal.gender || null,
      address.doorNumber || null,
      address.street || null,
      address.areaVillage || null,
      address.city || null,
      address.district || null,
      address.state || null,
      address.pinCode || null,
      additional.occupation || null,
      additional.monthlyIncome !== undefined ? additional.monthlyIncome : null,
      additional.notes !== undefined ? 1 : 0,
      additional.notes !== undefined ? additional.notes : null,
      actorId || null,
      customerId,
    ]
  );
}

async function updateCustomerOwnContactAddress(
  { customerId, email, address, actorId },
  conn
) {
  await conn.query(
    `UPDATE customers
     SET email = ?,
         door_number = ?,
         street = ?,
         area_village = ?,
         city = ?,
         district = ?,
         state = ?,
         pin_code = ?,
         updated_by = ?
     WHERE id = ?`,
    [
      email || null,
      address.doorNumber || null,
      address.street || null,
      address.areaVillage || null,
      address.city || null,
      address.district || null,
      address.state || null,
      address.pinCode || null,
      actorId || null,
      customerId,
    ]
  );
}

async function updateCustomerAccountStatus(
  { customerId, userId, status, actorId },
  conn
) {
  await conn.query('UPDATE users SET status = ? WHERE id = ?', [
    status,
    userId,
  ]);
  await conn.query('UPDATE customers SET updated_by = ? WHERE id = ?', [
    actorId || null,
    customerId,
  ]);

  if (status !== 'Active') {
    await conn.query(
      'UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = ? AND revoked_at IS NULL',
      [userId]
    );
  }
}

async function listActiveCollectors(conn = pool, companyId = undefined) {
  const params = [];
  let subClause = '';
  let userClause = '';
  if (companyId !== undefined) {
    const subScope = buildCompanyWhereClause('company_id', companyId);
    const userScope = buildCompanyWhereClause('u.company_id', companyId);
    subClause = ` AND ${subScope.clause}`;
    userClause = ` AND ${userScope.clause}`;
    params.push(...subScope.params, ...userScope.params);
  }
  const [rows] = await conn.query(
    `SELECT
       u.id,
       u.full_name,
       u.username,
       u.mobile_number,
       COALESCE(cnt.assigned_count, 0) AS assigned_customer_count
     FROM users u
     LEFT JOIN (
       SELECT assigned_collector_id, COUNT(*) AS assigned_count
       FROM customers
       WHERE assigned_collector_id IS NOT NULL${subClause}
       GROUP BY assigned_collector_id
     ) cnt ON cnt.assigned_collector_id = u.id
     WHERE u.role = 'Collector' AND u.status = 'Active'${userClause}
     ORDER BY u.full_name ASC`,
    params
  );
  return rows.map((row) => ({
    id: row.id,
    fullName: row.full_name,
    username: row.username,
    mobileNumber: row.mobile_number,
    assignedCustomerCount: Number(row.assigned_customer_count || 0),
  }));
}

async function findCollectorById(collectorId, conn = pool, companyId = undefined) {
  const params = [collectorId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `SELECT id, company_id, full_name, username, mobile_number, role, status
     FROM users
     WHERE id = ?${companyClause}
     LIMIT 1`,
    params
  );
  return rows[0] || null;
}

async function listActiveDocumentTypes(conn = pool, companyId = undefined) {
  const params = [];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `SELECT id, name, code, description, is_mandatory
     FROM master_document_types
     WHERE is_active = 1${companyClause}
     ORDER BY name ASC`,
    params
  );
  return rows.map((row) => {
    const rule = getDocumentTypeRule(row);
    return {
      id: row.id,
      name: row.name,
      code: row.code,
      description: row.description || '',
      isMandatory: Boolean(row.is_mandatory),
      rule: {
        key: rule.key,
        pattern: rule.regex.source,
        normalizeMode: rule.normalizeMode,
        formatHint: rule.formatHint,
        errorMessage: rule.errorMessage,
        supportsBackSide: rule.supportsBackSide,
        backSideRecommended: rule.backSideRecommended,
      },
    };
  });
}

async function findDocumentTypeById(docTypeId, conn = pool, companyId = undefined) {
  const params = [docTypeId];
  let companyClause = '';
  if (companyId !== undefined) {
    const scope = buildCompanyWhereClause('company_id', companyId);
    companyClause = ` AND ${scope.clause}`;
    params.push(...scope.params);
  }
  const [rows] = await conn.query(
    `SELECT id, company_id, name, code, is_active, is_mandatory
     FROM master_document_types
     WHERE id = ?${companyClause}
     LIMIT 1`,
    params
  );
  return rows[0] || null;
}

async function listKycDocuments(
  customerId,
  { includeDecrypted = false } = {},
  conn = pool
) {
  const [rows] = await conn.query(
    `SELECT
       d.id,
       d.customer_id,
       d.document_type_id,
       dt.name AS document_type_name,
       dt.code AS document_type_code,
       dt.is_mandatory AS document_type_is_mandatory,
       d.document_number_encrypted,
       d.document_number_masked,
       d.file_name,
       d.mime_type,
       d.file_size,
       d.back_file_name,
       d.back_mime_type,
       d.back_file_size,
       d.verification_status,
       d.rejection_reason,
       d.verified_at,
       d.created_at,
       d.updated_at,
       vu.full_name AS verified_by_name,
       cu.full_name AS uploaded_by_name
     FROM customer_kyc_documents d
     INNER JOIN master_document_types dt ON d.document_type_id = dt.id
     LEFT JOIN users vu ON d.verified_by = vu.id
     LEFT JOIN users cu ON d.created_by = cu.id
     WHERE d.customer_id = ?
     ORDER BY d.created_at DESC, d.id DESC`,
    [customerId]
  );

  return rows.map((row) => {
    const masked = row.document_number_masked || '';
    const isAadhaarDoc =
      getDocumentTypeRule({
        code: row.document_type_code,
        name: row.document_type_name,
      }).key === 'aadhaar';
    const decrypted =
      includeDecrypted && !isAadhaarDoc
        ? decryptDocumentNumber(row.document_number_encrypted)
        : '';

    return {
      id: row.id,
      customerId: row.customer_id,
      documentTypeId: row.document_type_id,
      documentTypeName: row.document_type_name,
      documentTypeCode: row.document_type_code,
      documentTypeIsMandatory: Boolean(row.document_type_is_mandatory),
      documentNumberMasked: masked,
      documentNumber: includeDecrypted && !isAadhaarDoc ? decrypted || masked : masked,
      fileName: row.file_name,
      mimeType: row.mime_type,
      fileSize: Number(row.file_size || 0),
      hasBackSide: Boolean(row.back_file_name),
      backFileName: row.back_file_name || '',
      backMimeType: row.back_mime_type || '',
      backFileSize: row.back_file_size ? Number(row.back_file_size) : 0,
      verificationStatus: row.verification_status,
      rejectionReason: row.rejection_reason || '',
      verifiedByName: row.verified_by_name || '',
      verifiedAt: row.verified_at || null,
      uploadedByName: row.uploaded_by_name || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });
}

async function findKycDocumentById(customerId, docId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT
       d.*,
       dt.name AS document_type_name
     FROM customer_kyc_documents d
     INNER JOIN master_document_types dt ON d.document_type_id = dt.id
     WHERE d.customer_id = ? AND d.id = ?
     LIMIT 1`,
    [customerId, docId]
  );
  return rows[0] || null;
}

async function findKycDocumentByCustomerAndType(customerId, documentTypeId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT *
     FROM customer_kyc_documents
     WHERE customer_id = ? AND document_type_id = ?
     ORDER BY id DESC
     LIMIT 1`,
    [customerId, documentTypeId]
  );
  return rows[0] || null;
}

async function replaceKycDocumentFiles(
  {
    docId,
    documentNumberEncrypted = undefined,
    documentNumberMasked = undefined,
    fileName,
    mimeType,
    fileSize,
    storageKey,
    backFileName = null,
    backMimeType = null,
    backFileSize = null,
    backStorageKey = null,
    actorId,
  },
  conn
) {
  const setNumberSql =
    documentNumberEncrypted !== undefined && documentNumberMasked !== undefined
      ? 'document_number_encrypted = ?, document_number_masked = ?,'
      : '';
  const numberParams =
    documentNumberEncrypted !== undefined && documentNumberMasked !== undefined
      ? [documentNumberEncrypted, documentNumberMasked]
      : [];

  await conn.query(
    `UPDATE customer_kyc_documents
     SET ${setNumberSql}
         file_name = ?,
         mime_type = ?,
         file_size = ?,
         storage_key = ?,
         back_file_name = ?,
         back_mime_type = ?,
         back_file_size = ?,
         back_storage_key = ?,
         verification_status = 'Pending Verification',
         rejection_reason = NULL,
         verified_by = NULL,
         verified_at = NULL,
         updated_by = ?
     WHERE id = ?`,
    [
      ...numberParams,
      fileName,
      mimeType,
      fileSize,
      storageKey,
      backFileName,
      backMimeType,
      backFileSize,
      backStorageKey,
      actorId || null,
      docId,
    ]
  );
}

async function insertKycDocument(
  {
    customerId,
    documentTypeId,
    documentNumberEncrypted,
    documentNumberMasked,
    fileName,
    mimeType,
    fileSize,
    storageKey,
    backFileName = null,
    backMimeType = null,
    backFileSize = null,
    backStorageKey = null,
    actorId,
  },
  conn
) {
  const [result] = await conn.query(
    `INSERT INTO customer_kyc_documents (
      customer_id,
      document_type_id,
      document_number,
      document_number_encrypted,
      document_number_masked,
      file_name,
      mime_type,
      file_size,
      storage_key,
      back_file_name,
      back_mime_type,
      back_file_size,
      back_storage_key,
      verification_status,
      created_by,
      updated_by
    ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending Verification', ?, ?)`,
    [
      customerId,
      documentTypeId,
      documentNumberEncrypted,
      documentNumberMasked,
      fileName,
      mimeType,
      fileSize,
      storageKey,
      backFileName,
      backMimeType,
      backFileSize,
      backStorageKey,
      actorId || null,
      actorId || null,
    ]
  );
  return result.insertId;
}

async function recordKycHistory(
  {
    customerId,
    kycDocumentId,
    action,
    previousStatus,
    nextStatus,
    remarks,
    actorId,
  },
  conn
) {
  await conn.query(
    `INSERT INTO customer_kyc_history (
      customer_id, kyc_document_id, action, previous_status, next_status, remarks, actor_user_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      customerId,
      kycDocumentId,
      action,
      previousStatus || null,
      nextStatus,
      remarks || null,
      actorId || null,
    ]
  );
}

async function listKycHistory(customerId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT
       h.id,
       h.kyc_document_id,
       h.action,
       h.previous_status,
       h.next_status,
       h.remarks,
       h.created_at,
       COALESCE(dt.name, 'Aadhaar KYC') AS document_type_name,
       d.document_number_masked,
       u.full_name AS actor_name,
       u.username AS actor_username
     FROM customer_kyc_history h
     LEFT JOIN customer_kyc_documents d ON h.kyc_document_id = d.id
     LEFT JOIN master_document_types dt ON d.document_type_id = dt.id
     LEFT JOIN users u ON h.actor_user_id = u.id
     WHERE h.customer_id = ?
     ORDER BY h.created_at DESC, h.id DESC`,
    [customerId]
  );

  return rows.map((row) => ({
    id: row.id,
    kycDocumentId: row.kyc_document_id,
    documentTypeName: row.document_type_name,
    documentNumberMasked: row.document_number_masked || '',
    action: row.action,
    previousStatus: row.previous_status || '',
    nextStatus: row.next_status,
    remarks: row.remarks || '',
    actorName: row.actor_name || 'System',
    actorUsername: row.actor_username || '',
    createdAt: row.created_at,
  }));
}

async function updateKycDocumentReview(
  { docId, verificationStatus, rejectionReason, actorId },
  conn
) {
  await conn.query(
    `UPDATE customer_kyc_documents
     SET verification_status = ?,
         rejection_reason = ?,
         verified_by = ?,
         verified_at = NOW(),
         updated_by = ?
     WHERE id = ?`,
    [
      verificationStatus,
      rejectionReason || null,
      actorId || null,
      actorId || null,
      docId,
    ]
  );
}

async function recalculateCustomerKycStatus(customerId, actorId, conn) {
  const [docs] = await conn.query(
    'SELECT verification_status FROM customer_kyc_documents WHERE customer_id = ?',
    [customerId]
  );

  const [[latestAadhaar]] = await conn.query(
    `SELECT kyc_status
     FROM aadhaar_kyc_verifications
     WHERE customer_id = ?
     ORDER BY id DESC
     LIMIT 1`,
    [customerId]
  );

  let nextStatus = 'Not Submitted';
  if (latestAadhaar) {
    if (
      latestAadhaar.kyc_status === 'Failed' ||
      latestAadhaar.kyc_status === 'Rejected' ||
      latestAadhaar.kyc_status === 'Pending Upload' ||
      latestAadhaar.kyc_status === 'Pending' ||
      latestAadhaar.kyc_status === 'Processing' ||
      latestAadhaar.kyc_status === 'Pre-check Passed' ||
      latestAadhaar.kyc_status === 'Manual Review'
    ) {
      nextStatus = latestAadhaar.kyc_status;
    } else if (latestAadhaar.kyc_status === 'Verified') {
      const legacyStatuses = docs.map((d) => d.verification_status);
      if (legacyStatuses.includes('Pending Verification')) {
        nextStatus = 'Pending Verification';
      } else if (legacyStatuses.includes('Rejected')) {
        nextStatus = 'Rejected';
      } else {
        nextStatus = 'Verified';
      }
    }
  } else if (docs.length > 0) {
    const statuses = docs.map((d) => d.verification_status);
    if (statuses.includes('Pending Verification')) {
      nextStatus = 'Pending Verification';
    } else if (statuses.includes('Rejected')) {
      nextStatus = 'Rejected';
    } else if (statuses.includes('Verified')) {
      nextStatus = 'Verified';
    }
  }

  await conn.query(
    'UPDATE customers SET kyc_status = ?, updated_by = ? WHERE id = ?',
    [nextStatus, actorId || null, customerId]
  );

  return nextStatus;
}

function mapAadhaarVerificationRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    customerId: row.customer_id,
    consentGiven: Boolean(row.consent_given),
    consentText: row.consent_text,
    consentAt: row.consent_at,
    aadhaarNumberMasked: row.aadhaar_number_masked || '',
    aadhaarReferenceId: row.aadhaar_reference_id || '',
    aadhaarFileName: row.aadhaar_file_name,
    aadhaarMimeType: row.aadhaar_mime_type,
    aadhaarFileSize: Number(row.aadhaar_file_size || 0),
    hasAadhaarFile: Boolean(row.aadhaar_storage_key && !row.documents_deleted_at),
    photoFileName: row.photo_file_name,
    photoMimeType: row.photo_mime_type,
    photoFileSize: Number(row.photo_file_size || 0),
    hasCustomerPhoto: Boolean(row.photo_storage_key && !row.documents_deleted_at),
    hasExtractedPhoto: Boolean(
      row.extracted_photo_storage_key && !row.documents_deleted_at
    ),
    qrDetected: Boolean(row.qr_detected),
    qrVersion: row.qr_version || '',
    signatureVerified: Boolean(row.signature_verified),
    authenticityStatus: row.authenticity_status,
    authenticityMessage: row.authenticity_message || '',
    certificateName: row.certificate_name || '',
    certificateIssuer: row.certificate_issuer || '',
    certificateValidFrom: row.certificate_valid_from || null,
    certificateValidTo: row.certificate_valid_to || null,
    certificateStatus: row.certificate_status || 'Not Checked',
    aadhaarVerifiedName: row.aadhaar_verified_name || '',
    customerRegisteredName: row.customer_registered_name || '',
    nameNormalizedAadhaar: row.name_normalized_aadhaar || '',
    nameNormalizedCustomer: row.name_normalized_customer || '',
    nameMatchStatus: row.name_match_status,
    nameMatchScore:
      row.name_match_score !== null && row.name_match_score !== undefined
        ? Number(row.name_match_score)
        : null,
    aadhaarVerifiedDob: row.aadhaar_verified_dob || '',
    customerRegisteredDob: formatSqlDateOnly(row.customer_registered_dob),
    dobMatchStatus: row.dob_match_status || 'Not Evaluated',
    photoMatchStatus: row.photo_match_status,
    photoConfidence:
      row.photo_confidence !== null && row.photo_confidence !== undefined
        ? Number(row.photo_confidence)
        : null,
    photoThresholdUsed:
      row.photo_threshold_used !== null && row.photo_threshold_used !== undefined
        ? Number(row.photo_threshold_used)
        : null,
    pdfTextExtracted: Boolean(row.pdf_text_extracted),
    extractedTextName: row.extracted_text_name || '',
    precheckStatus: row.precheck_status || 'Not Evaluated',
    precheckSummary: row.precheck_summary || '',
    uidaiQrStatus: row.uidai_qr_status || 'Pending',
    uidaiQrVerifiedBy: row.uidai_qr_verified_by || null,
    uidaiQrVerifiedByName: row.uidai_qr_verified_by_name || '',
    uidaiQrVerifiedByUsername: row.uidai_qr_verified_by_username || '',
    uidaiQrVerifiedAt: row.uidai_qr_verified_at || null,
    uidaiQrRemarks: row.uidai_qr_remarks || '',
    verificationMethod: row.verification_method || 'MANUAL',
    kycStatus: row.kyc_status,
    decisionReason: row.decision_reason || '',
    reviewedBy: row.reviewed_by || null,
    reviewedByName: row.reviewed_by_name || '',
    reviewedByUsername: row.reviewed_by_username || '',
    reviewedAt: row.reviewed_at || null,
    reviewRemarks: row.review_remarks || '',
    documentsDeletedAt: row.documents_deleted_at || null,
    retentionExpiresAt: row.retention_expires_at || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function createAadhaarKycVerification(data, conn = pool) {
  const [result] = await conn.query(
    `INSERT INTO aadhaar_kyc_verifications (
      customer_id, consent_given, consent_text, consent_at, consent_by,
      aadhaar_file_name, aadhaar_mime_type, aadhaar_file_size, aadhaar_storage_key,
      photo_file_name, photo_mime_type, photo_file_size, photo_storage_key,
      customer_registered_name, customer_registered_dob, verification_method, kyc_status, decision_reason, retention_expires_at, created_by, updated_by
    ) VALUES (?, ?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.customerId,
      data.consentGiven ? 1 : 0,
      data.consentText,
      data.consentBy || null,
      data.aadhaarFileName,
      data.aadhaarMimeType,
      data.aadhaarFileSize,
      data.aadhaarStorageKey || null,
      data.photoFileName || null,
      data.photoMimeType || null,
      data.photoFileSize || null,
      data.photoStorageKey || null,
      data.customerRegisteredName,
      data.customerRegisteredDob || null,
      data.verificationMethod || 'MANUAL',
      data.kycStatus || 'Manual Review',
      data.decisionReason || null,
      data.retentionExpiresAt || null,
      data.actorId || null,
      data.actorId || null,
    ]
  );
  return result.insertId;
}

async function updateAadhaarKycVerificationResult(verificationId, data, conn = pool) {
  await conn.query(
    `UPDATE aadhaar_kyc_verifications
     SET aadhaar_number_masked = ?,
         aadhaar_reference_id = ?,
         extracted_photo_storage_key = ?,
         qr_detected = ?,
         qr_version = ?,
         signature_verified = ?,
         authenticity_status = ?,
         authenticity_message = ?,
         certificate_name = ?,
         certificate_issuer = ?,
         certificate_valid_from = ?,
         certificate_valid_to = ?,
         certificate_status = ?,
         aadhaar_verified_name = ?,
         name_normalized_aadhaar = ?,
         name_normalized_customer = ?,
         name_match_status = ?,
         name_match_score = ?,
         aadhaar_verified_dob = ?,
         customer_registered_dob = ?,
         dob_match_status = ?,
         photo_match_status = ?,
         photo_confidence = ?,
         photo_threshold_used = ?,
         pdf_text_extracted = ?,
         extracted_text_name = ?,
         precheck_status = ?,
         precheck_summary = ?,
         uidai_qr_status = ?,
         uidai_qr_verified_by = ?,
         uidai_qr_verified_at = ?,
         kyc_status = ?,
         decision_reason = ?,
         updated_by = ?
     WHERE id = ?`,
    [
      data.aadhaarNumberMasked || null,
      data.aadhaarReferenceId || null,
      data.extractedPhotoStorageKey || null,
      data.qrDetected ? 1 : 0,
      data.qrVersion || null,
      data.signatureVerified ? 1 : 0,
      data.authenticityStatus,
      data.authenticityMessage || null,
      data.certificateName || null,
      data.certificateIssuer || null,
      data.certificateValidFrom || null,
      data.certificateValidTo || null,
      data.certificateStatus || 'Not Checked',
      data.aadhaarVerifiedName || null,
      data.nameNormalizedAadhaar || null,
      data.nameNormalizedCustomer || null,
      data.nameMatchStatus,
      data.nameMatchScore !== undefined && data.nameMatchScore !== null
        ? data.nameMatchScore
        : null,
      data.aadhaarVerifiedDob || null,
      data.customerRegisteredDob || null,
      data.dobMatchStatus || 'Not Evaluated',
      data.photoMatchStatus,
      data.photoConfidence !== undefined && data.photoConfidence !== null
        ? data.photoConfidence
        : null,
      data.photoThresholdUsed !== undefined && data.photoThresholdUsed !== null
        ? data.photoThresholdUsed
        : null,
      data.pdfTextExtracted ? 1 : 0,
      data.extractedTextName || null,
      data.precheckStatus || 'Not Evaluated',
      data.precheckSummary || null,
      data.uidaiQrStatus || 'Pending',
      data.uidaiQrVerifiedBy || null,
      data.uidaiQrVerifiedAt || null,
      data.kycStatus,
      data.decisionReason || null,
      data.actorId || null,
      verificationId,
    ]
  );
}

async function listAadhaarKycVerifications(customerId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT
       v.*,
       ru.full_name AS reviewed_by_name,
       ru.username AS reviewed_by_username,
       uqu.full_name AS uidai_qr_verified_by_name,
       uqu.username AS uidai_qr_verified_by_username
     FROM aadhaar_kyc_verifications v
     LEFT JOIN users ru ON v.reviewed_by = ru.id
     LEFT JOIN users uqu ON v.uidai_qr_verified_by = uqu.id
     WHERE v.customer_id = ?
     ORDER BY v.id DESC`,
    [customerId]
  );
  return rows.map(mapAadhaarVerificationRow);
}

async function findAadhaarKycVerificationById(
  customerId,
  verificationId,
  conn = pool
) {
  const [rows] = await conn.query(
    `SELECT
       v.*,
       ru.full_name AS reviewed_by_name,
       ru.username AS reviewed_by_username,
       uqu.full_name AS uidai_qr_verified_by_name,
       uqu.username AS uidai_qr_verified_by_username
     FROM aadhaar_kyc_verifications v
     LEFT JOIN users ru ON v.reviewed_by = ru.id
     LEFT JOIN users uqu ON v.uidai_qr_verified_by = uqu.id
     WHERE v.customer_id = ? AND v.id = ?
     LIMIT 1`,
    [customerId, verificationId]
  );
  return rows[0] || null;
}

async function updateAadhaarKycAdminReview(
  verificationId,
  {
    kycStatus,
    verificationMethod = 'MANUAL',
    decisionReason,
    reviewRemarks,
    updateAdminReview = true,
    actorId,
  },
  conn = pool
) {
  await conn.query(
    `UPDATE aadhaar_kyc_verifications
     SET kyc_status = ?,
         verification_method = COALESCE(?, verification_method),
         decision_reason = COALESCE(?, decision_reason),
         review_remarks = CASE WHEN ? THEN ? ELSE review_remarks END,
         reviewed_by = CASE WHEN ? THEN ? ELSE reviewed_by END,
         reviewed_at = CASE WHEN ? THEN NOW() ELSE reviewed_at END,
         updated_by = ?
     WHERE id = ?`,
    [
      kycStatus,
      verificationMethod || null,
      decisionReason || null,
      updateAdminReview ? 1 : 0,
      reviewRemarks || null,
      updateAdminReview ? 1 : 0,
      actorId || null,
      updateAdminReview ? 1 : 0,
      actorId || null,
      verificationId,
    ]
  );
}

async function findLatestAadhaarLegacyDocId(customerId, conn = pool) {
  const [[row]] = await conn.query(
    `SELECT d.id
     FROM customer_kyc_documents d
     INNER JOIN master_document_types dt ON d.document_type_id = dt.id
     WHERE d.customer_id = ?
       AND (
         UPPER(dt.code) LIKE '%AADHAAR%' OR
         UPPER(dt.name) LIKE '%AADHAAR%' OR
         UPPER(dt.code) LIKE '%ADHAR%' OR
         UPPER(dt.name) LIKE '%ADHAR%' OR
         UPPER(dt.code) LIKE '%UID%' OR
         UPPER(dt.name) LIKE '%UID%'
       )
     ORDER BY d.id DESC
     LIMIT 1`,
    [customerId]
  );
  return row?.id || null;
}

async function markAadhaarKycDocumentsDeleted(verificationId, actorId, conn = pool) {
  await conn.query(
    `UPDATE aadhaar_kyc_verifications
     SET aadhaar_storage_key = NULL,
         photo_storage_key = NULL,
         extracted_photo_storage_key = NULL,
         documents_deleted_at = NOW(),
         updated_by = ?
     WHERE id = ?`,
    [actorId || null, verificationId]
  );
}

async function syncAadhaarLegacyDocumentStatus(
  customerId,
  { verificationStatus, rejectionReason, actorId },
  conn = pool
) {
  await conn.query(
    `UPDATE customer_kyc_documents d
     INNER JOIN master_document_types dt ON d.document_type_id = dt.id
     SET d.verification_status = ?,
         d.rejection_reason = ?,
         d.verified_by = ?,
         d.verified_at = NOW(),
         d.updated_by = ?
     WHERE d.customer_id = ?
       AND (
         UPPER(dt.code) LIKE '%AADHAAR%' OR
         UPPER(dt.name) LIKE '%AADHAAR%' OR
         UPPER(dt.code) LIKE '%ADHAR%' OR
         UPPER(dt.name) LIKE '%ADHAR%' OR
         UPPER(dt.code) LIKE '%UID%' OR
         UPPER(dt.name) LIKE '%UID%'
       )`,
    [
      verificationStatus,
      rejectionReason || null,
      actorId || null,
      actorId || null,
      customerId,
    ]
  );
}

async function assignCollectorToCustomer(
  { customerId, collectorId, previousCollectorId, reason, actorId },
  conn
) {
  const nextCollectorId = collectorId || null;

  await conn.query(
    `UPDATE customers
     SET assigned_collector_id = ?,
         assigned_at = ?,
         updated_by = ?
     WHERE id = ?`,
    [
      nextCollectorId,
      nextCollectorId ? new Date() : null,
      actorId || null,
      customerId,
    ]
  );

  if (
    previousCollectorId &&
    Number(nextCollectorId || 0) !== Number(previousCollectorId)
  ) {
    const [reassignedLoanRows] = await conn.query(
      `SELECT id, company_id
       FROM loans
       WHERE customer_id = ? AND assigned_collector_id = ?
       FOR UPDATE`,
      [customerId, previousCollectorId]
    );
    await conn.query(
      `UPDATE loans
       SET assigned_collector_id = ?
       WHERE customer_id = ? AND assigned_collector_id = ?`,
      [nextCollectorId, customerId, previousCollectorId]
    );
    if (nextCollectorId && reassignedLoanRows.length > 0) {
      const byCompany = new Map();
      for (const lr of reassignedLoanRows) {
        const compId = Number(lr.company_id || 0);
        if (!byCompany.has(compId)) byCompany.set(compId, []);
        byCompany.get(compId).push(lr.id);
      }
      for (const [compId, loanIds] of byCompany.entries()) {
        if (compId > 0) {
          await collectorFieldOpsModel.syncActivePromisesCollectorInTx(
            { companyId: compId, loanIds, collectorId: nextCollectorId },
            conn
          );
        }
      }
    }
  }

  await conn.query(
    `INSERT INTO customer_collector_assignments (
      customer_id, collector_id, previous_collector_id, reason, assigned_by
    ) VALUES (?, ?, ?, ?, ?)`,
    [
      customerId,
      nextCollectorId,
      previousCollectorId || null,
      reason,
      actorId || null,
    ]
  );
}

async function listCollectorAssignments(customerId, conn = pool) {
  const [rows] = await conn.query(
    `SELECT
       a.id,
       a.collector_id,
       col.full_name AS collector_name,
       col.username AS collector_username,
       a.previous_collector_id,
       pcol.full_name AS previous_collector_name,
       a.reason,
       a.assigned_at,
       au.full_name AS assigned_by_name,
       au.username AS assigned_by_username
     FROM customer_collector_assignments a
     LEFT JOIN users col ON a.collector_id = col.id
     LEFT JOIN users pcol ON a.previous_collector_id = pcol.id
     LEFT JOIN users au ON a.assigned_by = au.id
     WHERE a.customer_id = ?
     ORDER BY a.assigned_at DESC, a.id DESC`,
    [customerId]
  );

  return rows.map((row) => ({
    id: row.id,
    collectorId: row.collector_id || null,
    collectorName: row.collector_name || 'Unassigned',
    collectorUsername: row.collector_username || '',
    previousCollectorId: row.previous_collector_id || null,
    previousCollectorName: row.previous_collector_name || 'Unassigned',
    reason: row.reason,
    assignedByName: row.assigned_by_name || 'System',
    assignedByUsername: row.assigned_by_username || '',
    assignedAt: row.assigned_at,
  }));
}

async function createCustomerAuditLog(
  { customerId, actorUserId, eventType, summary, details, ipAddress, userAgent },
  conn
) {
  await conn.query(
    `INSERT INTO customer_audit_logs (
      customer_id, actor_user_id, event_type, summary, details_json, ip_address, user_agent
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      customerId,
      actorUserId || null,
      eventType,
      summary,
      details ? JSON.stringify(details) : null,
      ipAddress ? String(ipAddress).slice(0, 45) : null,
      userAgent ? String(userAgent).slice(0, 255) : null,
    ]
  );
}

async function listCustomerAuditLogs(customerId, limit = 50, conn = pool) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const [rows] = await conn.query(
    `SELECT
       l.id,
       l.event_type,
       l.summary,
       l.details_json,
       l.created_at,
       u.full_name AS actor_name,
       u.username AS actor_username,
       u.role AS actor_role
     FROM customer_audit_logs l
     LEFT JOIN users u ON l.actor_user_id = u.id
     WHERE l.customer_id = ?
     ORDER BY l.created_at DESC, l.id DESC
     LIMIT ?`,
    [customerId, safeLimit]
  );

  return rows.map((row) => ({
    id: row.id,
    eventType: row.event_type,
    summary: row.summary,
    details:
      typeof row.details_json === 'string'
        ? JSON.parse(row.details_json)
        : row.details_json || null,
    actorName: row.actor_name || 'Customer Self-Service',
    actorUsername: row.actor_username || '',
    actorRole: row.actor_role || '',
    createdAt: row.created_at,
  }));
}

function pickFiniteNumber(row, keys) {
  for (const key of keys) {
    if (
      row[key] !== null &&
      row[key] !== undefined &&
      row[key] !== '' &&
      Number.isFinite(Number(row[key]))
    ) {
      return Number(row[key]);
    }
  }
  return null;
}

function pickString(row, keys) {
  for (const key of keys) {
    if (row[key] !== null && row[key] !== undefined && String(row[key]).trim() !== '') {
      return String(row[key]).trim();
    }
  }
  return '';
}

function sumField(rows, selector) {
  return rows.reduce((sum, item) => {
    const val = selector(item);
    return sum + (Number.isFinite(val) ? val : 0);
  }, 0);
}

async function listFutureModulePlaceholders(customerId, conn = pool) {
  const [tables] = await conn.query(
    `SELECT TABLE_NAME
     FROM information_schema.TABLES
     WHERE TABLE_SCHEMA = ?
       AND TABLE_NAME IN ('loans', 'collections', 'customer_collaterals', 'loan_collaterals', 'collaterals')`,
    [env.db.name]
  );
  const tableSet = new Set(tables.map((t) => t.TABLE_NAME));

  const loansAvailable = tableSet.has('loans');
  const collectionsAvailable = tableSet.has('collections');
  const collateralTableName =
    ['customer_collaterals', 'loan_collaterals', 'collaterals'].find((name) =>
      tableSet.has(name)
    ) || null;
  const collateralsAvailable = Boolean(collateralTableName);

  let loanHistory = [];
  let repaymentHistory = [];
  let collaterals = [];

  const financialSummary = {
    loansAvailable,
    collectionsAvailable,
    collateralsAvailable,
    totalLoans: null,
    totalBorrowed: null,
    totalRepaid: null,
    pendingAmount: null,
    overdueAmount: null,
    outstandingPenalty: null,
  };

  if (loansAvailable) {
    try {
      const [loanRows] = await conn.query(
        `SELECT
           l.*,
           mlt.name AS loan_type_name,
           mit.name AS interest_type_name
         FROM loans l
         LEFT JOIN master_loan_types mlt ON l.loan_type_id = mlt.id
         LEFT JOIN master_interest_types mit ON l.interest_type_id = mit.id
         WHERE l.customer_id = ?
         ORDER BY l.created_at DESC
         LIMIT 100`,
        [customerId]
      );
      loanHistory = loanRows.map((row) => ({
        id: row.id ?? null,
        loanId: pickString(row, ['loan_code', 'loan_number', 'loan_id']) || (row.id ? `LN-${row.id}` : ''),
        loanType: pickString(row, ['loan_type_name', 'loan_type']),
        loanAmount: pickFiniteNumber(row, ['loan_amount', 'principal_amount', 'sanctioned_amount']),
        loanStartDate: row.loan_start_date || row.start_date || row.disbursement_date || row.created_at || null,
        interestType: pickString(row, ['interest_calculation_type', 'interest_type_name', 'interest_type']),
        interestRate: pickFiniteNumber(row, ['interest_rate', 'rate_of_interest']),
        pendingAmount: pickFiniteNumber(row, ['outstanding_amount', 'pending_amount', 'balance_amount']),
        overdueAmount: pickFiniteNumber(row, ['overdue_amount']),
        penalty: pickFiniteNumber(row, ['penalty_amount', 'outstanding_penalty', 'penalty']),
        loanStatus: pickString(row, ['status', 'loan_status']),
      }));

      const fundedRows = loanHistory.filter((r) =>
        ['Disbursed', 'Active', 'Closed'].includes(r.loanStatus)
      );
      financialSummary.totalLoans = fundedRows.length;
      financialSummary.totalBorrowed = sumField(fundedRows, (r) => r.loanAmount ?? 0);
      financialSummary.pendingAmount = sumField(fundedRows, (r) => r.pendingAmount ?? 0);
      financialSummary.overdueAmount = sumField(fundedRows, (r) => r.overdueAmount ?? 0);
      financialSummary.outstandingPenalty = sumField(fundedRows, (r) => r.penalty ?? 0);
    } catch {
      loanHistory = [];
    }
  }

  if (collectionsAvailable) {
    try {
      const [repayRows] = await conn.query(
        'SELECT * FROM collections WHERE customer_id = ? ORDER BY created_at DESC LIMIT 100',
        [customerId]
      );
      repaymentHistory = repayRows.map((row) => {
        const principalPaid = pickFiniteNumber(row, ['principal_paid', 'principal_amount']);
        const interestPaid = pickFiniteNumber(row, ['interest_paid', 'interest_amount']);
        const penaltyPaid = pickFiniteNumber(row, ['penalty_paid', 'penalty_amount']);
        const totalPaid =
          pickFiniteNumber(row, ['total_paid', 'paid_amount', 'amount_paid', 'amount']) ??
          ((principalPaid ?? 0) + (interestPaid ?? 0) + (penaltyPaid ?? 0));
        return {
          id: row.id ?? null,
          receiptNumber: pickString(row, ['receipt_number', 'receipt_no']) || (row.id ? `RCP-${row.id}` : ''),
          loanId: pickString(row, ['loan_code', 'loan_number']) || (row.loan_id ? `LN-${row.loan_id}` : ''),
          paymentDate: row.payment_date || row.collected_at || row.created_at || null,
          principalPaid,
          interestPaid,
          penaltyPaid,
          totalPaid,
          paymentMethod: pickString(row, ['payment_method_name', 'payment_method']),
        };
      });
      financialSummary.totalRepaid = sumField(repaymentHistory, (r) => r.totalPaid ?? 0);
    } catch {
      repaymentHistory = [];
    }
  }

  if (collateralsAvailable) {
    try {
      const [colRows] = await conn.query(
        `SELECT * FROM ${collateralTableName} WHERE customer_id = ? ORDER BY created_at DESC LIMIT 50`,
        [customerId]
      );
      collaterals = colRows.map((row) => ({
        id: row.id ?? null,
        securityType: pickString(row, ['security_type', 'collateral_type', 'type']),
        description: pickString(row, ['description', 'details', 'title']),
        estimatedValue: pickFiniteNumber(row, ['estimated_value', 'valuation_amount', 'value']),
        documentUrl: pickString(row, ['document_url', 'photo_url', 'file_path']),
        documentName: pickString(row, ['document_name', 'file_name']),
        verificationStatus: pickString(row, ['verification_status', 'status']) || 'Pending',
      }));
    } catch {
      collaterals = [];
    }
  }

  return { loanHistory, repaymentHistory, collaterals, financialSummary };
}

module.exports = {
  isBcryptHashConfigured,
  collectorHasCustomerAccess,
  getCustomerSummary,
  listCustomers,
  findCustomerById,
  findCustomerByUserId,
  findCustomerForCredentialLock,
  updateCustomerLoginCredentials,
  upsertPendingCredential,
  findPendingCredentialByCustomerId,
  deletePendingCredentialByUserId,
  findDuplicateUserFields,
  usernameExists,
  createCustomerProfile,
  updateCustomerRecord,
  updateCustomerOwnContactAddress,
  updateCustomerAccountStatus,
  listActiveCollectors,
  findCollectorById,
  listActiveDocumentTypes,
  findDocumentTypeById,
  listKycDocuments,
  findKycDocumentById,
  findKycDocumentByCustomerAndType,
  insertKycDocument,
  replaceKycDocumentFiles,
  recordKycHistory,
  listKycHistory,
  updateKycDocumentReview,
  recalculateCustomerKycStatus,
  createAadhaarKycVerification,
  updateAadhaarKycVerificationResult,
  listAadhaarKycVerifications,
  findAadhaarKycVerificationById,
  updateAadhaarKycAdminReview,
  markAadhaarKycDocumentsDeleted,
  syncAadhaarLegacyDocumentStatus,
  findLatestAadhaarLegacyDocId,
  assignCollectorToCustomer,
  listCollectorAssignments,
  createCustomerAuditLog,
  listCustomerAuditLogs,
  listFutureModulePlaceholders,
};
