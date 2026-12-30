const mysql = require('mysql2/promise');
const env = require('./env');
const { buildMysqlConnectionOptions, pool } = require('./db');
const {
  encryptDocumentNumber,
  maskDocumentNumber,
} = require('../utils/kycCrypto');
const {
  DEFAULT_ROLE_GRANTS,
  PERMISSION_DEFINITIONS,
  SYSTEM_ROLES,
} = require('./permissionCatalog');
const { syncHistoricalLoansAndCollections } = require('../models/accountModel');

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS system_settings (
    setting_key VARCHAR(100) NOT NULL,
    setting_value VARCHAR(255) NOT NULL,
    initialized_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (setting_key)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS companies (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_name VARCHAR(150) NOT NULL,
    branch_name VARCHAR(150) NULL,
    mobile_number VARCHAR(15) NOT NULL,
    email VARCHAR(150) NULL,
    address TEXT NOT NULL,
    logo_data MEDIUMTEXT NULL,
    logo_mime_type VARCHAR(64) NULL,
    primary_admin_user_id BIGINT UNSIGNED NULL,
    status ENUM('Active', 'Suspended', 'Archived', 'Closed', 'Permanently Deleted') NOT NULL DEFAULT 'Active',
    suspended_at TIMESTAMP NULL DEFAULT NULL,
    archived_at TIMESTAMP NULL DEFAULT NULL,
    archive_recovery_until TIMESTAMP NULL DEFAULT NULL,
    status_reason VARCHAR(255) NULL DEFAULT NULL,
    is_setup_completed TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_companies_primary_admin (primary_admin_user_id),
    KEY idx_companies_status_created (status, created_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS super_admins (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    singleton_key TINYINT UNSIGNED NOT NULL DEFAULT 1,
    full_name VARCHAR(120) NOT NULL,
    username VARCHAR(50) NOT NULL,
    email VARCHAR(150) NOT NULL,
    mobile_number VARCHAR(20) NULL DEFAULT NULL,
    password_hash VARCHAR(255) NOT NULL,
    status ENUM('Active', 'Inactive') NOT NULL DEFAULT 'Active',
    token_version INT UNSIGNED NOT NULL DEFAULT 0,
    last_login_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_super_admins_singleton (singleton_key),
    UNIQUE KEY uq_super_admins_username (username),
    UNIQUE KEY uq_super_admins_email (email),
    UNIQUE KEY uq_super_admins_mobile_number (mobile_number),
    CONSTRAINT chk_super_admins_singleton CHECK (singleton_key = 1)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS super_admin_refresh_tokens (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    super_admin_id BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    expires_at DATETIME NOT NULL,
    revoked_at DATETIME NULL DEFAULT NULL,
    user_agent VARCHAR(255) NULL,
    ip_address VARCHAR(45) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_sa_refresh_tokens_hash (token_hash),
    KEY idx_sa_refresh_tokens_active (super_admin_id, revoked_at, expires_at),
    CONSTRAINT fk_sa_refresh_admin
      FOREIGN KEY (super_admin_id) REFERENCES super_admins (id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS super_admin_audit_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    super_admin_id BIGINT UNSIGNED NOT NULL,
    company_id BIGINT UNSIGNED NOT NULL,
    event_type VARCHAR(64) NOT NULL,
    summary VARCHAR(255) NOT NULL,
    details_json JSON NULL,
    ip_address VARCHAR(45) NULL,
    user_agent VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_sa_audit_company_time (company_id, created_at),
    KEY idx_sa_audit_admin_time (super_admin_id, created_at),
    CONSTRAINT fk_sa_audit_admin
      FOREIGN KEY (super_admin_id) REFERENCES super_admins (id)
      ON DELETE RESTRICT,
    CONSTRAINT fk_sa_audit_company
      FOREIGN KEY (company_id) REFERENCES companies (id)
      ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS admin_account_deletion_requests (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    requested_by_user_id BIGINT UNSIGNED NOT NULL,
    company_id BIGINT UNSIGNED NOT NULL,
    request_reason TEXT NOT NULL,
    status ENUM('Pending', 'Approved', 'Rejected', 'Cancelled') NOT NULL DEFAULT 'Pending',
    pending_user_id BIGINT UNSIGNED NULL DEFAULT NULL,
    reviewed_by_super_admin_id BIGINT UNSIGNED NULL DEFAULT NULL,
    review_reason VARCHAR(500) NULL DEFAULT NULL,
    replacement_primary_admin_id BIGINT UNSIGNED NULL DEFAULT NULL,
    requested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TIMESTAMP NULL DEFAULT NULL,
    cancelled_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_admin_del_req_pending_user (pending_user_id),
    KEY idx_admin_del_req_company_status (company_id, status, requested_at),
    KEY idx_admin_del_req_user_time (requested_by_user_id, requested_at),
    KEY idx_admin_del_req_status_time (status, requested_at),
    CONSTRAINT fk_admin_del_req_user
      FOREIGN KEY (requested_by_user_id) REFERENCES users (id)
      ON DELETE RESTRICT,
    CONSTRAINT fk_admin_del_req_company
      FOREIGN KEY (company_id) REFERENCES companies (id)
      ON DELETE RESTRICT,
    CONSTRAINT fk_admin_del_req_reviewer
      FOREIGN KEY (reviewed_by_super_admin_id) REFERENCES super_admins (id)
      ON DELETE RESTRICT,
    CONSTRAINT fk_admin_del_req_replacement_admin
      FOREIGN KEY (replacement_primary_admin_id) REFERENCES users (id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS company_settings (
    company_id BIGINT UNSIGNED NOT NULL,
    setting_key VARCHAR(100) NOT NULL,
    setting_value VARCHAR(255) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (company_id, setting_key),
    CONSTRAINT fk_company_settings_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS roles (
    role_name VARCHAR(80) NOT NULL,
    role_code VARCHAR(80) NOT NULL,
    company_id BIGINT UNSIGNED NULL,
    description VARCHAR(255) NOT NULL DEFAULT '',
    is_system TINYINT(1) NOT NULL DEFAULT 0,
    is_configurable TINYINT(1) NOT NULL DEFAULT 1,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (role_name),
    UNIQUE KEY uq_roles_code (role_code),
    KEY idx_roles_company_id (company_id),
    KEY idx_roles_system_active (is_system, is_active),
    CONSTRAINT fk_roles_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS users (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NULL,
    staff_code VARCHAR(32) NULL,
    full_name VARCHAR(120) NOT NULL,
    username VARCHAR(50) NOT NULL,
    mobile_number VARCHAR(15) NOT NULL,
    email VARCHAR(150) NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(80) NOT NULL DEFAULT 'Customer',
    status ENUM('Active', 'Inactive', 'Suspended') NOT NULL DEFAULT 'Active',
    force_password_change TINYINT(1) NOT NULL DEFAULT 0,
    last_password_reset_at TIMESTAMP NULL DEFAULT NULL,
    last_password_reset_by BIGINT UNSIGNED NULL DEFAULT NULL,
    token_version INT UNSIGNED NOT NULL DEFAULT 0,
    last_login_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_users_staff_code (staff_code),
    UNIQUE KEY uq_users_username (username),
    UNIQUE KEY uq_users_mobile_number (mobile_number),
    UNIQUE KEY uq_users_email (email),
    KEY idx_users_role_status (role, status),
    KEY idx_users_company_id (company_id),
    CONSTRAINT fk_users_company
      FOREIGN KEY (company_id) REFERENCES companies (id)
      ON DELETE SET NULL,
    CONSTRAINT fk_users_role
      FOREIGN KEY (role) REFERENCES roles (role_name)
      ON UPDATE CASCADE
      ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS refresh_tokens (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    token_hash CHAR(64) NOT NULL,
    expires_at DATETIME NOT NULL,
    revoked_at DATETIME NULL DEFAULT NULL,
    user_agent VARCHAR(255) NULL,
    ip_address VARCHAR(45) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_refresh_tokens_hash (token_hash),
    KEY idx_refresh_tokens_user_active (user_id, revoked_at, expires_at),
    CONSTRAINT fk_refresh_tokens_user
      FOREIGN KEY (user_id) REFERENCES users (id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS master_interest_types (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NULL,
    name VARCHAR(100) NOT NULL,
    code VARCHAR(50) NOT NULL,
    description VARCHAR(255) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by BIGINT UNSIGNED NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_master_interest_types_company_name (company_id, name),
    UNIQUE KEY uq_master_interest_types_company_code (company_id, code),
    KEY idx_master_interest_types_company (company_id),
    KEY idx_master_interest_types_active_name (is_active, name),
    CONSTRAINT fk_master_interest_types_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL,
    CONSTRAINT fk_interest_types_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_interest_types_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS master_repayment_frequencies (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NULL,
    name VARCHAR(100) NOT NULL,
    code VARCHAR(50) NOT NULL,
    interval_days INT UNSIGNED NULL,
    description VARCHAR(255) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by BIGINT UNSIGNED NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_master_repayment_frequencies_company_name (company_id, name),
    UNIQUE KEY uq_master_repayment_frequencies_company_code (company_id, code),
    KEY idx_master_repayment_frequencies_company (company_id),
    KEY idx_master_repayment_frequencies_active_name (is_active, name),
    CONSTRAINT fk_master_repayment_frequencies_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL,
    CONSTRAINT fk_repayment_freq_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_repayment_freq_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS master_loan_types (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NULL,
    name VARCHAR(100) NOT NULL,
    code VARCHAR(50) NOT NULL,
    default_interest_type_id BIGINT UNSIGNED NULL,
    default_repayment_frequency_id BIGINT UNSIGNED NULL,
    description VARCHAR(255) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by BIGINT UNSIGNED NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_master_loan_types_company_name (company_id, name),
    UNIQUE KEY uq_master_loan_types_company_code (company_id, code),
    KEY idx_master_loan_types_company (company_id),
    KEY idx_master_loan_types_active_name (is_active, name),
    KEY idx_master_loan_types_interest (default_interest_type_id),
    KEY idx_master_loan_types_frequency (default_repayment_frequency_id),
    CONSTRAINT fk_master_loan_types_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL,
    CONSTRAINT fk_loan_types_interest FOREIGN KEY (default_interest_type_id) REFERENCES master_interest_types (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_types_frequency FOREIGN KEY (default_repayment_frequency_id) REFERENCES master_repayment_frequencies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_types_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_loan_types_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS master_payment_methods (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NULL,
    name VARCHAR(100) NOT NULL,
    code VARCHAR(50) NOT NULL,
    description VARCHAR(255) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by BIGINT UNSIGNED NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_master_payment_methods_company_name (company_id, name),
    UNIQUE KEY uq_master_payment_methods_company_code (company_id, code),
    KEY idx_master_payment_methods_company (company_id),
    KEY idx_master_payment_methods_active_name (is_active, name),
    CONSTRAINT fk_master_payment_methods_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL,
    CONSTRAINT fk_payment_methods_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_payment_methods_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS master_document_types (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NULL,
    name VARCHAR(100) NOT NULL,
    code VARCHAR(50) NOT NULL,
    is_mandatory TINYINT(1) NOT NULL DEFAULT 0,
    description VARCHAR(255) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by BIGINT UNSIGNED NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_master_document_types_company_name (company_id, name),
    UNIQUE KEY uq_master_document_types_company_code (company_id, code),
    KEY idx_master_document_types_company (company_id),
    KEY idx_master_document_types_active_name (is_active, name),
    CONSTRAINT fk_master_document_types_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL,
    CONSTRAINT fk_document_types_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_document_types_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS master_expense_categories (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NULL,
    name VARCHAR(100) NOT NULL,
    code VARCHAR(50) NOT NULL,
    description VARCHAR(255) NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by BIGINT UNSIGNED NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_master_expense_categories_company_name (company_id, name),
    UNIQUE KEY uq_master_expense_categories_company_code (company_id, code),
    KEY idx_master_expense_categories_company (company_id),
    KEY idx_master_expense_categories_active_name (is_active, name),
    CONSTRAINT fk_master_expense_categories_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL,
    CONSTRAINT fk_expense_categories_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_expense_categories_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS permissions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    permission_key VARCHAR(80) NOT NULL,
    module_key VARCHAR(40) NOT NULL,
    module_label VARCHAR(80) NOT NULL,
    action_key ENUM('view', 'create', 'edit', 'toggle_status', 'export') NOT NULL,
    action_label VARCHAR(50) NOT NULL,
    display_order INT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_permissions_key (permission_key),
    UNIQUE KEY uq_permissions_module_action (module_key, action_key),
    KEY idx_permissions_module (module_key, display_order)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS role_permissions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    role_name VARCHAR(80) NOT NULL,
    permission_id BIGINT UNSIGNED NOT NULL,
    is_granted TINYINT(1) NOT NULL DEFAULT 0,
    is_default TINYINT(1) NOT NULL DEFAULT 0,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_role_permissions_role_perm (role_name, permission_id),
    KEY idx_role_permissions_role_granted (role_name, is_granted),
    CONSTRAINT fk_role_permissions_role FOREIGN KEY (role_name) REFERENCES roles (role_name) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_role_permissions_permission FOREIGN KEY (permission_id) REFERENCES permissions (id) ON DELETE CASCADE,
    CONSTRAINT fk_role_permissions_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS company_role_permissions (
    company_id BIGINT UNSIGNED NOT NULL,
    role_name VARCHAR(80) NOT NULL,
    permission_id BIGINT UNSIGNED NOT NULL,
    is_granted TINYINT(1) NOT NULL DEFAULT 0,
    is_default TINYINT(1) NOT NULL DEFAULT 0,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (company_id, role_name, permission_id),
    KEY idx_crp_company_role_granted (company_id, role_name, is_granted),
    CONSTRAINT fk_crp_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE CASCADE,
    CONSTRAINT fk_crp_role FOREIGN KEY (role_name) REFERENCES roles (role_name) ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT fk_crp_permission FOREIGN KEY (permission_id) REFERENCES permissions (id) ON DELETE CASCADE,
    CONSTRAINT fk_crp_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS security_audit_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NULL,
    actor_user_id BIGINT UNSIGNED NULL,
    event_type VARCHAR(60) NOT NULL,
    target_role VARCHAR(80) NULL,
    summary VARCHAR(255) NOT NULL,
    details_json JSON NULL,
    ip_address VARCHAR(45) NULL,
    user_agent VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_security_audit_company (company_id, created_at),
    KEY idx_audit_logs_event_time (event_type, created_at),
    KEY idx_audit_logs_actor (actor_user_id, created_at),
    CONSTRAINT fk_security_audit_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL,
    CONSTRAINT fk_audit_logs_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS customers (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    user_id BIGINT UNSIGNED NOT NULL,
    company_id BIGINT UNSIGNED NULL,
    customer_code VARCHAR(30) NOT NULL,
    email VARCHAR(150) NULL,
    date_of_birth DATE NULL,
    gender ENUM('Male', 'Female', 'Other', 'Prefer not to say') NULL,
    door_number VARCHAR(60) NULL,
    street VARCHAR(150) NULL,
    area_village VARCHAR(150) NULL,
    city VARCHAR(100) NULL,
    district VARCHAR(100) NULL,
    state VARCHAR(100) NULL,
    pin_code VARCHAR(10) NULL,
    occupation VARCHAR(120) NULL,
    monthly_income DECIMAL(12, 2) NULL,
    notes TEXT NULL,
    kyc_status ENUM('Not Submitted', 'Pending Upload', 'Pending Verification', 'Pending', 'Processing', 'Pre-check Passed', 'Manual Review', 'Verified', 'Rejected', 'Failed') NOT NULL DEFAULT 'Not Submitted',
    assigned_collector_id BIGINT UNSIGNED NULL,
    assigned_at TIMESTAMP NULL DEFAULT NULL,
    created_by BIGINT UNSIGNED NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_customers_user_id (user_id),
    UNIQUE KEY uq_customers_company_code (company_id, customer_code),
    KEY idx_customers_company_id (company_id),
    KEY idx_customers_kyc_status (kyc_status),
    KEY idx_customers_collector (assigned_collector_id),
    KEY idx_customers_created_at (created_at),
    CONSTRAINT fk_customers_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT fk_customers_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_customers_collector FOREIGN KEY (assigned_collector_id) REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT fk_customers_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_customers_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS customer_pending_credentials (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    customer_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    encrypted_password TEXT NOT NULL,
    created_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_cpc_customer_id (customer_id),
    UNIQUE KEY uq_cpc_user_id (user_id),
    CONSTRAINT fk_cpc_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
    CONSTRAINT fk_cpc_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_cpc_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS customer_kyc_documents (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    customer_id BIGINT UNSIGNED NOT NULL,
    document_type_id BIGINT UNSIGNED NOT NULL,
    document_number VARCHAR(80) NULL,
    document_number_encrypted TEXT NULL,
    document_number_masked VARCHAR(80) NULL,
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    file_size INT UNSIGNED NOT NULL,
    storage_key VARCHAR(255) NOT NULL,
    back_file_name VARCHAR(255) NULL,
    back_mime_type VARCHAR(100) NULL,
    back_file_size INT UNSIGNED NULL,
    back_storage_key VARCHAR(255) NULL,
    verification_status ENUM('Pending Verification', 'Verified', 'Rejected') NOT NULL DEFAULT 'Pending Verification',
    rejection_reason VARCHAR(500) NULL,
    verified_by BIGINT UNSIGNED NULL,
    verified_at TIMESTAMP NULL DEFAULT NULL,
    created_by BIGINT UNSIGNED NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_kyc_customer_status (customer_id, verification_status),
    KEY idx_kyc_doc_type (document_type_id),
    CONSTRAINT fk_kyc_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
    CONSTRAINT fk_kyc_doc_type FOREIGN KEY (document_type_id) REFERENCES master_document_types (id) ON DELETE RESTRICT,
    CONSTRAINT fk_kyc_verified_by FOREIGN KEY (verified_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_kyc_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_kyc_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS customer_kyc_history (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    customer_id BIGINT UNSIGNED NOT NULL,
    kyc_document_id BIGINT UNSIGNED NULL,
    action ENUM('UPLOADED', 'APPROVED', 'REJECTED') NOT NULL,
    previous_status VARCHAR(40) NULL,
    next_status VARCHAR(40) NOT NULL,
    remarks VARCHAR(500) NULL,
    actor_user_id BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_kyc_history_customer (customer_id, created_at),
    KEY idx_kyc_history_doc (kyc_document_id, created_at),
    CONSTRAINT fk_kyc_hist_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
    CONSTRAINT fk_kyc_hist_doc FOREIGN KEY (kyc_document_id) REFERENCES customer_kyc_documents (id) ON DELETE CASCADE,
    CONSTRAINT fk_kyc_hist_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS customer_collector_assignments (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    customer_id BIGINT UNSIGNED NOT NULL,
    collector_id BIGINT UNSIGNED NULL,
    previous_collector_id BIGINT UNSIGNED NULL,
    reason VARCHAR(255) NOT NULL,
    assigned_by BIGINT UNSIGNED NULL,
    assigned_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_collector_assign_customer (customer_id, assigned_at),
    KEY idx_collector_assign_collector (collector_id),
    CONSTRAINT fk_assign_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
    CONSTRAINT fk_assign_collector FOREIGN KEY (collector_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_assign_prev_collector FOREIGN KEY (previous_collector_id) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_assign_actor FOREIGN KEY (assigned_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS customer_audit_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    customer_id BIGINT UNSIGNED NOT NULL,
    actor_user_id BIGINT UNSIGNED NULL,
    event_type VARCHAR(60) NOT NULL,
    summary VARCHAR(255) NOT NULL,
    details_json JSON NULL,
    ip_address VARCHAR(45) NULL,
    user_agent VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_cust_audit_customer_time (customer_id, created_at),
    KEY idx_cust_audit_actor (actor_user_id, created_at),
    CONSTRAINT fk_cust_audit_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
    CONSTRAINT fk_cust_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS loans (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    loan_code VARCHAR(30) NOT NULL,
    customer_id BIGINT UNSIGNED NOT NULL,
    company_id BIGINT UNSIGNED NULL,
    loan_type_id BIGINT UNSIGNED NOT NULL,
    interest_type_id BIGINT UNSIGNED NULL,
    repayment_frequency_id BIGINT UNSIGNED NOT NULL,
    assigned_collector_id BIGINT UNSIGNED NULL,
    preferred_disbursement_method_id BIGINT UNSIGNED NULL,
    principal_amount DECIMAL(14, 2) NOT NULL,
    interest_calculation_type ENUM('Flat', 'Reducing Balance') NOT NULL,
    interest_rate DECIMAL(8, 4) NOT NULL,
    interest_rate_period ENUM('Daily', 'Monthly', 'Yearly') NOT NULL DEFAULT 'Yearly',
    repayment_frequency_code VARCHAR(50) NOT NULL,
    loan_tenure INT UNSIGNED NOT NULL,
    number_of_installments INT UNSIGNED NOT NULL,
    loan_start_date DATE NOT NULL,
    first_repayment_date DATE NOT NULL,
    maturity_date DATE NOT NULL,
    processing_fee_type ENUM('flat', 'percentage') NOT NULL DEFAULT 'percentage',
    processing_fee_rate DECIMAL(10, 4) NOT NULL DEFAULT 0.0000,
    processing_fee_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    late_fee_type ENUM('none', 'flat', 'percentage') NOT NULL DEFAULT 'none',
    late_fee_value DECIMAL(10, 4) NOT NULL DEFAULT 0.0000,
    guarantor_mode_snapshot ENUM('mandatory', 'optional', 'not_required') NOT NULL DEFAULT 'optional',
    total_interest DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    total_payable DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    installment_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    total_paid DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    outstanding_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    overdue_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    penalty_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    status ENUM(
      'Draft',
      'Pending Approval',
      'Approved',
      'Disbursement Pending',
      'Disbursed',
      'Active',
      'Rejected',
      'Cancelled',
      'Closed'
    ) NOT NULL DEFAULT 'Draft',
    rejection_reason VARCHAR(500) NULL,
    cancellation_reason VARCHAR(500) NULL,
    remarks VARCHAR(500) NULL,
    submitted_by BIGINT UNSIGNED NULL,
    submitted_at TIMESTAMP NULL DEFAULT NULL,
    approved_by BIGINT UNSIGNED NULL,
    approved_at TIMESTAMP NULL DEFAULT NULL,
    rejected_by BIGINT UNSIGNED NULL,
    rejected_at TIMESTAMP NULL DEFAULT NULL,
    cancelled_by BIGINT UNSIGNED NULL,
    cancelled_at TIMESTAMP NULL DEFAULT NULL,
    disbursed_at TIMESTAMP NULL DEFAULT NULL,
    activated_at TIMESTAMP NULL DEFAULT NULL,
    terms_locked_at TIMESTAMP NULL DEFAULT NULL,
    created_by BIGINT UNSIGNED NOT NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_loans_company_code (company_id, loan_code),
    KEY idx_loans_company_id (company_id),
    KEY idx_loans_customer (customer_id, status),
    KEY idx_loans_type (loan_type_id),
    KEY idx_loans_status (status, created_at),
    KEY idx_loans_collector (assigned_collector_id),
    KEY idx_loans_start_date (loan_start_date),
    CONSTRAINT fk_loans_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loans_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loans_loan_type FOREIGN KEY (loan_type_id) REFERENCES master_loan_types (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loans_interest_type FOREIGN KEY (interest_type_id) REFERENCES master_interest_types (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loans_repay_freq FOREIGN KEY (repayment_frequency_id) REFERENCES master_repayment_frequencies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loans_collector FOREIGN KEY (assigned_collector_id) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_loans_pref_method FOREIGN KEY (preferred_disbursement_method_id) REFERENCES master_payment_methods (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loans_submitted_by FOREIGN KEY (submitted_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_loans_approved_by FOREIGN KEY (approved_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_loans_rejected_by FOREIGN KEY (rejected_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_loans_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_loans_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loans_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS loan_repayment_schedules (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    loan_id BIGINT UNSIGNED NOT NULL,
    installment_number INT UNSIGNED NOT NULL,
    due_date DATE NOT NULL,
    opening_principal DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    principal_due DECIMAL(14, 2) NOT NULL,
    interest_due DECIMAL(14, 2) NOT NULL,
    total_due DECIMAL(14, 2) NOT NULL,
    closing_principal DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    amount_paid DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    remaining_amount DECIMAL(14, 2) NOT NULL,
    status ENUM('Upcoming', 'Due Today', 'Partial', 'Paid', 'Overdue', 'Waived') NOT NULL DEFAULT 'Upcoming',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_loan_schedule_installment (loan_id, installment_number),
    KEY idx_loan_schedule_due (due_date, status),
    CONSTRAINT fk_loan_sched_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS loan_guarantors (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    loan_id BIGINT UNSIGNED NOT NULL,
    full_name VARCHAR(120) NOT NULL,
    mobile_number VARCHAR(15) NOT NULL,
    relationship VARCHAR(80) NOT NULL,
    address VARCHAR(500) NULL,
    occupation VARCHAR(120) NULL,
    monthly_income DECIMAL(12, 2) NULL,
    id_document_type_id BIGINT UNSIGNED NULL,
    id_number_encrypted TEXT NULL,
    id_number_masked VARCHAR(80) NULL,
    created_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_loan_guarantors_loan (loan_id),
    CONSTRAINT fk_loan_guarantor_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_guarantor_doc_type FOREIGN KEY (id_document_type_id) REFERENCES master_document_types (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_guarantor_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS loan_collaterals (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    loan_id BIGINT UNSIGNED NOT NULL,
    customer_id BIGINT UNSIGNED NOT NULL,
    security_type VARCHAR(100) NOT NULL,
    description VARCHAR(500) NOT NULL,
    estimated_value DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    document_name VARCHAR(255) NULL,
    mime_type VARCHAR(100) NULL,
    file_size INT UNSIGNED NULL,
    storage_key VARCHAR(255) NULL,
    verification_status ENUM('Pending', 'Verified', 'Rejected') NOT NULL DEFAULT 'Pending',
    verified_by BIGINT UNSIGNED NULL,
    verified_at TIMESTAMP NULL DEFAULT NULL,
    created_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_loan_collaterals_loan (loan_id),
    KEY idx_loan_collaterals_customer (customer_id, created_at),
    CONSTRAINT fk_loan_collat_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_collat_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_collat_verified_by FOREIGN KEY (verified_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_loan_collat_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS loan_disbursements (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    loan_id BIGINT UNSIGNED NOT NULL,
    company_id BIGINT UNSIGNED NULL,
    payment_method_id BIGINT UNSIGNED NOT NULL,
    disbursed_amount DECIMAL(14, 2) NOT NULL,
    processing_fee_deducted DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    net_disbursed_amount DECIMAL(14, 2) NOT NULL,
    transaction_reference VARCHAR(120) NULL,
    disbursement_date DATE NOT NULL,
    proof_file_name VARCHAR(255) NULL,
    proof_mime_type VARCHAR(100) NULL,
    proof_file_size INT UNSIGNED NULL,
    proof_storage_key VARCHAR(255) NULL,
    remarks VARCHAR(500) NULL,
    disbursed_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_loan_disbursements_loan (loan_id),
    UNIQUE KEY uq_loan_disb_company_tx_ref (company_id, transaction_reference),
    KEY idx_loan_disb_company_id (company_id),
    KEY idx_loan_disb_method (payment_method_id),
    KEY idx_loan_disb_date (disbursement_date),
    CONSTRAINT fk_loan_disb_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_disb_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_disb_method FOREIGN KEY (payment_method_id) REFERENCES master_payment_methods (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_disb_actor FOREIGN KEY (disbursed_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS loan_audit_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    loan_id BIGINT UNSIGNED NOT NULL,
    actor_user_id BIGINT UNSIGNED NULL,
    event_type VARCHAR(60) NOT NULL,
    previous_status VARCHAR(40) NULL,
    next_status VARCHAR(40) NULL,
    summary VARCHAR(255) NOT NULL,
    details_json JSON NULL,
    ip_address VARCHAR(45) NULL,
    user_agent VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_loan_audit_loan_time (loan_id, created_at),
    KEY idx_loan_audit_actor (actor_user_id, created_at),
    CONSTRAINT fk_loan_audit_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE RESTRICT,
    CONSTRAINT fk_loan_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS collections (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    receipt_number VARCHAR(40) NOT NULL,
    company_id BIGINT UNSIGNED NULL,
    loan_id BIGINT UNSIGNED NOT NULL,
    schedule_id BIGINT UNSIGNED NOT NULL,
    customer_id BIGINT UNSIGNED NOT NULL,
    payment_method_id BIGINT UNSIGNED NOT NULL,
    loan_code VARCHAR(30) NOT NULL,
    payment_method_name VARCHAR(100) NOT NULL,
    installment_number INT UNSIGNED NOT NULL,
    payment_date DATE NOT NULL,
    principal_paid DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    interest_paid DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    penalty_paid DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    amount_paid DECIMAL(14, 2) NOT NULL,
    total_paid DECIMAL(14, 2) NOT NULL,
    remaining_installment_balance DECIMAL(14, 2) NOT NULL,
    remaining_loan_balance DECIMAL(14, 2) NOT NULL,
    transaction_reference VARCHAR(120) NULL,
    idempotency_key VARCHAR(100) NULL,
    recorded_by BIGINT UNSIGNED NULL,
    collector_id_snapshot BIGINT UNSIGNED NULL,
    company_name_snapshot VARCHAR(150) NOT NULL DEFAULT 'Loan Pro Management',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_collections_company_receipt (company_id, receipt_number),
    UNIQUE KEY uq_collections_company_idemp (company_id, idempotency_key),
    KEY idx_collections_company_id (company_id),
    KEY idx_collections_customer_time (customer_id, created_at),
    KEY idx_collections_loan_inst (loan_id, installment_number),
    KEY idx_collections_schedule (schedule_id),
    KEY idx_collections_payment_date (payment_date, created_at),
    KEY idx_collections_recorded_by (recorded_by, payment_date),
    CONSTRAINT fk_collections_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_collections_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE RESTRICT,
    CONSTRAINT fk_collections_schedule FOREIGN KEY (schedule_id) REFERENCES loan_repayment_schedules (id) ON DELETE RESTRICT,
    CONSTRAINT fk_collections_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
    CONSTRAINT fk_collections_method FOREIGN KEY (payment_method_id) REFERENCES master_payment_methods (id) ON DELETE RESTRICT,
    CONSTRAINT fk_collections_recorded_by FOREIGN KEY (recorded_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_collections_collector FOREIGN KEY (collector_id_snapshot) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS financial_accounts (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NULL,
    account_name VARCHAR(120) NOT NULL,
    account_code VARCHAR(40) NOT NULL,
    account_type ENUM('Cash', 'Bank') NOT NULL,
    payment_method_id BIGINT UNSIGNED NULL,
    opening_balance DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    current_balance DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    is_active TINYINT(1) NOT NULL DEFAULT 1,
    created_by BIGINT UNSIGNED NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_fin_acc_company_name (company_id, account_name),
    UNIQUE KEY uq_fin_acc_company_code (company_id, account_code),
    KEY idx_fin_acc_company_id (company_id),
    KEY idx_financial_accounts_type_active (account_type, is_active),
    KEY idx_financial_accounts_method (payment_method_id),
    CONSTRAINT fk_fin_acc_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_fin_acc_method FOREIGN KEY (payment_method_id) REFERENCES master_payment_methods (id) ON DELETE SET NULL,
    CONSTRAINT fk_fin_acc_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_fin_acc_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS account_transactions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    transaction_code VARCHAR(40) NOT NULL,
    company_id BIGINT UNSIGNED NULL,
    transaction_date DATE NOT NULL,
    transaction_type ENUM(
      'Income',
      'Expense',
      'Principal Repayment',
      'Loan Disbursement',
      'Deposit',
      'Withdrawal',
      'Transfer'
    ) NOT NULL,
    category VARCHAR(100) NOT NULL,
    description VARCHAR(255) NOT NULL DEFAULT '',
    amount DECIMAL(14, 2) NOT NULL,
    payment_method_id BIGINT UNSIGNED NULL,
    payment_method_name VARCHAR(100) NOT NULL DEFAULT '',
    account_id BIGINT UNSIGNED NOT NULL,
    related_account_id BIGINT UNSIGNED NULL,
    expense_category_id BIGINT UNSIGNED NULL,
    source_type ENUM(
      'manual',
      'loan_disbursement',
      'loan_processing_fee',
      'collection_principal',
      'collection_interest',
      'transfer'
    ) NOT NULL DEFAULT 'manual',
    source_id BIGINT UNSIGNED NULL,
    idempotency_key VARCHAR(100) NULL,
    recorded_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_acc_txn_company_code (company_id, transaction_code),
    UNIQUE KEY uq_acc_txn_company_source (company_id, source_type, source_id),
    UNIQUE KEY uq_acc_txn_company_idemp (company_id, idempotency_key),
    KEY idx_acc_txn_company_date (company_id, transaction_date, id),
    KEY idx_acc_txn_date (transaction_date, id),
    KEY idx_acc_txn_type (transaction_type, transaction_date),
    KEY idx_acc_txn_account (account_id, transaction_date),
    KEY idx_acc_txn_related_acc (related_account_id),
    CONSTRAINT fk_acc_txn_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_acc_txn_method FOREIGN KEY (payment_method_id) REFERENCES master_payment_methods (id) ON DELETE SET NULL,
    CONSTRAINT fk_acc_txn_account FOREIGN KEY (account_id) REFERENCES financial_accounts (id) ON DELETE RESTRICT,
    CONSTRAINT fk_acc_txn_related_acc FOREIGN KEY (related_account_id) REFERENCES financial_accounts (id) ON DELETE RESTRICT,
    CONSTRAINT fk_acc_txn_exp_cat FOREIGN KEY (expense_category_id) REFERENCES master_expense_categories (id) ON DELETE SET NULL,
    CONSTRAINT fk_acc_txn_recorded_by FOREIGN KEY (recorded_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS account_audit_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NULL,
    transaction_id BIGINT UNSIGNED NULL,
    account_id BIGINT UNSIGNED NULL,
    actor_user_id BIGINT UNSIGNED NULL,
    event_type VARCHAR(60) NOT NULL,
    summary VARCHAR(255) NOT NULL,
    details_json JSON NULL,
    ip_address VARCHAR(45) NULL,
    user_agent VARCHAR(255) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_acc_audit_company (company_id, created_at),
    KEY idx_acc_audit_txn (transaction_id, created_at),
    KEY idx_acc_audit_actor (actor_user_id, created_at),
    CONSTRAINT fk_acc_audit_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE SET NULL,
    CONSTRAINT fk_acc_audit_txn FOREIGN KEY (transaction_id) REFERENCES account_transactions (id) ON DELETE SET NULL,
    CONSTRAINT fk_acc_audit_acc FOREIGN KEY (account_id) REFERENCES financial_accounts (id) ON DELETE SET NULL,
    CONSTRAINT fk_acc_audit_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS aadhaar_kyc_verifications (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    customer_id BIGINT UNSIGNED NOT NULL,
    consent_given TINYINT(1) NOT NULL DEFAULT 0,
    consent_text VARCHAR(500) NOT NULL,
    consent_at TIMESTAMP NULL DEFAULT NULL,
    consent_by BIGINT UNSIGNED NULL,
    aadhaar_number_masked VARCHAR(32) NULL,
    aadhaar_reference_id VARCHAR(64) NULL,
    aadhaar_file_name VARCHAR(255) NOT NULL,
    aadhaar_mime_type VARCHAR(100) NOT NULL,
    aadhaar_file_size INT UNSIGNED NOT NULL,
    aadhaar_storage_key VARCHAR(255) NULL,
    photo_file_name VARCHAR(255) NULL,
    photo_mime_type VARCHAR(100) NULL,
    photo_file_size INT UNSIGNED NULL,
    photo_storage_key VARCHAR(255) NULL,
    extracted_photo_storage_key VARCHAR(255) NULL,
    qr_detected TINYINT(1) NOT NULL DEFAULT 0,
    qr_version VARCHAR(20) NULL,
    signature_verified TINYINT(1) NOT NULL DEFAULT 0,
    authenticity_status ENUM('Not Verified', 'Verified', 'Invalid Signature', 'No QR Code', 'Integration Required') NOT NULL DEFAULT 'Not Verified',
    authenticity_message VARCHAR(500) NULL,
    certificate_name VARCHAR(255) NULL,
    certificate_issuer VARCHAR(255) NULL,
    certificate_valid_from DATETIME NULL,
    certificate_valid_to DATETIME NULL,
    certificate_status ENUM('Not Checked', 'Valid', 'Expired', 'Not Yet Valid', 'Untrusted', 'Wrong Purpose', 'Missing') NOT NULL DEFAULT 'Not Checked',
    aadhaar_verified_name VARCHAR(150) NULL,
    customer_registered_name VARCHAR(150) NOT NULL,
    name_normalized_aadhaar VARCHAR(150) NULL,
    name_normalized_customer VARCHAR(150) NULL,
    name_match_status ENUM('Not Evaluated', 'Matched', 'Uncertain', 'Mismatch') NOT NULL DEFAULT 'Not Evaluated',
    name_match_score DECIMAL(5, 4) NULL,
    aadhaar_verified_dob VARCHAR(32) NULL,
    customer_registered_dob DATE NULL,
    dob_match_status ENUM('Not Evaluated', 'Matched', 'Uncertain', 'Mismatch') NOT NULL DEFAULT 'Not Evaluated',
    photo_match_status ENUM('Not Evaluated', 'Matched', 'Uncertain', 'Mismatch', 'Face Not Detected', 'Unclear Photo', 'No Aadhaar Photo') NOT NULL DEFAULT 'Not Evaluated',
    photo_confidence DECIMAL(5, 4) NULL,
    photo_threshold_used DECIMAL(5, 4) NULL,
    pdf_text_extracted TINYINT(1) NOT NULL DEFAULT 0,
    extracted_text_name VARCHAR(150) NULL,
    precheck_status ENUM('Not Evaluated', 'Pre-check Passed', 'Manual Review') NOT NULL DEFAULT 'Not Evaluated',
    precheck_summary VARCHAR(500) NULL,
    uidai_qr_status ENUM('Pending', 'Verified', 'Failed') NOT NULL DEFAULT 'Pending',
    uidai_qr_verified_by BIGINT UNSIGNED NULL,
    uidai_qr_verified_at TIMESTAMP NULL DEFAULT NULL,
    uidai_qr_remarks VARCHAR(500) NULL,
    verification_method VARCHAR(32) NOT NULL DEFAULT 'MANUAL',
    kyc_status ENUM('Pending Upload', 'Pending', 'Processing', 'Pre-check Passed', 'Manual Review', 'Verified', 'Rejected', 'Failed') NOT NULL DEFAULT 'Manual Review',
    decision_reason VARCHAR(500) NULL,
    reviewed_by BIGINT UNSIGNED NULL,
    reviewed_at TIMESTAMP NULL DEFAULT NULL,
    review_remarks VARCHAR(500) NULL,
    documents_deleted_at TIMESTAMP NULL DEFAULT NULL,
    retention_expires_at DATETIME NULL,
    created_by BIGINT UNSIGNED NULL,
    updated_by BIGINT UNSIGNED NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_aadhaar_kyc_cust_status (customer_id, kyc_status),
    KEY idx_aadhaar_kyc_created (created_at),
    CONSTRAINT fk_aadhaar_kyc_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE CASCADE,
    CONSTRAINT fk_aadhaar_kyc_consent_by FOREIGN KEY (consent_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_aadhaar_kyc_uidai_qr_by FOREIGN KEY (uidai_qr_verified_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_aadhaar_kyc_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_aadhaar_kyc_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_aadhaar_kyc_updated_by FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS user_notifications (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NOT NULL,
    recipient_user_id BIGINT UNSIGNED NOT NULL,
    recipient_role VARCHAR(30) NOT NULL,
    notification_type ENUM(
      'DUE_TODAY',
      'OVERDUE',
      'PAYMENT_CONFIRMATION',
      'LOAN_STATUS_UPDATE',
      'SUPPORT_UPDATE'
    ) NOT NULL,
    loan_id BIGINT UNSIGNED NULL DEFAULT NULL,
    repayment_schedule_id BIGINT UNSIGNED NULL DEFAULT NULL,
    payment_id BIGINT UNSIGNED NULL DEFAULT NULL,
    support_request_id BIGINT UNSIGNED NULL DEFAULT NULL,
    customer_id BIGINT UNSIGNED NULL DEFAULT NULL,
    installment_number INT UNSIGNED NULL DEFAULT NULL,
    loan_code VARCHAR(30) NULL DEFAULT NULL,
    customer_name VARCHAR(150) NOT NULL,
    title VARCHAR(180) NOT NULL,
    message VARCHAR(500) NOT NULL,
    outstanding_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    due_date DATE NULL DEFAULT NULL,
    reminder_date DATE NOT NULL,
    event_key VARCHAR(120) NULL DEFAULT NULL,
    is_read TINYINT(1) NOT NULL DEFAULT 0,
    status ENUM('ACTIVE', 'RESOLVED') NOT NULL DEFAULT 'ACTIVE',
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    read_at TIMESTAMP NULL DEFAULT NULL,
    resolved_at TIMESTAMP NULL DEFAULT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_notif_recipient_sched_type_day (recipient_user_id, repayment_schedule_id, notification_type, reminder_date),
    UNIQUE KEY uq_notif_recipient_event_key (recipient_user_id, event_key),
    KEY idx_notif_recipient_unread (recipient_user_id, is_read, status, id),
    KEY idx_notif_company_recipient_date (company_id, recipient_user_id, reminder_date, status, id),
    KEY idx_notif_reminder_date (company_id, reminder_date, status),
    KEY idx_notif_loan_schedule (loan_id, repayment_schedule_id, status),
    KEY idx_unotif_support_req (support_request_id),
    CONSTRAINT fk_notif_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_notif_recipient FOREIGN KEY (recipient_user_id) REFERENCES users (id) ON DELETE CASCADE,
    CONSTRAINT fk_notif_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE RESTRICT,
    CONSTRAINT fk_notif_schedule FOREIGN KEY (repayment_schedule_id) REFERENCES loan_repayment_schedules (id) ON DELETE RESTRICT,
    CONSTRAINT fk_notif_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS company_closure_requests (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NOT NULL,
    requested_by_user_id BIGINT UNSIGNED NULL DEFAULT NULL,
    request_reason TEXT NOT NULL,
    confirmed_company_name VARCHAR(150) NOT NULL,
    status ENUM('Pending', 'Approved', 'Rejected', 'Cancelled') NOT NULL DEFAULT 'Pending',
    pending_company_id BIGINT UNSIGNED NULL DEFAULT NULL,
    reviewed_by_super_admin_id BIGINT UNSIGNED NULL DEFAULT NULL,
    approval_note VARCHAR(500) NULL DEFAULT NULL,
    rejection_reason VARCHAR(500) NULL DEFAULT NULL,
    active_users_snapshot INT UNSIGNED NOT NULL DEFAULT 0,
    customers_count_snapshot INT UNSIGNED NOT NULL DEFAULT 0,
    loans_count_snapshot INT UNSIGNED NOT NULL DEFAULT 0,
    collections_count_snapshot INT UNSIGNED NOT NULL DEFAULT 0,
    outstanding_amount_snapshot DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    requested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_at TIMESTAMP NULL DEFAULT NULL,
    cancelled_at TIMESTAMP NULL DEFAULT NULL,
    notification_acknowledged_at TIMESTAMP NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_company_closure_pending (pending_company_id),
    KEY idx_ccr_company_status (company_id, status, requested_at),
    KEY idx_ccr_status_time (status, requested_at),
    CONSTRAINT fk_ccr_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_ccr_user FOREIGN KEY (requested_by_user_id) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_ccr_reviewer FOREIGN KEY (reviewed_by_super_admin_id) REFERENCES super_admins (id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS company_closure_audit_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NOT NULL,
    action VARCHAR(64) NOT NULL,
    actor_user_id BIGINT UNSIGNED NULL DEFAULT NULL,
    actor_super_admin_id BIGINT UNSIGNED NULL DEFAULT NULL,
    actor_role VARCHAR(40) NOT NULL,
    previous_status VARCHAR(40) NULL DEFAULT NULL,
    next_status VARCHAR(40) NULL DEFAULT NULL,
    summary VARCHAR(255) NOT NULL,
    details_json JSON NULL,
    ip_address VARCHAR(45) NULL DEFAULT NULL,
    user_agent VARCHAR(255) NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_cc_audit_company_time (company_id, created_at, id),
    KEY idx_cc_audit_action_time (action, created_at),
    CONSTRAINT fk_cc_audit_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS collector_field_visits (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NOT NULL,
    collector_id BIGINT UNSIGNED NOT NULL,
    customer_id BIGINT UNSIGNED NOT NULL,
    loan_id BIGINT UNSIGNED NULL DEFAULT NULL,
    schedule_id BIGINT UNSIGNED NULL DEFAULT NULL,
    visit_at DATETIME NOT NULL,
    visit_date DATE NOT NULL,
    outcome ENUM(
      'Payment Collected',
      'Customer Unavailable',
      'Customer Not Responding',
      'Payment Promised',
      'Follow-up Required',
      'Other'
    ) NOT NULL,
    notes TEXT NULL,
    next_follow_up_date DATE NULL DEFAULT NULL,
    follow_up_completed TINYINT(1) NOT NULL DEFAULT 0,
    follow_up_completed_at DATETIME NULL DEFAULT NULL,
    location_consented TINYINT(1) NOT NULL DEFAULT 0,
    latitude DECIMAL(10, 7) NULL DEFAULT NULL,
    longitude DECIMAL(10, 7) NULL DEFAULT NULL,
    location_accuracy_m DECIMAL(10, 2) NULL DEFAULT NULL,
    location_label VARCHAR(200) NULL DEFAULT NULL,
    created_by BIGINT UNSIGNED NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_cfv_company_collector_date (company_id, collector_id, visit_date, visit_at),
    KEY idx_cfv_company_customer_time (company_id, customer_id, visit_at),
    KEY idx_cfv_company_followup (company_id, follow_up_completed, next_follow_up_date),
    CONSTRAINT fk_cfv_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_cfv_collector FOREIGN KEY (collector_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_cfv_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
    CONSTRAINT fk_cfv_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE SET NULL,
    CONSTRAINT fk_cfv_schedule FOREIGN KEY (schedule_id) REFERENCES loan_repayment_schedules (id) ON DELETE SET NULL,
    CONSTRAINT fk_cfv_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS collector_promises_to_pay (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NOT NULL,
    customer_id BIGINT UNSIGNED NOT NULL,
    loan_id BIGINT UNSIGNED NOT NULL,
    schedule_id BIGINT UNSIGNED NULL DEFAULT NULL,
    collector_id BIGINT UNSIGNED NOT NULL,
    visit_id BIGINT UNSIGNED NULL DEFAULT NULL,
    promised_amount DECIMAL(14, 2) NOT NULL,
    promised_date DATE NOT NULL,
    amount_paid DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    status ENUM(
      'Pending',
      'Partially Fulfilled',
      'Fulfilled',
      'Missed',
      'Cancelled'
    ) NOT NULL DEFAULT 'Pending',
    pending_loan_key BIGINT UNSIGNED NULL DEFAULT NULL,
    notes VARCHAR(500) NULL DEFAULT NULL,
    fulfilled_at DATETIME NULL DEFAULT NULL,
    last_collection_id BIGINT UNSIGNED NULL DEFAULT NULL,
    cancelled_by BIGINT UNSIGNED NULL DEFAULT NULL,
    cancelled_at DATETIME NULL DEFAULT NULL,
    cancel_reason VARCHAR(255) NULL DEFAULT NULL,
    created_by BIGINT UNSIGNED NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_ptp_active_loan (company_id, pending_loan_key),
    KEY idx_ptp_company_collector_status (company_id, collector_id, status, promised_date),
    KEY idx_ptp_company_loan_status (company_id, loan_id, status),
    KEY idx_ptp_company_customer (company_id, customer_id, promised_date),
    CONSTRAINT fk_ptp_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_ptp_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
    CONSTRAINT fk_ptp_loan FOREIGN KEY (loan_id) REFERENCES loans (id) ON DELETE RESTRICT,
    CONSTRAINT fk_ptp_schedule FOREIGN KEY (schedule_id) REFERENCES loan_repayment_schedules (id) ON DELETE SET NULL,
    CONSTRAINT fk_ptp_collector FOREIGN KEY (collector_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_ptp_visit FOREIGN KEY (visit_id) REFERENCES collector_field_visits (id) ON DELETE SET NULL,
    CONSTRAINT fk_ptp_last_col FOREIGN KEY (last_collection_id) REFERENCES collections (id) ON DELETE SET NULL,
    CONSTRAINT fk_ptp_cancelled_by FOREIGN KEY (cancelled_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_ptp_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS collector_daily_targets (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NOT NULL,
    collector_id BIGINT UNSIGNED NOT NULL,
    effective_date DATE NOT NULL,
    target_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    target_collections_count INT UNSIGNED NULL DEFAULT NULL,
    notes VARCHAR(255) NULL DEFAULT NULL,
    configured_by BIGINT UNSIGNED NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_collector_target_date (company_id, collector_id, effective_date),
    KEY idx_cdt_company_date (company_id, effective_date),
    CONSTRAINT fk_cdt_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_cdt_collector FOREIGN KEY (collector_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_cdt_configured_by FOREIGN KEY (configured_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS collector_daily_settlements (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NOT NULL,
    collector_id BIGINT UNSIGNED NOT NULL,
    business_date DATE NOT NULL,
    expected_total_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    expected_cash_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    expected_non_cash_amount DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    expected_collections_count INT UNSIGNED NOT NULL DEFAULT 0,
    method_breakdown_json JSON NOT NULL,
    actual_cash_handed_over DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    actual_non_cash_reconciled DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    actual_total_submitted DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    cash_discrepancy DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    non_cash_discrepancy DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    total_discrepancy DECIMAL(14, 2) NOT NULL DEFAULT 0.00,
    discrepancy_reason VARCHAR(500) NULL DEFAULT NULL,
    collector_notes VARCHAR(500) NULL DEFAULT NULL,
    status ENUM(
      'Draft',
      'Submitted',
      'Under Review',
      'Approved',
      'Rejected',
      'Reconciliation Required'
    ) NOT NULL DEFAULT 'Draft',
    submitted_at DATETIME NULL DEFAULT NULL,
    reviewed_by BIGINT UNSIGNED NULL DEFAULT NULL,
    reviewed_at DATETIME NULL DEFAULT NULL,
    review_notes VARCHAR(500) NULL DEFAULT NULL,
    adjustment_count INT UNSIGNED NOT NULL DEFAULT 0,
    last_adjusted_by BIGINT UNSIGNED NULL DEFAULT NULL,
    last_adjusted_at DATETIME NULL DEFAULT NULL,
    adjustment_reason VARCHAR(500) NULL DEFAULT NULL,
    created_by BIGINT UNSIGNED NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_cds_company_collector_date (company_id, collector_id, business_date),
    KEY idx_cds_company_date_status (company_id, business_date, status),
    KEY idx_cds_company_collector_status (company_id, collector_id, status),
    CONSTRAINT fk_cds_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_cds_collector FOREIGN KEY (collector_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_cds_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_cds_adjusted_by FOREIGN KEY (last_adjusted_by) REFERENCES users (id) ON DELETE SET NULL,
    CONSTRAINT fk_cds_created_by FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS collector_settlement_audit_logs (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    settlement_id BIGINT UNSIGNED NOT NULL,
    company_id BIGINT UNSIGNED NOT NULL,
    action VARCHAR(64) NOT NULL,
    actor_user_id BIGINT UNSIGNED NULL DEFAULT NULL,
    actor_role VARCHAR(40) NOT NULL,
    previous_status VARCHAR(40) NULL DEFAULT NULL,
    next_status VARCHAR(40) NULL DEFAULT NULL,
    summary VARCHAR(255) NOT NULL,
    details_json JSON NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_csa_settlement_time (settlement_id, created_at, id),
    KEY idx_csa_company_time (company_id, created_at, id),
    CONSTRAINT fk_csa_settlement FOREIGN KEY (settlement_id) REFERENCES collector_daily_settlements (id) ON DELETE CASCADE,
    CONSTRAINT fk_csa_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_csa_actor FOREIGN KEY (actor_user_id) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,

  `CREATE TABLE IF NOT EXISTS customer_support_requests (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    company_id BIGINT UNSIGNED NOT NULL,
    customer_id BIGINT UNSIGNED NOT NULL,
    user_id BIGINT UNSIGNED NOT NULL,
    ticket_code VARCHAR(40) NOT NULL,
    category ENUM(
      'Payment Issue',
      'Loan Information',
      'EMI / Repayment Issue',
      'Receipt Request',
      'Profile / KYC Issue',
      'Other'
    ) NOT NULL DEFAULT 'Other',
    subject VARCHAR(180) NOT NULL,
    description TEXT NOT NULL,
    status ENUM('Open', 'In Progress', 'Resolved', 'Closed') NOT NULL DEFAULT 'Open',
    staff_response TEXT NULL DEFAULT NULL,
    responded_by BIGINT UNSIGNED NULL DEFAULT NULL,
    responded_at DATETIME NULL DEFAULT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uq_csr_company_ticket_code (company_id, ticket_code),
    KEY idx_csr_company_customer_status (company_id, customer_id, status, created_at),
    KEY idx_csr_company_status_created (company_id, status, created_at),
    CONSTRAINT fk_csr_company FOREIGN KEY (company_id) REFERENCES companies (id) ON DELETE RESTRICT,
    CONSTRAINT fk_csr_customer FOREIGN KEY (customer_id) REFERENCES customers (id) ON DELETE RESTRICT,
    CONSTRAINT fk_csr_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE RESTRICT,
    CONSTRAINT fk_csr_responded_by FOREIGN KEY (responded_by) REFERENCES users (id) ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

const DEFAULT_COMPANY_SETTINGS_ENTRIES = [
  ['loan_guarantor_mode', 'optional'],
  ['loan_processing_fee_type', 'percentage'],
  ['loan_processing_fee_value', '0.00'],
  ['loan_late_fee_type', 'none'],
  ['loan_late_fee_value', '0.00'],
  ['business_currency', 'INR'],
  ['business_date_format', 'DD MMM YYYY'],
  ['business_financial_year', 'April - March'],
  ['kyc_photo_match_threshold', '0.55'],
  ['kyc_photo_uncertain_low', '0.42'],
  ['kyc_document_retention_days', '90'],
];

const MASTER_INTEREST_TYPE_DEFAULTS = [
  ['Flat', 'FLAT', 'Interest calculated on the original principal amount for the full tenure.'],
  ['Reducing Balance', 'REDUCING_BALANCE', 'Interest calculated on the remaining unpaid principal balance.'],
];

const MASTER_REPAYMENT_FREQUENCY_DEFAULTS = [
  ['Daily', 'DAILY', 1, 'Daily installment collection schedule.'],
  ['Weekly', 'WEEKLY', 7, 'Weekly installment collection schedule.'],
  ['Monthly', 'MONTHLY', 30, 'Monthly installment collection schedule.'],
];

const MASTER_PAYMENT_METHOD_DEFAULTS = [
  ['Cash', 'CASH', 'Physical cash disbursement or collection.'],
  ['Bank', 'BANK', 'Bank transfer, NEFT, RTGS, IMPS, or cheque settlement.'],
  ['UPI', 'UPI', 'Unified Payments Interface digital transfer.'],
];

const MASTER_SEED_STATEMENTS = [
  `INSERT IGNORE INTO system_settings (setting_key, setting_value) VALUES
    ('loan_guarantor_mode', 'optional'),
    ('loan_processing_fee_type', 'percentage'),
    ('loan_processing_fee_value', '0.00'),
    ('loan_late_fee_type', 'none'),
    ('loan_late_fee_value', '0.00'),
    ('business_currency', 'INR'),
    ('business_date_format', 'DD MMM YYYY'),
    ('business_financial_year', 'April - March'),
    ('kyc_photo_match_threshold', '0.55'),
    ('kyc_photo_uncertain_low', '0.42'),
    ('kyc_document_retention_days', '90')`,
];

async function seedCompanyMasterDefaults(companyId = null, targetPool = pool) {
  for (const [name, code, description] of MASTER_INTEREST_TYPE_DEFAULTS) {
    if (companyId) {
      await targetPool.query(
        `INSERT IGNORE INTO master_interest_types (company_id, name, code, description, is_active)
         VALUES (?, ?, ?, ?, 1)`,
        [companyId, name, code, description]
      );
    } else {
      const [[existing]] = await targetPool.query(
        `SELECT id FROM master_interest_types WHERE company_id IS NULL AND code = ? LIMIT 1`,
        [code]
      );
      if (!existing) {
        await targetPool.query(
          `INSERT INTO master_interest_types (company_id, name, code, description, is_active)
           VALUES (NULL, ?, ?, ?, 1)`,
          [name, code, description]
        );
      }
    }
  }

  for (const [name, code, intervalDays, description] of MASTER_REPAYMENT_FREQUENCY_DEFAULTS) {
    if (companyId) {
      await targetPool.query(
        `INSERT IGNORE INTO master_repayment_frequencies (company_id, name, code, interval_days, description, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`,
        [companyId, name, code, intervalDays, description]
      );
    } else {
      const [[existing]] = await targetPool.query(
        `SELECT id FROM master_repayment_frequencies WHERE company_id IS NULL AND code = ? LIMIT 1`,
        [code]
      );
      if (!existing) {
        await targetPool.query(
          `INSERT INTO master_repayment_frequencies (company_id, name, code, interval_days, description, is_active)
           VALUES (NULL, ?, ?, ?, ?, 1)`,
          [name, code, intervalDays, description]
        );
      }
    }
  }

  for (const [name, code, description] of MASTER_PAYMENT_METHOD_DEFAULTS) {
    if (companyId) {
      await targetPool.query(
        `INSERT IGNORE INTO master_payment_methods (company_id, name, code, description, is_active)
         VALUES (?, ?, ?, ?, 1)`,
        [companyId, name, code, description]
      );
    } else {
      const [[existing]] = await targetPool.query(
        `SELECT id FROM master_payment_methods WHERE company_id IS NULL AND code = ? LIMIT 1`,
        [code]
      );
      if (!existing) {
        await targetPool.query(
          `INSERT INTO master_payment_methods (company_id, name, code, description, is_active)
           VALUES (NULL, ?, ?, ?, 1)`,
          [name, code, description]
        );
      }
    }
  }
}

async function seedEssentialMasterData(targetPool = pool, { onlyIfUnownedEmpty = false } = {}) {
  for (const sql of MASTER_SEED_STATEMENTS) {
    await targetPool.query(sql);
  }
  if (onlyIfUnownedEmpty) {
    const [[row]] = await targetPool.query(
      'SELECT COUNT(*) AS cnt FROM master_interest_types'
    );
    if (Number(row?.cnt || 0) > 0) {
      return;
    }
  }
  await seedCompanyMasterDefaults(null, targetPool);
}

async function seedCompanyDefaults(companyId, conn = pool, { claimUnownedMasterRows = false } = {}) {
  if (!companyId) return;

  if (claimUnownedMasterRows) {
    const masterTables = [
      'master_interest_types',
      'master_repayment_frequencies',
      'master_loan_types',
      'master_payment_methods',
      'master_document_types',
      'master_expense_categories',
    ];
    for (const table of masterTables) {
      await conn.query(
        `UPDATE IGNORE \`${table}\` SET company_id = ? WHERE company_id IS NULL`,
        [companyId]
      );
    }
  }

  await seedCompanyMasterDefaults(companyId, conn);

  for (const [key, val] of DEFAULT_COMPANY_SETTINGS_ENTRIES) {
    await conn.query(
      `INSERT IGNORE INTO company_settings (company_id, setting_key, setting_value)
       VALUES (?, ?, ?)`,
      [companyId, key, val]
    );
  }

  // Ensure permissions & roles exist, then copy role grants for this company
  await conn.query(
    `INSERT IGNORE INTO company_role_permissions (
      company_id, role_name, permission_id, is_granted, is_default
    )
    SELECT ?, rp.role_name, rp.permission_id, rp.is_granted, rp.is_default
    FROM role_permissions rp
    INNER JOIN roles r ON r.role_name = rp.role_name
    WHERE r.is_system = 1`,
    [companyId]
  );

  // Seed company's default Cash, Bank, and UPI financial accounts
  const [pmRows] = await conn.query(
    `SELECT id, code FROM master_payment_methods WHERE company_id = ? AND is_active = 1`,
    [companyId]
  );
  const byCode = new Map(
    pmRows.map((row) => [String(row.code || '').toUpperCase(), row])
  );
  const defaultAccounts = [
    ['Cash', 'CASH', 'Cash', byCode.get('CASH')?.id || null],
    ['Bank Account', 'BANK', 'Bank', byCode.get('BANK')?.id || null],
    ['UPI Account', 'UPI', 'Bank', byCode.get('UPI')?.id || null],
  ];
  for (const [accName, accCode, accType, pmId] of defaultAccounts) {
    await conn.query(
      `INSERT IGNORE INTO financial_accounts (
        company_id, account_name, account_code, account_type, payment_method_id,
        opening_balance, current_balance, is_active
      ) VALUES (?, ?, ?, ?, ?, 0.00, 0.00, 1)`,
      [companyId, accName, accCode, accType, pmId]
    );
  }
}

async function getColumnType(targetPool, dbName, tableName, columnName) {
  const [[row]] = await targetPool.query(
    `SELECT DATA_TYPE AS dataType, CHARACTER_MAXIMUM_LENGTH AS maxLength, IS_NULLABLE AS isNullable
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?
     LIMIT 1`,
    [dbName, tableName, columnName]
  );
  return row || null;
}

async function hasForeignKey(targetPool, dbName, tableName, constraintName) {
  const [[row]] = await targetPool.query(
    `SELECT CONSTRAINT_NAME AS name
     FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND CONSTRAINT_NAME = ? AND CONSTRAINT_TYPE = 'FOREIGN KEY'
     LIMIT 1`,
    [dbName, tableName, constraintName]
  );
  return Boolean(row);
}

async function hasIndex(targetPool, dbName, tableName, indexName) {
  const [[row]] = await targetPool.query(
    `SELECT INDEX_NAME AS name
     FROM INFORMATION_SCHEMA.STATISTICS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?
     LIMIT 1`,
    [dbName, tableName, indexName]
  );
  return Boolean(row);
}

/**
 * Safely migrate pre-existing ENUM role columns (`users.role`, `roles.role_name`,
 * `role_permissions.role_name`) to VARCHAR(80) with role_code and is_system
 * support without altering or losing existing users or role permissions.
 */
async function migrateCustomRoleSchema(targetPool, dbName) {
  const rolesNameCol = await getColumnType(targetPool, dbName, 'roles', 'role_name');
  const roleCodeCol = await getColumnType(targetPool, dbName, 'roles', 'role_code');
  const isSystemCol = await getColumnType(targetPool, dbName, 'roles', 'is_system');
  const rpRoleCol = await getColumnType(
    targetPool,
    dbName,
    'role_permissions',
    'role_name'
  );
  const usersRoleCol = await getColumnType(targetPool, dbName, 'users', 'role');
  const auditRoleCol = await getColumnType(
    targetPool,
    dbName,
    'security_audit_logs',
    'target_role'
  );

  const needsTypeAlter =
    rolesNameCol?.dataType === 'enum' ||
    rpRoleCol?.dataType === 'enum' ||
    usersRoleCol?.dataType === 'enum';

  if (needsTypeAlter) {
    if (await hasForeignKey(targetPool, dbName, 'role_permissions', 'fk_role_permissions_role')) {
      await targetPool.query(
        'ALTER TABLE role_permissions DROP FOREIGN KEY fk_role_permissions_role'
      );
    }
    if (await hasForeignKey(targetPool, dbName, 'users', 'fk_users_role')) {
      await targetPool.query('ALTER TABLE users DROP FOREIGN KEY fk_users_role');
    }
  }

  if (rolesNameCol?.dataType === 'enum') {
    await targetPool.query(
      'ALTER TABLE roles MODIFY COLUMN role_name VARCHAR(80) NOT NULL'
    );
  }

  if (!roleCodeCol) {
    await targetPool.query(
      'ALTER TABLE roles ADD COLUMN role_code VARCHAR(80) NULL AFTER role_name'
    );
  }

  if (!isSystemCol) {
    await targetPool.query(
      'ALTER TABLE roles ADD COLUMN is_system TINYINT(1) NOT NULL DEFAULT 0 AFTER description'
    );
  }

  // Backfill code and is_system for existing system roles without overwriting permissions
  for (const sysRole of SYSTEM_ROLES) {
    await targetPool.query(
      `UPDATE roles
       SET role_code = CASE WHEN role_code IS NULL OR role_code = '' THEN ? ELSE role_code END,
           is_system = 1
       WHERE role_name = ?`,
      [sysRole.roleCode, sysRole.roleName]
    );
  }

  await targetPool.query(
    `UPDATE roles
     SET role_code = UPPER(REPLACE(TRIM(role_name), ' ', '_'))
     WHERE role_code IS NULL OR role_code = ''`
  );

  await targetPool.query(
    'ALTER TABLE roles MODIFY COLUMN role_code VARCHAR(80) NOT NULL'
  );

  if (!(await hasIndex(targetPool, dbName, 'roles', 'uq_roles_code'))) {
    await targetPool.query(
      'ALTER TABLE roles ADD UNIQUE KEY uq_roles_code (role_code)'
    );
  }

  if (rpRoleCol?.dataType === 'enum') {
    await targetPool.query(
      'ALTER TABLE role_permissions MODIFY COLUMN role_name VARCHAR(80) NOT NULL'
    );
  }

  if (usersRoleCol?.dataType === 'enum') {
    await targetPool.query(
      `ALTER TABLE users MODIFY COLUMN role VARCHAR(80) NOT NULL DEFAULT 'Customer'`
    );
  }

  if (auditRoleCol && Number(auditRoleCol.maxLength || 0) < 80) {
    await targetPool.query(
      'ALTER TABLE security_audit_logs MODIFY COLUMN target_role VARCHAR(80) NULL'
    );
  }
}

async function ensureRoleForeignKeys(targetPool, dbName) {
  if (!(await hasForeignKey(targetPool, dbName, 'role_permissions', 'fk_role_permissions_role'))) {
    await targetPool.query(
      `ALTER TABLE role_permissions
       ADD CONSTRAINT fk_role_permissions_role
       FOREIGN KEY (role_name) REFERENCES roles (role_name)
       ON DELETE CASCADE ON UPDATE CASCADE`
    );
  }

  if (!(await hasForeignKey(targetPool, dbName, 'users', 'fk_users_role'))) {
    await targetPool.query(
      `ALTER TABLE users
       ADD CONSTRAINT fk_users_role
       FOREIGN KEY (role) REFERENCES roles (role_name)
       ON UPDATE CASCADE ON DELETE RESTRICT`
    );
  }
}

async function seedRolesAndPermissions(targetPool = pool) {
  for (const role of SYSTEM_ROLES) {
    await targetPool.query(
      `INSERT IGNORE INTO roles (role_name, role_code, description, is_system, is_configurable, is_active)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        role.roleName,
        role.roleCode,
        role.description,
        role.isSystem ? 1 : 0,
        role.isConfigurable ? 1 : 0,
        role.isActive ? 1 : 0,
      ]
    );
  }

  for (const perm of PERMISSION_DEFINITIONS) {
    await targetPool.query(
      `INSERT IGNORE INTO permissions (
        permission_key, module_key, module_label, action_key, action_label, display_order
      ) VALUES (?, ?, ?, ?, ?, ?)`,
      [
        perm.permissionKey,
        perm.moduleKey,
        perm.moduleLabel,
        perm.actionKey,
        perm.actionLabel,
        perm.displayOrder,
      ]
    );
  }

  const [permRows] = await targetPool.query(
    'SELECT id, permission_key FROM permissions'
  );

  for (const role of SYSTEM_ROLES) {
    const defaultSet = DEFAULT_ROLE_GRANTS[role.roleName] || new Set();
    for (const perm of permRows) {
      const granted = defaultSet.has(perm.permission_key) ? 1 : 0;
      await targetPool.query(
        `INSERT IGNORE INTO role_permissions (role_name, permission_id, is_granted, is_default)
         VALUES (?, ?, ?, ?)`,
        [role.roleName, perm.id, granted, granted]
      );
    }
  }
}

async function migrateCustomerKycSchema(targetPool, dbName) {
  const migrations = [
    [
      'document_number_encrypted',
      'ALTER TABLE customer_kyc_documents ADD COLUMN document_number_encrypted TEXT NULL AFTER document_number',
    ],
    [
      'document_number_masked',
      'ALTER TABLE customer_kyc_documents ADD COLUMN document_number_masked VARCHAR(80) NULL AFTER document_number_encrypted',
    ],
    [
      'back_file_name',
      'ALTER TABLE customer_kyc_documents ADD COLUMN back_file_name VARCHAR(255) NULL AFTER storage_key',
    ],
    [
      'back_mime_type',
      'ALTER TABLE customer_kyc_documents ADD COLUMN back_mime_type VARCHAR(100) NULL AFTER back_file_name',
    ],
    [
      'back_file_size',
      'ALTER TABLE customer_kyc_documents ADD COLUMN back_file_size INT UNSIGNED NULL AFTER back_mime_type',
    ],
    [
      'back_storage_key',
      'ALTER TABLE customer_kyc_documents ADD COLUMN back_storage_key VARCHAR(255) NULL AFTER back_file_size',
    ],
  ];

  for (const [colName, alterSql] of migrations) {
    const col = await getColumnType(
      targetPool,
      dbName,
      'customer_kyc_documents',
      colName
    );
    if (!col) {
      await targetPool.query(alterSql);
    }
  }

  // Encrypt any legacy plaintext document_number rows at rest without losing values
  const [plaintextRows] = await targetPool.query(
    `SELECT id, document_number
     FROM customer_kyc_documents
     WHERE document_number IS NOT NULL AND document_number <> ''
       AND (document_number_encrypted IS NULL OR document_number_encrypted = '')`
  );

  for (const row of plaintextRows) {
    const encrypted = encryptDocumentNumber(row.document_number);
    const masked = maskDocumentNumber(row.document_number);
    await targetPool.query(
      `UPDATE customer_kyc_documents
       SET document_number_encrypted = ?, document_number_masked = ?, document_number = NULL
       WHERE id = ?`,
      [encrypted, masked, row.id]
    );
  }

  // Expand customers.kyc_status ENUM safely without altering existing rows
  const [[kycColMeta]] = await targetPool.query(
    `SELECT COLUMN_TYPE AS colType
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'customers' AND COLUMN_NAME = 'kyc_status'
     LIMIT 1`,
    [dbName]
  );
  if (kycColMeta && !String(kycColMeta.colType || '').includes('Pre-check Passed')) {
    await targetPool.query(
      `ALTER TABLE customers
       MODIFY COLUMN kyc_status ENUM('Not Submitted', 'Pending Upload', 'Pending Verification', 'Pending', 'Processing', 'Pre-check Passed', 'Manual Review', 'Verified', 'Rejected', 'Failed') NOT NULL DEFAULT 'Not Submitted'`
    );
  }

  const [[aadhaarKycStatusMeta]] = await targetPool.query(
    `SELECT COLUMN_TYPE AS colType
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'aadhaar_kyc_verifications' AND COLUMN_NAME = 'kyc_status'
     LIMIT 1`,
    [dbName]
  );
  if (aadhaarKycStatusMeta && !String(aadhaarKycStatusMeta.colType || '').includes('Pre-check Passed')) {
    await targetPool.query(
      `ALTER TABLE aadhaar_kyc_verifications
       MODIFY COLUMN kyc_status ENUM('Pending Upload', 'Pending', 'Processing', 'Pre-check Passed', 'Manual Review', 'Verified', 'Rejected', 'Failed') NOT NULL DEFAULT 'Pending Upload'`
    );
  }

  const photoFileCol = await getColumnType(targetPool, dbName, 'aadhaar_kyc_verifications', 'photo_file_name');
  if (photoFileCol && photoFileCol.isNullable === 'NO') {
    await targetPool.query(
      `ALTER TABLE aadhaar_kyc_verifications
       MODIFY COLUMN photo_file_name VARCHAR(255) NULL,
       MODIFY COLUMN photo_mime_type VARCHAR(100) NULL,
       MODIFY COLUMN photo_file_size INT UNSIGNED NULL`
    );
  }

  const aadhaarExtraCols = [
    ['certificate_name', 'VARCHAR(255) NULL AFTER authenticity_message'],
    ['certificate_issuer', 'VARCHAR(255) NULL AFTER certificate_name'],
    ['certificate_valid_from', 'DATETIME NULL AFTER certificate_issuer'],
    ['certificate_valid_to', 'DATETIME NULL AFTER certificate_valid_from'],
    [
      'certificate_status',
      "ENUM('Not Checked', 'Valid', 'Expired', 'Not Yet Valid', 'Untrusted', 'Wrong Purpose', 'Missing') NOT NULL DEFAULT 'Not Checked' AFTER certificate_valid_to",
    ],
    ['aadhaar_verified_dob', 'VARCHAR(32) NULL AFTER name_match_score'],
    ['customer_registered_dob', 'DATE NULL AFTER aadhaar_verified_dob'],
    [
      'dob_match_status',
      "ENUM('Not Evaluated', 'Matched', 'Uncertain', 'Mismatch') NOT NULL DEFAULT 'Not Evaluated' AFTER customer_registered_dob",
    ],
    ['pdf_text_extracted', 'TINYINT(1) NOT NULL DEFAULT 0 AFTER photo_threshold_used'],
    ['extracted_text_name', 'VARCHAR(150) NULL AFTER pdf_text_extracted'],
    [
      'precheck_status',
      "ENUM('Not Evaluated', 'Pre-check Passed', 'Manual Review') NOT NULL DEFAULT 'Not Evaluated' AFTER extracted_text_name",
    ],
    ['precheck_summary', 'VARCHAR(500) NULL AFTER precheck_status'],
    [
      'uidai_qr_status',
      "ENUM('Pending', 'Verified', 'Failed') NOT NULL DEFAULT 'Pending' AFTER precheck_summary",
    ],
    ['uidai_qr_verified_by', 'BIGINT UNSIGNED NULL AFTER uidai_qr_status'],
    ['uidai_qr_verified_at', 'TIMESTAMP NULL DEFAULT NULL AFTER uidai_qr_verified_by'],
    ['uidai_qr_remarks', 'VARCHAR(500) NULL AFTER uidai_qr_verified_at'],
    ['verification_method', "VARCHAR(32) NOT NULL DEFAULT 'MANUAL' AFTER uidai_qr_remarks"],
  ];

  const histDocIdCol = await getColumnType(
    targetPool,
    dbName,
    'customer_kyc_history',
    'kyc_document_id'
  );
  if (histDocIdCol && histDocIdCol.isNullable === 'NO') {
    await targetPool.query(
      `ALTER TABLE customer_kyc_history MODIFY COLUMN kyc_document_id BIGINT UNSIGNED NULL`
    );
  }

  for (const [colName, colDef] of aadhaarExtraCols) {
    const existingCol = await getColumnType(
      targetPool,
      dbName,
      'aadhaar_kyc_verifications',
      colName
    );
    if (!existingCol) {
      await targetPool.query(
        `ALTER TABLE aadhaar_kyc_verifications ADD COLUMN ${colName} ${colDef}`
      );
    }
  }
}

async function backfillExistingCustomers(targetPool = pool) {
  const [orphans] = await targetPool.query(
    `SELECT u.id, u.company_id
     FROM users u
     LEFT JOIN customers c ON c.user_id = u.id
     WHERE u.role = 'Customer' AND c.id IS NULL
     ORDER BY u.id ASC`
  );

  for (const userRow of orphans) {
    const [result] = await targetPool.query(
      `INSERT IGNORE INTO customers (user_id, company_id, customer_code, kyc_status)
       VALUES (?, ?, ?, 'Not Submitted')`,
      [userRow.id, userRow.company_id || null, `TMP_${userRow.id}`]
    );
    if (result.insertId) {
      await targetPool.query(
        `UPDATE customers
         SET customer_code = CONCAT('CUST-', LPAD(id, 5, '0'))
         WHERE id = ?`,
        [result.insertId]
      );
    }
  }
}

async function migrateStaffUsersSchema(targetPool, dbName) {
  const staffCodeCol = await getColumnType(targetPool, dbName, 'users', 'staff_code');
  if (!staffCodeCol) {
    await targetPool.query(
      'ALTER TABLE users ADD COLUMN staff_code VARCHAR(32) NULL AFTER company_id'
    );
  }
  if (!(await hasIndex(targetPool, dbName, 'users', 'uq_users_staff_code'))) {
    await targetPool.query(
      'ALTER TABLE users ADD UNIQUE KEY uq_users_staff_code (staff_code)'
    );
  }

  const emailCol = await getColumnType(targetPool, dbName, 'users', 'email');
  if (!emailCol) {
    await targetPool.query(
      'ALTER TABLE users ADD COLUMN email VARCHAR(150) NULL AFTER mobile_number'
    );
  }
  if (!(await hasIndex(targetPool, dbName, 'users', 'uq_users_email'))) {
    await targetPool.query(
      'ALTER TABLE users ADD UNIQUE KEY uq_users_email (email)'
    );
  }

  const forcePwdCol = await getColumnType(targetPool, dbName, 'users', 'force_password_change');
  if (!forcePwdCol) {
    await targetPool.query('ALTER TABLE users ADD COLUMN force_password_change TINYINT(1) NOT NULL DEFAULT 0 AFTER status');
  }

  const lastResetCol = await getColumnType(targetPool, dbName, 'users', 'last_password_reset_at');
  if (!lastResetCol) {
    await targetPool.query('ALTER TABLE users ADD COLUMN last_password_reset_at TIMESTAMP NULL DEFAULT NULL AFTER force_password_change');
  }

  const tokenVerCol = await getColumnType(targetPool, dbName, 'users', 'token_version');
  if (!tokenVerCol) {
    await targetPool.query('ALTER TABLE users ADD COLUMN token_version INT UNSIGNED NOT NULL DEFAULT 0 AFTER last_password_reset_at');
  }

  const resetByCol = await getColumnType(targetPool, dbName, 'users', 'last_password_reset_by');
  if (!resetByCol) {
    await targetPool.query('ALTER TABLE users ADD COLUMN last_password_reset_by BIGINT UNSIGNED NULL DEFAULT NULL AFTER last_password_reset_at');
  }
  await targetPool.query(
    `UPDATE users
     SET staff_code = CONCAT('STF-', LPAD(id, 5, '0'))
     WHERE role <> 'Customer' AND (staff_code IS NULL OR staff_code = '')`
  );
}

async function migrateCustomerAssignmentSchema(targetPool, dbName) {
  const assignedAtCol = await getColumnType(
    targetPool,
    dbName,
    'customers',
    'assigned_at'
  );
  if (!assignedAtCol) {
    await targetPool.query(
      'ALTER TABLE customers ADD COLUMN assigned_at TIMESTAMP NULL DEFAULT NULL AFTER assigned_collector_id'
    );
  }

  const assignmentCol = await getColumnType(
    targetPool,
    dbName,
    'customer_collector_assignments',
    'collector_id'
  );
  if (assignmentCol && assignmentCol.isNullable === 'NO') {
    await targetPool.query(
      'ALTER TABLE customer_collector_assignments MODIFY COLUMN collector_id BIGINT UNSIGNED NULL'
    );
  }

  await targetPool.query(
    `UPDATE customers c
     SET c.assigned_at = COALESCE(
       (SELECT MAX(a.assigned_at) FROM customer_collector_assignments a WHERE a.customer_id = c.id),
       c.updated_at,
       c.created_at
     )
     WHERE c.assigned_collector_id IS NOT NULL AND c.assigned_at IS NULL`
  );
}

async function migrateCompanyProfileSchema(targetPool, dbName) {
  const emailCol = await getColumnType(targetPool, dbName, 'companies', 'email');
  if (!emailCol) {
    await targetPool.query(
      'ALTER TABLE companies ADD COLUMN email VARCHAR(150) NULL AFTER mobile_number'
    );
  }
}

async function migrateSuperAdminSchema(targetPool, dbName) {
  const columnsToEnsure = [
    {
      name: 'primary_admin_user_id',
      sql: 'ALTER TABLE companies ADD COLUMN primary_admin_user_id BIGINT UNSIGNED NULL AFTER logo_mime_type',
    },
    {
      name: 'status',
      sql: "ALTER TABLE companies ADD COLUMN status ENUM('Active', 'Suspended', 'Archived') NOT NULL DEFAULT 'Active' AFTER primary_admin_user_id",
    },
    {
      name: 'suspended_at',
      sql: 'ALTER TABLE companies ADD COLUMN suspended_at TIMESTAMP NULL DEFAULT NULL AFTER status',
    },
    {
      name: 'archived_at',
      sql: 'ALTER TABLE companies ADD COLUMN archived_at TIMESTAMP NULL DEFAULT NULL AFTER suspended_at',
    },
    {
      name: 'archive_recovery_until',
      sql: 'ALTER TABLE companies ADD COLUMN archive_recovery_until TIMESTAMP NULL DEFAULT NULL AFTER archived_at',
    },
    {
      name: 'status_reason',
      sql: 'ALTER TABLE companies ADD COLUMN status_reason VARCHAR(255) NULL DEFAULT NULL AFTER archive_recovery_until',
    },
  ];

  for (const colCfg of columnsToEnsure) {
    const existingCol = await getColumnType(targetPool, dbName, 'companies', colCfg.name);
    if (!existingCol) {
      await targetPool.query(colCfg.sql);
    }
  }

  if (!(await hasIndex(targetPool, dbName, 'companies', 'idx_companies_primary_admin'))) {
    await targetPool.query(
      'ALTER TABLE companies ADD KEY idx_companies_primary_admin (primary_admin_user_id)'
    );
  }
  if (!(await hasIndex(targetPool, dbName, 'companies', 'idx_companies_status_created'))) {
    await targetPool.query(
      'ALTER TABLE companies ADD KEY idx_companies_status_created (status, created_at)'
    );
  }
  if (!(await hasForeignKey(targetPool, dbName, 'companies', 'fk_companies_primary_admin'))) {
    await targetPool.query(
      `ALTER TABLE companies
       ADD CONSTRAINT fk_companies_primary_admin
       FOREIGN KEY (primary_admin_user_id) REFERENCES users (id)
       ON DELETE SET NULL`
    );
  }

  // Backfill primary_admin_user_id once for pre-existing companies created prior to this column
  await targetPool.query(
    `UPDATE companies c
     SET c.primary_admin_user_id = (
       SELECT u.id
       FROM users u
       WHERE u.company_id = c.id AND u.role = 'Admin'
       ORDER BY u.id ASC
       LIMIT 1
     )
     WHERE c.primary_admin_user_id IS NULL`
  );

  // Additive migration: mobile_number on super_admins (nullable, unique when set)
  const saMobileCol = await getColumnType(
    targetPool,
    dbName,
    'super_admins',
    'mobile_number'
  );
  if (!saMobileCol) {
    await targetPool.query(
      'ALTER TABLE super_admins ADD COLUMN mobile_number VARCHAR(20) NULL DEFAULT NULL AFTER email'
    );
  }
  await targetPool.query(
    "UPDATE super_admins SET mobile_number = NULL WHERE TRIM(COALESCE(mobile_number, '')) = ''"
  );
  if (
    !(await hasIndex(
      targetPool,
      dbName,
      'super_admins',
      'uq_super_admins_mobile_number'
    ))
  ) {
    await targetPool.query(
      'ALTER TABLE super_admins ADD UNIQUE KEY uq_super_admins_mobile_number (mobile_number)'
    );
  }
}

async function migrateCompanyClosureSchema(targetPool, dbName) {
  const [[statusCol]] = await targetPool.query(
    `SELECT COLUMN_TYPE AS columnType
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'companies' AND COLUMN_NAME = 'status'
     LIMIT 1`,
    [dbName]
  );
  if (
    statusCol?.columnType &&
    (!statusCol.columnType.includes("'Closed'") ||
      !statusCol.columnType.includes("'Permanently Deleted'"))
  ) {
    await targetPool.query(
      "ALTER TABLE companies MODIFY COLUMN status ENUM('Active', 'Suspended', 'Archived', 'Closed', 'Permanently Deleted') NOT NULL DEFAULT 'Active'"
    );
  }

  const closureColumns = [
    [
      'closed_at',
      'ALTER TABLE companies ADD COLUMN closed_at TIMESTAMP NULL DEFAULT NULL AFTER status_reason',
    ],
    [
      'closed_by_super_admin_id',
      'ALTER TABLE companies ADD COLUMN closed_by_super_admin_id BIGINT UNSIGNED NULL DEFAULT NULL AFTER closed_at',
    ],
    [
      'retention_days',
      'ALTER TABLE companies ADD COLUMN retention_days INT UNSIGNED NULL DEFAULT NULL AFTER closed_by_super_admin_id',
    ],
    [
      'retention_expires_at',
      'ALTER TABLE companies ADD COLUMN retention_expires_at TIMESTAMP NULL DEFAULT NULL AFTER retention_days',
    ],
    [
      'legal_hold',
      'ALTER TABLE companies ADD COLUMN legal_hold TINYINT(1) NOT NULL DEFAULT 0 AFTER retention_expires_at',
    ],
    [
      'legal_hold_reason',
      'ALTER TABLE companies ADD COLUMN legal_hold_reason VARCHAR(500) NULL DEFAULT NULL AFTER legal_hold',
    ],
    [
      'last_export_generated_at',
      'ALTER TABLE companies ADD COLUMN last_export_generated_at TIMESTAMP NULL DEFAULT NULL AFTER legal_hold_reason',
    ],
    [
      'last_export_verified_at',
      'ALTER TABLE companies ADD COLUMN last_export_verified_at TIMESTAMP NULL DEFAULT NULL AFTER last_export_generated_at',
    ],
    [
      'last_export_checksum',
      'ALTER TABLE companies ADD COLUMN last_export_checksum CHAR(64) NULL DEFAULT NULL AFTER last_export_verified_at',
    ],
    [
      'permanently_deleted_at',
      'ALTER TABLE companies ADD COLUMN permanently_deleted_at TIMESTAMP NULL DEFAULT NULL AFTER last_export_checksum',
    ],
    [
      'permanently_deleted_by_super_admin_id',
      'ALTER TABLE companies ADD COLUMN permanently_deleted_by_super_admin_id BIGINT UNSIGNED NULL DEFAULT NULL AFTER permanently_deleted_at',
    ],
  ];

  for (const [colName, ddl] of closureColumns) {
    const existing = await getColumnType(targetPool, dbName, 'companies', colName);
    if (!existing) {
      await targetPool.query(ddl);
    }
  }
}

async function migrateCustomerPortalSchema(targetPool, dbName) {
  const [[typeRow]] = await targetPool.query(
    `SELECT COLUMN_TYPE AS columnType
     FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'user_notifications' AND COLUMN_NAME = 'notification_type'
     LIMIT 1`,
    [dbName]
  );

  if (typeRow && !String(typeRow.columnType || '').includes('SUPPORT_UPDATE')) {
    await targetPool.query(
      `ALTER TABLE user_notifications
       MODIFY COLUMN notification_type ENUM(
         'DUE_TODAY',
         'OVERDUE',
         'PAYMENT_CONFIRMATION',
         'LOAN_STATUS_UPDATE',
         'SUPPORT_UPDATE'
       ) NOT NULL`
    );
  }

  const nullableUpdates = [
    ['loan_id', 'BIGINT UNSIGNED NULL DEFAULT NULL'],
    ['repayment_schedule_id', 'BIGINT UNSIGNED NULL DEFAULT NULL'],
    ['customer_id', 'BIGINT UNSIGNED NULL DEFAULT NULL'],
    ['installment_number', 'INT UNSIGNED NULL DEFAULT NULL'],
    ['loan_code', 'VARCHAR(30) NULL DEFAULT NULL'],
    ['due_date', 'DATE NULL DEFAULT NULL'],
  ];

  for (const [colName, colDef] of nullableUpdates) {
    const colInfo = await getColumnType(targetPool, dbName, 'user_notifications', colName);
    if (colInfo && colInfo.isNullable === 'NO') {
      await targetPool.query(
        `ALTER TABLE user_notifications MODIFY COLUMN ${colName} ${colDef}`
      );
    }
  }

  const paymentIdCol = await getColumnType(targetPool, dbName, 'user_notifications', 'payment_id');
  if (!paymentIdCol) {
    await targetPool.query(
      `ALTER TABLE user_notifications ADD COLUMN payment_id BIGINT UNSIGNED NULL DEFAULT NULL AFTER repayment_schedule_id`
    );
  }

  const supportReqCol = await getColumnType(targetPool, dbName, 'user_notifications', 'support_request_id');
  if (!supportReqCol) {
    await targetPool.query(
      `ALTER TABLE user_notifications ADD COLUMN support_request_id BIGINT UNSIGNED NULL DEFAULT NULL AFTER payment_id`
    );
  }

  const eventKeyCol = await getColumnType(targetPool, dbName, 'user_notifications', 'event_key');
  if (!eventKeyCol) {
    await targetPool.query(
      `ALTER TABLE user_notifications ADD COLUMN event_key VARCHAR(120) NULL DEFAULT NULL AFTER reminder_date`
    );
  }

  if (!(await hasIndex(targetPool, dbName, 'user_notifications', 'uq_notif_recipient_event_key'))) {
    await targetPool.query(
      `ALTER TABLE user_notifications ADD UNIQUE KEY uq_notif_recipient_event_key (recipient_user_id, event_key)`
    );
  }

  if (!(await hasIndex(targetPool, dbName, 'user_notifications', 'idx_unotif_support_req'))) {
    await targetPool.query(
      `ALTER TABLE user_notifications ADD KEY idx_unotif_support_req (support_request_id)`
    );
  }
}

async function migratePerformanceIndexes(targetPool, dbName) {
  const indexSpecs = [
    {
      table: 'users',
      indexName: 'idx_users_company_role_status',
      ddl: 'ALTER TABLE users ADD KEY idx_users_company_role_status (company_id, role, status)',
    },
    {
      table: 'customers',
      indexName: 'idx_customers_company_created',
      ddl: 'ALTER TABLE customers ADD KEY idx_customers_company_created (company_id, created_at, id)',
    },
    {
      table: 'loans',
      indexName: 'idx_loans_company_created',
      ddl: 'ALTER TABLE loans ADD KEY idx_loans_company_created (company_id, created_at, id)',
    },
    {
      table: 'loans',
      indexName: 'idx_loans_company_status_created',
      ddl: 'ALTER TABLE loans ADD KEY idx_loans_company_status_created (company_id, status, created_at, id)',
    },
    {
      table: 'loan_repayment_schedules',
      indexName: 'idx_loan_sched_loan_due',
      ddl: 'ALTER TABLE loan_repayment_schedules ADD KEY idx_loan_sched_loan_due (loan_id, due_date, remaining_amount)',
    },
    {
      table: 'collections',
      indexName: 'idx_collections_company_date',
      ddl: 'ALTER TABLE collections ADD KEY idx_collections_company_date (company_id, payment_date, loan_id)',
    },
    {
      table: 'collections',
      indexName: 'idx_collections_schedule_date',
      ddl: 'ALTER TABLE collections ADD KEY idx_collections_schedule_date (schedule_id, payment_date)',
    },
    {
      table: 'account_transactions',
      indexName: 'idx_acc_txn_company_type_date',
      ddl: 'ALTER TABLE account_transactions ADD KEY idx_acc_txn_company_type_date (company_id, transaction_type, transaction_date)',
    },
  ];

  for (const spec of indexSpecs) {
    const exists = await hasIndex(targetPool, dbName, spec.table, spec.indexName);
    if (!exists) {
      await targetPool.query(spec.ddl);
    }
  }
}

async function ensureCompanyColumnAndIndex(
  targetPool,
  dbName,
  { table, afterCol, idxName, fkName, onDelete = 'RESTRICT' }
) {
  const col = await getColumnType(targetPool, dbName, table, 'company_id');
  if (!col) {
    await targetPool.query(
      `ALTER TABLE \`${table}\` ADD COLUMN company_id BIGINT UNSIGNED NULL AFTER \`${afterCol}\``
    );
  }
  if (!(await hasIndex(targetPool, dbName, table, idxName))) {
    await targetPool.query(
      `ALTER TABLE \`${table}\` ADD KEY \`${idxName}\` (company_id)`
    );
  }
  if (!(await hasForeignKey(targetPool, dbName, table, fkName))) {
    await targetPool.query(
      `ALTER TABLE \`${table}\`
       ADD CONSTRAINT \`${fkName}\`
       FOREIGN KEY (company_id) REFERENCES companies (id)
       ON DELETE ${onDelete}`
    );
  }
}

async function replaceUniqueIndex(
  targetPool,
  dbName,
  table,
  oldIndexName,
  newIndexName,
  columnsSql
) {
  if (await hasIndex(targetPool, dbName, table, oldIndexName)) {
    await targetPool.query(
      `ALTER TABLE \`${table}\` DROP INDEX \`${oldIndexName}\``
    );
  }
  if (!(await hasIndex(targetPool, dbName, table, newIndexName))) {
    await targetPool.query(
      `ALTER TABLE \`${table}\` ADD UNIQUE KEY \`${newIndexName}\` (${columnsSql})`
    );
  }
}

async function migrateMultiTenantSchema(targetPool, dbName) {
  const tenantColumns = [
    {
      table: 'roles',
      afterCol: 'role_code',
      idxName: 'idx_roles_company_id',
      fkName: 'fk_roles_company',
      onDelete: 'CASCADE',
    },
    {
      table: 'master_interest_types',
      afterCol: 'id',
      idxName: 'idx_master_interest_types_company',
      fkName: 'fk_master_interest_types_company',
      onDelete: 'SET NULL',
    },
    {
      table: 'master_repayment_frequencies',
      afterCol: 'id',
      idxName: 'idx_master_repayment_frequencies_company',
      fkName: 'fk_master_repayment_frequencies_company',
      onDelete: 'SET NULL',
    },
    {
      table: 'master_loan_types',
      afterCol: 'id',
      idxName: 'idx_master_loan_types_company',
      fkName: 'fk_master_loan_types_company',
      onDelete: 'SET NULL',
    },
    {
      table: 'master_payment_methods',
      afterCol: 'id',
      idxName: 'idx_master_payment_methods_company',
      fkName: 'fk_master_payment_methods_company',
      onDelete: 'SET NULL',
    },
    {
      table: 'master_document_types',
      afterCol: 'id',
      idxName: 'idx_master_document_types_company',
      fkName: 'fk_master_document_types_company',
      onDelete: 'SET NULL',
    },
    {
      table: 'master_expense_categories',
      afterCol: 'id',
      idxName: 'idx_master_expense_categories_company',
      fkName: 'fk_master_expense_categories_company',
      onDelete: 'SET NULL',
    },
    {
      table: 'security_audit_logs',
      afterCol: 'id',
      idxName: 'idx_security_audit_company',
      fkName: 'fk_security_audit_company',
      onDelete: 'SET NULL',
    },
    {
      table: 'customers',
      afterCol: 'user_id',
      idxName: 'idx_customers_company_id',
      fkName: 'fk_customers_company',
      onDelete: 'RESTRICT',
    },
    {
      table: 'loans',
      afterCol: 'customer_id',
      idxName: 'idx_loans_company_id',
      fkName: 'fk_loans_company',
      onDelete: 'RESTRICT',
    },
    {
      table: 'loan_disbursements',
      afterCol: 'loan_id',
      idxName: 'idx_loan_disb_company_id',
      fkName: 'fk_loan_disb_company',
      onDelete: 'RESTRICT',
    },
    {
      table: 'collections',
      afterCol: 'receipt_number',
      idxName: 'idx_collections_company_id',
      fkName: 'fk_collections_company',
      onDelete: 'RESTRICT',
    },
    {
      table: 'financial_accounts',
      afterCol: 'id',
      idxName: 'idx_fin_acc_company_id',
      fkName: 'fk_fin_acc_company',
      onDelete: 'RESTRICT',
    },
    {
      table: 'account_transactions',
      afterCol: 'transaction_code',
      idxName: 'idx_acc_txn_company_date',
      fkName: 'fk_acc_txn_company',
      onDelete: 'RESTRICT',
    },
    {
      table: 'account_audit_logs',
      afterCol: 'id',
      idxName: 'idx_acc_audit_company',
      fkName: 'fk_acc_audit_company',
      onDelete: 'SET NULL',
    },
  ];

  for (const cfg of tenantColumns) {
    await ensureCompanyColumnAndIndex(targetPool, dbName, cfg);
  }

  const indexReplacements = [
    ['master_interest_types', 'uq_master_interest_types_name', 'uq_master_interest_types_company_name', 'company_id, name'],
    ['master_interest_types', 'uq_master_interest_types_code', 'uq_master_interest_types_company_code', 'company_id, code'],
    ['master_repayment_frequencies', 'uq_master_repayment_frequencies_name', 'uq_master_repayment_frequencies_company_name', 'company_id, name'],
    ['master_repayment_frequencies', 'uq_master_repayment_frequencies_code', 'uq_master_repayment_frequencies_company_code', 'company_id, code'],
    ['master_loan_types', 'uq_master_loan_types_name', 'uq_master_loan_types_company_name', 'company_id, name'],
    ['master_loan_types', 'uq_master_loan_types_code', 'uq_master_loan_types_company_code', 'company_id, code'],
    ['master_payment_methods', 'uq_master_payment_methods_name', 'uq_master_payment_methods_company_name', 'company_id, name'],
    ['master_payment_methods', 'uq_master_payment_methods_code', 'uq_master_payment_methods_company_code', 'company_id, code'],
    ['master_document_types', 'uq_master_document_types_name', 'uq_master_document_types_company_name', 'company_id, name'],
    ['master_document_types', 'uq_master_document_types_code', 'uq_master_document_types_company_code', 'company_id, code'],
    ['master_expense_categories', 'uq_master_expense_categories_name', 'uq_master_expense_categories_company_name', 'company_id, name'],
    ['master_expense_categories', 'uq_master_expense_categories_code', 'uq_master_expense_categories_company_code', 'company_id, code'],
    ['customers', 'uq_customers_code', 'uq_customers_company_code', 'company_id, customer_code'],
    ['loans', 'uq_loans_code', 'uq_loans_company_code', 'company_id, loan_code'],
    ['loan_disbursements', 'uq_loan_disbursements_tx_ref', 'uq_loan_disb_company_tx_ref', 'company_id, transaction_reference'],
    ['collections', 'uq_collections_receipt', 'uq_collections_company_receipt', 'company_id, receipt_number'],
    ['collections', 'uq_collections_idempotency', 'uq_collections_company_idemp', 'company_id, idempotency_key'],
    ['financial_accounts', 'uq_financial_accounts_name', 'uq_fin_acc_company_name', 'company_id, account_name'],
    ['financial_accounts', 'uq_financial_accounts_code', 'uq_fin_acc_company_code', 'company_id, account_code'],
    ['account_transactions', 'uq_acc_txn_code', 'uq_acc_txn_company_code', 'company_id, transaction_code'],
    ['account_transactions', 'uq_acc_txn_source', 'uq_acc_txn_company_source', 'company_id, source_type, source_id'],
    ['account_transactions', 'uq_acc_txn_idempotency', 'uq_acc_txn_company_idemp', 'company_id, idempotency_key'],
  ];

  for (const [table, oldIdx, newIdx, cols] of indexReplacements) {
    await replaceUniqueIndex(targetPool, dbName, table, oldIdx, newIdx, cols);
  }

  // Non-destructive backfill for pre-existing single-company databases
  const [companies] = await targetPool.query(
    'SELECT id FROM companies ORDER BY id ASC'
  );
  const primaryCompanyId = companies[0]?.id || null;

  if (primaryCompanyId) {
    await targetPool.query(
      'UPDATE users SET company_id = ? WHERE company_id IS NULL',
      [primaryCompanyId]
    );
    await targetPool.query(
      `UPDATE customers c
       INNER JOIN users u ON c.user_id = u.id
       SET c.company_id = COALESCE(u.company_id, ?)
       WHERE c.company_id IS NULL`,
      [primaryCompanyId]
    );
    await targetPool.query(
      `UPDATE loans l
       INNER JOIN customers c ON l.customer_id = c.id
       SET l.company_id = COALESCE(c.company_id, ?)
       WHERE l.company_id IS NULL`,
      [primaryCompanyId]
    );
    await targetPool.query(
      `UPDATE loan_disbursements ld
       INNER JOIN loans l ON ld.loan_id = l.id
       SET ld.company_id = COALESCE(l.company_id, ?)
       WHERE ld.company_id IS NULL`,
      [primaryCompanyId]
    );
    await targetPool.query(
      `UPDATE collections col
       INNER JOIN loans l ON col.loan_id = l.id
       SET col.company_id = COALESCE(l.company_id, ?)
       WHERE col.company_id IS NULL`,
      [primaryCompanyId]
    );
    await targetPool.query(
      'UPDATE IGNORE financial_accounts SET company_id = ? WHERE company_id IS NULL',
      [primaryCompanyId]
    );
    await targetPool.query(
      `UPDATE account_transactions atx
       LEFT JOIN financial_accounts fa ON atx.account_id = fa.id
       SET atx.company_id = COALESCE(fa.company_id, ?)
       WHERE atx.company_id IS NULL`,
      [primaryCompanyId]
    );
    await targetPool.query(
      `UPDATE account_audit_logs aal
       LEFT JOIN users u ON aal.actor_user_id = u.id
       SET aal.company_id = COALESCE(u.company_id, ?)
       WHERE aal.company_id IS NULL`,
      [primaryCompanyId]
    );
    await targetPool.query(
      `UPDATE security_audit_logs sal
       LEFT JOIN users u ON sal.actor_user_id = u.id
       SET sal.company_id = COALESCE(u.company_id, ?)
       WHERE sal.company_id IS NULL`,
      [primaryCompanyId]
    );
    await targetPool.query(
      `UPDATE roles
       SET company_id = ?
       WHERE is_system = 0 AND company_id IS NULL`,
      [primaryCompanyId]
    );

    const masterTables = [
      'master_interest_types',
      'master_repayment_frequencies',
      'master_loan_types',
      'master_payment_methods',
      'master_document_types',
      'master_expense_categories',
    ];
    for (const table of masterTables) {
      await targetPool.query(
        `UPDATE IGNORE \`${table}\` SET company_id = ? WHERE company_id IS NULL`,
        [primaryCompanyId]
      );
    }

    // Preserve pre-existing global settings on the primary company before seeding per-company defaults
    await targetPool.query(
      `INSERT IGNORE INTO company_settings (company_id, setting_key, setting_value)
       SELECT ?, setting_key, setting_value
       FROM system_settings
       WHERE setting_key LIKE 'loan\\_%'
          OR setting_key LIKE 'business\\_%'
          OR setting_key LIKE 'kyc\\_%'`,
      [primaryCompanyId]
    );

    for (const comp of companies) {
      await seedCompanyDefaults(comp.id, targetPool);
    }
  }
}

/**
 * Ensure the configured MySQL database, auth/setup/master tables,
 * permanent initialization marker, and essential master defaults exist.
 * Safe and idempotent on repeated startups.
 */
async function initializeDatabaseSchema(targetPool = pool, dbConfig = env.db) {
  if (!dbConfig.user || !dbConfig.name) {
    return { initialized: false, code: 'DB_CONFIG_INCOMPLETE' };
  }

  if (!/^[a-zA-Z0-9_]+$/.test(dbConfig.name)) {
    return { initialized: false, code: 'DB_INVALID_NAME' };
  }

  let bootstrapConn;
  try {
    bootstrapConn = await mysql.createConnection(
      buildMysqlConnectionOptions({
        ...dbConfig,
        database: undefined,
      })
    );

    await bootstrapConn.query(
      `CREATE DATABASE IF NOT EXISTS \`${dbConfig.name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } catch (error) {
    return {
      initialized: false,
      code: error && error.code ? error.code : 'DB_BOOTSTRAP_FAILED',
    };
  } finally {
    if (bootstrapConn) {
      await bootstrapConn.end().catch(() => {});
    }
  }

  try {
    for (const sql of SCHEMA_STATEMENTS) {
      await targetPool.query(sql);
    }

    await migrateCompanyProfileSchema(targetPool, dbConfig.name);
    await migrateCustomRoleSchema(targetPool, dbConfig.name);
    await migrateStaffUsersSchema(targetPool, dbConfig.name);
    await migrateCustomerAssignmentSchema(targetPool, dbConfig.name);
    await migrateCustomerKycSchema(targetPool, dbConfig.name);
    await seedRolesAndPermissions(targetPool);
    await ensureRoleForeignKeys(targetPool, dbConfig.name);
    await migrateMultiTenantSchema(targetPool, dbConfig.name);
    await migratePerformanceIndexes(targetPool, dbConfig.name);
    await migrateSuperAdminSchema(targetPool, dbConfig.name);
    await migrateCompanyClosureSchema(targetPool, dbConfig.name);
    await migrateCustomerPortalSchema(targetPool, dbConfig.name);
    await seedEssentialMasterData(targetPool, { onlyIfUnownedEmpty: true });
    await backfillExistingCustomers(targetPool);
    await syncHistoricalLoansAndCollections(targetPool);

    // Seed the lock row if missing; if an Admin/Company already existed before
    // this migration, preserve permanent initialization immediately.
    const [[existingFlag]] = await targetPool.query(
      `SELECT setting_value FROM system_settings WHERE setting_key = 'system_initialized' LIMIT 1`
    );

    if (!existingFlag) {
      const [[adminRow]] = await targetPool.query(
        `SELECT id FROM users WHERE role = 'Admin' LIMIT 1`
      );
      const [[companyRow]] = await targetPool.query(
        `SELECT id FROM companies LIMIT 1`
      );
      const alreadySetup = Boolean(adminRow || companyRow);

      await targetPool.query(
        `INSERT IGNORE INTO system_settings (setting_key, setting_value, initialized_at)
         VALUES ('system_initialized', ?, ?)`,
        [alreadySetup ? 'true' : 'false', alreadySetup ? new Date() : null]
      );
    }

    return { initialized: true };
  } catch (error) {
    return {
      initialized: false,
      code: error && error.code ? error.code : 'DB_SCHEMA_FAILED',
    };
  }
}

module.exports = {
  initializeDatabaseSchema,
  seedEssentialMasterData,
  seedRolesAndPermissions,
  seedCompanyDefaults,
  SCHEMA_STATEMENTS,
};
