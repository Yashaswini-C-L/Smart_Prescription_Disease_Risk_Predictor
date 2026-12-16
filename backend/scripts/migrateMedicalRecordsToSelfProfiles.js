/**
 * Idempotent Migration Script: Legacy MedicalRecords -> Owner Active 'self' PatientProfile
 *
 * Safely backfills `accountOwnerId` and `patientProfileId` on existing MedicalRecord documents
 * without removing or altering clinical data, and assigns legacy records ONLY to their owner's
 * active `self` PatientProfile (never to parent, child, sibling, or other family profiles).
 *
 * Usage:
 *   node scripts/migrateMedicalRecordsToSelfProfiles.js                        # Dry run all records (default)
 *   node scripts/migrateMedicalRecordsToSelfProfiles.js --user-id <objectId>   # Dry run single owner
 *   node scripts/migrateMedicalRecordsToSelfProfiles.js --apply                # Apply migration for all records
 *   node scripts/migrateMedicalRecordsToSelfProfiles.js --user-id <objectId> --apply
 */

const path = require('path');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const connectDB = require('../config/db');
const MedicalRecord = require('../models/MedicalRecord');
const PatientProfile = require('../models/PatientProfile');

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

const parseCliArgs = (argv = process.argv.slice(2)) => {
  let apply = false;
  let userId = null;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') {
      apply = true;
    } else if (arg === '--user-id') {
      const nextVal = argv[i + 1];
      if (!nextVal || nextVal.startsWith('--')) {
        throw new Error('Missing value for --user-id argument');
      }
      userId = nextVal.trim();
      i += 1;
    } else if (arg.startsWith('--user-id=')) {
      const val = arg.slice('--user-id='.length).trim();
      if (!val) {
        throw new Error('Missing value for --user-id argument');
      }
      userId = val;
    }
  }

  if (userId !== null && !OBJECT_ID_HEX_REGEX.test(userId)) {
    throw new Error('Invalid --user-id: must be a 24-character hexadecimal MongoDB ObjectId');
  }

  return { apply, userId };
};

const buildScopeFilter = (userId = null) => {
  if (!userId) {
    return {};
  }
  return {
    $or: [{ accountOwnerId: userId }, { userId }]
  };
};

const MISSING_OWNERSHIP_FILTER = {
  $or: [
    { accountOwnerId: { $exists: false } },
    { accountOwnerId: null },
    { patientProfileId: { $exists: false } },
    { patientProfileId: null }
  ]
};

const HAS_BOTH_OWNERSHIP_FILTER = {
  accountOwnerId: { $exists: true, $ne: null },
  patientProfileId: { $exists: true, $ne: null }
};

const combineFilters = (...filters) => {
  const nonEmpty = filters.filter((f) => f && Object.keys(f).length > 0);
  if (nonEmpty.length === 0) return {};
  if (nonEmpty.length === 1) return nonEmpty[0];
  return { $and: nonEmpty };
};

const isValidSelfProfile = (profile, expectedOwnerId) =>
  Boolean(
    profile &&
      profile._id &&
      profile.relationship === 'self' &&
      profile.isActive === true &&
      String(profile.accountOwnerId) === String(expectedOwnerId)
  );

const updateGridFsFileMetadata = async (gridFsFileId, accountOwnerId, patientProfileId) => {
  if (
    !gridFsFileId ||
    mongoose.connection?.readyState !== 1 ||
    !mongoose.connection?.db
  ) {
    return;
  }

  try {
    const fileObjectId =
      gridFsFileId instanceof mongoose.Types.ObjectId
        ? gridFsFileId
        : new mongoose.Types.ObjectId(String(gridFsFileId));

    await mongoose.connection.db.collection('medicalRecords.files').updateOne(
      { _id: fileObjectId },
      {
        $set: {
          'metadata.userId': String(accountOwnerId),
          'metadata.accountOwnerId': String(accountOwnerId),
          'metadata.patientProfileId': String(patientProfileId)
        }
      }
    );
  } catch (gridErr) {
    const errorName = gridErr?.name || 'GridFSMetadataError';
    console.error(`[Migration Warning] GridFS metadata backfill skipped: ${errorName}`);
  }
};

/**
 * Runs the legacy MedicalRecord -> active Self PatientProfile migration.
 * Defaults to dry-run (`apply = false`) unless explicitly invoked with `{ apply: true }`.
 */
