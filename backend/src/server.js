const env = require('./config/env');
const {
  verifyDatabaseConnection,
  closeDatabasePool,
} = require('./config/db');
const { initializeDatabaseSchema } = require('./config/schema');
const app = require('./app');

async function startServer() {
  const schemaResult = await initializeDatabaseSchema();
  if (!schemaResult.initialized) {
    console.error(
      `MySQL schema initialization skipped (${schemaResult.code}).`
    );
  }

  const server = app.listen(env.port, () => {
    console.log(
      `Loan Pro backend server running on http://localhost:${env.port} (${env.nodeEnv})`
    );
  });

  const dbStatus = await verifyDatabaseConnection();
  if (dbStatus.connected) {
    console.log('MySQL database connection verified successfully.');
  } else {
    console.error(
      `MySQL database connection unavailable (${dbStatus.code}). Backend is running in degraded mode.`
    );
  }

  const shutdown = async () => {
    server.close(async () => {
      try {
        await closeDatabasePool();
      } catch {
        // Ignore pool close errors during shutdown
      }
      process.exit(0);
    });
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer();
