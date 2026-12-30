const crypto = require('crypto');
const env = require('../config/env');

const TRANSIENT_DB_ERROR_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'PROTOCOL_CONNECTION_LOST',
  'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR',
  'PROTOCOL_ENQUEUE_AFTER_QUIT',
  'PROTOCOL_HANDSHAKE_TIMEOUT',
  'ER_CON_COUNT_ERROR',
  'ER_SERVER_SHUTDOWN',
]);

function resolveCorrelationId(req) {
  const raw = req?.headers?.['x-request-id'];
  if (typeof raw === 'string') {
    const cleaned = raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 36);
    if (cleaned) return cleaned;
  }
  return crypto.randomUUID().slice(0, 12);
}

const errorHandler = (err, req, res, _next) => {
  const requestId = resolveCorrelationId(req);

  if (TRANSIENT_DB_ERROR_CODES.has(err?.code)) {
    console.error('[API_503]', JSON.stringify({
      requestId,
      code: 'SERVICE_UNAVAILABLE',
      sqlCode: err.code,
      method: req?.method || 'UNKNOWN',
      path: req?.path || '',
    }));
    return res.status(503).json({
      status: 'error',
      code: 'SERVICE_UNAVAILABLE',
      requestId,
      message:
        'Database service is temporarily unavailable. Please try again shortly.',
    });
  }

  const statusCode = err?.statusCode || 500;
  const safeErrorCode =
    err?.errorCode || (typeof err?.code === 'string' ? err.code : 'INTERNAL_SERVER_ERROR');

  if (statusCode >= 500) {
    console.error('[API_500]', JSON.stringify({
      requestId,
      statusCode,
      errorCode: safeErrorCode,
      sqlErrno: typeof err?.errno === 'number' ? err.errno : undefined,
      method: req?.method || 'UNKNOWN',
      path: req?.path || '',
      errorName: err?.name || 'Error',
    }));
  }

  const response = {
    status: 'error',
    message:
      statusCode >= 500 && env.nodeEnv === 'production'
        ? 'Server encountered a temporary error. Please try again shortly.'
        : err?.message || 'Internal Server Error',
  };

  if (statusCode >= 500) {
    response.requestId = requestId;
    if (err?.errorCode) {
      response.code = err.errorCode;
    }
  }

  if (env.nodeEnv === 'development' && err?.stack && statusCode >= 500) {
    response.stack = err.stack;
  }

  return res.status(statusCode).json(response);
};

module.exports = errorHandler;