const migrateMedicalRecordsToSelfProfiles = async ({ apply = false, userId = null } = {}) => {
  let normalizedUserId = null;

  if (userId !== undefined && userId !== null) {
    const candidate = typeof userId === 'string' ? userId.trim() : String(userId);
    if (!OBJECT_ID_HEX_REGEX.test(candidate)) {
      throw new Error('Invalid userId: must be a 24-character hexadecimal MongoDB ObjectId');
    }
    normalizedUserId = candidate;
  }

  const scopeFilter = buildScopeFilter(normalizedUserId);
  const pendingFilter = combineFilters(scopeFilter, MISSING_OWNERSHIP_FILTER);
  const completedFilter = combineFilters(scopeFilter, HAS_BOTH_OWNERSHIP_FILTER);

  const [beforeTotal, beforeMigrated, beforePending] = await Promise.all([
    MedicalRecord.countDocuments(scopeFilter),
    MedicalRecord.countDocuments(completedFilter),
    MedicalRecord.countDocuments(pendingFilter)
  ]);

  const summary = {
    mode: apply ? 'APPLY' : 'DRY_RUN',
    scope: normalizedUserId ? 'SINGLE_USER' : 'ALL_USERS',
    ...(normalizedUserId ? { targetUserId: normalizedUserId } : {}),
    before: {
      totalRecords: beforeTotal,
      migratedRecords: beforeMigrated,
      pendingMigration: beforePending
    },
    migrated: 0,
    skipped: beforeMigrated,
    missingSelfProfile: 0,
    failed: 0,
    after: {
      totalRecords: beforeTotal,
      migratedRecords: beforeMigrated,
      remainingPending: beforePending,
      recordsPreserved: true,
      allAssignedToSelfProfiles: true
    }
  };

  const pendingRecords = await MedicalRecord.find(pendingFilter)
    .select('_id userId accountOwnerId patientProfileId gridFsFileId')
    .lean();

  const selfProfileCache = new Map();
  const migratedRecordIds = [];
  const verifiedTargetProfileIds = new Set();

  const resolveActiveSelfProfile = async (ownerIdStr) => {
    if (selfProfileCache.has(ownerIdStr)) {
      return selfProfileCache.get(ownerIdStr);
    }

    const profile = await PatientProfile.findOne({
      accountOwnerId: ownerIdStr,
      relationship: 'self',
      isActive: true
    })
      .select('_id accountOwnerId relationship isActive')
      .lean();

    const validProfile = isValidSelfProfile(profile, ownerIdStr) ? profile : null;
    selfProfileCache.set(ownerIdStr, validProfile);
    return validProfile;
  };

  for (const record of pendingRecords) {
    try {
      const rawOwnerId = record.accountOwnerId || record.userId;
      const ownerIdStr = rawOwnerId ? String(rawOwnerId) : '';

      if (!OBJECT_ID_HEX_REGEX.test(ownerIdStr)) {
        summary.failed += 1;
        console.error(
          `[Migration Error] Record ${String(record._id)}: missing or invalid owner userId`
        );
        continue;
      }

      let targetPatientProfileId = null;

      if (record.patientProfileId) {
        // Record already references a PatientProfile; only backfill missing accountOwnerId if owned.
        const existingProfile = await PatientProfile.findOne({
          _id: record.patientProfileId,
          accountOwnerId: ownerIdStr
        })
          .select('_id accountOwnerId relationship isActive')
          .lean();

        if (!existingProfile || String(existingProfile.accountOwnerId) !== ownerIdStr) {
          summary.failed += 1;
          console.error(
            `[Migration Error] Record ${String(record._id)}: existing patientProfileId does not match owner`
          );
          continue;
        }
        targetPatientProfileId = existingProfile._id;
      } else {
        const selfProfile = await resolveActiveSelfProfile(ownerIdStr);
        if (!selfProfile) {
          summary.missingSelfProfile += 1;
          summary.failed += 1;
          console.error(
            `[Migration Error] Record ${String(record._id)}: active self PatientProfile not found for owner ${ownerIdStr}`
          );
          continue;
        }
        targetPatientProfileId = selfProfile._id;
        verifiedTargetProfileIds.add(String(selfProfile._id));
      }

      if (apply) {
        await MedicalRecord.updateOne(
          {
            _id: record._id,
            ...MISSING_OWNERSHIP_FILTER
          },
          {
            $set: {
              accountOwnerId: rawOwnerId,
              patientProfileId: targetPatientProfileId,
              userId: rawOwnerId
            }
          }
        );

        await updateGridFsFileMetadata(record.gridFsFileId, rawOwnerId, targetPatientProfileId);
        migratedRecordIds.push(record._id);
      }

      summary.migrated += 1;
    } catch (error) {
      summary.failed += 1;
      const errorName = error?.name || 'MigrationError';
      const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
      console.error(`[Migration Error] Record ${String(record._id)}: ${errorName}${errorCode}`);
    }
  }

  if (apply) {
    const [afterTotal, afterMigrated, afterPending] = await Promise.all([
      MedicalRecord.countDocuments(scopeFilter),
      MedicalRecord.countDocuments(completedFilter),
      MedicalRecord.countDocuments(pendingFilter)
    ]);

    let allAssignedToSelfProfiles = summary.failed === 0;
    if (migratedRecordIds.length > 0 && verifiedTargetProfileIds.size > 0) {
      const migratedDocs = await MedicalRecord.find({ _id: { $in: migratedRecordIds } })
        .select('accountOwnerId patientProfileId')
        .lean();

      const targetIds = [
        ...new Set(migratedDocs.map((doc) => (doc.patientProfileId ? String(doc.patientProfileId) : '')))
      ].filter(Boolean);

      const targetProfiles = await PatientProfile.find({ _id: { $in: targetIds } })
        .select('_id accountOwnerId relationship isActive')
        .lean();

      const profileMap = new Map(targetProfiles.map((p) => [String(p._id), p]));
      for (const doc of migratedDocs) {
        const assigned = profileMap.get(String(doc.patientProfileId));
        if (
          verifiedTargetProfileIds.has(String(doc.patientProfileId)) &&
          !isValidSelfProfile(assigned, doc.accountOwnerId)
        ) {
          allAssignedToSelfProfiles = false;
          break;
        }
      }
    }

    summary.after = {
      totalRecords: afterTotal,
      migratedRecords: afterMigrated,
      remainingPending: afterPending,
      recordsPreserved: beforeTotal === afterTotal,
      allAssignedToSelfProfiles
    };
  } else {
    summary.after = {
      totalRecords: beforeTotal,
      migratedRecords: beforeMigrated,
      remainingPending: beforePending,
      projectedMigratedRecords: beforeMigrated + summary.migrated,
      projectedRemainingPending: Math.max(0, beforePending - summary.migrated),
      recordsPreserved: true,
      allAssignedToSelfProfiles: summary.failed === 0
    };
  }

  return summary;
};

