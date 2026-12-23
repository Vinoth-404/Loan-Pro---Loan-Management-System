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

const errorHandler = (err, req, res, _next) => {
  if (TRANSIENT_DB_ERROR_CODES.has(err?.code)) {
    return res.status(503).json({
      status: 'error',
      code: 'SERVICE_UNAVAILABLE',
      message:
        'Database service is temporarily unavailable. Please try again shortly.',
    });
  }

  const statusCode = err.statusCode || 500;
  const response = {
    status: 'error',
    message:
      statusCode >= 500 && env.nodeEnv === 'production'
        ? 'Server encountered a temporary error. Please try again shortly.'
        : err.message || 'Internal Server Error',
  };

  if (env.nodeEnv === 'development' && err.stack && statusCode >= 500) {
    response.stack = err.stack;
  }

  return res.status(statusCode).json(response);
};

module.exports = errorHandler;
