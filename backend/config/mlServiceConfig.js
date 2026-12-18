/**
 * ML Service Security & Configuration Validation
 * Enforces mandatory shared-secret configuration in production without
 * hardcoded fallbacks or placeholder values.
 */

const ML_SECRET_HEADER = 'X-ML-Service-Secret';

const KNOWN_INSECURE_ML_SECRETS = new Set([
  'your_ml_service_secret_change_in_production',
  'your_ml_service_secret_key_change_in_production',
  'changeme',
  'secret',
  'ml_service_secret'
]);

const isProductionRuntime = () =>
  process.env.NODE_ENV === 'production' ||
  String(process.env.RENDER || '').trim().toLowerCase() === 'true';

/**
 * Validates the backend-to-ML shared secret.
 * @param {string} secret
 * @param {{ isProduction?: boolean }} options
 * @returns {string}
 */
const validateMlServiceSecret = (
  secret,
  { isProduction = isProductionRuntime() } = {}
) => {
  if (secret === undefined || secret === null || typeof secret !== 'string') {
    throw new Error(
      '[FATAL CONFIGURATION ERROR] ML_SERVICE_SECRET environment variable is missing.'
    );
  }

  const trimmed = secret.trim();
  if (trimmed.length === 0) {
    throw new Error(
      '[FATAL CONFIGURATION ERROR] ML_SERVICE_SECRET environment variable is empty.'
    );
  }

  if (isProduction && KNOWN_INSECURE_ML_SECRETS.has(trimmed.toLowerCase())) {
    throw new Error(
      '[FATAL CONFIGURATION ERROR] ML_SERVICE_SECRET is set to an insecure placeholder value.'
    );
  }

  return trimmed;
};

/**
 * Retrieves the validated ML service shared secret from process.env.
 * @returns {string}
 */
const getMlServiceSecret = () => validateMlServiceSecret(process.env.ML_SERVICE_SECRET);

/**
 * Validates ML service configuration before server startup.
 * Fails closed in production if ML_SERVICE_SECRET is missing, empty, or placeholder.
 */
const validateMlServiceConfig = ({ isProduction = isProductionRuntime() } = {}) => {
  const configuredUrl = process.env.ML_SERVICE_URL;
  if (configuredUrl !== undefined && String(configuredUrl).trim() !== '') {
    try {
      const parsed = new URL(String(configuredUrl).trim());
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('Unsupported protocol');
      }
    } catch {
      throw new Error(
        '[FATAL CONFIGURATION ERROR] ML_SERVICE_URL must be a valid HTTP or HTTPS URL.'
      );
    }
  }

  if (isProduction) {
    validateMlServiceSecret(process.env.ML_SERVICE_SECRET, { isProduction: true });
  }

  return { valid: true };
};

module.exports = {
  ML_SECRET_HEADER,
  KNOWN_INSECURE_ML_SECRETS,
  isProductionRuntime,
  validateMlServiceSecret,
  getMlServiceSecret,
  validateMlServiceConfig
};
