const { pool } = require('../config/db');

const INITIALIZED_SETTING_KEY = 'system_initialized';

const LOAN_SETTING_KEYS = {
  guarantorMode: 'loan_guarantor_mode',
  processingFeeType: 'loan_processing_fee_type',
  processingFeeValue: 'loan_processing_fee_value',
  lateFeeType: 'loan_late_fee_type',
  lateFeeValue: 'loan_late_fee_value',
};

const DEFAULT_LOAN_CONFIG = {
  guarantorMode: 'optional',
  processingFeeType: 'percentage',
  processingFeeValue: '0.00',
  lateFeeType: 'none',
  lateFeeValue: '0.00',
};

const BUSINESS_SETTING_KEYS = {
  currency: 'business_currency',
  dateFormat: 'business_date_format',
  financialYear: 'business_financial_year',
};

const ALLOWED_CURRENCIES = ['INR', 'USD', 'EUR', 'GBP', 'AED', 'SGD'];
const ALLOWED_DATE_FORMATS = [
  'DD MMM YYYY',
  'DD/MM/YYYY',
  'MM/DD/YYYY',
  'YYYY-MM-DD',
];
const ALLOWED_FINANCIAL_YEARS = [
  'April - March',
  'January - December',
  'July - June',
  'October - September',
];

const DEFAULT_BUSINESS_SETTINGS = {
  currency: 'INR',
  dateFormat: 'DD MMM YYYY',
  financialYear: 'April - March',
};

const KYC_SETTING_KEYS = {
  photoMatchThreshold: 'kyc_photo_match_threshold',
  photoUncertainLow: 'kyc_photo_uncertain_low',
  retentionDays: 'kyc_document_retention_days',
};

const DEFAULT_KYC_SETTINGS = {
  photoMatchThreshold: 0.55,
  photoUncertainLow: 0.42,
  retentionDays: 90,
};

async function getInitializationState(
  { forUpdate = false } = {},
  conn = pool
) {
  const lockClause = forUpdate ? ' FOR UPDATE' : '';
  const [rows] = await conn.query(
    `SELECT setting_key, setting_value, initialized_at
     FROM system_settings
     WHERE setting_key = ?
     LIMIT 1${lockClause}`,
    [INITIALIZED_SETTING_KEY]
  );

  if (rows.length === 0 && forUpdate) {
    await conn.query(
      `INSERT IGNORE INTO system_settings (setting_key, setting_value, initialized_at)
       VALUES (?, 'false', NULL)`,
      [INITIALIZED_SETTING_KEY]
    );
    const [reloaded] = await conn.query(
      `SELECT setting_key, setting_value, initialized_at
       FROM system_settings
       WHERE setting_key = ?
       LIMIT 1 FOR UPDATE`,
      [INITIALIZED_SETTING_KEY]
    );
    const row = reloaded[0];
    return {
      isInitialized: row?.setting_value === 'true',
      initializedAt: row?.initialized_at || null,
    };
  }

  const row = rows[0];
  return {
    isInitialized: row?.setting_value === 'true',
    initializedAt: row?.initialized_at || null,
  };
}

async function markSystemInitialized(conn = pool) {
  await conn.query(
    `INSERT INTO system_settings (setting_key, setting_value, initialized_at)
     VALUES (?, 'true', NOW())
     ON DUPLICATE KEY UPDATE
       setting_value = 'true',
       initialized_at = COALESCE(initialized_at, NOW())`,
    [INITIALIZED_SETTING_KEY]
  );
}

async function getLoanConfiguration(conn = pool) {
  const keys = Object.values(LOAN_SETTING_KEYS);
  const placeholders = keys.map(() => '?').join(', ');
  const [rows] = await conn.query(
    `SELECT setting_key, setting_value
     FROM system_settings
     WHERE setting_key IN (${placeholders})`,
    keys
  );

  const map = new Map(rows.map((r) => [r.setting_key, r.setting_value]));
  const rawGuarantor = map.get(LOAN_SETTING_KEYS.guarantorMode);
  const guarantorMode = ['mandatory', 'optional', 'not_required'].includes(
    rawGuarantor
  )
    ? rawGuarantor
    : DEFAULT_LOAN_CONFIG.guarantorMode;

  const rawFeeType = map.get(LOAN_SETTING_KEYS.processingFeeType);
  const processingFeeType = ['flat', 'percentage'].includes(rawFeeType)
    ? rawFeeType
    : DEFAULT_LOAN_CONFIG.processingFeeType;

  const rawLateType = map.get(LOAN_SETTING_KEYS.lateFeeType);
  const lateFeeType = ['none', 'flat', 'percentage'].includes(rawLateType)
    ? rawLateType
    : DEFAULT_LOAN_CONFIG.lateFeeType;

  return {
    guarantorMode,
    processingFeeType,
    processingFeeValue:
      map.get(LOAN_SETTING_KEYS.processingFeeValue) ??
      DEFAULT_LOAN_CONFIG.processingFeeValue,
    lateFeeType,
    lateFeeValue:
      map.get(LOAN_SETTING_KEYS.lateFeeValue) ??
      DEFAULT_LOAN_CONFIG.lateFeeValue,
  };
}

