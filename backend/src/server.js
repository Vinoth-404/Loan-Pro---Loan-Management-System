const env = require('./config/env');
const {
  resolveDevWorkspaceProfile,
  checkPortInUse,
  logBackendStartupBanner,
} = require('./config/devWorkspace');
const {
  verifyDatabaseConnection,
  closeDatabasePool,
} = require('./config/db');
const { initializeDatabaseSchema } = require('./config/schema');
const app = require('./app');

async function startServer() {
  let listenPort = env.port;
  let workspaceProfile = null;

  if (env.nodeEnv !== 'production') {
    workspaceProfile = resolveDevWorkspaceProfile({
      configuredPort: env.port,
      configuredCorsOrigin: env.corsOrigin,
    });
    listenPort = workspaceProfile.backendPort;
    logBackendStartupBanner(workspaceProfile, env.nodeEnv);

    const portInUse = await checkPortInUse(listenPort);
    if (portInUse) {
      console.error(
        `[PORT CONFLICT] Backend port ${listenPort} for ${workspaceProfile.label} is already in use. Stop the conflicting process before starting this server.`
      );
      process.exit(1);
    }

    app.set('devWorkspace', workspaceProfile);
  }

  const schemaResult = await initializeDatabaseSchema();
  if (!schemaResult.initialized) {
    console.error(
      `MySQL schema initialization skipped (${schemaResult.code}).`
    );
  }

  const server = app.listen(listenPort, () => {
    console.log(
      `Loan Pro backend server running on http://localhost:${listenPort} (${env.nodeEnv})`
    );
  });

  server.on('error', (error) => {
    if (error && error.code === 'EADDRINUSE') {
      console.error(
        `[PORT CONFLICT] Backend port ${listenPort} is already in use.`
      );
      process.exit(1);
    }
    throw error;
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
