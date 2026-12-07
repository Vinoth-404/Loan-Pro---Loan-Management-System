const dotenv = require('dotenv');

dotenv.config();

const nodeEnv = String(process.env.NODE_ENV || 'development').trim();
const appEnv = String(process.env.APP_ENV || '').trim().toLowerCase();
const allowOtpBypass =
  String(process.env.ALLOW_OTP_BYPASS || '').trim().toLowerCase() === 'true';

const env = {
  port: Number(process.env.PORT) || 5000,
  nodeEnv,
  appEnv,
  allowOtpBypass,
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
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
  uidaiCertsDir: process.env.UIDAI_CERTS_DIR || '',
  uidaiTrustedCertSha256: process.env.UIDAI_TRUSTED_CERT_SHA256 || '',
  kycPhotoMatchThreshold: Number(process.env.KYC_PHOTO_MATCH_THRESHOLD) || 0.55,
};

function isOtpBypassEnabled(config = env) {
  const normalizedAppEnv = String(config?.appEnv || '')
    .trim()
    .toLowerCase();
  const normalizedNodeEnv = String(config?.nodeEnv || '')
    .trim()
    .toLowerCase();
  const bypassFlag = Boolean(config?.allowOtpBypass);

  if (!bypassFlag || normalizedAppEnv === 'production') {
    return false;
  }

  return (
    normalizedAppEnv === 'test' ||
    (!normalizedAppEnv && normalizedNodeEnv === 'test')
  );
}

env.isOtpBypassEnabled = isOtpBypassEnabled;

module.exports = env;
