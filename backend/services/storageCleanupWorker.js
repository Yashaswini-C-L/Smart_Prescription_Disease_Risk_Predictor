const crypto = require('node:crypto');
const {
  DEFAULT_BATCH_LIMIT,
  DEFAULT_LEASE_DURATION_MS,
  processPendingStorageCleanupTasks
} = require('./recordCascadeCleanupService');

const DEFAULT_CLEANUP_INTERVAL_MS = 60 * 1000;
const DEFAULT_INITIAL_DELAY_MS = 5 * 1000;

/**
 * Creates a bounded, non-overlapping background worker for pending StorageCleanupTask retries.
 * Never throws unhandled rejections into the Express event loop and never logs PHI or secrets.
 */
const createStorageCleanupWorker = ({
  runCleanup = processPendingStorageCleanupTasks,
  intervalMs = DEFAULT_CLEANUP_INTERVAL_MS,
  initialDelayMs = DEFAULT_INITIAL_DELAY_MS,
  batchLimit = DEFAULT_BATCH_LIMIT,
  leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
  workerId = `worker-${crypto.randomBytes(8).toString('hex')}`,
  onError = null
} = {}) => {
  const safeIntervalMs = Math.max(25, Number(intervalMs) || DEFAULT_CLEANUP_INTERVAL_MS);
  const safeInitialDelayMs = Math.max(0, Number(initialDelayMs) ?? DEFAULT_INITIAL_DELAY_MS);
  const safeBatchLimit = Math.max(1, Math.min(200, Number(batchLimit) || DEFAULT_BATCH_LIMIT));
  const safeLeaseDurationMs = Math.max(
    5000,
    Number(leaseDurationMs) || DEFAULT_LEASE_DURATION_MS
  );

  let started = false;
  let stopped = false;
  let isRunning = false;
  let inFlightPromise = null;
  let startupTimer = null;
  let intervalTimer = null;

  const logSanitizedError = (err) => {
    const errorName = err?.name || 'WorkerError';
    const errorCode = err?.code !== undefined ? ` (code: ${err.code})` : '';
    console.error(`[Storage Cleanup Worker Error] ${errorName}${errorCode}`);
    if (typeof onError === 'function') {
      try {
        onError(errorName, err?.code);
      } catch {
        // Ignore observer callback errors
      }
    }
  };

  const runOnce = () => {
    if (stopped) {
      return Promise.resolve({ skipped: true, reason: 'stopped' });
    }
    if (isRunning) {
      return Promise.resolve({ skipped: true, reason: 'overlap' });
    }

    isRunning = true;
    const promise = (async () => {
      try {
        const outcome = await runCleanup({
          limit: safeBatchLimit,
          leaseDurationMs: safeLeaseDurationMs,
          workerId,
          now: new Date()
        });
        return { skipped: false, ...outcome };
      } catch (err) {
        logSanitizedError(err);
        return { skipped: false, error: true };
      } finally {
        isRunning = false;
        inFlightPromise = null;
      }
    })();

    inFlightPromise = promise;
    return promise;
  };

  const start = () => {
    if (started && !stopped) {
      return controller;
    }

    started = true;
    stopped = false;

    startupTimer = setTimeout(() => {
      startupTimer = null;
      if (!stopped) {
        runOnce();
      }
    }, safeInitialDelayMs);
    if (startupTimer.unref) {
      startupTimer.unref();
    }

    intervalTimer = setInterval(() => {
      if (!stopped) {
        runOnce();
      }
    }, safeIntervalMs);
    if (intervalTimer.unref) {
      intervalTimer.unref();
    }

    return controller;
  };

  const stop = async ({ waitForInFlight = true } = {}) => {
    stopped = true;
    started = false;

    if (startupTimer) {
      clearTimeout(startupTimer);
      startupTimer = null;
    }
    if (intervalTimer) {
      clearInterval(intervalTimer);
      intervalTimer = null;
    }

    if (waitForInFlight && inFlightPromise) {
      await inFlightPromise;
    }
  };

  const getState = () => ({
    started,
    stopped,
    isRunning,
    hasStartupTimer: Boolean(startupTimer),
    hasIntervalTimer: Boolean(intervalTimer),
    workerId
  });

  const controller = {
    start,
    stop,
    runOnce,
    getState
  };

  return controller;
};

module.exports = {
  DEFAULT_CLEANUP_INTERVAL_MS,
  DEFAULT_INITIAL_DELAY_MS,
  createStorageCleanupWorker
};
