const env = require('../config/env');
const { verifyDatabaseConnection } = require('../config/db');

/**
 * Return backend server and MySQL database connectivity status
 * without exposing credentials or internal details.
 */
const getHealth = async (req, res) => {
  const dbStatus = await verifyDatabaseConnection();
  const isConnected = dbStatus.connected;
  const devWorkspace =
    env.nodeEnv !== 'production' ? req.app.get('devWorkspace') : null;

  const payload = {
    status: isConnected ? 'ok' : 'degraded',
    service: 'loan-pro-backend',
    database: isConnected ? 'connected' : 'unavailable',
    environment: env.nodeEnv,
    timestamp: new Date().toISOString(),
  };

  if (devWorkspace) {
    payload.workspace = {
      role: devWorkspace.role,
      label: devWorkspace.label,
      branch: devWorkspace.branch,
      frontendPort: devWorkspace.frontendPort,
      backendPort: devWorkspace.backendPort,
    };
  }

  res.status(isConnected ? 200 : 503).json(payload);
};

module.exports = { getHealth };
