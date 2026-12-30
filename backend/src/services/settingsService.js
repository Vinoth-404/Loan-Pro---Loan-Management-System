const crypto = require('crypto');
const bcrypt = require('bcrypt');
const env = require('../config/env');
const { pool } = require('../config/db');
const companyModel = require('../models/companyModel');
const customerModel = require('../models/customerModel');
const refreshTokenModel = require('../models/refreshTokenModel');
const rolePermissionModel = require('../models/rolePermissionModel');
const systemSettingsModel = require('../models/systemSettingsModel');
const userModel = require('../models/userModel');
const authService = require('./authService');
const {
  hashToken,
  parseDurationMs,
  signAccessToken,
  signRefreshToken,
} = require('../utils/tokens');
const {
  AppError,
  normalizeIndianMobile,
  validateStrongPassword,
} = require('../utils/validation');
const { normalizeCompanyId } = require('../utils/tenantScope');

const BCRYPT_SALT_ROUNDS = 12;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const BACKUP_FORMAT = 'loan-pro-backup';
const BACKUP_VERSION = 1;
const REQUIRED_BACKUP_TABLES = [
  'system_settings',
  'companies',
  'roles',
  'permissions',
  'role_permissions',
  'users',
];

const CURRENCY_OPTIONS = [
  { code: 'INR', symbol: '₹', label: '₹ INR (Indian Rupee)' },
  { code: 'USD', symbol: '$', label: '$ USD (US Dollar)' },
  { code: 'EUR', symbol: '€', label: '€ EUR (Euro)' },
  { code: 'GBP', symbol: '£', label: '£ GBP (British Pound)' },
  { code: 'AED', symbol: 'AED', label: 'AED (UAE Dirham)' },
  { code: 'SGD', symbol: 'S$', label: 'S$ SGD (Singapore Dollar)' },
];

