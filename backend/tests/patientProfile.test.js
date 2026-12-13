const { describe, it } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');
const PatientProfile = require('../models/PatientProfile');
const User = require('../models/User');
const {
  parseCliArgs,
  buildSelfProfilePayload,
  migrateUsersToPatientProfiles
} = require('../scripts/migrateUsersToPatientProfiles');

describe('PatientProfile Model Schema, Validation & Indexes', () => {
  const validOwnerId = new mongoose.Types.ObjectId('673cf9010000000000000001');

  it('validates a complete PatientProfile document and trims health arrays', async () => {
    const doc = new PatientProfile({
      accountOwnerId: validOwnerId,
      name: '  Fictional Family Member  ',
      relationship: 'spouse',
      dateOfBirth: new Date('1988-05-15'),
      age: 38,
      gender: 'female',
      bloodGroup: 'A+',
      contactNumber: '+91 90000 00001',
      address: '100 Clinic Road',
      allergies: [' Penicillin ', ''],
      chronicConditions: [' Hypertension ']
    });

    await doc.validate();
    assert.strictEqual(doc.name, 'Fictional Family Member');
    assert.strictEqual(doc.relationship, 'spouse');
    assert.strictEqual(doc.isActive, true);
    assert.deepStrictEqual(doc.allergies, ['Penicillin']);
    assert.deepStrictEqual(doc.chronicConditions, ['Hypertension']);
  });

  it('marks accountOwnerId as required and immutable', () => {
    const ownerPath = PatientProfile.schema.path('accountOwnerId');
    assert.strictEqual(ownerPath.isRequired, true);
    assert.strictEqual(ownerPath.options.immutable, true);
  });

  it('rejects invalid relationship enum values', async () => {
    const doc = new PatientProfile({
      accountOwnerId: validOwnerId,
      name: 'Test Member',
      relationship: 'cousin'
    });

    await assert.rejects(() => doc.validate(), /not a supported relationship/);
  });

  it('rejects future or >125-year-old dateOfBirth values', async () => {
    const futureDate = new Date();
    futureDate.setFullYear(futureDate.getFullYear() + 1);

    const futureDoc = new PatientProfile({
      accountOwnerId: validOwnerId,
      name: 'Future Member',
      dateOfBirth: futureDate
    });
    await assert.rejects(() => futureDoc.validate(), /Date of birth must be a valid past date/);

    const ancientDoc = new PatientProfile({
      accountOwnerId: validOwnerId,
      name: 'Ancient Member',
      dateOfBirth: new Date('1850-01-01')
    });
    await assert.rejects(() => ancientDoc.validate(), /Date of birth must be a valid past date/);
  });

  it('rejects allergies and chronicConditions exceeding 30 items or 60 characters per item', async () => {
    const over30 = new Array(31).fill('Allergy');
    const docOverCount = new PatientProfile({
      accountOwnerId: validOwnerId,
      name: 'Test Member',
      allergies: over30
    });
    await assert.rejects(() => docOverCount.validate(), /Allergies must contain at most 30 items/);

    const over60Chars = 'A'.repeat(61);
    const docOverLen = new PatientProfile({
      accountOwnerId: validOwnerId,
      name: 'Test Member',
      chronicConditions: [over60Chars]
    });
    await assert.rejects(() => docOverLen.validate(), /Chronic conditions must contain at most 30 items/);
  });

  it('defines required owner+isActive index and partial unique self-profile index', () => {
    const indexes = PatientProfile.schema.indexes();

    const ownerActiveIndex = indexes.find(
      ([fields]) => fields.accountOwnerId === 1 && fields.isActive === 1
    );
    assert.ok(ownerActiveIndex, 'Expected { accountOwnerId: 1, isActive: 1 } index');

    const selfUniqueIndex = indexes.find(
      ([fields, opts]) =>
        fields.accountOwnerId === 1 &&
        fields.relationship === 1 &&
        opts.unique === true &&
        opts.partialFilterExpression?.relationship === 'self' &&
        opts.partialFilterExpression?.isActive === true
    );
    assert.ok(selfUniqueIndex, 'Expected partial unique index for active self profile');
  });

  it('prevents isActive: false for relationship self during validation while allowing it for non-self', async () => {
    const invalidSelf = new PatientProfile({
      accountOwnerId: validOwnerId,
      name: 'Owner Self',
      relationship: 'self',
      isActive: false
    });
    await assert.rejects(
      () => invalidSelf.validate(),
      /Self patient profile cannot be deactivated or archived/
    );

    const archivedSpouse = new PatientProfile({
      accountOwnerId: validOwnerId,
      name: 'Archived Spouse',
      relationship: 'spouse',
      isActive: false
    });
    await archivedSpouse.validate();
  });

  it('prevents deactivating a self profile via findOneAndUpdate, updateOne, and updateMany', async () => {
    const originalExists = PatientProfile.exists;

    try {
      PatientProfile.exists = async () => ({ _id: new mongoose.Types.ObjectId() });

      await assert.rejects(
        () =>
          PatientProfile.findOneAndUpdate(
            { _id: new mongoose.Types.ObjectId(), accountOwnerId: validOwnerId },
            { isActive: false }
          ).exec(),
        /Self patient profile cannot be deactivated or archived/
      );

      await assert.rejects(
        () =>
          PatientProfile.updateOne(
            { _id: new mongoose.Types.ObjectId() },
            { $set: { isActive: false } }
          ).exec(),
        /Self patient profile cannot be deactivated or archived/
      );

      await assert.rejects(
        () =>
          PatientProfile.updateMany(
            { accountOwnerId: validOwnerId },
            { $set: { isActive: false } }
          ).exec(),
        /Self patient profile cannot be deactivated or archived/
      );

      await assert.rejects(
        () =>
          PatientProfile.updateOne(
            { _id: new mongoose.Types.ObjectId() },
            { $set: { relationship: 'self', isActive: false } }
          ).exec(),
        /Self patient profile cannot be deactivated or archived/
      );
    } finally {
      PatientProfile.exists = originalExists;
    }
  });
});

