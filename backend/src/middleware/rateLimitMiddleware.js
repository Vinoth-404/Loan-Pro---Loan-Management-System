const { AppError } = require('../utils/validation');

/**
 * Zero-dependency in-memory fixed-window rate limiter with bounded map size
 * to protect public authentication/registration endpoints from abuse.
 */
function createRateLimiter({
  windowMs = 15 * 60 * 1000,
  max = 30,
  message = 'Too many requests. Please try again later.',
  keyGenerator = (req) => String(req.ip || req.socket?.remoteAddress || 'unknown'),
} = {}) {
  const store = new Map();

  function pruneExpired(now) {
    if (store.size < 1000) return;
    for (const [key, entry] of store.entries()) {
      if (entry.resetAt <= now) {
        store.delete(key);
      }
    }
    if (store.size >= 5000) {
      store.clear();
    }
  }

  return function rateLimiter(req, res, next) {
    const now = Date.now();
    pruneExpired(now);

    const key = keyGenerator(req);
    const existing = store.get(key);
    let entry;

    if (!existing || existing.resetAt <= now) {
      entry = { count: 1, resetAt: now + windowMs };
      store.set(key, entry);
    } else {
      existing.count += 1;
      entry = existing;
    }

    const remaining = Math.max(0, max - entry.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      return next(new AppError(message, 429));
    }

    return next();
  };
}

module.exports = { createRateLimiter };
