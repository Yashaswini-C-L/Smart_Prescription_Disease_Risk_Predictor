const { describe, it } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const mongoose = require('mongoose');

const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const { generateToken } = require('../controllers/authController');
const {
  MAX_ACTIVE_PROFILES_PER_OWNER,
  getPatientProfiles,
  getArchivedPatientProfiles,
  restorePatientProfile
} = require('../controllers/patientController');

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

  return { req, res };
};

const makeHttpRequest = (port, { method, path, headers = {} }) =>
  new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path, method, headers },
      (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : null;
          } catch (_) {
            parsed = raw;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });

describe('Phase 3B: Archived Family Profiles Listing & Safe Restoration', () => {
  it('1-3. GET /api/patients/archived returns only owner-scoped archived profiles while keeping GET /api/patients active-only (and routes cleanly before /:id)', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const ownerA = '673cf9010000000000000a01';
    const ownerB = '673cf9010000000000000a02';

    const store = [
      {
        _id: '673cf9010000000000000b01',
        accountOwnerId: ownerA,
        name: 'Owner A Self',
        relationship: 'self',
        isActive: true,
        updatedAt: '2026-01-01T00:00:00.000Z'
      },
      {
        _id: '673cf9010000000000000b02',
        accountOwnerId: ownerA,
        name: 'Archived Parent A',
        relationship: 'parent',
        isActive: false,
        updatedAt: '2026-01-03T00:00:00.000Z'
      },
      {
        _id: '673cf9010000000000000b03',
        accountOwnerId: ownerA,
        name: 'Archived Sibling A',
        relationship: 'sibling',
        isActive: false,
        updatedAt: '2026-01-02T00:00:00.000Z'
      },
      {
        _id: '673cf9010000000000000b04',
        accountOwnerId: ownerB,
        name: 'Archived Foreign B',
        relationship: 'spouse',
        isActive: false,
        updatedAt: '2026-01-04T00:00:00.000Z'
      }
    ];

    const originalFind = PatientProfile.find;
    const originalUserFindById = User.findById;

    PatientProfile.find = async (filter) =>
      store.filter(
        (doc) =>
          doc.accountOwnerId === filter.accountOwnerId && doc.isActive === filter.isActive
      );

    User.findById = (id) => ({
      select: async () => ({
        _id: id,
        name: 'Owner A',
        email: 'ownera@example.com',
        isActive: true,
        tokenVersion: 0
      })
    });

    const app = require('../server');
    const server = app.listen(0);
    const { port } = server.address();

    try {
      // Unauthenticated GET /api/patients/archived -> 401
      const unauthArchived = await makeHttpRequest(port, {
        method: 'GET',
        path: '/api/patients/archived'
      });
      assert.strictEqual(unauthArchived.status, 401);

      // Authenticated HTTP GET /api/patients/archived resolves archived list (not shadowed by /:id)
      const tokenA = generateToken(ownerA, 0);
      const httpArchived = await makeHttpRequest(port, {
        method: 'GET',
        path: '/api/patients/archived',
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(httpArchived.status, 200);
      assert.strictEqual(httpArchived.body.success, true);
      assert.strictEqual(httpArchived.body.data.patients.length, 2);
      assert.ok(httpArchived.body.data.patients.every((p) => p.isActive === false));
      assert.ok(httpArchived.body.data.patients.every((p) => p.accountOwnerId === ownerA));
      assert.strictEqual(httpArchived.body.data.patients[0].name, 'Archived Parent A');

      // Direct controller archived listing for Owner B never leaks Owner A profiles
      const ownerBReq = mockReqRes({ user: { _id: ownerB } });
      await getArchivedPatientProfiles(ownerBReq.req, ownerBReq.res);
      assert.strictEqual(ownerBReq.res.statusCode, 200);
      assert.strictEqual(ownerBReq.res.jsonData.data.patients.length, 1);
      assert.strictEqual(ownerBReq.res.jsonData.data.patients[0].name, 'Archived Foreign B');

      // Active listing GET /api/patients remains active-only
      const activeReq = mockReqRes({ user: { _id: ownerA } });
      await getPatientProfiles(activeReq.req, activeReq.res);
      assert.strictEqual(activeReq.res.statusCode, 200);
      assert.strictEqual(activeReq.res.jsonData.data.patients.length, 1);
      assert.strictEqual(activeReq.res.jsonData.data.patients[0].isActive, true);
    } finally {
      server.close();
      PatientProfile.find = originalFind;
      User.findById = originalUserFindById;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('4-5. restores archived profile atomically inside transaction, increments activePatientCount once, and returns restored profile', async () => {
    const ownerId = '673cf9010000000000000a10';
    const targetProfileId = '673cf9010000000000000b10';

    let ownerCount = 1;
    const profileDoc = {
      _id: targetProfileId,
      accountOwnerId: ownerId,
      name: 'Archived Spouse',
      relationship: 'spouse',
      isActive: false
    };

    const originalStartSession = mongoose.startSession;
    const originalUserFindOneAndUpdate = User.findOneAndUpdate;
    const originalProfileFindOneAndUpdate = PatientProfile.findOneAndUpdate;

    const txEvents = [];
    const mockSession = {
      startTransaction: () => txEvents.push('startTransaction'),
      commitTransaction: async () => txEvents.push('commitTransaction'),
      abortTransaction: async () => txEvents.push('abortTransaction'),
      endSession: async () => txEvents.push('endSession')
    };
    mongoose.startSession = async () => mockSession;

    User.findOneAndUpdate = async (filter, update, opts) => {
      assert.strictEqual(opts.session, mockSession);
      if (filter._id === ownerId && ownerCount < MAX_ACTIVE_PROFILES_PER_OWNER) {
        ownerCount += update.$inc.activePatientCount;
        txEvents.push('reserveSlot');
        return { _id: ownerId, activePatientCount: ownerCount };
      }
      return null;
    };

    PatientProfile.findOneAndUpdate = async (filter, update, opts) => {
      assert.strictEqual(opts.session, mockSession);
      if (
        filter._id === targetProfileId &&
        filter.accountOwnerId === ownerId &&
        filter.isActive === false &&
        filter.relationship?.$ne === 'self' &&
        profileDoc.isActive === false
      ) {
        profileDoc.isActive = update.$set.isActive;
        txEvents.push('restoreProfile');
        return { ...profileDoc };
      }
      return null;
    };

    try {
      const { req, res } = mockReqRes({
        method: 'PATCH',
        user: { _id: ownerId },
        params: { id: targetProfileId }
      });

      await restorePatientProfile(req, res);

      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.jsonData.success, true);
      assert.strictEqual(res.jsonData.data.patient.isActive, true);
      assert.strictEqual(ownerCount, 2);
      assert.deepStrictEqual(txEvents, [
        'startTransaction',
        'reserveSlot',
        'restoreProfile',
        'commitTransaction',
        'endSession'
      ]);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findOneAndUpdate = originalUserFindOneAndUpdate;
      PatientProfile.findOneAndUpdate = originalProfileFindOneAndUpdate;
    }
  });

  it('6. rejects restoration at the 15-profile limit without modifying PatientProfile', async () => {
    const ownerId = '673cf9010000000000000a11';
    const targetProfileId = '673cf9010000000000000b11';

    const originalStartSession = mongoose.startSession;
    const originalUserFindOneAndUpdate = User.findOneAndUpdate;
    const originalUserFindById = User.findById;
    const originalProfileFindOneAndUpdate = PatientProfile.findOneAndUpdate;

    let profileUpdated = false;

    mongoose.startSession = async () => {
      const err = new Error('Transaction numbers are only allowed on a replica set member or mongos');
      err.code = 20;
      throw err;
    };
    User.findOneAndUpdate = async () => null;
    User.findById = async () => ({ _id: ownerId, activePatientCount: MAX_ACTIVE_PROFILES_PER_OWNER });
    PatientProfile.findOneAndUpdate = async () => {
      profileUpdated = true;
      return null;
    };

    try {
      const { req, res } = mockReqRes({
        method: 'PATCH',
        user: { _id: ownerId },
        params: { id: targetProfileId }
      });

      await restorePatientProfile(req, res);
      assert.strictEqual(res.statusCode, 400);
      assert.match(res.jsonData.message, /Maximum limit of 15/i);
      assert.strictEqual(profileUpdated, false);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findOneAndUpdate = originalUserFindOneAndUpdate;
      User.findById = originalUserFindById;
      PatientProfile.findOneAndUpdate = originalProfileFindOneAndUpdate;
    }
  });

  it('7-8. handles double restoration safely without double-incrementing and enforces 15-profile limit under concurrent restores at 14 active', async () => {
    const ownerId = '673cf9010000000000000a12';
    const profileOneId = '673cf9010000000000000b12';
    const profileTwoId = '673cf9010000000000000b13';

    const originalStartSession = mongoose.startSession;
    const originalUserFindOneAndUpdate = User.findOneAndUpdate;
    const originalUserFindById = User.findById;
    const originalUserUpdateOne = User.updateOne;
    const originalProfileFindOneAndUpdate = PatientProfile.findOneAndUpdate;
    const originalProfileFindOne = PatientProfile.findOne;

    // Fallback path to verify atomic slot reservation + release directly across concurrent async calls
    mongoose.startSession = async () => {
      const err = new Error('Transaction numbers are only allowed on a replica set member or mongos');
      err.code = 20;
      throw err;
    };

    let ownerActiveCount = 5;
    const profiles = {
      [profileOneId]: {
        _id: profileOneId,
        accountOwnerId: ownerId,
        name: 'Double Restore Target',
        relationship: 'son',
        isActive: false
      },
      [profileTwoId]: {
        _id: profileTwoId,
        accountOwnerId: ownerId,
        name: 'Concurrent Second Profile',
        relationship: 'daughter',
        isActive: false
      }
    };

    User.findOneAndUpdate = async (filter, update) => {
      const limit = filter.activePatientCount?.$lt;
      if (filter._id === ownerId && ownerActiveCount < limit) {
        ownerActiveCount += update.$inc.activePatientCount;
        return { _id: ownerId, activePatientCount: ownerActiveCount };
      }
      return null;
    };
    User.findById = async () => ({ _id: ownerId, activePatientCount: ownerActiveCount });
    User.updateOne = async (filter, update) => {
      if (filter._id === ownerId && ownerActiveCount > 0 && update?.$inc?.activePatientCount) {
        ownerActiveCount += update.$inc.activePatientCount;
      }
      return { modifiedCount: 1 };
    };
    PatientProfile.findOneAndUpdate = async (filter, update) => {
      const target = profiles[filter._id];
      if (!target || target.accountOwnerId !== filter.accountOwnerId) return null;
      if (filter.isActive === false && target.isActive !== false) return null;
      if (filter.relationship?.$ne === 'self' && target.relationship === 'self') return null;

      // Introduce an async yield to ensure true interleaved concurrency
      await Promise.resolve();
      if (target.isActive !== false) return null;
      target.isActive = update.$set.isActive;
      return { ...target };
    };
    PatientProfile.findOne = async (filter) => {
      const target = profiles[filter._id];
      if (!target || target.accountOwnerId !== filter.accountOwnerId) return null;
      return { relationship: target.relationship, isActive: target.isActive };
    };

    try {
      // Scenario A: Two concurrent restore requests for the SAME archived profile
      const doubleReq1 = mockReqRes({ user: { _id: ownerId }, params: { id: profileOneId } });
      const doubleReq2 = mockReqRes({ user: { _id: ownerId }, params: { id: profileOneId } });

      await Promise.all([
        restorePatientProfile(doubleReq1.req, doubleReq1.res),
        restorePatientProfile(doubleReq2.req, doubleReq2.res)
      ]);

      const doubleStatuses = [doubleReq1.res.statusCode, doubleReq2.res.statusCode].sort();
      assert.deepStrictEqual(doubleStatuses, [200, 400]);
      // Started at 5 -> incremented strictly ONCE to 6 even with 2 concurrent restores
      assert.strictEqual(ownerActiveCount, 6);
      assert.strictEqual(profiles[profileOneId].isActive, true);

      // Scenario B: Concurrent restores of two DIFFERENT archived profiles when count is 14 (limit 15)
      ownerActiveCount = 14;
      profiles[profileOneId].isActive = false;
      profiles[profileTwoId].isActive = false;

      const concReq1 = mockReqRes({ user: { _id: ownerId }, params: { id: profileOneId } });
      const concReq2 = mockReqRes({ user: { _id: ownerId }, params: { id: profileTwoId } });

      await Promise.all([
        restorePatientProfile(concReq1.req, concReq1.res),
        restorePatientProfile(concReq2.req, concReq2.res)
      ]);

      const concStatuses = [concReq1.res.statusCode, concReq2.res.statusCode].sort();
      assert.deepStrictEqual(concStatuses, [200, 400]);
      assert.strictEqual(ownerActiveCount, 15);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findOneAndUpdate = originalUserFindOneAndUpdate;
      User.findById = originalUserFindById;
      User.updateOne = originalUserUpdateOne;
      PatientProfile.findOneAndUpdate = originalProfileFindOneAndUpdate;
      PatientProfile.findOne = originalProfileFindOne;
    }
  });

  it('9-11 & 14. rejects cross-owner (404), missing (404), already-active (400), and Self (400) restores and aborts/rolls back reserved slot cleanly', async () => {
    const ownerA = '673cf9010000000000000a20';
    const ownerB = '673cf9010000000000000a21';
    const activeId = '673cf9010000000000000b20';
    const foreignId = '673cf9010000000000000b21';
    const missingId = '673cf9010000000000000b99';
    const selfId = '673cf9010000000000000b22';
    const selfArchivedId = '673cf9010000000000000b23';

    const dbProfiles = {
      [activeId]: { _id: activeId, accountOwnerId: ownerA, relationship: 'spouse', isActive: true },
      [foreignId]: { _id: foreignId, accountOwnerId: ownerB, relationship: 'son', isActive: false },
      [selfId]: { _id: selfId, accountOwnerId: ownerA, relationship: 'self', isActive: true },
      [selfArchivedId]: {
        _id: selfArchivedId,
        accountOwnerId: ownerA,
        relationship: 'self',
        isActive: false
      }
    };

    const originalStartSession = mongoose.startSession;
    const originalUserFindOneAndUpdate = User.findOneAndUpdate;
    const originalProfileFindOneAndUpdate = PatientProfile.findOneAndUpdate;
    const originalProfileFindOne = PatientProfile.findOne;

    let abortCount = 0;
    let commitCount = 0;
    let activeCount = 2;

    mongoose.startSession = async () => {
      let stagedCount = activeCount;
      return {
        startTransaction: () => {
          stagedCount = activeCount;
        },
        commitTransaction: async () => {
          activeCount = stagedCount;
          commitCount += 1;
        },
        abortTransaction: async () => {
          stagedCount = activeCount;
          abortCount += 1;
        },
        endSession: async () => {}
      };
    };

    User.findOneAndUpdate = async () => ({ _id: ownerA, activePatientCount: activeCount + 1 });
    PatientProfile.findOneAndUpdate = async (filter) => {
      const doc = dbProfiles[filter._id];
      if (
        doc &&
        doc.accountOwnerId === filter.accountOwnerId &&
        doc.isActive === false &&
        doc.relationship !== 'self'
      ) {
        return { ...doc, isActive: true };
      }
      return null;
    };
    PatientProfile.findOne = async (filter) => {
      const doc = dbProfiles[filter._id];
      if (!doc || doc.accountOwnerId !== filter.accountOwnerId) return null;
      return { relationship: doc.relationship, isActive: doc.isActive };
    };

    try {
      // Cross-owner -> 404
      const crossReq = mockReqRes({ user: { _id: ownerA }, params: { id: foreignId } });
      await restorePatientProfile(crossReq.req, crossReq.res);
      assert.strictEqual(crossReq.res.statusCode, 404);

      // Missing -> 404
      const missingReq = mockReqRes({ user: { _id: ownerA }, params: { id: missingId } });
      await restorePatientProfile(missingReq.req, missingReq.res);
      assert.strictEqual(missingReq.res.statusCode, 404);

      // Already-active -> 400
      const activeReq = mockReqRes({ user: { _id: ownerA }, params: { id: activeId } });
      await restorePatientProfile(activeReq.req, activeReq.res);
      assert.strictEqual(activeReq.res.statusCode, 400);
      assert.match(activeReq.res.jsonData.message, /already active/i);

      // Self profile (active or hypothetically archived) -> 400 & never restored
      const selfReq = mockReqRes({ user: { _id: ownerA }, params: { id: selfId } });
      await restorePatientProfile(selfReq.req, selfReq.res);
      assert.strictEqual(selfReq.res.statusCode, 400);
      assert.match(selfReq.res.jsonData.message, /Self/i);

      const selfArchReq = mockReqRes({ user: { _id: ownerA }, params: { id: selfArchivedId } });
      await restorePatientProfile(selfArchReq.req, selfArchReq.res);
      assert.strictEqual(selfArchReq.res.statusCode, 400);
      assert.strictEqual(dbProfiles[selfArchivedId].isActive, false);

      assert.strictEqual(commitCount, 0);
      assert.strictEqual(abortCount, 5);
      assert.strictEqual(activeCount, 2);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findOneAndUpdate = originalUserFindOneAndUpdate;
      PatientProfile.findOneAndUpdate = originalProfileFindOneAndUpdate;
      PatientProfile.findOne = originalProfileFindOne;
    }
  });

  it('12-13. rolls back transaction on DB failure and releases reserved slot in non-transactional fallback on failure', async () => {
    const ownerId = '673cf9010000000000000a30';
    const profileId = '673cf9010000000000000b30';

    const originalStartSession = mongoose.startSession;
    const originalUserFindOneAndUpdate = User.findOneAndUpdate;
    const originalUserUpdateOne = User.updateOne;
    const originalProfileFindOneAndUpdate = PatientProfile.findOneAndUpdate;

    // Part A: Transaction failure rolls back both operations
    const txLog = [];
    mongoose.startSession = async () => ({
      startTransaction: () => txLog.push('startTx'),
      commitTransaction: async () => txLog.push('commitTx'),
      abortTransaction: async () => txLog.push('abortTx'),
      endSession: async () => txLog.push('endSession')
    });
    User.findOneAndUpdate = async () => {
      txLog.push('reserveSlot');
      return { _id: ownerId, activePatientCount: 3 };
    };
    PatientProfile.findOneAndUpdate = async () => {
      txLog.push('restoreThrows');
      throw new Error('Simulated DB write failure during restore');
    };

    try {
      const txFailReq = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      await restorePatientProfile(txFailReq.req, txFailReq.res);
      assert.strictEqual(txFailReq.res.statusCode, 500);
      assert.deepStrictEqual(txLog, [
        'startTx',
        'reserveSlot',
        'restoreThrows',
        'abortTx',
        'endSession'
      ]);

      // Part B: Fallback failure after slot reservation releases reserved slot via User.updateOne
      let fallbackCount = 2;
      let releaseCalled = false;

      mongoose.startSession = async () => {
        const err = new Error('Transaction numbers are only allowed on a replica set member or mongos');
        err.code = 20;
        throw err;
      };
      User.findOneAndUpdate = async () => {
        fallbackCount += 1;
        return { _id: ownerId, activePatientCount: fallbackCount };
      };
      User.updateOne = async (filter, update) => {
        releaseCalled = true;
        fallbackCount += update.$inc.activePatientCount;
        return { modifiedCount: 1 };
      };
      PatientProfile.findOneAndUpdate = async () => {
        throw new Error('Simulated fallback profile update error');
      };

      const fbFailReq = mockReqRes({ user: { _id: ownerId }, params: { id: profileId } });
      await restorePatientProfile(fbFailReq.req, fbFailReq.res);

      assert.strictEqual(fbFailReq.res.statusCode, 500);
      assert.strictEqual(releaseCalled, true);
      assert.strictEqual(fallbackCount, 2);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findOneAndUpdate = originalUserFindOneAndUpdate;
      User.updateOne = originalUserUpdateOne;
      PatientProfile.findOneAndUpdate = originalProfileFindOneAndUpdate;
    }
  });
});