describe('Users -> Self PatientProfile Migration Script', () => {
  const sampleUser = {
    _id: new mongoose.Types.ObjectId('673cf9010000000000000011'),
    name: 'Fictional Owner',
    age: 42,
    gender: 'male',
    bloodGroup: 'O+',
    contactNumber: '+91 90000 00000',
    address: '200 Health Ave',
    allergies: ['Penicillin'],
    chronicConditions: ['Type 2 Diabetes']
  };

  it('builds a complete Self profile payload from legacy User fields', () => {
    const payload = buildSelfProfilePayload(sampleUser);
    assert.strictEqual(payload.accountOwnerId, sampleUser._id);
    assert.strictEqual(payload.name, 'Fictional Owner');
    assert.strictEqual(payload.relationship, 'self');
    assert.strictEqual(payload.age, 42);
    assert.strictEqual(payload.gender, 'male');
    assert.strictEqual(payload.bloodGroup, 'O+');
    assert.deepStrictEqual(payload.allergies, ['Penicillin']);
    assert.deepStrictEqual(payload.chronicConditions, ['Type 2 Diabetes']);
    assert.strictEqual(payload.isActive, true);
  });

  it('defaults to DRY_RUN mode and performs zero database writes', async () => {
    const originalUserFind = User.find;
    const originalFindOne = PatientProfile.findOne;
    const originalCreate = PatientProfile.create;

    let createCalled = false;
    User.find = () => ({
      select: () => ({
        lean: async () => [sampleUser]
      })
    });
    PatientProfile.findOne = () => ({
      select: () => ({
        lean: async () => null
      })
    });
    PatientProfile.create = async () => {
      createCalled = true;
    };

    try {
      const summary = await migrateUsersToPatientProfiles();
      assert.strictEqual(summary.mode, 'DRY_RUN');
      assert.strictEqual(summary.totalUsers, 1);
      assert.strictEqual(summary.migrated, 1);
      assert.strictEqual(summary.skipped, 0);
      assert.strictEqual(summary.failed, 0);
      assert.strictEqual(createCalled, false);
    } finally {
      User.find = originalUserFind;
      PatientProfile.findOne = originalFindOne;
      PatientProfile.create = originalCreate;
    }
  });

  it('creates Self PatientProfile in APPLY mode and skips existing Self profiles idempotently', async () => {
    const originalUserFind = User.find;
    const originalFindOne = PatientProfile.findOne;
    const originalCreate = PatientProfile.create;

    const createdPayloads = [];
    const existingOwnerId = new mongoose.Types.ObjectId('673cf9010000000000000022');
    const secondUser = { ...sampleUser, _id: existingOwnerId, name: 'Already Migrated' };

    User.find = () => ({
      select: () => ({
        lean: async () => [sampleUser, secondUser]
      })
    });
    PatientProfile.findOne = ({ accountOwnerId }) => ({
      select: () => ({
        lean: async () =>
          String(accountOwnerId) === String(existingOwnerId)
            ? { _id: new mongoose.Types.ObjectId() }
            : null
      })
    });
    PatientProfile.create = async (payload) => {
      createdPayloads.push(payload);
      return payload;
    };

    try {
      const summary = await migrateUsersToPatientProfiles({ apply: true });
      assert.strictEqual(summary.mode, 'APPLY');
      assert.strictEqual(summary.totalUsers, 2);
      assert.strictEqual(summary.migrated, 1);
      assert.strictEqual(summary.skipped, 1);
      assert.strictEqual(summary.failed, 0);
      assert.strictEqual(createdPayloads.length, 1);
      assert.strictEqual(createdPayloads[0].relationship, 'self');
      assert.strictEqual(String(createdPayloads[0].accountOwnerId), String(sampleUser._id));
    } finally {
      User.find = originalUserFind;
      PatientProfile.findOne = originalFindOne;
      PatientProfile.create = originalCreate;
    }
  });

  it('tracks failed records safely without aborting the migration batch', async () => {
    const originalUserFind = User.find;
    const originalFindOne = PatientProfile.findOne;
    const originalCreate = PatientProfile.create;

    const invalidUser = { _id: new mongoose.Types.ObjectId(), name: 'X' }; // name < 2 chars

    User.find = () => ({
      select: () => ({
        lean: async () => [invalidUser, sampleUser]
      })
    });
    PatientProfile.findOne = () => ({
      select: () => ({
        lean: async () => null
      })
    });
    PatientProfile.create = async (payload) => payload;

    try {
      const summary = await migrateUsersToPatientProfiles({ apply: false });
      assert.strictEqual(summary.totalUsers, 2);
      assert.strictEqual(summary.failed, 1);
      assert.strictEqual(summary.migrated, 1);
    } finally {
      User.find = originalUserFind;
      PatientProfile.findOne = originalFindOne;
      PatientProfile.create = originalCreate;
    }
  });

  it('reactivates an existing inactive Self profile in APPLY mode and reports it in DRY_RUN without writing', async () => {
    const originalUserFind = User.find;
    const originalFindOne = PatientProfile.findOne;
    const originalUpdateOne = PatientProfile.updateOne;
    const originalCreate = PatientProfile.create;

    const inactiveProfileId = new mongoose.Types.ObjectId('673cf9010000000000000099');
    const updatedCalls = [];
    let createCalled = false;

    User.find = () => ({
      select: () => ({
        lean: async () => [sampleUser]
      })
    });
    PatientProfile.findOne = () => ({
      select: () => ({
        lean: async () => ({ _id: inactiveProfileId, isActive: false })
      })
    });
    PatientProfile.updateOne = async (filter, update) => {
      updatedCalls.push({ filter, update });
      return { acknowledged: true, modifiedCount: 1 };
    };
    PatientProfile.create = async () => {
      createCalled = true;
    };

    try {
      const dryRunSummary = await migrateUsersToPatientProfiles({ apply: false });
      assert.strictEqual(dryRunSummary.mode, 'DRY_RUN');
      assert.strictEqual(dryRunSummary.reactivated, 1);
      assert.strictEqual(dryRunSummary.skipped, 0);
      assert.strictEqual(dryRunSummary.migrated, 0);
      assert.strictEqual(updatedCalls.length, 0);
      assert.strictEqual(createCalled, false);

      const applySummary = await migrateUsersToPatientProfiles({ apply: true });
      assert.strictEqual(applySummary.mode, 'APPLY');
      assert.strictEqual(applySummary.reactivated, 1);
      assert.strictEqual(applySummary.skipped, 0);
      assert.strictEqual(applySummary.migrated, 0);
      assert.strictEqual(createCalled, false);
      assert.strictEqual(updatedCalls.length, 1);
      assert.strictEqual(String(updatedCalls[0].filter._id), String(inactiveProfileId));
      assert.deepStrictEqual(updatedCalls[0].update, { $set: { isActive: true } });
    } finally {
      User.find = originalUserFind;
      PatientProfile.findOne = originalFindOne;
      PatientProfile.updateOne = originalUpdateOne;
      PatientProfile.create = originalCreate;
    }
  });

  it('parses --user-id safely, rejects invalid ObjectIds without querying DB, and targets only the specified User', async () => {
    const originalUserFind = User.find;
    const originalFindOne = PatientProfile.findOne;
    const originalCreate = PatientProfile.create;

    // 1. CLI argument parsing & validation
    assert.deepStrictEqual(parseCliArgs([]), { apply: false, userId: null });
    assert.deepStrictEqual(parseCliArgs(['--user-id', '673cf9010000000000000011']), {
      apply: false,
      userId: '673cf9010000000000000011'
    });
    assert.deepStrictEqual(parseCliArgs(['--user-id=673cf9010000000000000011', '--apply']), {
      apply: true,
      userId: '673cf9010000000000000011'
    });
    assert.throws(() => parseCliArgs(['--user-id']), /Missing value/);
    assert.throws(() => parseCliArgs(['--user-id', '--apply']), /Missing value/);
    assert.throws(() => parseCliArgs(['--user-id', 'not-an-object-id']), /Invalid --user-id/);

    // 2. Programmatic invalid userId must throw before calling User.find (never fall back to all users)
    let userFindCalled = false;
    User.find = () => {
      userFindCalled = true;
      return { select: () => ({ lean: async () => [] }) };
    };

    try {
      await assert.rejects(
        () => migrateUsersToPatientProfiles({ apply: false, userId: '12345' }),
        /Invalid userId/
      );
      assert.strictEqual(userFindCalled, false);

      // 3. Valid userId queries strictly { _id: targetId } in DRY_RUN
      const observedQueries = [];
      let createCalled = false;
      User.find = (query) => {
        observedQueries.push(query);
        return {
          select: () => ({
            lean: async () => [sampleUser]
          })
        };
      };
      PatientProfile.findOne = () => ({
        select: () => ({
          lean: async () => null
        })
      });
      PatientProfile.create = async () => {
        createCalled = true;
      };

      const targetId = String(sampleUser._id);
      const summary = await migrateUsersToPatientProfiles({ apply: false, userId: targetId });
      assert.strictEqual(summary.mode, 'DRY_RUN');
      assert.strictEqual(summary.scope, 'SINGLE_USER');
      assert.strictEqual(summary.targetUserId, targetId);
      assert.strictEqual(summary.totalUsers, 1);
      assert.strictEqual(summary.migrated, 1);
      assert.strictEqual(createCalled, false);
      assert.deepStrictEqual(observedQueries, [{ _id: targetId }]);
    } finally {
      User.find = originalUserFind;
      PatientProfile.findOne = originalFindOne;
      PatientProfile.create = originalCreate;
    }
  });
});
