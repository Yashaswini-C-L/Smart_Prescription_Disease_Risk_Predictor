const { describe, it } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const mongoose = require('mongoose');

const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const {
  isTransactionUnsupportedError,
  runWithTransactionOrFallback
} = require('../utils/mongoTransaction');
const { registerUser, updateUserProfile, generateToken } = require('../controllers/authController');
const {
  MAX_ACTIVE_PROFILES_PER_OWNER,
  createPatientProfile,
  getPatientProfiles,
  getPatientProfileById,
  updatePatientProfile,
  archivePatientProfile
} = require('../controllers/patientController');
const {
  validateCreatePatient,
  validateUpdatePatient,
  validatePatientIdParam
} = require('../middleware/validator');

const VALID_TEST_SECRET = 'c9a8f2e1d7b6a5c4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0';

const mockReqRes = (options = {}) => {
  const req = {
    headers: options.headers || {},
    body: options.body || {},
    query: options.query || {},
    params: options.params || {},
    method: options.method || 'GET',
    ip: options.ip || '127.0.0.1',
    user: options.user || null
  };

  const res = {
    statusCode: 200,
    headers: {},
    jsonData: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(data) {
      this.jsonData = data;
      return this;
    },
    setHeader(key, value) {
      this.headers[key.toLowerCase()] = value;
      return this;
    }
  };

  let nextCalled = false;
  const next = () => {
    nextCalled = true;
  };

  return { req, res, next, getNextCalled: () => nextCalled };
};

