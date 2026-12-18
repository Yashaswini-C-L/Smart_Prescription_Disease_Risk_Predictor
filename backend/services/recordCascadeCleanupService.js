const crypto = require('node:crypto');
const mongoose = require('mongoose');
const MedicalRecord = require('../models/MedicalRecord');
const StorageCleanupTask = require('../models/StorageCleanupTask');
const { deleteFileFromGridFS } = require('./fileStorageService');
const { safeUnlinkUpload } = require('../middleware/uploadMiddleware');

const MAX_CLEANUP_ATTEMPTS = 10;
const BASE_RETRY_DELAY_MS = 30 * 1000;
const MAX_RETRY_DELAY_MS = 60 * 60 * 1000;
const DEFAULT_BATCH_LIMIT = 50;
const DEFAULT_LEASE_DURATION_MS = 2 * 60 * 1000;
const INITIAL_PHASE2_LEASE_MS = 60 * 1000;

const nativeRecordFind = MedicalRecord.find;
const nativeRecordDeleteMany = MedicalRecord.deleteMany;
const nativeTaskInsertMany = StorageCleanupTask.insertMany;
const nativeTaskFind = StorageCleanupTask.find;
const nativeTaskFindOneAndUpdate = StorageCleanupTask.findOneAndUpdate;
const nativeTaskDeleteMany = StorageCleanupTask.deleteMany;
const nativeTaskUpdateOne = StorageCleanupTask.updateOne;

const buildRecordOwnershipFilter = (userId, ownedProfileIds = []) => {
  const clauses = [];
  if (userId) {
    clauses.push({ accountOwnerId: userId });
    clauses.push({ userId });
  }
  if (Array.isArray(ownedProfileIds) && ownedProfileIds.length > 0) {
    clauses.push({ patientProfileId: { $in: ownedProfileIds } });
  }
  if (clauses.length === 0) {
    return null;
  }
  return clauses.length === 1 ? clauses[0] : { $or: clauses };
};

const shouldRunRecordCascadeCleanup = (RecordModel) =>
  mongoose.connection?.readyState === 1 ||
  RecordModel.find !== nativeRecordFind ||
  RecordModel.deleteMany !== nativeRecordDeleteMany;

const shouldUseOutboxForInsert = (TaskModel) =>
  mongoose.connection?.readyState === 1 || TaskModel.insertMany !== nativeTaskInsertMany;

const shouldUseOutboxForPostCommit = (TaskModel) =>
  mongoose.connection?.readyState === 1 ||
  TaskModel.deleteMany !== nativeTaskDeleteMany ||
  TaskModel.updateOne !== nativeTaskUpdateOne ||
  TaskModel.findOneAndUpdate !== nativeTaskFindOneAndUpdate ||
  TaskModel.find !== nativeTaskFind;

const resolveRecordQuery = async (RecordModel, filter, session) => {
  let query = RecordModel.find(filter, 'gridFsFileId storageKey', { session });
  if (query && typeof query.select === 'function') {
    query = query.select('+gridFsFileId +storageKey');
  }
  if (query && typeof query.lean === 'function') {
    query = query.lean();
  }
  const results = await query;
  return Array.isArray(results) ? results : [];
};

const extractUniqueStorageTargets = (records = []) => {
  const gridFsMap = new Map();
  const diskKeys = new Set();

  for (const record of records) {
    if (!record || typeof record !== 'object') continue;
    if (record.gridFsFileId) {
      gridFsMap.set(String(record.gridFsFileId), record.gridFsFileId);
    }
    if (typeof record.storageKey === 'string' && record.storageKey.trim()) {
      diskKeys.add(record.storageKey.trim());
    }
  }

  return {
    gridFsFileIds: Array.from(gridFsMap.values()),
    storageKeys: Array.from(diskKeys)
  };
};

const computeNextRetryDate = (attempts, now = new Date()) => {
  const exponent = Math.max(0, Number(attempts) - 1);
  const delayMs = Math.min(MAX_RETRY_DELAY_MS, BASE_RETRY_DELAY_MS * 2 ** exponent);
  return new Date(now.getTime() + delayMs);
};

const isTerminalCleanupResult = (result) => {
  if (result === undefined || result === null) {
    return true;
  }
  return result.status === 'deleted' || result.status === 'missing' || result.status === 'invalid';
};

