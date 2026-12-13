const mongoose = require('mongoose');

const nativeStartSession = mongoose.startSession;

const TRANSACTION_UNSUPPORTED_MESSAGE_REGEX =
  /transaction numbers are only allowed on a replica set member or mongos|transactions are not supported|this mongodb deployment does not support retryable writes|retryable writes are not supported|sessions are not supported/i;

const isTransactionUnsupportedError = (error) => {
  if (!error) return false;
  const message = typeof error.message === 'string' ? error.message : '';
  if (!TRANSACTION_UNSUPPORTED_MESSAGE_REGEX.test(message)) {
    return false;
  }
  if (error.code !== undefined && error.code !== 20) {
    return false;
  }
  return true;
};

const isTransientTransactionError = (error) => {
  if (!error) return false;
  if (error.code === 112 || error.codeName === 'WriteConflict') {
    return true;
  }
  if (Array.isArray(error.errorLabels) && error.errorLabels.includes('TransientTransactionError')) {
    return true;
  }
  return false;
};

const executeWithTransactionAttempts = async (
  transactionalWork,
  { maxRetries = 2, allowFallback = false } = {}
) => {
  const shouldAttemptTransaction =
    mongoose.connection?.readyState === 1 || mongoose.startSession !== nativeStartSession;

  if (!shouldAttemptTransaction) {
    if (!allowFallback) {
      const txUnavailableErr = new Error(
        'MongoDB transactions are required for this operation but no active replica-set session is available'
      );
      txUnavailableErr.codeName = 'TransactionRequired';
      throw txUnavailableErr;
    }
    return { attempted: false, fallbackRequired: true };
  }

  let attempt = 0;

  while (attempt <= maxRetries) {
    let session = null;
    let fallbackRequired = false;

    try {
      session = await mongoose.startSession();
      session.startTransaction();

      const result = await transactionalWork(session);
      await session.commitTransaction();
      return { attempted: true, fallbackRequired: false, result };
    } catch (txError) {
      if (session) {
        await session.abortTransaction().catch(() => {});
      }

      if (allowFallback && isTransactionUnsupportedError(txError)) {
        fallbackRequired = true;
      } else if (isTransientTransactionError(txError) && attempt < maxRetries) {
        attempt += 1;
        continue;
      } else {
        throw txError;
      }
    } finally {
      if (session) {
        await session.endSession().catch(() => {});
      }
    }

    if (fallbackRequired) {
      return { attempted: true, fallbackRequired: true };
    }
  }

  return { attempted: true, fallbackRequired: true };
};

/**
 * Executes `transactionalWork(session)` inside a MongoDB transaction when supported,
 * retrying transient write conflicts. If transactions are unsupported by the MongoDB
 * deployment (or unavailable in disconnected unit tests), falls back to `fallbackWork()`.
 */
const runWithTransactionOrFallback = async (
  transactionalWork,
  fallbackWork,
  { maxRetries = 2 } = {}
) => {
  const txOutcome = await executeWithTransactionAttempts(transactionalWork, {
    maxRetries,
    allowFallback: true
  });

  if (!txOutcome.fallbackRequired) {
    return { result: txOutcome.result, usedTransaction: true };
  }

  const result = await fallbackWork();
  return { result, usedTransaction: false };
};

/**
 * Executes `transactionalWork(session)` strictly inside a MongoDB transaction.
 * Never falls back to non-transactional execution when transactions are unavailable.
 */
const runRequiredTransaction = async (transactionalWork, { maxRetries = 2 } = {}) => {
  const txOutcome = await executeWithTransactionAttempts(transactionalWork, {
    maxRetries,
    allowFallback: false
  });
  return { result: txOutcome.result, usedTransaction: true };
};

module.exports = {
  isTransactionUnsupportedError,
  isTransientTransactionError,
  runWithTransactionOrFallback,
  runRequiredTransaction
};
