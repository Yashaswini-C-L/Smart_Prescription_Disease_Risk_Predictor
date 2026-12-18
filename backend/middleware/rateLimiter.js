/**
 * In-Memory Rate Limiting Middleware
 * Protects authentication endpoints from automated brute-force, credential stuffing,
 * and denial-of-service attempts without introducing external dependencies.
 */

const normalizeClientIp = (rawIp) => {
  if (!rawIp || typeof rawIp !== 'string') {
    return 'unknown';
  }
  const trimmed = rawIp.trim();
  if (!trimmed) {
    return 'unknown';
  }
  return trimmed.startsWith('::ffff:') ? trimmed.slice(7) : trimmed;
};

const createRateLimiter = ({
  windowMs = 15 * 60 * 1000, // 15 minutes default
  max = 100,                  // max requests per windowMs
  message = 'Too many requests from this IP. Please try again later.',
  // Use Express-resolved req.ip (respects app 'trust proxy' hop limit) or socket address;
  // never read raw unvalidated X-Forwarded-For headers directly to prevent spoofing.
  keyGenerator = (req) => normalizeClientIp(req.ip || req.socket?.remoteAddress)
}) => {
  const hits = new Map();

  // Periodic cleanup of expired IP buckets to prevent memory leaks
  const cleanupInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, record] of hits.entries()) {
      if (now > record.resetTime) {
        hits.delete(key);
      }
    }
  }, Math.min(windowMs, 60000));

  // Ensure timer does not prevent process exit during tests
  if (cleanupInterval.unref) {
    cleanupInterval.unref();
  }

  return (req, res, next) => {
    const key = keyGenerator(req);
    const now = Date.now();

    let record = hits.get(key);

    if (!record || now > record.resetTime) {
      record = {
        count: 1,
        resetTime: now + windowMs
      };
      hits.set(key, record);
    } else {
      record.count += 1;
    }

    const timeRemaining = Math.max(0, Math.ceil((record.resetTime - now) / 1000));
    res.setHeader('X-RateLimit-Limit', max);
    res.setHeader('X-RateLimit-Remaining', Math.max(0, max - record.count));
    res.setHeader('X-RateLimit-Reset', Math.ceil(record.resetTime / 1000));

    if (record.count > max) {
      res.setHeader('Retry-After', timeRemaining);
      return res.status(429).json({
        success: false,
        message,
        retryAfterSeconds: timeRemaining
      });
    }

    next();
  };
};

// Sensitive endpoint limiters
const loginLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 10,                   // 10 login attempts per 15 min per IP
  message: 'Too many login attempts. Please wait 15 minutes before trying again.'
});

const registerLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10,                  // 10 account registrations per hour per IP
  message: 'Too many accounts registered from this network. Please try again later.'
});

const apiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: 'Too many requests sent to the API. Please slow down.'
});

const deleteAccountLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,                   // 5 account deletion attempts per 15 min per IP
  message: 'Too many account deletion attempts. Please wait 15 minutes before trying again.'
});

const archiveAccountLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,                   // 5 account archival attempts per 15 min per IP
  message: 'Too many account archive attempts. Please wait 15 minutes before trying again.'
});

const reactivateAccountLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minutes
  max: 5,                   // 5 account reactivation attempts per 15 min per IP
  message: 'Too many account reactivation attempts. Please wait 15 minutes before trying again.'
});

module.exports = {
  createRateLimiter,
  loginLimiter,
  registerLimiter,
  apiLimiter,
  deleteAccountLimiter,
  archiveAccountLimiter,
  reactivateAccountLimiter
};
