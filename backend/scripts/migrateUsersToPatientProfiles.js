/**
 * Idempotent Migration Script: Users -> Self PatientProfiles
 *
 * Safely creates a default 'self' PatientProfile for each existing User
 * without modifying or deleting any legacy fields on the User collection.
 *
 * Usage:
 *   node scripts/migrateUsersToPatientProfiles.js          # Dry run (default, no DB writes)
 *   node scripts/migrateUsersToPatientProfiles.js --apply  # Apply migration to MongoDB
 */

const path = require('path');
const mongoose = require('mongoose');
const dotenv = require('dotenv');
const connectDB = require('../config/db');
const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');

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
const migrateUsersToPatientProfiles = async ({ apply = false } = {}) => {
  const summary = {
    mode: apply ? 'APPLY' : 'DRY_RUN',
    totalUsers: 0,
    migrated: 0,
    reactivated: 0,
    skipped: 0,
    failed: 0
  };

  // Select only non-sensitive profile fields; never query password
  const users = await User.find({})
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
  const apply = process.argv.includes('--apply');
  dotenv.config({ path: path.resolve(__dirname, '../.env') });

  console.log(`[Migration] Starting User -> Self PatientProfile migration (mode: ${apply ? 'APPLY' : 'DRY_RUN'})`);

  try {
    await connectDB();
    const summary = await migrateUsersToPatientProfiles({ apply });
    console.log('[Migration] Summary:', JSON.stringify(summary));

    if (!apply) {
      console.log('[Migration] Dry run complete. Re-run with --apply to persist changes.');
    }
  } catch (error) {
    const errorName = error?.name || 'MigrationStartupError';
    const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
    console.error(`[Migration Fatal] ${errorName}${errorCode}`);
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
  buildSelfProfilePayload,
  migrateUsersToPatientProfiles
};
