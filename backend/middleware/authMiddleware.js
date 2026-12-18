const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { getJwtSecret, JWT_CONFIG } = require('../config/jwtConfig');

// Strict 24-character hexadecimal regex for MongoDB ObjectId validation
const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
const AUTH_COOKIE_NAME = 'sp_auth_token';

const extractCookieToken = (cookieHeader) => {
  if (!cookieHeader || typeof cookieHeader !== 'string') {
    return null;
  }
  const pairs = cookieHeader.split(';');
  for (const pair of pairs) {
    const eqIndex = pair.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key !== AUTH_COOKIE_NAME) continue;
    const rawValue = pair.slice(eqIndex + 1).trim();
    if (!rawValue) return null;
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return null;
};

/**
 * Authentication Protection Middleware
 * Verifies JWT tokens (from Authorization Bearer header or HttpOnly sp_auth_token cookie)
 * using strictly matching HS256 algorithm and issuer, validates the subject claim as a
 * strict 24-character hexadecimal MongoDB ObjectId, and distinguishes JWT errors (401)
 * from database lookup errors (forwarded to centralized error handler).
 */
const protect = async (req, res, next) => {
  let token;

  const authHeader = req.headers.authorization;
  if (authHeader && typeof authHeader === 'string') {
    const parts = authHeader.trim().split(/\s+/);
    if (parts.length === 2 && parts[0] === 'Bearer' && parts[1]) {
      token = parts[1];
    }
  }

  if (!token) {
    token = extractCookieToken(req.headers?.cookie);
  }

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized, no token provided'
    });
  }

  let secret;
  try {
    secret = getJwtSecret();
  } catch (configErr) {
    console.error('[Security Configuration Error]', configErr.message);
    return res.status(500).json({
      success: false,
      message: 'Authentication service temporarily unavailable due to a server configuration error'
    });
  }

  // Step 1: Verify JWT signature, algorithm, issuer, and expiration
  let decoded;
  try {
    decoded = jwt.verify(token, secret, {
      algorithms: [JWT_CONFIG.algorithm],
      issuer: JWT_CONFIG.issuer
    });
  } catch (jwtError) {
    if (jwtError.name === 'TokenExpiredError') {
      return res.status(401).json({
        success: false,
        message: 'Session has expired, please log in again'
      });
    }

    return res.status(401).json({
      success: false,
      message: 'Not authorized, invalid token'
    });
  }

  // Step 2: Validate canonical subject claim as strict 24-char hex ObjectId
  const userId = decoded.sub;
  if (!userId || typeof userId !== 'string' || !OBJECT_ID_HEX_REGEX.test(userId)) {
    return res.status(401).json({
      success: false,
      message: 'Not authorized, malformed token payload'
    });
  }

  // Step 3: Confirm user existence in database; forward DB errors to global error handler
  try {
    req.user = await User.findById(userId).select('-password');

    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'User session expired or user no longer exists'
      });
    }

    if (req.user.isActive === false) {
      return res.status(401).json({
        success: false,
        message: 'Account is archived. Please reactivate your account to continue.'
      });
    }

    // Compare JWT tokenVersion against current DB tokenVersion.
    // Legacy tokens without a tokenVersion claim map to version 0, so they only work
    // before the user's first archive/invalidation increments DB tokenVersion >= 1.
    const dbTokenVersion =
      req.user.tokenVersion === undefined || req.user.tokenVersion === null
        ? 0
        : req.user.tokenVersion;

    if (
      typeof dbTokenVersion !== 'number' ||
      !Number.isInteger(dbTokenVersion) ||
      dbTokenVersion < 0
    ) {
      return res.status(401).json({
        success: false,
        message: 'Session has been invalidated, please log in again'
      });
    }

    if (
      decoded.tokenVersion !== undefined &&
      (typeof decoded.tokenVersion !== 'number' ||
        !Number.isInteger(decoded.tokenVersion) ||
        decoded.tokenVersion < 0)
    ) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized, invalid token version'
      });
    }

    const tokenVersion = decoded.tokenVersion === undefined ? 0 : decoded.tokenVersion;
    if (tokenVersion !== dbTokenVersion) {
      return res.status(401).json({
        success: false,
        message: 'Session has been invalidated, please log in again'
      });
    }

    next();
  } catch (dbError) {
    console.error('[Auth Middleware Database Error]', dbError.message);
    return next(dbError);
  }
};

module.exports = { protect, AUTH_COOKIE_NAME, extractCookieToken };
