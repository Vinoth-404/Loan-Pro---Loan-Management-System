const fs = require('fs');
const mysql = require('mysql2/promise');
const env = require('./env');

function buildMysqlConnectionOptions(overrides = {}) {
  const dbConfig = { ...env.db, ...overrides };
  const options = {
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    connectTimeout: dbConfig.connectTimeout,
  };

  if (dbConfig.database !== undefined) {
    options.database = dbConfig.database;
  } else if (dbConfig.name) {
    options.database = dbConfig.name;
  }

  // Prefer TLS/SSL so caching_sha2_password authenticates over an encrypted channel
  if (dbConfig.ssl) {
    const sslOptions = {
      rejectUnauthorized: Boolean(dbConfig.sslRejectUnauthorized),
    };
    if (dbConfig.sslCa) {
      sslOptions.ca = fs.readFileSync(dbConfig.sslCa, 'utf8');
    }
    options.ssl = sslOptions;
  } else if (dbConfig.allowPublicKeyRetrieval) {
    options.allowPublicKeyRetrieval = true;
  }

  return options;
}

const pool = mysql.createPool({
  ...buildMysqlConnectionOptions(),
  waitForConnections: true,
  connectionLimit: env.db.connectionLimit,
  maxIdle: env.db.connectionLimit,
  idleTimeout: 300000,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0,
});

/**
 * Verify MySQL connectivity using a pooled connection without exposing credentials.
 */
async function verifyDatabaseConnection() {
  if (!env.db.user || !env.db.name) {
    return {
      connected: false,
      code: 'DB_CONFIG_INCOMPLETE',
    };
  }

  let connection;
  try {
    connection = await pool.getConnection();
    await connection.ping();
    return { connected: true };
  } catch (error) {
    return {
      connected: false,
      code: error && error.code ? error.code : 'DB_CONNECTION_FAILED',
    };
  } finally {
    if (connection) {
      connection.release();
    }
  }
}

async function closeDatabasePool() {
  await pool.end();
}

module.exports = {
  pool,
  buildMysqlConnectionOptions,
  verifyDatabaseConnection,
  closeDatabasePool,
};