describe('Phase 2A: Registration Self-Profile Integration, Transactions & Cleanup', () => {
  it('uses a MongoDB transaction when supported and commits User (activePatientCount=1) + default Self profile', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;
    const originalStartSession = mongoose.startSession;
    const originalUserFindOne = User.findOne;
    const originalUserCreate = User.create;
    const originalProfileCreate = PatientProfile.create;

    const txEvents = [];
    const mockSession = {
      startTransaction: () => txEvents.push('startTransaction'),
      commitTransaction: async () => txEvents.push('commitTransaction'),
      abortTransaction: async () => txEvents.push('abortTransaction'),
      endSession: async () => txEvents.push('endSession')
    };

    mongoose.startSession = async () => mockSession;
    User.findOne = async () => null;
    User.create = async (docs, opts) => {
      txEvents.push(opts?.session === mockSession ? 'userCreateWithSession' : 'userCreateNoSession');
      const d = Array.isArray(docs) ? docs[0] : docs;
      assert.strictEqual(d.activePatientCount, 1);
      return [
        {
          _id: '673cf9010000000000000101',
          name: d.name,
          email: d.email,
          password: d.password
        }
      ];
    };
    PatientProfile.create = async (docs, opts) => {
      txEvents.push(opts?.session === mockSession ? 'profileCreateWithSession' : 'profileCreateNoSession');
      const d = Array.isArray(docs) ? docs[0] : docs;
      assert.strictEqual(String(d.accountOwnerId), '673cf9010000000000000101');
      assert.strictEqual(d.name, 'Tx Owner');
      assert.strictEqual(d.relationship, 'self');
      assert.strictEqual(d.isActive, true);
      return [{ _id: '673cf9010000000000000201', ...d }];
    };

    try {
      const { req, res } = mockReqRes({
        body: {
          name: 'Tx Owner',
          email: 'tx.owner@example.com',
          password: 'ValidPassword123'
        }
      });

      await registerUser(req, res);
      assert.strictEqual(res.statusCode, 201);
      assert.strictEqual(res.jsonData.success, true);
      assert.strictEqual(res.jsonData.data.user.id, '673cf9010000000000000101');
      assert.strictEqual(res.jsonData.data.user.password, undefined);
      assert.strictEqual(res.jsonData.data.user.activePatientCount, undefined);
      assert.ok(res.jsonData.data.token);
      assert.deepStrictEqual(txEvents, [
        'startTransaction',
        'userCreateWithSession',
        'profileCreateWithSession',
        'commitTransaction',
        'endSession'
      ]);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findOne = originalUserFindOne;
      User.create = originalUserCreate;
      PatientProfile.create = originalProfileCreate;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('aborts transaction cleanly if Self profile creation fails inside a transaction', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;
    const originalStartSession = mongoose.startSession;
    const originalUserFindOne = User.findOne;
    const originalUserCreate = User.create;
    const originalProfileCreate = PatientProfile.create;

    const txEvents = [];
    const mockSession = {
      startTransaction: () => txEvents.push('startTransaction'),
      commitTransaction: async () => txEvents.push('commitTransaction'),
      abortTransaction: async () => txEvents.push('abortTransaction'),
      endSession: async () => txEvents.push('endSession')
    };

    mongoose.startSession = async () => mockSession;
    User.findOne = async () => null;
    User.create = async (docs) => {
      const d = Array.isArray(docs) ? docs[0] : docs;
      return [{ _id: '673cf9010000000000000102', name: d.name, email: d.email }];
    };
    PatientProfile.create = async () => {
      throw new Error('Simulated Self profile write failure');
    };

    try {
      const { req, res } = mockReqRes({
        body: {
          name: 'Abort Owner',
          email: 'abort.owner@example.com',
          password: 'ValidPassword123'
        }
      });

      await registerUser(req, res);
      assert.strictEqual(res.statusCode, 500);
      assert.strictEqual(res.jsonData.success, false);
      assert.deepStrictEqual(txEvents, ['startTransaction', 'abortTransaction', 'endSession']);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findOne = originalUserFindOne;
      User.create = originalUserCreate;
      PatientProfile.create = originalProfileCreate;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('falls back to compensating User cleanup when transactions are unsupported and Self profile creation fails', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;
    const originalStartSession = mongoose.startSession;
    const originalUserFindOne = User.findOne;
    const originalUserCreate = User.create;
    const originalUserDeleteOne = User.deleteOne;
    const originalProfileCreate = PatientProfile.create;

    const deletedFilters = [];
    const mockSession = {
      startTransaction: () => {},
      commitTransaction: async () => {},
      abortTransaction: async () => {},
      endSession: async () => {}
    };

    mongoose.startSession = async () => mockSession;
    User.findOne = async () => null;
    User.create = async (docs, opts) => {
      if (opts?.session) {
        const standaloneErr = new Error(
          'Transaction numbers are only allowed on a replica set member or mongos'
        );
        standaloneErr.code = 20;
        throw standaloneErr;
      }
      return {
        _id: '673cf9010000000000000103',
        name: docs.name,
        email: docs.email
      };
    };
    PatientProfile.create = async () => {
      throw new Error('Simulated profile creation outage');
    };
    User.deleteOne = async (filter) => {
      deletedFilters.push(filter);
      return { acknowledged: true, deletedCount: 1 };
    };

    try {
      const { req, res } = mockReqRes({
        body: {
          name: 'Cleanup Owner',
          email: 'cleanup.owner@example.com',
          password: 'ValidPassword123'
        }
      });

      await registerUser(req, res);
      assert.strictEqual(res.statusCode, 500);
      assert.strictEqual(res.jsonData.success, false);
      assert.strictEqual(deletedFilters.length, 1);
      assert.strictEqual(String(deletedFilters[0]._id), '673cf9010000000000000103');
    } finally {
      mongoose.startSession = originalStartSession;
      User.findOne = originalUserFindOne;
      User.create = originalUserCreate;
      User.deleteOne = originalUserDeleteOne;
      PatientProfile.create = originalProfileCreate;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });
});

describe('Phase 2B: Patient Validators & Route-Level Security', () => {
  const ownerId = '673cf9010000000000000010';
  const attackerOwnerId = '673cf9010000000000000099';

  it('rejects attempts to inject accountOwnerId or unknown/restricted fields in POST and PUT payloads', () => {
    const postOwnerInjection = mockReqRes({
      body: {
        name: 'Child Profile',
        relationship: 'son',
        accountOwnerId: attackerOwnerId
      }
    });
    validateCreatePatient(postOwnerInjection.req, postOwnerInjection.res, postOwnerInjection.next);
    assert.strictEqual(postOwnerInjection.getNextCalled(), false);
    assert.strictEqual(postOwnerInjection.res.statusCode, 400);
    assert.match(postOwnerInjection.res.jsonData.message, /accountOwnerId/);

    const putOwnerInjection = mockReqRes({
      body: {
        name: 'Updated Name',
        accountOwnerId: attackerOwnerId
      }
    });
    validateUpdatePatient(putOwnerInjection.req, putOwnerInjection.res, putOwnerInjection.next);
    assert.strictEqual(putOwnerInjection.getNextCalled(), false);
    assert.strictEqual(putOwnerInjection.res.statusCode, 400);

    const unknownFieldReq = mockReqRes({
      body: {
        name: 'Spouse Profile',
        isActive: false
      }
    });
    validateUpdatePatient(unknownFieldReq.req, unknownFieldReq.res, unknownFieldReq.next);
    assert.strictEqual(unknownFieldReq.getNextCalled(), false);
    assert.strictEqual(unknownFieldReq.res.statusCode, 400);
    assert.match(unknownFieldReq.res.jsonData.message, /Invalid field/);
  });

  it('rejects malformed ObjectId route parameters with 400', () => {
    for (const badId of ['invalid-id', '123456789012', '../etc/passwd', '$ne']) {
      const { req, res, next, getNextCalled } = mockReqRes({ params: { id: badId } });
      validatePatientIdParam(req, res, next);
      assert.strictEqual(getNextCalled(), false);
      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.jsonData.message, 'Invalid patient profile ID');
    }

    const valid = mockReqRes({ params: { id: '673cf9010000000000000abc' } });
    validatePatientIdParam(valid.req, valid.res, valid.next);
    assert.strictEqual(valid.getNextCalled(), true);
  });

  it('requires authentication on all /api/patients endpoints and rejects invalid IDs via HTTP app', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;
    const originalFindById = User.findById;

    User.findById = (id) => ({
      select: async () => ({ _id: id, name: 'Test Owner', email: 'owner@example.com' })
    });

    const app = require('../server');
    const server = app.listen(0);
    const { port } = server.address();

    const makeRequest = (path, method = 'GET', headers = {}, bodyObj = null) =>
      new Promise((resolve, reject) => {
        const payload = bodyObj ? JSON.stringify(bodyObj) : null;
        const reqHeaders = { ...headers };
        if (payload) {
          reqHeaders['Content-Type'] = 'application/json';
          reqHeaders['Content-Length'] = Buffer.byteLength(payload);
        }
        const req = http.request({ hostname: '127.0.0.1', port, path, method, headers: reqHeaders }, (res) => {
          let raw = '';
          res.on('data', (chunk) => {
            raw += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
        });
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
      });

    try {
      const token = generateToken(ownerId);

      // Unauthenticated rejections (401)
      assert.strictEqual((await makeRequest('/api/patients', 'GET')).status, 401);
      assert.strictEqual(
        (await makeRequest('/api/patients', 'POST', {}, { name: 'Kid' })).status,
        401
      );
      assert.strictEqual(
        (await makeRequest('/api/patients/673cf9010000000000000022', 'GET')).status,
        401
      );
      assert.strictEqual(
        (await makeRequest('/api/patients/673cf9010000000000000022', 'PUT', {}, { name: 'Kid' })).status,
        401
      );
      assert.strictEqual(
        (await makeRequest('/api/patients/673cf9010000000000000022/archive', 'PATCH')).status,
        401
      );

      // Authenticated invalid ObjectId rejections (400) across GET/PUT/PATCH
      const authHeaders = { Authorization: `Bearer ${token}` };
      const badGet = await makeRequest('/api/patients/not-a-valid-object-id', 'GET', authHeaders);
      assert.strictEqual(badGet.status, 400);

      const badPut = await makeRequest('/api/patients/123456789012', 'PUT', authHeaders, {
        name: 'Valid Name'
      });
      assert.strictEqual(badPut.status, 400);

      const badArchive = await makeRequest('/api/patients/bad-id/archive', 'PATCH', authHeaders);
      assert.strictEqual(badArchive.status, 400);
    } finally {
      server.close();
      User.findById = originalFindById;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });
});

describe('Phase 2C: Patient CRUD Controller, Atomic Concurrency, Limits & Self-Profile Invariants', () => {
  const ownerId = '673cf9010000000000000010';
  const profileId = '673cf9010000000000000022';

  it('creates an active family profile scoped strictly to req.user._id and supports listing sorted with self first', async () => {
    const originalFindOneAndUpdate = User.findOneAndUpdate;
    const originalCreate = PatientProfile.create;
    const originalFind = PatientProfile.find;

    let createArgs = null;
    const reserveFilters = [];
    const listFilters = [];

    User.findOneAndUpdate = async (filter, update) => {
      reserveFilters.push({ filter, update });
      return { _id: ownerId, activePatientCount: 2 };
    };
    PatientProfile.create = async (doc) => {
      createArgs = doc;
      return { _id: profileId, ...doc };
    };
    PatientProfile.find = async (filter) => {
      listFilters.push(filter);
      return [
        {
          _id: profileId,
          accountOwnerId: ownerId,
          name: 'Spouse Member',
          relationship: 'spouse',
          isActive: true,
          createdAt: '2026-12-01T00:00:00.000Z'
        },
        {
          _id: '673cf9010000000000000021',
          accountOwnerId: ownerId,
          name: 'Owner Self',
          relationship: 'self',
          isActive: true,
          createdAt: '2026-12-02T00:00:00.000Z'
        }
      ];
    };

    try {
      const createReqRes = mockReqRes({
        user: { _id: ownerId },
        body: { name: 'Spouse Member', relationship: 'spouse' }
      });
      createReqRes.req.sanitizedPatient = {
        name: 'Spouse Member',
        relationship: 'spouse',
        allergies: ['Sulfa']
      };

      await createPatientProfile(createReqRes.req, createReqRes.res);
      assert.strictEqual(createReqRes.res.statusCode, 201);
      assert.strictEqual(createReqRes.res.jsonData.success, true);
      assert.strictEqual(createArgs.accountOwnerId, ownerId);
      assert.strictEqual(createArgs.isActive, true);
      assert.deepStrictEqual(reserveFilters[0].filter, {
        _id: ownerId,
        activePatientCount: { $lt: MAX_ACTIVE_PROFILES_PER_OWNER }
      });
      assert.deepStrictEqual(reserveFilters[0].update, { $inc: { activePatientCount: 1 } });

      const listReqRes = mockReqRes({ user: { _id: ownerId } });
      await getPatientProfiles(listReqRes.req, listReqRes.res);
      assert.strictEqual(listReqRes.res.statusCode, 200);
      assert.deepStrictEqual(listFilters[0], { accountOwnerId: ownerId, isActive: true });
      assert.strictEqual(listReqRes.res.jsonData.data.patients[0].relationship, 'self');
      assert.strictEqual(listReqRes.res.jsonData.data.patients[1].relationship, 'spouse');
    } finally {
      User.findOneAndUpdate = originalFindOneAndUpdate;
      PatientProfile.create = originalCreate;
      PatientProfile.find = originalFind;
    }
  });

  it('enforces maximum 15 active profiles atomically across concurrent requests at the 14-profile boundary (including lazy counter init)', async () => {
    const originalFindOneAndUpdate = User.findOneAndUpdate;
    const originalFindById = User.findById;
    const originalUpdateOne = User.updateOne;
    const originalCountDocuments = PatientProfile.countDocuments;
    const originalCreate = PatientProfile.create;

    // Simulate pre-Phase-2 migrated owner at 14 active profiles with uninitialized activePatientCount
    const dbState = {
      activePatientCount: undefined,
      activeProfilesCount: 14,
      createdProfiles: []
    };

    User.findOneAndUpdate = async (filter, update) => {
      if (
        String(filter._id) === ownerId &&
        typeof dbState.activePatientCount === 'number' &&
        dbState.activePatientCount < (filter.activePatientCount?.$lt ?? Infinity)
      ) {
        dbState.activePatientCount += update.$inc.activePatientCount;
        return { _id: ownerId, activePatientCount: dbState.activePatientCount };
      }
      return null;
    };

    User.findById = async () => ({
      _id: ownerId,
      activePatientCount: dbState.activePatientCount
    });

    User.updateOne = async (filter, update) => {
      if (filter.$or && (dbState.activePatientCount === undefined || dbState.activePatientCount === null)) {
        dbState.activePatientCount = update.$set.activePatientCount;
        return { acknowledged: true, modifiedCount: 1 };
      }
      return { acknowledged: true, modifiedCount: 0 };
    };

    PatientProfile.countDocuments = async () => dbState.activeProfilesCount;
    PatientProfile.create = async (doc) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      const created = { _id: `prof_${dbState.createdProfiles.length + 1}`, ...doc };
      dbState.createdProfiles.push(created);
      dbState.activeProfilesCount += 1;
      return created;
    };

    try {
      const concurrentRequests = Array.from({ length: 5 }, (_, idx) => {
        const rr = mockReqRes({ user: { _id: ownerId } });
        rr.req.sanitizedPatient = { name: `Concurrent Member ${idx}`, relationship: 'other' };
        return createPatientProfile(rr.req, rr.res).then(() => rr.res);
      });

      const responses = await Promise.all(concurrentRequests);
      const successes = responses.filter((r) => r.statusCode === 201);
      const rejected = responses.filter((r) => r.statusCode === 400);

      assert.strictEqual(successes.length, 1);
      assert.strictEqual(rejected.length, 4);
      assert.match(rejected[0].jsonData.message, /Maximum limit of 15 active patient profiles/);
      assert.strictEqual(dbState.createdProfiles.length, 1);
      assert.strictEqual(dbState.activePatientCount, 15);
      assert.strictEqual(dbState.activeProfilesCount, 15);
    } finally {
      User.findOneAndUpdate = originalFindOneAndUpdate;
      User.findById = originalFindById;
      User.updateOne = originalUpdateOne;
      PatientProfile.countDocuments = originalCountDocuments;
      PatientProfile.create = originalCreate;
    }
  });

  it('rolls back reserved slot on failed PatientProfile.create in fallback mode and via transaction abort', async () => {
    const originalFindOneAndUpdate = User.findOneAndUpdate;
    const originalUpdateOne = User.updateOne;
    const originalCreate = PatientProfile.create;
    const originalStartSession = mongoose.startSession;

    // Part 1: Fallback mode slot rollback when PatientProfile.create throws after reserving slot
    let activeCount = 3;
    User.findOneAndUpdate = async () => {
      activeCount += 1;
      return { _id: ownerId, activePatientCount: activeCount };
    };
    User.updateOne = async (filter, update) => {
      if (filter.activePatientCount?.$gt === 0 && activeCount > 0 && update.$inc?.activePatientCount) {
        activeCount += update.$inc.activePatientCount;
      }
      return { acknowledged: true, modifiedCount: 1 };
    };
    PatientProfile.create = async () => {
      const err = new Error('Simulated validation/write failure');
      err.name = 'ValidationError';
      throw err;
    };

    try {
      const rrFallback = mockReqRes({ user: { _id: ownerId } });
      rrFallback.req.sanitizedPatient = { name: 'Failed Member', relationship: 'other' };
      await createPatientProfile(rrFallback.req, rrFallback.res);

      assert.strictEqual(rrFallback.res.statusCode, 400);
      assert.strictEqual(activeCount, 3, 'Reserved slot must be rolled back on create failure');

      // Part 2: Transaction mode aborts cleanly and rolls back on failure
      const txEvents = [];
      const mockSession = {
        startTransaction: () => txEvents.push('startTransaction'),
        commitTransaction: async () => txEvents.push('commitTransaction'),
        abortTransaction: async () => txEvents.push('abortTransaction'),
        endSession: async () => txEvents.push('endSession')
      };
      mongoose.startSession = async () => mockSession;
      PatientProfile.create = async () => {
        throw new Error('DB outage inside tx');
      };

      const rrTx = mockReqRes({ user: { _id: ownerId } });
      rrTx.req.sanitizedPatient = { name: 'Tx Failed Member', relationship: 'other' };
      await createPatientProfile(rrTx.req, rrTx.res);

      assert.strictEqual(rrTx.res.statusCode, 500);
      assert.deepStrictEqual(txEvents, ['startTransaction', 'abortTransaction', 'endSession']);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findOneAndUpdate = originalFindOneAndUpdate;
      User.updateOne = originalUpdateOne;
      PatientProfile.create = originalCreate;
    }
  });

  it('retries TransientTransactionError / WriteConflict cleanly inside transactional create', async () => {
    const originalStartSession = mongoose.startSession;
    const originalFindOneAndUpdate = User.findOneAndUpdate;
    const originalCreate = PatientProfile.create;

    let attempts = 0;
    const events = [];
    mongoose.startSession = async () => ({
      startTransaction: () => events.push('start'),
      commitTransaction: async () => events.push('commit'),
      abortTransaction: async () => events.push('abort'),
      endSession: async () => events.push('end')
    });

    User.findOneAndUpdate = async () => {
      attempts += 1;
      if (attempts === 1) {
        const wcErr = new Error('WriteConflict');
        wcErr.code = 112;
        wcErr.errorLabels = ['TransientTransactionError'];
        throw wcErr;
      }
      return { _id: ownerId, activePatientCount: 5 };
    };
    PatientProfile.create = async (docs) => docs;

    try {
      const rr = mockReqRes({ user: { _id: ownerId } });
      rr.req.sanitizedPatient = { name: 'Retry Member', relationship: 'son' };
      await createPatientProfile(rr.req, rr.res);

      assert.strictEqual(rr.res.statusCode, 201);
      assert.strictEqual(attempts, 2);
      assert.deepStrictEqual(events, ['start', 'abort', 'end', 'start', 'commit', 'end']);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findOneAndUpdate = originalFindOneAndUpdate;
      PatientProfile.create = originalCreate;
    }
  });

  it('prevents duplicate active Self profiles without reserving a counter slot', async () => {
    const originalFindOne = PatientProfile.findOne;
    const originalFindOneAndUpdate = User.findOneAndUpdate;

    let reserveCalled = false;
    PatientProfile.findOne = async () => ({ _id: 'existing-self', relationship: 'self', isActive: true });
    User.findOneAndUpdate = async () => {
      reserveCalled = true;
      return { _id: ownerId, activePatientCount: 2 };
    };

    try {
      const dupSelfReqRes = mockReqRes({ user: { _id: ownerId } });
      dupSelfReqRes.req.sanitizedPatient = { name: 'Second Self', relationship: 'self' };

      await createPatientProfile(dupSelfReqRes.req, dupSelfReqRes.res);
      assert.strictEqual(dupSelfReqRes.res.statusCode, 409);
      assert.match(dupSelfReqRes.res.jsonData.message, /active self profile already exists/);
      assert.strictEqual(reserveCalled, false);
    } finally {
      PatientProfile.findOne = originalFindOne;
      User.findOneAndUpdate = originalFindOneAndUpdate;
    }
  });

  it('enforces atomic archive concurrency: repeated concurrent archives decrement activePatientCount only once', async () => {
    const originalProfileFindOneAndUpdate = PatientProfile.findOneAndUpdate;
    const originalProfileFindOne = PatientProfile.findOne;
    const originalUserFindOneAndUpdate = User.findOneAndUpdate;

    const dbState = {
      profile: {
        _id: profileId,
        accountOwnerId: ownerId,
        relationship: 'spouse',
        isActive: true
      },
      activePatientCount: 4
    };

    PatientProfile.findOneAndUpdate = async (filter, update) => {
      if (
        String(filter._id) === profileId &&
        String(filter.accountOwnerId) === ownerId &&
        filter.isActive === true &&
        dbState.profile.isActive === true &&
        dbState.profile.relationship !== 'self'
      ) {
        dbState.profile.isActive = update.$set.isActive;
        return { ...dbState.profile };
      }
      return null;
    };
    PatientProfile.findOne = async () =>
      dbState.profile.isActive ? { ...dbState.profile } : null;
    User.findOneAndUpdate = async (filter, update) => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (dbState.activePatientCount > 0 && update.$inc?.activePatientCount) {
        dbState.activePatientCount += update.$inc.activePatientCount;
      }
      return { _id: ownerId, activePatientCount: dbState.activePatientCount };
    };

    try {
      const concurrentArchives = Array.from({ length: 3 }, () => {
        const rr = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
        return archivePatientProfile(rr.req, rr.res).then(() => rr.res);
      });

      const responses = await Promise.all(concurrentArchives);
      const okCount = responses.filter((r) => r.statusCode === 200).length;
      const notFoundCount = responses.filter((r) => r.statusCode === 404).length;

      assert.strictEqual(okCount, 1);
      assert.strictEqual(notFoundCount, 2);
      assert.strictEqual(dbState.profile.isActive, false);
      assert.strictEqual(dbState.activePatientCount, 3, 'Repeated concurrent archives must never decrement twice');
    } finally {
      PatientProfile.findOneAndUpdate = originalProfileFindOneAndUpdate;
      PatientProfile.findOne = originalProfileFindOne;
      User.findOneAndUpdate = originalUserFindOneAndUpdate;
    }
  });

  it('enforces ownership and active status on GET, PUT, and PATCH archive (rejects cross-owner and archived profiles with 404)', async () => {
    const originalFindOne = PatientProfile.findOne;
    const originalFindOneAndUpdate = PatientProfile.findOneAndUpdate;
    const observedFindFilters = [];

    PatientProfile.findOne = async (filter) => {
      observedFindFilters.push(filter);
      return null;
    };
    PatientProfile.findOneAndUpdate = async () => null;

    try {
      const getReqRes = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      await getPatientProfileById(getReqRes.req, getReqRes.res);
      assert.strictEqual(getReqRes.res.statusCode, 404);

      const putReqRes = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      putReqRes.req.sanitizedPatient = { name: 'Attempted Cross-Owner Edit' };
      await updatePatientProfile(putReqRes.req, putReqRes.res);
      assert.strictEqual(putReqRes.res.statusCode, 404);

      const archiveReqRes = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      await archivePatientProfile(archiveReqRes.req, archiveReqRes.res);
      assert.strictEqual(archiveReqRes.res.statusCode, 404);

      for (const filter of observedFindFilters) {
        assert.deepStrictEqual(filter, {
          _id: profileId,
          accountOwnerId: ownerId,
          isActive: true
        });
      }
    } finally {
      PatientProfile.findOne = originalFindOne;
      PatientProfile.findOneAndUpdate = originalFindOneAndUpdate;
    }
  });

  it('updates Self profile atomically and rolls back on sync failure (transaction abort & fallback rollback)', async () => {
    const originalFindOne = PatientProfile.findOne;
    const originalUserUpdate = User.findByIdAndUpdate;
    const originalStartSession = mongoose.startSession;

    // 1. Happy path sync
    const syncedUsers = [];
    const mockSelfProfile = {
      _id: profileId,
      accountOwnerId: ownerId,
      name: 'Old Name',
      age: 30,
      relationship: 'self',
      isActive: true,
      async save() {
        return this;
      }
    };

    PatientProfile.findOne = async () => mockSelfProfile;
    User.findByIdAndUpdate = async (id, update) => {
      syncedUsers.push({ id, update });
      return { _id: id };
    };

    try {
      const reqRes = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      reqRes.req.sanitizedPatient = {
        name: 'Updated Self Name',
        age: 35,
        allergies: ['Peanuts']
      };

      await updatePatientProfile(reqRes.req, reqRes.res);
      assert.strictEqual(reqRes.res.statusCode, 200);
      assert.strictEqual(mockSelfProfile.name, 'Updated Self Name');
      assert.strictEqual(mockSelfProfile.age, 35);
      assert.strictEqual(syncedUsers.length, 1);

      // 2. Fallback rollback when User sync fails after PatientProfile save
      User.findByIdAndUpdate = async () => {
        throw new Error('Simulated User sync failure');
      };

      const failFallbackReqRes = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      failFallbackReqRes.req.sanitizedPatient = { name: 'Inconsistent Name', age: 40 };

      await updatePatientProfile(failFallbackReqRes.req, failFallbackReqRes.res);
      assert.strictEqual(failFallbackReqRes.res.statusCode, 500);
      assert.strictEqual(mockSelfProfile.name, 'Updated Self Name', 'Fallback rollback must restore prior name');
      assert.strictEqual(mockSelfProfile.age, 35, 'Fallback rollback must restore prior age');

      // 3. Transaction abort when User sync fails inside transaction
      const txEvents = [];
      mongoose.startSession = async () => ({
        startTransaction: () => txEvents.push('start'),
        commitTransaction: async () => txEvents.push('commit'),
        abortTransaction: async () => txEvents.push('abort'),
        endSession: async () => txEvents.push('end')
      });

      const failTxReqRes = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      failTxReqRes.req.sanitizedPatient = { name: 'Tx Aborted Name' };
      await updatePatientProfile(failTxReqRes.req, failTxReqRes.res);

      assert.strictEqual(failTxReqRes.res.statusCode, 500);
      assert.deepStrictEqual(txEvents, ['start', 'abort', 'end']);
    } finally {
      mongoose.startSession = originalStartSession;
      PatientProfile.findOne = originalFindOne;
      User.findByIdAndUpdate = originalUserUpdate;
    }
  });

  it('prevents changing relationship to/from self during PUT and prevents archiving Self profile via PATCH', async () => {
    const originalFindOne = PatientProfile.findOne;
    const originalFindOneAndUpdate = PatientProfile.findOneAndUpdate;

    try {
      // Self profile cannot be archived
      PatientProfile.findOneAndUpdate = async () => null;
      PatientProfile.findOne = async () => ({
        _id: profileId,
        accountOwnerId: ownerId,
        relationship: 'self',
        isActive: true
      });

      const archiveSelfReqRes = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      await archivePatientProfile(archiveSelfReqRes.req, archiveSelfReqRes.res);
      assert.strictEqual(archiveSelfReqRes.res.statusCode, 400);
      assert.match(archiveSelfReqRes.res.jsonData.message, /Self patient profile cannot be archived/);

      // Self relationship cannot be changed on PUT
      const changeSelfRelReqRes = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      changeSelfRelReqRes.req.sanitizedPatient = { relationship: 'other' };
      await updatePatientProfile(changeSelfRelReqRes.req, changeSelfRelReqRes.res);
      assert.strictEqual(changeSelfRelReqRes.res.statusCode, 400);
      assert.match(changeSelfRelReqRes.res.jsonData.message, /Self profile relationship cannot be changed/);

      // Non-self profile cannot be reassigned to self on PUT
      PatientProfile.findOne = async () => ({
        _id: profileId,
        accountOwnerId: ownerId,
        relationship: 'spouse',
        isActive: true
      });
      const promoteToSelfReqRes = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      promoteToSelfReqRes.req.sanitizedPatient = { relationship: 'self' };
      await updatePatientProfile(promoteToSelfReqRes.req, promoteToSelfReqRes.res);
      assert.strictEqual(promoteToSelfReqRes.res.statusCode, 400);
      assert.match(promoteToSelfReqRes.res.jsonData.message, /Cannot reassign a family profile to self/);
    } finally {
      PatientProfile.findOne = originalFindOne;
      PatientProfile.findOneAndUpdate = originalFindOneAndUpdate;
    }
  });

  it('keeps PUT /api/auth/profile compatible, syncs Self PatientProfile, and rolls back / aborts on sync failure', async () => {
    const originalFindById = User.findById;
    const originalProfileUpdate = PatientProfile.findOneAndUpdate;
    const originalStartSession = mongoose.startSession;

    const syncedProfiles = [];
    const mockUserDoc = {
      _id: ownerId,
      name: 'Owner Name',
      email: 'owner@example.com',
      bloodGroup: 'O+',
      async save() {
        return this;
      }
    };

    User.findById = async () => mockUserDoc;
    PatientProfile.findOneAndUpdate = async (filter, update) => {
      syncedProfiles.push({ filter, update });
      return null;
    };

    try {
      // 1. Happy path sync
      const reqRes = mockReqRes({ user: { _id: ownerId } });
      reqRes.req.sanitizedProfile = { name: 'Synced Owner', bloodGroup: 'A+' };

      await updateUserProfile(reqRes.req, reqRes.res);
      assert.strictEqual(reqRes.res.statusCode, 200);
      assert.strictEqual(reqRes.res.jsonData.data.user.name, 'Synced Owner');
      assert.strictEqual(syncedProfiles.length, 1);
      assert.deepStrictEqual(syncedProfiles[0].filter, {
        accountOwnerId: ownerId,
        relationship: 'self',
        isActive: true
      });
      assert.strictEqual(syncedProfiles[0].update.$set.name, 'Synced Owner');
      assert.strictEqual(syncedProfiles[0].update.$set.bloodGroup, 'A+');

      // 2. Fallback rollback when PatientProfile sync fails after User save
      PatientProfile.findOneAndUpdate = async () => {
        throw new Error('Simulated Self profile sync outage');
      };

      const failFallback = mockReqRes({ user: { _id: ownerId } });
      failFallback.req.sanitizedProfile = { name: 'Broken Sync Name', bloodGroup: 'B+' };
      await updateUserProfile(failFallback.req, failFallback.res);

      assert.strictEqual(failFallback.res.statusCode, 500);
      assert.strictEqual(mockUserDoc.name, 'Synced Owner', 'User name must roll back on sync failure');
      assert.strictEqual(mockUserDoc.bloodGroup, 'A+', 'User bloodGroup must roll back on sync failure');

      // 3. Transaction abort when PatientProfile sync fails inside transaction
      const txEvents = [];
      mongoose.startSession = async () => ({
        startTransaction: () => txEvents.push('start'),
        commitTransaction: async () => txEvents.push('commit'),
        abortTransaction: async () => txEvents.push('abort'),
        endSession: async () => txEvents.push('end')
      });

      const failTx = mockReqRes({ user: { _id: ownerId } });
      failTx.req.sanitizedProfile = { name: 'Tx Rollback Name' };
      await updateUserProfile(failTx.req, failTx.res);

      assert.strictEqual(failTx.res.statusCode, 500);
      assert.deepStrictEqual(txEvents, ['start', 'abort', 'end']);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findById = originalFindById;
      PatientProfile.findOneAndUpdate = originalProfileUpdate;
    }
  });

  it('retries atomic slot reservation when a concurrent request already initialized activePatientCount', async () => {
    const originalFindOneAndUpdate = User.findOneAndUpdate;
    const originalFindById = User.findById;
    const originalUpdateOne = User.updateOne;
    const originalCountDocuments = PatientProfile.countDocuments;
    const originalCreate = PatientProfile.create;

    // Interleave Request A (initializes 1 -> reserves 2) and Request B (initial lookup sees null,
    // then User.findById sees 2 after Request A initialized it, and retry must reserve 2 -> 3)
    const dbState = {
      activePatientCount: undefined,
      activeProfilesCount: 1,
      initialFindOneCalls: 0,
      createdProfiles: []
    };

    let releaseSecondLookup;
    const secondLookupReady = new Promise((resolve) => {
      releaseSecondLookup = resolve;
    });

    User.findOneAndUpdate = async (filter, update) => {
      if (dbState.initialFindOneCalls < 2 && dbState.activePatientCount === undefined) {
        dbState.initialFindOneCalls += 1;
        return null;
      }
      if (
        String(filter._id) === ownerId &&
        typeof dbState.activePatientCount === 'number' &&
        dbState.activePatientCount < (filter.activePatientCount?.$lt ?? Infinity)
      ) {
        dbState.activePatientCount += update.$inc.activePatientCount;
        if (dbState.activePatientCount === 2) {
          releaseSecondLookup();
        }
        return { _id: ownerId, activePatientCount: dbState.activePatientCount };
      }
      return null;
    };

    let findByIdCalls = 0;
    User.findById = async () => {
      findByIdCalls += 1;
      if (findByIdCalls === 2) {
        // Wait until Request A has initialized activePatientCount and reserved 1 -> 2
        await secondLookupReady;
      }
      return {
        _id: ownerId,
        activePatientCount: dbState.activePatientCount
      };
    };

    User.updateOne = async (filter, update) => {
      if (filter.$or && (dbState.activePatientCount === undefined || dbState.activePatientCount === null)) {
        dbState.activePatientCount = update.$set.activePatientCount;
        return { acknowledged: true, modifiedCount: 1 };
      }
      return { acknowledged: true, modifiedCount: 0 };
    };

    PatientProfile.countDocuments = async () => dbState.activeProfilesCount;
    PatientProfile.create = async (doc) => {
      const created = { _id: `concurrent_${dbState.createdProfiles.length + 1}`, ...doc };
      dbState.createdProfiles.push(created);
      return created;
    };

    try {
      const reqA = mockReqRes({ user: { _id: ownerId } });
      reqA.req.sanitizedPatient = { name: 'Child One', relationship: 'son' };

      const reqB = mockReqRes({ user: { _id: ownerId } });
      reqB.req.sanitizedPatient = { name: 'Child Two', relationship: 'daughter' };

      await Promise.all([
        createPatientProfile(reqA.req, reqA.res),
        createPatientProfile(reqB.req, reqB.res)
      ]);

      assert.strictEqual(reqA.res.statusCode, 201);
      assert.strictEqual(reqB.res.statusCode, 201, 'Second concurrent request must retry reservation instead of failing with limitReached');
      assert.strictEqual(dbState.activePatientCount, 3);
      assert.strictEqual(dbState.createdProfiles.length, 2);

      // Verify retry still enforces limit when already initialized at 15
      dbState.activePatientCount = 15;
      const reqAtLimit = mockReqRes({ user: { _id: ownerId } });
      reqAtLimit.req.sanitizedPatient = { name: 'Over Limit', relationship: 'other' };
      await createPatientProfile(reqAtLimit.req, reqAtLimit.res);
      assert.strictEqual(reqAtLimit.res.statusCode, 400);
      assert.strictEqual(dbState.activePatientCount, 15);
    } finally {
      User.findOneAndUpdate = originalFindOneAndUpdate;
      User.findById = originalFindById;
      User.updateOne = originalUpdateOne;
      PatientProfile.countDocuments = originalCountDocuments;
      PatientProfile.create = originalCreate;
    }
  });

  it('triggers transaction fallback only for genuine transaction-unsupported errors, not IllegalOperation or replica-set failover', async () => {
    const originalStartSession = mongoose.startSession;

    // Unit checks on classifier
    const standaloneErr = new Error(
      'Transaction numbers are only allowed on a replica set member or mongos'
    );
    standaloneErr.code = 20;
    standaloneErr.codeName = 'IllegalOperation';
    assert.strictEqual(isTransactionUnsupportedError(standaloneErr), true);

    const unrelatedIllegalOp = new Error(
      'Cannot create namespace test.coll inside a multi-document transaction'
    );
    unrelatedIllegalOp.code = 20;
    unrelatedIllegalOp.codeName = 'IllegalOperation';
    assert.strictEqual(isTransactionUnsupportedError(unrelatedIllegalOp), false);

    const failoverErr = new Error('No primary found in replica set during election');
    assert.strictEqual(isTransactionUnsupportedError(failoverErr), false);

    try {
      let txEvents = [];
      mongoose.startSession = async () => ({
        startTransaction: () => txEvents.push('start'),
        commitTransaction: async () => txEvents.push('commit'),
        abortTransaction: async () => txEvents.push('abort'),
        endSession: async () => txEvents.push('end')
      });

      // 1. Genuine standalone error triggers fallback cleanly
      let fallbackCalls = 0;
      const standaloneRes = await runWithTransactionOrFallback(
        async () => {
          throw standaloneErr;
        },
        async () => {
          fallbackCalls += 1;
          return 'fallback-ok';
        }
      );
      assert.strictEqual(standaloneRes.usedTransaction, false);
      assert.strictEqual(standaloneRes.result, 'fallback-ok');
      assert.strictEqual(fallbackCalls, 1);
      assert.deepStrictEqual(txEvents, ['start', 'abort', 'end']);

      // 2. Unrelated IllegalOperation rethrows without running fallback
      txEvents = [];
      fallbackCalls = 0;
      await assert.rejects(
        () =>
          runWithTransactionOrFallback(
            async () => {
              throw unrelatedIllegalOp;
            },
            async () => {
              fallbackCalls += 1;
            }
          ),
        /Cannot create namespace/
      );
      assert.strictEqual(fallbackCalls, 0);
      assert.deepStrictEqual(txEvents, ['start', 'abort', 'end']);

      // 3. Replica-set failover error rethrows without running fallback
      txEvents = [];
      fallbackCalls = 0;
      await assert.rejects(
        () =>
          runWithTransactionOrFallback(
            async () => {
              throw failoverErr;
            },
            async () => {
              fallbackCalls += 1;
            }
          ),
        /No primary found in replica set/
      );
      assert.strictEqual(fallbackCalls, 0);
      assert.deepStrictEqual(txEvents, ['start', 'abort', 'end']);
    } finally {
      mongoose.startSession = originalStartSession;
    }
  });
});