const DATE_FORMAT_OPTIONS = [
  { value: 'DD MMM YYYY', label: 'DD MMM YYYY (04 Dec 2026)' },
  { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY (04/12/2026)' },
  { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY (12/04/2026)' },
  { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD (2026-12-04)' },
];

const FINANCIAL_YEAR_OPTIONS = [
  { value: 'April - March', label: 'April - March (Apr 1 – Mar 31)' },
  { value: 'January - December', label: 'January - December (Jan 1 – Dec 31)' },
  { value: 'July - June', label: 'July - June (Jul 1 – Jun 30)' },
  { value: 'October - September', label: 'October - September (Oct 1 – Sep 30)' },
];

function formatCompanyProfile(company) {
  if (!company) {
    return {
      id: null,
      companyName: '',
      address: '',
      mobileNumber: '',
      email: '',
    };
  }
  return {
    id: company.id,
    companyName: company.company_name || '',
    address: company.address || '',
    mobileNumber: company.mobile_number || '',
    email: company.email || '',
  };
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatLocalDate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function formatLocalDateTime(date) {
  return `${formatLocalDate(date)} ${pad2(date.getHours())}:${pad2(date.getMinutes())}:${pad2(date.getSeconds())}`;
}

function serializeBackupValue(val, dataType) {
  if (val === null || val === undefined) return null;
  if (Buffer.isBuffer(val)) {
    return { __type: 'Buffer', base64: val.toString('base64') };
  }
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return null;
    return dataType === 'date' ? formatLocalDate(val) : formatLocalDateTime(val);
  }
  return val;
}

function deserializeBackupValue(val, dataType) {
  if (val === null || val === undefined) return null;
  if (
    typeof val === 'object' &&
    !Array.isArray(val) &&
    val.__type === 'Buffer' &&
    typeof val.base64 === 'string'
  ) {
    return Buffer.from(val.base64, 'base64');
  }
  if (dataType === 'json') {
    return typeof val === 'string' ? val : JSON.stringify(val);
  }
  if ((dataType === 'datetime' || dataType === 'timestamp') && typeof val === 'string') {
    if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(val)) {
      const parsed = new Date(val);
      if (!Number.isNaN(parsed.getTime())) {
        return formatLocalDateTime(parsed);
      }
    }
  }
  if (dataType === 'date' && typeof val === 'string') {
    const match = val.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
  }
  return val;
}

function computeBackupChecksum(tables) {
  const orderedTables = {};
  for (const tableName of Object.keys(tables).sort()) {
    orderedTables[tableName] = tables[tableName];
  }
  return crypto
    .createHash('sha256')
    .update(
      JSON.stringify({
        format: BACKUP_FORMAT,
        version: BACKUP_VERSION,
        tables: orderedTables,
      })
    )
    .digest('hex');
}

async function getSchemaMetadata(conn) {
  const [tableRows] = await conn.query(
    `SELECT TABLE_NAME AS tableName
     FROM INFORMATION_SCHEMA.TABLES
     WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'
     ORDER BY TABLE_NAME ASC`,
    [env.db.name]
  );

  const [columnRows] = await conn.query(
    `SELECT TABLE_NAME AS tableName, COLUMN_NAME AS columnName, DATA_TYPE AS dataType
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND EXTRA NOT IN ('VIRTUAL GENERATED', 'STORED GENERATED')
     ORDER BY TABLE_NAME ASC, ORDINAL_POSITION ASC`,
    [env.db.name]
  );

  const tableNames = tableRows.map((r) => r.tableName);
  const columnsByTable = new Map();
  for (const col of columnRows) {
    if (!columnsByTable.has(col.tableName)) {
      columnsByTable.set(col.tableName, new Map());
    }
    columnsByTable.get(col.tableName).set(col.columnName, col.dataType);
  }

  return { tableNames, columnsByTable };
}

async function getRuntimePreferences(auth = null) {
  const companyId = normalizeCompanyId(auth?.companyId);
  const [company, businessSettings] = await Promise.all([
    companyId
      ? companyModel.findCompanyById(companyId)
      : companyModel.findPrimaryCompany(),
    systemSettingsModel.getBusinessSettings(pool, companyId),
  ]);

  return {
    companyName: company?.company_name || 'Loan Pro Management',
    companyMobileNumber: company?.mobile_number || '',
    companyEmail: company?.email || '',
    companyAddress: company?.address || '',
    ...businessSettings,
  };
}

async function getAdminSettings(auth = null) {
  const companyId = normalizeCompanyId(auth?.companyId);
  const [company, businessSettings] = await Promise.all([
    companyId
      ? companyModel.findCompanyById(companyId)
      : companyModel.findPrimaryCompany(),
    systemSettingsModel.getBusinessSettings(pool, companyId),
  ]);

  const canEdit =
    !auth ||
    auth.role === 'Admin' ||
    (await rolePermissionModel.hasRolePermission(
      auth.role,
      'settings.edit',
      pool,
      companyId
    ));

  return {
    companyProfile: formatCompanyProfile(company),
    businessSettings,
    actorPermissions: {
      canView: true,
      canEdit,
      canBackup: !auth || auth.role === 'Admin',
      canChangePassword: true,
    },
    options: {
      currencies: CURRENCY_OPTIONS,
      dateFormats: DATE_FORMAT_OPTIONS,
      financialYears: FINANCIAL_YEAR_OPTIONS,
    },
  };
}

async function updateCompanyProfile(payload, auth = null, meta = {}) {
  const companyId = normalizeCompanyId(auth?.companyId);
  const companyName = String(payload?.companyName || '').trim();
  const address = String(payload?.address || '').trim();
  const mobileNumber = normalizeIndianMobile(payload?.mobileNumber);
  const rawEmail = String(payload?.email || '').trim().toLowerCase();

  if (companyName.length < 2 || companyName.length > 150) {
    throw new AppError(
      'Company name must be between 2 and 150 characters.',
      400
    );
  }
  if (address.length < 5 || address.length > 1000) {
    throw new AppError(
      'Address must be between 5 and 1000 characters.',
      400
    );
  }
  if (!mobileNumber) {
    throw new AppError(
      'Enter a valid 10-digit Indian mobile number.',
      400
    );
  }

  let email = null;
  if (rawEmail) {
    if (rawEmail.length > 150 || !EMAIL_REGEX.test(rawEmail)) {
      throw new AppError('Enter a valid email address.', 400);
    }
    email = rawEmail;
  }

  const previous = companyId
    ? await companyModel.findCompanyById(companyId)
    : await companyModel.findPrimaryCompany();

  const updated = companyId
    ? await companyModel.updateCompanyById(companyId, {
        companyName,
        address,
        mobileNumber,
        email,
      })
    : await companyModel.updatePrimaryCompany({
        companyName,
        address,
        mobileNumber,
        email,
      });

  if (!updated) {
    throw new AppError('Company profile record was not found.', 404);
  }

  if (auth?.userId) {
    await rolePermissionModel.createSecurityAuditLog({
      companyId: updated.id,
      actorUserId: auth.userId,
      eventType: 'COMPANY_PROFILE_UPDATED',
      targetRole: auth.role || null,
      summary: `Updated company profile for "${updated.company_name}".`,
      details: {
        previous: previous
          ? {
              companyName: previous.company_name,
              mobileNumber: previous.mobile_number,
              email: previous.email || null,
              address: previous.address || '',
            }
          : null,
        next: {
          companyName: updated.company_name,
          mobileNumber: updated.mobile_number,
          email: updated.email || null,
          address: updated.address || '',
        },
      },
      ipAddress: meta?.ipAddress || null,
      userAgent: meta?.userAgent || null,
    });
  }

  return formatCompanyProfile(updated);
}

async function updateBusinessSettings(payload, auth = null) {
  const companyId = normalizeCompanyId(auth?.companyId);
  const currency = String(payload?.currency || '').trim().toUpperCase();
  const dateFormat = String(payload?.dateFormat || '').trim();
  const financialYear = String(payload?.financialYear || '').trim();

  if (!systemSettingsModel.ALLOWED_CURRENCIES.includes(currency)) {
    throw new AppError(
      `Unsupported currency. Allowed: ${systemSettingsModel.ALLOWED_CURRENCIES.join(', ')}.`,
      400
    );
  }
  if (!systemSettingsModel.ALLOWED_DATE_FORMATS.includes(dateFormat)) {
    throw new AppError(
      `Unsupported date format. Allowed: ${systemSettingsModel.ALLOWED_DATE_FORMATS.join(', ')}.`,
      400
    );
  }
  if (!systemSettingsModel.ALLOWED_FINANCIAL_YEARS.includes(financialYear)) {
    throw new AppError(
      `Unsupported financial year. Allowed: ${systemSettingsModel.ALLOWED_FINANCIAL_YEARS.join(', ')}.`,
      400
    );
  }

  return systemSettingsModel.updateBusinessSettings(
    {
      currency,
      dateFormat,
      financialYear,
    },
    pool,
    companyId
  );
}

async function changeOwnPassword({
  userId,
  currentPassword,
  newPassword,
  confirmNewPassword,
  userAgent,
  ipAddress,
}) {
  const rawCurrent = String(currentPassword || '');
  const rawNew = String(newPassword || '');
  const rawConfirm = String(confirmNewPassword || '');

  if (!rawCurrent) {
    throw new AppError('Current password is required.', 400);
  }
  if (!rawNew) {
    throw new AppError('New password is required.', 400);
  }
  if (!rawConfirm) {
    throw new AppError('Confirm new password is required.', 400);
  }
  if (rawNew !== rawConfirm) {
    throw new AppError(
      'New password and confirm new password do not match.',
      400
    );
  }

  const strengthError = validateStrongPassword(rawNew);
  if (strengthError) {
    throw new AppError(strengthError, 400);
  }

  const user = await userModel.findUserAuthById(userId);
  if (!user) {
    throw new AppError('User account not found.', 404);
  }
  if (user.status !== 'Active') {
    throw new AppError(
      'Inactive or suspended accounts cannot change password.',
      403
    );
  }

  const matchesCurrent = await bcrypt.compare(rawCurrent, user.password_hash);
  if (!matchesCurrent) {
    throw new AppError('Current password is incorrect.', 401);
  }

  if (rawCurrent === rawNew) {
    throw new AppError(
      'New password must be different from the current password.',
      400
    );
  }

  const nextHash = await bcrypt.hash(rawNew, BCRYPT_SALT_ROUNDS);
  const refreshDurationMs = parseDurationMs(env.jwt.refreshExpiresIn);
  const expiresAt = new Date(Date.now() + refreshDurationMs);

  let accessToken;
  let refreshToken;
  let safeUser;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await userModel.updatePasswordAndClearForce(
      { userId: user.id, passwordHash: nextHash },
      conn
    );
    if (user.role === 'Customer') {
      await customerModel.deletePendingCredentialByUserId(user.id, conn);
    }
    await refreshTokenModel.revokeAllUserRefreshTokens(userId, conn);

    const updatedUser = await userModel.findUserById(userId, conn);
    accessToken = signAccessToken(updatedUser);
    refreshToken = signRefreshToken(updatedUser, env.jwt.refreshExpiresIn);
    const tokenHash = hashToken(refreshToken);
    await refreshTokenModel.createRefreshToken(
      {
        userId: user.id,
        tokenHash,
        expiresAt,
        userAgent: userAgent ? String(userAgent).slice(0, 255) : null,
        ipAddress: ipAddress ? String(ipAddress).slice(0, 45) : null,
      },
      conn
    );
    safeUser = await authService.buildUserResponse(updatedUser, conn);
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  return {
    accessToken,
    expiresIn: env.jwt.accessExpiresIn,
    refreshToken,
    refreshCookieMaxAgeMs: refreshDurationMs,
    user: safeUser,
  };
}

function buildScopedTableQuery(tableName, companyId) {
  if (!companyId) {
    if (
    tableName === 'super_admins' ||
    tableName === 'super_admin_refresh_tokens' ||
    tableName === 'super_admin_audit_logs'
  ) {
    return { sql: 'SELECT * FROM ?? WHERE 1 = 0', params: [tableName] };
  }
  return { sql: 'SELECT * FROM ??', params: [tableName] };
  }
  const directCompanyTables = new Set([
    'company_settings',
    'company_role_permissions',
    'admin_account_deletion_requests',
    'company_closure_requests',
    'company_closure_audit_logs',
    'users',
    'customers',
    'loans',
    'loan_disbursements',
    'collections',
    'user_notifications',
    'customer_support_requests',
    'collector_settlement_audit_logs',
    'collector_daily_settlements',
    'collector_daily_targets',
    'collector_promises_to_pay',
    'collector_field_visits',
    'financial_accounts',
    'account_transactions',
    'account_audit_logs',
    'security_audit_logs',
    'master_interest_types',
    'master_repayment_frequencies',
    'master_loan_types',
    'master_payment_methods',
    'master_document_types',
    'master_expense_categories',
  ]);
  if (tableName === 'companies') {
    return { sql: 'SELECT * FROM ?? WHERE id = ?', params: [tableName, companyId] };
  }
  if (directCompanyTables.has(tableName)) {
    return {
      sql: 'SELECT * FROM ?? WHERE company_id = ?',
      params: [tableName, companyId],
    };
  }
  if (tableName === 'roles') {
    return {
      sql: 'SELECT * FROM ?? WHERE is_system = 1 OR company_id = ?',
      params: [tableName, companyId],
    };
  }
  if (tableName === 'refresh_tokens') {
    return {
      sql: 'SELECT t.* FROM ?? t INNER JOIN users u ON t.user_id = u.id WHERE u.company_id = ?',
      params: [tableName, companyId],
    };
  }
  if (
    [
      'customer_pending_credentials',
      'customer_kyc_documents',
      'customer_kyc_history',
      'customer_collector_assignments',
      'customer_audit_logs',
      'aadhaar_kyc_verifications',
    ].includes(tableName)
  ) {
    return {
      sql: 'SELECT t.* FROM ?? t INNER JOIN customers c ON t.customer_id = c.id WHERE c.company_id = ?',
      params: [tableName, companyId],
    };
  }
  if (
    [
      'loan_repayment_schedules',
      'loan_guarantors',
      'loan_collaterals',
      'loan_audit_logs',
    ].includes(tableName)
  ) {
    return {
      sql: 'SELECT t.* FROM ?? t INNER JOIN loans l ON t.loan_id = l.id WHERE l.company_id = ?',
      params: [tableName, companyId],
    };
  }
  if (tableName === 'system_settings') {
    return {
      sql: `SELECT * FROM ?? WHERE setting_key = ?`,
      params: [tableName, systemSettingsModel.INITIALIZED_SETTING_KEY],
    };
  }
  if (
    tableName === 'super_admins' ||
    tableName === 'super_admin_refresh_tokens' ||
    tableName === 'super_admin_audit_logs'
  ) {
    return { sql: 'SELECT * FROM ?? WHERE 1 = 0', params: [tableName] };
  }
  return { sql: 'SELECT * FROM ??', params: [tableName] };
}

async function deleteScopedCompanyRows(conn, schemaTables, companyId) {
  const schemaSet = new Set(schemaTables);
  const childByCustomer = [
    'customer_pending_credentials',
    'customer_kyc_history',
    'customer_kyc_documents',
    'customer_collector_assignments',
    'customer_audit_logs',
    'aadhaar_kyc_verifications',
  ];
  const childByLoan = [
    'loan_audit_logs',
    'loan_disbursements',
    'loan_collaterals',
    'loan_guarantors',
    'loan_repayment_schedules',
  ];
  if (schemaSet.has('account_audit_logs')) {
    await conn.query('DELETE FROM account_audit_logs WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('account_transactions')) {
    await conn.query('DELETE FROM account_transactions WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('financial_accounts')) {
    await conn.query('DELETE FROM financial_accounts WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('user_notifications')) {
    await conn.query('DELETE FROM user_notifications WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('customer_support_requests')) {
    await conn.query('DELETE FROM customer_support_requests WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('collector_settlement_audit_logs')) {
    await conn.query('DELETE FROM collector_settlement_audit_logs WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('collector_daily_settlements')) {
    await conn.query('DELETE FROM collector_daily_settlements WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('collector_daily_targets')) {
    await conn.query('DELETE FROM collector_daily_targets WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('collector_promises_to_pay')) {
    await conn.query('DELETE FROM collector_promises_to_pay WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('collector_field_visits')) {
    await conn.query('DELETE FROM collector_field_visits WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('collections')) {
    await conn.query('DELETE FROM collections WHERE company_id = ?', [companyId]);
  }
  for (const t of childByLoan) {
    if (schemaSet.has(t)) {
      await conn.query(
        'DELETE t FROM ?? t INNER JOIN loans l ON t.loan_id = l.id WHERE l.company_id = ?',
        [t, companyId]
      );
    }
  }
  if (schemaSet.has('loans')) {
    await conn.query('DELETE FROM loans WHERE company_id = ?', [companyId]);
  }
  for (const t of childByCustomer) {
    if (schemaSet.has(t)) {
      await conn.query(
        'DELETE t FROM ?? t INNER JOIN customers c ON t.customer_id = c.id WHERE c.company_id = ?',
        [t, companyId]
      );
    }
  }
  if (schemaSet.has('customers')) {
    await conn.query('DELETE FROM customers WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('refresh_tokens')) {
    await conn.query(
      'DELETE t FROM refresh_tokens t INNER JOIN users u ON t.user_id = u.id WHERE u.company_id = ?',
      [companyId]
    );
  }
  if (schemaSet.has('admin_account_deletion_requests')) {
    await conn.query(
      'DELETE FROM admin_account_deletion_requests WHERE company_id = ?',
      [companyId]
    );
  }
  if (schemaSet.has('company_closure_audit_logs')) {
    await conn.query(
      'DELETE FROM company_closure_audit_logs WHERE company_id = ?',
      [companyId]
    );
  }
  if (schemaSet.has('company_closure_requests')) {
    await conn.query(
      'DELETE FROM company_closure_requests WHERE company_id = ?',
      [companyId]
    );
  }
  if (schemaSet.has('security_audit_logs')) {
    await conn.query('DELETE FROM security_audit_logs WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('company_role_permissions')) {
    await conn.query('DELETE FROM company_role_permissions WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('company_settings')) {
    await conn.query('DELETE FROM company_settings WHERE company_id = ?', [companyId]);
  }
  for (const t of [
    'master_loan_types',
    'master_document_types',
    'master_expense_categories',
    'master_interest_types',
    'master_repayment_frequencies',
    'master_payment_methods',
  ]) {
    if (schemaSet.has(t)) {
      await conn.query('DELETE FROM ?? WHERE company_id = ?', [t, companyId]);
    }
  }
  if (schemaSet.has('users')) {
    await conn.query('DELETE FROM users WHERE company_id = ?', [companyId]);
  }
  if (schemaSet.has('roles')) {
    await conn.query('DELETE FROM roles WHERE is_system = 0 AND company_id = ?', [companyId]);
  }
  if (schemaSet.has('companies')) {
    await conn.query('DELETE FROM companies WHERE id = ?', [companyId]);
  }
}

async function createDatabaseBackup({ actorUsername = '', companyId = null } = {}) {
  const scopedCompanyId = normalizeCompanyId(companyId);
  const { tableNames, columnsByTable } = await getSchemaMetadata(pool);
  const tables = {};
  let totalRows = 0;

  for (const tableName of tableNames) {
    const querySpec = buildScopedTableQuery(tableName, scopedCompanyId);
    const [rows] = await pool.query(querySpec.sql, querySpec.params);
    const colTypes = columnsByTable.get(tableName) || new Map();
    tables[tableName] = rows.map((row) => {
      const serialized = {};
      for (const [colName, colVal] of Object.entries(row)) {
        serialized[colName] = serializeBackupValue(
          colVal,
          colTypes.get(colName) || ''
        );
      }
      return serialized;
    });
    totalRows += rows.length;
  }

  const now = new Date();
  const payload = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    companyId: scopedCompanyId,
    createdAt: now.toISOString(),
    createdBy: actorUsername || 'Admin',
    tableCount: tableNames.length,
    totalRows,
    checksum: computeBackupChecksum(tables),
    tables,
  };

  const stamp = `${formatLocalDate(now)}-${pad2(now.getHours())}${pad2(now.getMinutes())}${pad2(now.getSeconds())}`;
  return {
    filename: `loan-pro-backup-${stamp}.json`,
    mimeType: 'application/json; charset=utf-8',
    buffer: Buffer.from(JSON.stringify(payload, null, 2), 'utf8'),
    meta: {
      tableCount: tableNames.length,
      totalRows,
      createdAt: payload.createdAt,
    },
  };
}

async function restoreDatabaseBackup({ backupInput, confirmRestore, companyId = null }) {
  const scopedCompanyId = normalizeCompanyId(companyId);
  if (confirmRestore !== true) {
    throw new AppError(
      'Explicit confirmation is required before replacing database records.',
      400
    );
  }

  let parsed = backupInput;
  if (typeof backupInput === 'string') {
    try {
      parsed = JSON.parse(backupInput);
    } catch {
      throw new AppError('Invalid backup file. Must be valid JSON.', 400);
    }
  }

  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    parsed.format !== BACKUP_FORMAT ||
    parsed.version !== BACKUP_VERSION ||
    typeof parsed.checksum !== 'string' ||
    !parsed.tables ||
    typeof parsed.tables !== 'object' ||
    Array.isArray(parsed.tables)
  ) {
    throw new AppError(
      'Invalid backup file format. Please upload a genuine Loan Pro backup file.',
      400
    );
  }

  const expectedChecksum = computeBackupChecksum(parsed.tables);
  if (parsed.checksum !== expectedChecksum) {
    throw new AppError(
      'Backup integrity check failed. File may be corrupted or modified.',
      400
    );
  }

  if (scopedCompanyId) {
    if (
      parsed.companyId &&
      Number(parsed.companyId) !== Number(scopedCompanyId)
    ) {
      throw new AppError(
        'Backup file belongs to a different company and cannot be restored here.',
        403
      );
    }
    const invalidCompanyRow = (parsed.tables.companies || []).some(
      (c) => Number(c?.id) !== Number(scopedCompanyId)
    );
    if (invalidCompanyRow) {
      throw new AppError(
        'Backup contains records from another company and cannot be restored here.',
        403
      );
    }
  }

  const { tableNames: schemaTables, columnsByTable } =
    await getSchemaMetadata(pool);
  const schemaTableSet = new Set(schemaTables);

  for (const requiredTable of REQUIRED_BACKUP_TABLES) {
    if (!Array.isArray(parsed.tables[requiredTable])) {
      throw new AppError(
        `Invalid backup file. Missing required table "${requiredTable}".`,
        400
      );
    }
  }

  const settingsRows = parsed.tables.system_settings;
  const initFlag = settingsRows.find(
    (r) => r && r.setting_key === systemSettingsModel.INITIALIZED_SETTING_KEY
  );
  if (!initFlag || initFlag.setting_value !== 'true') {
    throw new AppError(
      'Backup cannot remove the permanent system initialization lock.',
      400
    );
  }

  if (parsed.tables.companies.length === 0) {
    throw new AppError(
      'Backup must contain at least one valid company profile record.',
      400
    );
  }

  const hasActiveAdmin = parsed.tables.users.some(
    (u) => u && u.role === 'Admin' && u.status === 'Active'
  );
  if (!hasActiveAdmin) {
    throw new AppError(
      'Backup must contain at least one active Admin account.',
      400
    );
  }

  const backupTableNames = Object.keys(parsed.tables);
  for (const tableName of backupTableNames) {
    if (!schemaTableSet.has(tableName)) {
      throw new AppError(
        `Backup references unknown database table "${tableName}".`,
        400
      );
    }
    const rows = parsed.tables[tableName];
    if (!Array.isArray(rows)) {
      throw new AppError(
        `Invalid rows array for table "${tableName}" in backup file.`,
        400
      );
    }
    const validColumns = columnsByTable.get(tableName) || new Map();
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) {
        throw new AppError(
          `Invalid row object in table "${tableName}".`,
          400
        );
      }
      for (const colName of Object.keys(row)) {
        if (!validColumns.has(colName)) {
          throw new AppError(
            `Backup contains unknown column "${tableName}.${colName}".`,
            400
          );
        }
      }
    }
  }

  const conn = await pool.getConnection();
  let tablesRestored = 0;
  let totalRowsRestored = 0;
  const globalMetadataTables = new Set([
    'system_settings',
    'permissions',
    'role_permissions',
    'super_admins',
    'super_admin_refresh_tokens',
    'super_admin_audit_logs',
  ]);

  try {
    await conn.beginTransaction();
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');

    if (scopedCompanyId) {
      await deleteScopedCompanyRows(conn, schemaTables, scopedCompanyId);
    } else {
      for (const tableName of schemaTables) {
        await conn.query('DELETE FROM ??', [tableName]);
      }
    }

    for (const tableName of backupTableNames) {
      const rows = parsed.tables[tableName];
      if (scopedCompanyId && globalMetadataTables.has(tableName)) {
        tablesRestored += 1;
        continue;
      }
      if (rows.length === 0) {
        tablesRestored += 1;
        continue;
      }

      const effectiveRows =
        scopedCompanyId && tableName === 'roles'
          ? rows.filter((r) => Number(r.company_id) === scopedCompanyId)
          : rows;
      if (effectiveRows.length === 0) {
        tablesRestored += 1;
        continue;
      }

      const colTypes = columnsByTable.get(tableName) || new Map();
      const columns = Array.from(colTypes.keys()).filter((c) =>
        Object.prototype.hasOwnProperty.call(effectiveRows[0], c)
      );
      if (columns.length === 0) continue;

      const chunkSize = 200;
      for (let i = 0; i < effectiveRows.length; i += chunkSize) {
        const chunk = effectiveRows.slice(i, i + chunkSize);
        const valuesMatrix = chunk.map((row) =>
          columns.map((colName) =>
            deserializeBackupValue(row[colName], colTypes.get(colName) || '')
          )
        );
        await conn.query('INSERT INTO ?? (??) VALUES ?', [
          tableName,
          columns,
          valuesMatrix,
        ]);
      }

      tablesRestored += 1;
      totalRowsRestored += effectiveRows.length;
    }

    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    await conn.query('SET FOREIGN_KEY_CHECKS = 1').catch(() => {});
    conn.release();
  }

  return {
    tablesRestored,
    totalRowsRestored,
    restoredAt: new Date().toISOString(),
  };
}

module.exports = {
  CURRENCY_OPTIONS,
  DATE_FORMAT_OPTIONS,
  FINANCIAL_YEAR_OPTIONS,
  getRuntimePreferences,
  getAdminSettings,
  updateCompanyProfile,
  updateBusinessSettings,
  changeOwnPassword,
  createDatabaseBackup,
  restoreDatabaseBackup,
};
