const env = require('../config/env');
const { verifyDatabaseConnection } = require('../config/db');

/**
 * Return backend server and MySQL database connectivity status
 * without exposing credentials or internal details.
 */
const getHealth = async (req, res) => {
  const dbStatus = await verifyDatabaseConnection();
  const isConnected = dbStatus.connected;

  res.status(isConnected ? 200 : 503).json({
    status: isConnected ? 'ok' : 'degraded',
    service: 'loan-pro-backend',
    database: isConnected ? 'connected' : 'unavailable',
    environment: env.nodeEnv,
    timestamp: new Date().toISOString(),
  });
};

module.exports = { getHealth };
