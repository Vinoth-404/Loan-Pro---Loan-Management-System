const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const apiRoutes = require('./routes');
const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');

const app = express();

const allowedOrigins = env.corsOrigin
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const DEV_LOCAL_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

app.use(
  cors({
    origin(origin, callback) {
      const devWorkspace = app.get('devWorkspace');
      if (devWorkspace && env.nodeEnv !== 'production') {
        if (
          !origin ||
          devWorkspace.allowedDevOrigins.includes(origin) ||
          (allowedOrigins.includes(origin) &&
            !devWorkspace.blockedDevOrigins.includes(origin))
        ) {
          return callback(null, true);
        }
        return callback(null, false);
      }

      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      if (env.nodeEnv !== 'production' && DEV_LOCAL_ORIGIN_REGEX.test(origin)) {
        return callback(null, true);
      }
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-LoanPro-Workspace'],
  })
);

app.use((req, res, next) => {
  const devWorkspace = app.get('devWorkspace');
  if (devWorkspace && env.nodeEnv !== 'production') {
    const requestedWorkspace = String(req.headers['x-loanpro-workspace'] || '')
      .trim()
      .toLowerCase();
    if (requestedWorkspace && requestedWorkspace !== devWorkspace.role) {
      return res.status(403).json({
        message: `Workspace isolation blocked ${requestedWorkspace} frontend request to ${devWorkspace.label} backend (port ${devWorkspace.backendPort}).`,
      });
    }
    const origin = String(req.headers.origin || '').trim();
    if (origin && devWorkspace.blockedDevOrigins.includes(origin)) {
      return res.status(403).json({
        message: `Cross-workspace request from ${origin} is blocked by ${devWorkspace.label} backend.`,
      });
    }
  }
  return next();
});
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true }));

app.use('/api', apiRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