const executeStorageTargetsCleanup = async ({
  targets,
  deleteGridFsFile,
  unlinkDiskFile,
  TaskModel
}) => {
  const completedTaskIds = [];
  const failedUpdates = [];

  await Promise.allSettled(
    targets.map(async (target) => {
      try {
        const result =
          target.storageType === 'gridfs'
            ? await deleteGridFsFile(target.gridFsFileId)
            : await unlinkDiskFile(target.storageKey);

        if (isTerminalCleanupResult(result)) {
          if (target._id) {
            completedTaskIds.push(target._id);
          }
          return;
        }

        const errorCode =
          result?.errorCode || result?.errorName || result?.status || 'StorageCleanupIncomplete';
        if (target._id) {
          failedUpdates.push({ target, errorCode: String(errorCode).slice(0, 60) });
        }
      } catch (err) {
        const errorName = err?.name || 'StorageCleanupError';
        const errorCode = err?.code !== undefined ? `${errorName}:${err.code}` : errorName;
        console.error(`[Storage Cleanup Error] ${target.storageType}: ${errorName}`);
        if (target._id) {
          failedUpdates.push({ target, errorCode: String(errorCode).slice(0, 60) });
        }
      }
    })
  );

  if (!shouldUseOutboxForPostCommit(TaskModel)) {
    return {
      completedCount: completedTaskIds.length,
      failedCount: failedUpdates.length
    };
  }

  try {
    if (completedTaskIds.length > 0) {
      await TaskModel.deleteMany({ _id: { $in: completedTaskIds } });
    }

    const now = new Date();
    for (const { target, errorCode } of failedUpdates) {
      const nextAttempts = (Number(target.attempts) || 0) + 1;
      const exhausted = nextAttempts >= MAX_CLEANUP_ATTEMPTS;
      const updateFilter = target.leaseOwner
        ? { _id: target._id, leaseOwner: target.leaseOwner }
        : { _id: target._id };
      await TaskModel.updateOne(
        updateFilter,
        {
          $set: {
            attempts: nextAttempts,
            status: exhausted ? 'failed' : 'pending',
            nextRetryAt: computeNextRetryDate(nextAttempts, now),
            leaseOwner: '',
            leaseExpiresAt: null,
            lastErrorCode: errorCode
          }
        }
      );
    }
  } catch (outboxErr) {
    console.error(`[Storage Outbox Update Error] ${outboxErr?.name || 'OutboxError'}`);
  }

  return {
    completedCount: completedTaskIds.length,
    failedCount: failedUpdates.length
  };
};

/**
 * Factory for the two-phase MedicalRecord + GridFS/disk account cascade cleanup handler.
 * Phase 1 deletes MedicalRecord metadata and queues outbox tasks inside the MongoDB transaction.
 * Phase 2 deletes GridFS & disk binaries strictly post-commit.
 */
const createMedicalRecordCascadeCleanup = ({
  RecordModel = MedicalRecord,
  TaskModel = StorageCleanupTask,
  deleteGridFsFile = deleteFileFromGridFS,
  unlinkDiskFile = safeUnlinkUpload
} = {}) => {
  return async ({ userId, ownedProfileIds = [], session, registerPostCommitTask }) => {
    if (!shouldRunRecordCascadeCleanup(RecordModel)) {
      return { skipped: true };
    }

    const ownershipFilter = buildRecordOwnershipFilter(userId, ownedProfileIds);
    if (!ownershipFilter) {
      return { deletedRecordCount: 0, queuedFilesCount: 0 };
    }

    // Phase 1: Capture GridFS/disk references and delete MedicalRecord rows transactionally
    const recordsToDelete = await resolveRecordQuery(RecordModel, ownershipFilter, session);
    const { gridFsFileIds, storageKeys } = extractUniqueStorageTargets(recordsToDelete);

    const deleteResult = await RecordModel.deleteMany(ownershipFilter, { session });

    const initialLeaseOwner = `phase2-${crypto.randomBytes(6).toString('hex')}`;
    const initialLeaseExpiry = new Date(Date.now() + INITIAL_PHASE2_LEASE_MS);
    const outboxPayloads = [
      ...gridFsFileIds.map((gridFsFileId) => ({
        storageType: 'gridfs',
        gridFsFileId,
        storageKey: '',
        status: 'pending',
        attempts: 0,
        leaseOwner: initialLeaseOwner,
        leaseExpiresAt: initialLeaseExpiry
      })),
      ...storageKeys.map((storageKey) => ({
        storageType: 'disk',
        gridFsFileId: null,
        storageKey,
        status: 'pending',
        attempts: 0,
        leaseOwner: initialLeaseOwner,
        leaseExpiresAt: initialLeaseExpiry
      }))
    ];

    let targetsToClean = outboxPayloads;
    if (outboxPayloads.length > 0 && shouldUseOutboxForInsert(TaskModel)) {
      const inserted = await TaskModel.insertMany(outboxPayloads, { session });
      if (Array.isArray(inserted) && inserted.length > 0) {
        targetsToClean = inserted.map((doc) =>
          typeof doc.toObject === 'function' ? doc.toObject() : doc
        );
      }
    }

    // Phase 2: Delete actual binary files ONLY after the MongoDB transaction commits
    if (targetsToClean.length > 0 && typeof registerPostCommitTask === 'function') {
      registerPostCommitTask(() =>
        executeStorageTargetsCleanup({
          targets: targetsToClean,
          deleteGridFsFile,
          unlinkDiskFile,
          TaskModel
        })
      );
    }

    return {
      deletedRecordCount: Number(deleteResult?.deletedCount) || 0,
      queuedFilesCount: targetsToClean.length
    };
  };
};