async function updateLoanConfiguration(config, conn = pool) {
  const entries = [
    [LOAN_SETTING_KEYS.guarantorMode, config.guarantorMode],
    [LOAN_SETTING_KEYS.processingFeeType, config.processingFeeType],
    [LOAN_SETTING_KEYS.processingFeeValue, String(config.processingFeeValue)],
    [LOAN_SETTING_KEYS.lateFeeType, config.lateFeeType],
    [LOAN_SETTING_KEYS.lateFeeValue, String(config.lateFeeValue)],
  ];

  for (const [key, value] of entries) {
    await conn.query(
      `INSERT INTO system_settings (setting_key, setting_value)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [key, value]
    );
  }
  return getLoanConfiguration(conn);
}

async function getBusinessSettings(conn = pool) {
  const keys = Object.values(BUSINESS_SETTING_KEYS);
  const placeholders = keys.map(() => '?').join(', ');
  const [rows] = await conn.query(
    `SELECT setting_key, setting_value
     FROM system_settings
     WHERE setting_key IN (${placeholders})`,
    keys
  );

  const map = new Map(rows.map((r) => [r.setting_key, r.setting_value]));
  const rawCurrency = map.get(BUSINESS_SETTING_KEYS.currency);
  const rawDateFormat = map.get(BUSINESS_SETTING_KEYS.dateFormat);
  const rawFinancialYear = map.get(BUSINESS_SETTING_KEYS.financialYear);

  return {
    currency: ALLOWED_CURRENCIES.includes(rawCurrency)
      ? rawCurrency
      : DEFAULT_BUSINESS_SETTINGS.currency,
    dateFormat: ALLOWED_DATE_FORMATS.includes(rawDateFormat)
      ? rawDateFormat
      : DEFAULT_BUSINESS_SETTINGS.dateFormat,
    financialYear: ALLOWED_FINANCIAL_YEARS.includes(rawFinancialYear)
      ? rawFinancialYear
      : DEFAULT_BUSINESS_SETTINGS.financialYear,
  };
}

async function updateBusinessSettings(settings, conn = pool) {
  const entries = [
    [BUSINESS_SETTING_KEYS.currency, settings.currency],
    [BUSINESS_SETTING_KEYS.dateFormat, settings.dateFormat],
    [BUSINESS_SETTING_KEYS.financialYear, settings.financialYear],
  ];

  for (const [key, value] of entries) {
    await conn.query(
      `INSERT INTO system_settings (setting_key, setting_value)
       VALUES (?, ?)
       ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)`,
      [key, value]
    );
  }
  return getBusinessSettings(conn);
}

async function getAadhaarKycSettings(conn = pool) {
  const keys = Object.values(KYC_SETTING_KEYS);
  const placeholders = keys.map(() => '?').join(', ');
  const [rows] = await conn.query(
    `SELECT setting_key, setting_value
     FROM system_settings
     WHERE setting_key IN (${placeholders})`,
    keys
  );
  const map = new Map(rows.map((r) => [r.setting_key, r.setting_value]));
  const rawThresh = Number(map.get(KYC_SETTING_KEYS.photoMatchThreshold));
  const rawUncertain = Number(map.get(KYC_SETTING_KEYS.photoUncertainLow));
  const rawRetention = Number(map.get(KYC_SETTING_KEYS.retentionDays));

  const photoMatchThreshold =
    Number.isFinite(rawThresh) && rawThresh > 0 && rawThresh <= 1
      ? rawThresh
      : DEFAULT_KYC_SETTINGS.photoMatchThreshold;
  const photoUncertainLow =
    Number.isFinite(rawUncertain) &&
    rawUncertain >= 0 &&
    rawUncertain < photoMatchThreshold
      ? rawUncertain
      : Math.min(DEFAULT_KYC_SETTINGS.photoUncertainLow, photoMatchThreshold);
  const retentionDays =
    Number.isInteger(rawRetention) && rawRetention >= 1 && rawRetention <= 3650
      ? rawRetention
      : DEFAULT_KYC_SETTINGS.retentionDays;

  return {
    photoMatchThreshold,
    photoUncertainLow,
    retentionDays,
  };
}

module.exports = {
  INITIALIZED_SETTING_KEY,
  LOAN_SETTING_KEYS,
  DEFAULT_LOAN_CONFIG,
  BUSINESS_SETTING_KEYS,
  DEFAULT_KYC_SETTINGS,
  KYC_SETTING_KEYS,
  ALLOWED_CURRENCIES,
  ALLOWED_DATE_FORMATS,
  ALLOWED_FINANCIAL_YEARS,
  DEFAULT_BUSINESS_SETTINGS,
  getInitializationState,
  markSystemInitialized,
  getLoanConfiguration,
  updateLoanConfiguration,
  getBusinessSettings,
  updateBusinessSettings,
  getAadhaarKycSettings,
};
