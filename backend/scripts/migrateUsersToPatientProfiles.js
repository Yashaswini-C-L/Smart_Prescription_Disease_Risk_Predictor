/**
 * Idempotent Migration Script: Users -> Self PatientProfiles
 *
 * Safely creates a default 'self' PatientProfile for existing Users
 * without modifying or deleting any legacy fields on the User collection.
 *
 * Usage:
 *   node scripts/migrateUsersToPatientProfiles.js                        # Dry run all users (default)
 *   node scripts/migrateUsersToPatientProfiles.js --user-id <objectId>   # Dry run single user
 *   node scripts/migrateUsersToPatientProfiles.js --apply                # Apply migration for all users
 *   node scripts/migrateUsersToPatientProfiles.js --user-id <objectId> --apply
 */

const path = require('path');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const connectDB = require('../config/db');
const User = require('../models/User');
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

const buildSelfProfilePayload = (user) => {
  const payload = {
    accountOwnerId: user._id,
    name: user.name,
    relationship: 'self',
    isActive: true
  };

  if (user.age !== undefined && user.age !== null) payload.age = user.age;
  if (user.gender) payload.gender = user.gender;
  if (user.bloodGroup) payload.bloodGroup = user.bloodGroup;
  if (user.contactNumber !== undefined && user.contactNumber !== null) {
    payload.contactNumber = user.contactNumber;
  }
  if (user.address !== undefined && user.address !== null) {
    payload.address = user.address;
  }
  if (Array.isArray(user.allergies)) {
    payload.allergies = user.allergies;
  }
  if (Array.isArray(user.chronicConditions)) {
    payload.chronicConditions = user.chronicConditions;
  }

  return payload;
};

/**
 * Runs the user-to-Self-PatientProfile migration.
 * Defaults to dryRun (apply = false) unless explicitly invoked with { apply: true }.
 */
const migrateUsersToPatientProfiles = async ({ apply = false, userId = null } = {}) => {
  let userQuery = {};

  if (userId !== undefined && userId !== null) {
    const normalizedId = typeof userId === 'string' ? userId.trim() : String(userId);
    if (!OBJECT_ID_HEX_REGEX.test(normalizedId)) {
      throw new Error('Invalid userId: must be a 24-character hexadecimal MongoDB ObjectId');
    }
    userQuery = { _id: normalizedId };
  }

  const summary = {
    mode: apply ? 'APPLY' : 'DRY_RUN',
    scope: userQuery._id ? 'SINGLE_USER' : 'ALL_USERS',
    ...(userQuery._id ? { targetUserId: userQuery._id } : {}),
    totalUsers: 0,
    migrated: 0,
    reactivated: 0,
    skipped: 0,
    failed: 0
  };

  // Select only non-sensitive profile fields; never query password
  const users = await User.find(userQuery)
    .select('name age gender bloodGroup contactNumber address allergies chronicConditions')
    .lean();

  summary.totalUsers = users.length;

  for (const user of users) {
    try {
      const existingSelf = await PatientProfile.findOne({
        accountOwnerId: user._id,
        relationship: 'self'
      })
        .select('_id isActive')
        .lean();

      if (existingSelf) {
        if (existingSelf.isActive === false) {
          if (apply) {
            await PatientProfile.updateOne(
              { _id: existingSelf._id },
              { $set: { isActive: true } }
            );
          }
          summary.reactivated += 1;
          continue;
        }
        summary.skipped += 1;
        continue;
      }

      const payload = buildSelfProfilePayload(user);

      if (apply) {
        await PatientProfile.create(payload);
      } else {
        // Validate schema constraints during dry run without persisting
        const candidate = new PatientProfile(payload);
        await candidate.validate();
      }

      summary.migrated += 1;
    } catch (error) {
      // Handle duplicate-key race safely as skipped if another process created 'self' concurrently
      if (error?.code === 11000) {
        summary.skipped += 1;
        continue;
      }
      summary.failed += 1;
      const errorName = error?.name || 'MigrationError';
      const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
      console.error(`[Migration Error] User ${String(user._id)}: ${errorName}${errorCode}`);
    }
  }

  return summary;
};

const runCli = async () => {
  try {
    const { apply, userId } = parseCliArgs(process.argv.slice(2));
    dotenv.config({ path: path.resolve(__dirname, '../.env') });

    console.log(
      `[Migration] Starting User -> Self PatientProfile migration (mode: ${apply ? 'APPLY' : 'DRY_RUN'}, scope: ${userId ? `SINGLE_USER ${userId}` : 'ALL_USERS'})`
    );

    await connectDB();
    const summary = await migrateUsersToPatientProfiles({ apply, userId });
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
  buildSelfProfilePayload,
  migrateUsersToPatientProfiles
};