const resolveDatabaseUri = () => {
  if (process.env.TEST_MONGODB_URI && process.env.TEST_MONGODB_URI.trim()) {
    process.env.MONGODB_URI = process.env.TEST_MONGODB_URI.trim();
    return;
  }

  if (!process.env.MONGODB_URI || !process.env.MONGODB_URI.trim()) {
    dotenv.config({ path: path.resolve(__dirname, '../.env') });
  }
};

const runCli = async () => {
  try {
    const { apply, userId } = parseCliArgs(process.argv.slice(2));
    resolveDatabaseUri();

    console.log(
      `[Migration] Starting MedicalRecord -> Self PatientProfile migration (mode: ${apply ? 'APPLY' : 'DRY_RUN'}, scope: ${userId ? `SINGLE_USER ${userId}` : 'ALL_USERS'})`
    );

    await connectDB();
    const summary = await migrateMedicalRecordsToSelfProfiles({ apply, userId });
    console.log('[Migration] Summary:', JSON.stringify(summary));

    if (!apply) {
      console.log('[Migration] Dry run complete. Re-run with --apply to persist changes.');
    }
  } catch (error) {
    const isArgError =
      typeof error?.message === 'string' &&
      (error.message.includes('--user-id') || error.message.includes('userId'));
    const errorDetail = isArgError ? error.message : error?.name || 'MigrationStartupError';
    const errorCode = !isArgError && error?.code !== undefined ? ` (code: ${error.code})` : '';
    console.error(`[Migration Fatal] ${errorDetail}${errorCode}`);
    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close();
      console.log('[Migration] Database connection closed.');
    }
  }
};

if (require.main === module) {
  runCli();
}

module.exports = {
  parseCliArgs,
  isValidSelfProfile,
  migrateMedicalRecordsToSelfProfiles
};
