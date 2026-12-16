const { describe, it } = require('node:test');
const assert = require('node:assert');

const MedicalRecord = require('../models/MedicalRecord');
const PatientProfile = require('../models/PatientProfile');
const {
  parseCliArgs,
  isValidSelfProfile,
  migrateMedicalRecordsToSelfProfiles
} = require('../scripts/migrateMedicalRecordsToSelfProfiles');

describe('MedicalRecord -> Self PatientProfile Migration Script', () => {
  it('parses CLI arguments safely and rejects invalid --user-id', () => {
    assert.deepStrictEqual(parseCliArgs([]), { apply: false, userId: null });
    assert.deepStrictEqual(parseCliArgs(['--apply']), { apply: true, userId: null });
    assert.deepStrictEqual(parseCliArgs(['--user-id', '673cf9010000000000000001']), {
      apply: false,
      userId: '673cf9010000000000000001'
    });
    assert.deepStrictEqual(parseCliArgs(['--user-id=673cf9010000000000000001', '--apply']), {
      apply: true,
      userId: '673cf9010000000000000001'
    });
    assert.throws(() => parseCliArgs(['--user-id', 'invalid-id']), /Invalid --user-id/);
  });

  it('validates self profile guard strictly against non-self and inactive profiles', () => {
    const ownerId = '673cf9010000000000000001';
    assert.strictEqual(
      isValidSelfProfile(
        { _id: '673cf9010000000000000011', accountOwnerId: ownerId, relationship: 'self', isActive: true },
        ownerId
      ),
      true
    );
    assert.strictEqual(
      isValidSelfProfile(
        { _id: '673cf9010000000000000012', accountOwnerId: ownerId, relationship: 'parent', isActive: true },
        ownerId
      ),
      false
    );
    assert.strictEqual(
      isValidSelfProfile(
        { _id: '673cf9010000000000000013', accountOwnerId: ownerId, relationship: 'self', isActive: false },
        ownerId
      ),
      false
    );
  });

  it('supports dry-run without mutating records, applies migration strictly to active self profile, never assigns to non-self, and is idempotent', async () => {
    const origCount = MedicalRecord.countDocuments;
    const origRecordFind = MedicalRecord.find;
    const origUpdateOne = MedicalRecord.updateOne;
    const origProfileFindOne = PatientProfile.findOne;
    const origProfileFind = PatientProfile.find;

    const johnId = '673cf9010000000000000001';
    const orphanOwnerId = '673cf9010000000000000002';

    const johnSelfId = '673cf9010000000000000011';
    const priyaParentId = '673cf9010000000000000012';
    const childId = '673cf9010000000000000013';
    const siblingId = '673cf9010000000000000014';

    const profileStore = [
      { _id: priyaParentId, accountOwnerId: johnId, relationship: 'parent', isActive: true },
      { _id: johnSelfId, accountOwnerId: johnId, relationship: 'self', isActive: true },
      { _id: childId, accountOwnerId: orphanOwnerId, relationship: 'son', isActive: true },
      { _id: siblingId, accountOwnerId: orphanOwnerId, relationship: 'sibling', isActive: true }
    ];

    const recordStore = [
      {
        _id: '673d0a000000000000000001',
        userId: johnId,
        recordType: 'prescription',
        title: 'Legacy John Rx'
      },
      {
        _id: '673d0a000000000000000002',
        userId: johnId,
        accountOwnerId: johnId,
        patientProfileId: priyaParentId,
        recordType: 'lab_report',
        title: 'Already Scoped Priya Lab'
      },
      {
        _id: '673d0a000000000000000003',
        userId: orphanOwnerId,
        recordType: 'prescription',
        title: 'Owner Missing Self Profile Rx'
      }
    ];

    const matchesOwnershipFilter = (doc, filter) => {
      if (!filter || Object.keys(filter).length === 0) return true;
      if (filter.$and) return filter.$and.every((sub) => matchesOwnershipFilter(doc, sub));
      if (filter.$or) return filter.$or.some((sub) => matchesOwnershipFilter(doc, sub));
      if (filter._id?.$in) return filter._id.$in.map(String).includes(String(doc._id));
      if (filter.userId !== undefined && String(doc.userId) !== String(filter.userId)) return false;
      if (filter.accountOwnerId !== undefined) {
        if (filter.accountOwnerId?.$exists === false && doc.accountOwnerId !== undefined) return false;
        if (filter.accountOwnerId?.$exists === true && doc.accountOwnerId === undefined) return false;
        if (filter.accountOwnerId?.$ne === null && doc.accountOwnerId === null) return false;
        if (filter.accountOwnerId === null && doc.accountOwnerId !== null) return false;
        if (typeof filter.accountOwnerId === 'string' && String(doc.accountOwnerId) !== filter.accountOwnerId) {
          return false;
        }
      }
      if (filter.patientProfileId !== undefined) {
        if (filter.patientProfileId?.$exists === false && doc.patientProfileId !== undefined) return false;
        if (filter.patientProfileId?.$exists === true && doc.patientProfileId === undefined) return false;
        if (filter.patientProfileId?.$ne === null && doc.patientProfileId === null) return false;
        if (filter.patientProfileId === null && doc.patientProfileId !== null) return false;
      }
      return true;
    };

    let updateCalls = 0;

    MedicalRecord.countDocuments = async (filter) =>
      recordStore.filter((doc) => matchesOwnershipFilter(doc, filter)).length;

    MedicalRecord.find = (filter) => ({
      select: () => ({
        lean: async () => recordStore.filter((doc) => matchesOwnershipFilter(doc, filter))
      })
    });

    MedicalRecord.updateOne = async (filter, update) => {
      updateCalls += 1;
      const target = recordStore.find((doc) => String(doc._id) === String(filter._id));
      if (target && update?.$set) {
        Object.assign(target, update.$set);
      }
      return { modifiedCount: target ? 1 : 0 };
    };

    PatientProfile.findOne = (filter) => ({
      select: () => ({
        lean: async () =>
          profileStore.find((p) => {
            if (filter._id && String(p._id) !== String(filter._id)) return false;
            if (filter.accountOwnerId && String(p.accountOwnerId) !== String(filter.accountOwnerId)) return false;
            if (filter.relationship && p.relationship !== filter.relationship) return false;
            if (filter.isActive !== undefined && p.isActive !== filter.isActive) return false;
            return true;
          }) || null
      })
    });

    PatientProfile.find = (filter) => ({
      select: () => ({
        lean: async () =>
          profileStore.filter((p) =>
            filter._id?.$in ? filter._id.$in.map(String).includes(String(p._id)) : true
          )
      })
    });

    try {
      // 1. Dry-run across all users: zero writes, reports projected state
      const dryRunAll = await migrateMedicalRecordsToSelfProfiles({ apply: false });
      assert.strictEqual(dryRunAll.mode, 'DRY_RUN');
      assert.strictEqual(updateCalls, 0);
      assert.deepStrictEqual(dryRunAll.before, {
        totalRecords: 3,
        migratedRecords: 1,
        pendingMigration: 2
      });
      assert.strictEqual(dryRunAll.migrated, 1);
      assert.strictEqual(dryRunAll.missingSelfProfile, 1);
      assert.strictEqual(dryRunAll.failed, 1);
      assert.strictEqual(recordStore[0].patientProfileId, undefined);
      assert.strictEqual(recordStore[2].patientProfileId, undefined);

      // 2. Apply for single user (John): assigns legacy Rx to johnSelfId, keeps Priya's lab untouched
      const applyJohn = await migrateMedicalRecordsToSelfProfiles({ apply: true, userId: johnId });
      assert.strictEqual(applyJohn.mode, 'APPLY');
      assert.strictEqual(applyJohn.scope, 'SINGLE_USER');
      assert.strictEqual(updateCalls, 1);
      assert.strictEqual(applyJohn.before.totalRecords, 2);
      assert.strictEqual(applyJohn.before.migratedRecords, 1);
      assert.strictEqual(applyJohn.before.pendingMigration, 1);
      assert.strictEqual(applyJohn.migrated, 1);
      assert.strictEqual(applyJohn.failed, 0);
      assert.strictEqual(applyJohn.after.totalRecords, 2);
      assert.strictEqual(applyJohn.after.migratedRecords, 2);
      assert.strictEqual(applyJohn.after.remainingPending, 0);
      assert.strictEqual(applyJohn.after.recordsPreserved, true);
      assert.strictEqual(applyJohn.after.allAssignedToSelfProfiles, true);

      assert.strictEqual(recordStore[0].accountOwnerId, johnId);
      assert.strictEqual(recordStore[0].patientProfileId, johnSelfId);
      assert.strictEqual(recordStore[1].patientProfileId, priyaParentId);
      // Owner without self profile must NEVER receive child/sibling assignment
      assert.strictEqual(recordStore[2].patientProfileId, undefined);

      // 3. Re-run for John (idempotency): 0 updates, 2 skipped
      const rerunJohn = await migrateMedicalRecordsToSelfProfiles({ apply: true, userId: johnId });
      assert.strictEqual(updateCalls, 1);
      assert.strictEqual(rerunJohn.migrated, 0);
      assert.strictEqual(rerunJohn.skipped, 2);
      assert.strictEqual(rerunJohn.after.remainingPending, 0);
    } finally {
      MedicalRecord.countDocuments = origCount;
      MedicalRecord.find = origRecordFind;
      MedicalRecord.updateOne = origUpdateOne;
      PatientProfile.findOne = origProfileFindOne;
      PatientProfile.find = origProfileFind;
    }
  });
});
