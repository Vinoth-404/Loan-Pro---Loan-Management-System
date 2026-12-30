const PROTECTED_DATABASES = new Set([
  'loan_pro',
  'loan_finance',
  'mysql',
  'information_schema',
  'performance_schema',
  'sys',
  'prod',
  'production',
  'dev',
  'development',
  'staging',
]);

function isRecognizedTestDatabase(dbName) {
  const name = String(dbName || '').trim();
  if (!/^[a-zA-Z0-9_]+$/.test(name)) return false;
  if (PROTECTED_DATABASES.has(name.toLowerCase())) return false;
  return /_test$/i.test(name) || /^test_/i.test(name);
}

function assertSafeTestDatabase(dbName, action = 'destructive test cleanup') {
  if (!isRecognizedTestDatabase(dbName)) {
    throw new Error(
      `SAFETY BLOCKED: Refusing ${action} on non-test database "${dbName}". Only explicit test databases (e.g. "loan_pro_test") are permitted.`
    );
  }
}

async function safeResetTestDatabase(conn, expectedDbName) {
  assertSafeTestDatabase(expectedDbName, 'test table reset');

  const [[row]] = await conn.query('SELECT DATABASE() AS currentDb');
  const currentDb = row?.currentDb || '';
  assertSafeTestDatabase(currentDb, 'test table reset (active connection)');

  if (currentDb.toLowerCase() !== String(expectedDbName).trim().toLowerCase()) {
    throw new Error(
      `SAFETY BLOCKED: Connection database "${currentDb}" does not match expected test database "${expectedDbName}".`
    );
  }

  await conn.query('DELETE FROM account_audit_logs');
  await conn.query('DELETE FROM account_transactions');
  await conn.query('DELETE FROM collector_settlement_audit_logs');
  await conn.query('DELETE FROM collector_daily_settlements');
  await conn.query('DELETE FROM collector_daily_targets');
  await conn.query('DELETE FROM collector_promises_to_pay');
  await conn.query('DELETE FROM collector_field_visits');
  await conn.query('DELETE FROM financial_accounts');
  await conn.query('DELETE FROM user_notifications');
  await conn.query('DELETE FROM customer_support_requests');
  await conn.query('DELETE FROM collections');
  await conn.query('DELETE FROM loan_audit_logs');
  await conn.query('DELETE FROM loan_disbursements');
  await conn.query('DELETE FROM loan_collaterals');
  await conn.query('DELETE FROM loan_guarantors');
  await conn.query('DELETE FROM loan_repayment_schedules');
  await conn.query('DELETE FROM loans');
  await conn.query('DELETE FROM customer_audit_logs');
  await conn.query('DELETE FROM customer_collector_assignments');
  await conn.query('DELETE FROM customer_kyc_history');
  await conn.query('DELETE FROM customer_kyc_documents');
  await conn.query('DELETE FROM aadhaar_kyc_verifications');
  await conn.query('DELETE FROM customers');
  await conn.query('DELETE FROM company_closure_audit_logs');
  await conn.query('DELETE FROM company_closure_requests');
  await conn.query('DELETE FROM admin_account_deletion_requests');
  await conn.query('DELETE FROM super_admin_audit_logs');
  await conn.query('DELETE FROM super_admin_refresh_tokens');
  await conn.query('DELETE FROM super_admins');
  await conn.query('UPDATE companies SET primary_admin_user_id = NULL');
  await conn.query('DELETE FROM refresh_tokens');
  await conn.query('DELETE FROM users');
  await conn.query('DELETE FROM master_expense_categories');
  await conn.query('DELETE FROM master_document_types');
  await conn.query('DELETE FROM master_loan_types');
  await conn.query('DELETE FROM master_payment_methods');
  await conn.query('DELETE FROM master_repayment_frequencies');
  await conn.query('DELETE FROM master_interest_types');
  await conn.query('DELETE FROM roles WHERE is_system = 0');
  await conn.query('DELETE FROM company_role_permissions');
  await conn.query('DELETE FROM company_settings');
  await conn.query('DELETE FROM companies');
  const { seedEssentialMasterData } = require('../config/schema');
  await seedEssentialMasterData(conn);
  await conn.query(
    `UPDATE system_settings SET setting_value = 'false', initialized_at = NULL WHERE setting_key = 'system_initialized'`
  );
  await conn.query(
    `DELETE FROM system_settings WHERE setting_key LIKE 'business\\_%'`
  );
}

module.exports = {
  PROTECTED_DATABASES,
  isRecognizedTestDatabase,
  assertSafeTestDatabase,
  safeResetTestDatabase,
};