const claimPendingStorageTasks = async ({
  TaskModel,
  limit = DEFAULT_BATCH_LIMIT,
  now = new Date(),
  leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
  workerId = `worker-${crypto.randomBytes(8).toString('hex')}`
}) => {
  const safeLimit = Math.max(1, Math.min(200, Number(limit) || DEFAULT_BATCH_LIMIT));
  const safeLeaseMs = Math.max(5000, Number(leaseDurationMs) || DEFAULT_LEASE_DURATION_MS);

  // Prefer atomic findOneAndUpdate claim/lease so multiple Render instances never claim the same task.
  if (typeof TaskModel.findOneAndUpdate === 'function') {
    const claimed = [];
    const leaseExpiresAt = new Date(now.getTime() + safeLeaseMs);
    const claimQuery = {
      status: 'pending',
      attempts: { $lt: MAX_CLEANUP_ATTEMPTS },
      nextRetryAt: { $lte: now },
      $or: [
        { leaseExpiresAt: null },
        { leaseExpiresAt: { $exists: false } },
        { leaseExpiresAt: { $lte: now } }
      ]
    };

    for (let i = 0; i < safeLimit; i += 1) {
      let query = TaskModel.findOneAndUpdate(
        claimQuery,
        {
          $set: {
            leaseOwner: workerId,
            leaseExpiresAt
          }
        },
        {
          sort: { nextRetryAt: 1, createdAt: 1 },
          new: true
        }
      );
      if (query && typeof query.lean === 'function') {
        query = query.lean();
      }
      const doc = await query;
      if (!doc) break;
      claimed.push(typeof doc.toObject === 'function' ? doc.toObject() : doc);
    }

    return claimed;
  }

  // Fallback for lightweight unit-test doubles without findOneAndUpdate
  let query = TaskModel.find({
    status: 'pending',
    attempts: { $lt: MAX_CLEANUP_ATTEMPTS },
    nextRetryAt: { $lte: now }
  });
  if (query && typeof query.sort === 'function') {
    query = query.sort({ nextRetryAt: 1, createdAt: 1 });
  }
  if (query && typeof query.limit === 'function') {
    query = query.limit(safeLimit);
  }
  if (query && typeof query.lean === 'function') {
    query = query.lean();
  }

  const pendingTasks = await query;
  return Array.isArray(pendingTasks) ? pendingTasks : [];
};

/**
 * Retries pending post-commit storage cleanup tasks persisted in StorageCleanupTask.
 * Uses bounded batches and atomic lease claiming when supported by TaskModel.
 */
const processPendingStorageCleanupTasks = async ({
  TaskModel = StorageCleanupTask,
  deleteGridFsFile = deleteFileFromGridFS,
  unlinkDiskFile = safeUnlinkUpload,
  limit = DEFAULT_BATCH_LIMIT,
  now = new Date(),
  leaseDurationMs = DEFAULT_LEASE_DURATION_MS,
  workerId = `worker-${crypto.randomBytes(8).toString('hex')}`
} = {}) => {
  if (!shouldUseOutboxForPostCommit(TaskModel)) {
    return { processedCount: 0, completedCount: 0, failedCount: 0 };
  }

  const claimedTasks = await claimPendingStorageTasks({
    TaskModel,
    limit,
    now,
    leaseDurationMs,
    workerId
  });

  if (!Array.isArray(claimedTasks) || claimedTasks.length === 0) {
    return { processedCount: 0, completedCount: 0, failedCount: 0 };
  }

  const outcome = await executeStorageTargetsCleanup({
    targets: claimedTasks,
    deleteGridFsFile,
    unlinkDiskFile,
    TaskModel
  });

  return {
    processedCount: claimedTasks.length,
    ...outcome
  };
};

const cleanupMedicalRecordsForAccount = createMedicalRecordCascadeCleanup();

module.exports = {
  MAX_CLEANUP_ATTEMPTS,
  DEFAULT_BATCH_LIMIT,
  DEFAULT_LEASE_DURATION_MS,
  buildRecordOwnershipFilter,
  extractUniqueStorageTargets,
  createMedicalRecordCascadeCleanup,
  cleanupMedicalRecordsForAccount,
  claimPendingStorageTasks,
  processPendingStorageCleanupTasks
};
