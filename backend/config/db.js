const mongoose = require('mongoose');

/**
 * Establishes connection to MongoDB using an explicitly configured MONGODB_URI.
 * Fails safely by logging a sanitized error and rethrowing on missing configuration or connection failure.
 */
const connectDB = async () => {
  const uri = process.env.MONGODB_URI;

  if (!uri || typeof uri !== 'string' || uri.trim().length === 0) {
    const configError = new Error(
      '[FATAL CONFIGURATION ERROR] MONGODB_URI environment variable is missing or empty. Database connection cannot be established.'
    );
    console.error(configError.message);
    throw configError;
  }

  try {
    const conn = await mongoose.connect(uri.trim());
    console.log(`[Database] MongoDB Connected: ${conn.connection.host}`);
    return conn;
  } catch (error) {
    // Log a generic failure message with safe diagnostic metadata only (never raw error.message, URI, or credentials)
    const errorName = error?.name || 'DatabaseError';
    const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
    console.error(`[Database Error] Failed to connect to MongoDB: ${errorName}${errorCode}`);
    throw error;
  }
};

module.exports = connectDB;
