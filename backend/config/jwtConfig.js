/**
 * JWT Security Configuration
 * Strictly enforces explicit cryptographic signing algorithms (HS256),
 * mandatory secret configuration across all environments, and minimum
 * 32-character entropy requirements without any hardcoded fallbacks.
 */

const KNOWN_INSECURE_SECRETS = new Set([
  'dev_secret_key_smart_prescription_2026_jwt_token_secure',
  'your_jwt_secret_key_change_in_production',
  'secret',
  'jwt_secret',
  'changeme',
  '12345678901234567890123456789012'
]);

/**
 * Validates a given JWT secret string
 * @param {string} secret
 * @returns {string} The trimmed valid secret
 * @throws {Error} If secret is missing, empty, too short, or an insecure placeholder
 */
const validateJwtSecret = (secret) => {
  if (secret === undefined || secret === null || typeof secret !== 'string') {
    throw new Error(
      '[FATAL CONFIGURATION ERROR] JWT_SECRET environment variable is missing. Authentication requires an explicitly configured secret in all environments.'
    );
  }

  const trimmed = secret.trim();

  if (trimmed.length === 0) {
    throw new Error(
      '[FATAL CONFIGURATION ERROR] JWT_SECRET environment variable is empty. A non-empty secret of at least 32 characters is required.'
    );
  }

  if (trimmed.length < 32) {
    throw new Error(
      `[FATAL CONFIGURATION ERROR] JWT_SECRET is cryptographically weak (${trimmed.length} characters). It must be at least 32 characters long.`
    );
  }

  if (KNOWN_INSECURE_SECRETS.has(trimmed.toLowerCase())) {
    throw new Error(
      '[FATAL CONFIGURATION ERROR] JWT_SECRET is set to an insecure default or placeholder value. A unique, random secret of at least 32 characters is required.'
    );
  }

  return trimmed;
};

/**
 * Retrieves the validated JWT secret from the environment
 * @returns {string} The validated secret
 */
const getJwtSecret = () => {
  return validateJwtSecret(process.env.JWT_SECRET);
};

/**
 * Validates that current runtime configuration is valid before starting servers or workers
 */
const validateJwtConfig = () => {
  validateJwtSecret(process.env.JWT_SECRET);
  return { valid: true };
};

const JWT_CONFIG = {
  algorithm: 'HS256',
  issuer: 'smart-prescription-api',
  expiresIn: process.env.JWT_EXPIRES_IN || '7d'
};

module.exports = {
  validateJwtSecret,
  getJwtSecret,
  validateJwtConfig,
  JWT_CONFIG
};
