const dotenv = require('dotenv');

dotenv.config();

const nodeEnv = process.env.NODE_ENV || 'development';

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv,
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  cookieSameSite: ['lax', 'strict', 'none'].includes(
    String(process.env.COOKIE_SAME_SITE || '').trim().toLowerCase()
  )
    ? String(process.env.COOKIE_SAME_SITE).trim().toLowerCase()
    : 'lax',
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT) || 3306,
    user: process.env.DB_USER || '',
    password: process.env.DB_PASSWORD || '',
    name: process.env.DB_NAME || '',
    connectionLimit: Number(process.env.DB_CONNECTION_LIMIT) || 10,
    connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT) || 10000,
    ssl: process.env.DB_SSL !== 'false',
    sslRejectUnauthorized:
      process.env.DB_SSL_REJECT_UNAUTHORIZED !== undefined
        ? process.env.DB_SSL_REJECT_UNAUTHORIZED === 'true'
        : nodeEnv === 'production',
    sslCa: process.env.DB_SSL_CA || '',
    allowPublicKeyRetrieval:
      process.env.DB_ALLOW_PUBLIC_KEY_RETRIEVAL === 'true' &&
      nodeEnv !== 'production',
  },
  jwt: {
    accessSecret: process.env.JWT_ACCESS_SECRET || '',
    refreshSecret: process.env.JWT_REFRESH_SECRET || '',
    accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    refreshExpiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '7d',
    refreshRememberExpiresIn:
      process.env.JWT_REFRESH_REMEMBER_EXPIRES_IN || '30d',
  },
  kycEncryptionKey: process.env.KYC_ENCRYPTION_KEY || '',
  customerCredentialEncryptionKey:
    process.env.CUSTOMER_CREDENTIAL_ENCRYPTION_KEY ||
    process.env.STAFF_CREDENTIAL_ENCRYPTION_KEY ||
    '',
  kycPhotoMatchThreshold: Number(process.env.KYC_PHOTO_MATCH_THRESHOLD) || 0.55,
  companyArchiveRecoveryDays:
    Number.isInteger(Number(process.env.COMPANY_ARCHIVE_RECOVERY_DAYS)) &&
    Number(process.env.COMPANY_ARCHIVE_RECOVERY_DAYS) > 0
      ? Number(process.env.COMPANY_ARCHIVE_RECOVERY_DAYS)
      : 30,
};

module.exports = env;
