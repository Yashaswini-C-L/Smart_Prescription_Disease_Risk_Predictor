/**
 * Express Security Middleware Suite
 * Provides standard defensive HTTP headers, recursive input sanitization
 * for request bodies and query parameters, reusable route-param sanitization,
 * and safe HTTP method enforcement.
 *
 * Note: Input sanitization is a defense-in-depth layer and does not replace
 * strict schema/type validation and safe database query construction.
 */

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const isDangerousKey = (key) => {
  return DANGEROUS_KEYS.has(key) || key.startsWith('$') || key.includes('.');
};

/**
 * Applies OWASP-recommended defensive security headers (Helmet-equivalent)
 */
const securityHeaders = (req, res, next) => {
  // Remove server fingerprinting
  res.removeHeader('X-Powered-By');

  // Prevent MIME-sniffing
  res.setHeader('X-Content-Type-Options', 'nosniff');

  // Prevent clickjacking by denying iframe embedding
  res.setHeader('X-Frame-Options', 'DENY');

  // Modern XSS protection standard
  res.setHeader('X-XSS-Protection', '0');

  // Control referrer information
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');

  // Cross-Origin security controls
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');

  // Enforce HTTPS in production via HSTS
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  }

  next();
};

/**
 * Recursively sanitizes objects and arrays by removing prototype-pollution keys
 * (__proto__, constructor, prototype) and MongoDB operator keys ($ or .).
 */
const sanitizeObject = (obj) => {
  if (!obj || typeof obj !== 'object') {
    return obj;
  }

  if (Array.isArray(obj)) {
    return obj.map(sanitizeObject);
  }

  const sanitized = {};
  for (const key of Object.keys(obj)) {
    if (isDangerousKey(key)) {
      continue;
    }
    sanitized[key] = sanitizeObject(obj[key]);
  }
  return sanitized;
};

/**
 * Recursively sanitizes an object/array in-place without reassigning the root reference.
 * Compatible with Express 4.22.3 req.query handling and avoids getter reassignment issues.
 */
const sanitizeInPlace = (obj) => {
  if (!obj || typeof obj !== 'object') {
    return;
  }

  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i += 1) {
      if (obj[i] && typeof obj[i] === 'object') {
        sanitizeInPlace(obj[i]);
      }
    }
    return;
  }

  for (const key of Object.keys(obj)) {
    if (isDangerousKey(key)) {
      delete obj[key];
      continue;
    }
    if (obj[key] && typeof obj[key] === 'object') {
      sanitizeInPlace(obj[key]);
    }
  }
};

/**
 * Application-level middleware to sanitize request bodies and query parameters.
 * Note: Route parameters (req.params) are populated after route matching;
 * use sanitizeParams() on parameterized routes if needed.
 */
const noSqlSanitizer = (req, res, next) => {
  if (req.body && typeof req.body === 'object') {
    req.body = sanitizeObject(req.body);
  }
  if (req.query && typeof req.query === 'object') {
    sanitizeInPlace(req.query);
  }
  next();
};

/**
 * Reusable route-level middleware to sanitize req.params on parameterized routes.
 */
const sanitizeParams = (req, res, next) => {
  if (req.params && typeof req.params === 'object') {
    req.params = sanitizeObject(req.params);
  }
  next();
};

/**
 * Enforces safe HTTP methods and rejects unused or dangerous verbs
 */
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']);

const methodFilter = (req, res, next) => {
  if (!ALLOWED_METHODS.has(req.method)) {
    return res.status(405).json({
      success: false,
      message: `HTTP Method ${req.method} is not supported or allowed`
    });
  }
  next();
};

module.exports = {
  securityHeaders,
  noSqlSanitizer,
  sanitizeParams,
  methodFilter
};
