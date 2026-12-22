const zlib = require('zlib');
const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const apiRoutes = require('./routes');
const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');

const app = express();

function compressApiResponses(req, res, next) {
  if (req.method === 'HEAD') return next();
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding)) return next();

  const origSend = res.send.bind(res);
  res.send = function compressedSend(body) {
    if (
      res.headersSent ||
      body === undefined ||
      body === null ||
      res.getHeader('Content-Encoding')
    ) {
      return origSend(body);
    }

    const contentType = String(res.getHeader('Content-Type') || '');
    const isCompressibleType =
      !contentType ||
      /^(application\/json|text\/|application\/javascript)/i.test(contentType);
    if (!isCompressibleType) {
      return origSend(body);
    }

    const buf = Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
    if (buf.length < 1024) {
      return origSend(body);
    }

    zlib.gzip(buf, { level: 6 }, (err, compressed) => {
      if (err || res.headersSent) {
        return origSend(body);
      }
      res.vary('Accept-Encoding');
      res.setHeader('Content-Encoding', 'gzip');
      res.removeHeader('Content-Length');
      return res.end(compressed);
    });
    return res;
  };
  return next();
}

const allowedOrigins = env.corsOrigin
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

const DEV_LOCAL_ORIGIN_REGEX = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

app.use(
  cors({
    origin(origin, callback) {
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
    allowedHeaders: ['Content-Type', 'Authorization'],
  })
);
app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true }));
app.use('/api', compressApiResponses);

app.use('/api', apiRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
