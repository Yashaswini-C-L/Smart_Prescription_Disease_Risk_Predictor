const { describe, it } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const MedicalRecord = require('../models/MedicalRecord');
const RiskAssessment = require('../models/RiskAssessment');
const StorageCleanupTask = require('../models/StorageCleanupTask');
const {
  deleteAccount,
  generateToken,
  ACCOUNT_CASCADE_CLEANUP_HANDLERS
} = require('../controllers/authController');
const {
  MAX_CLEANUP_ATTEMPTS,
  cleanupMedicalRecordsForAccount,
  createMedicalRecordCascadeCleanup,
  processPendingStorageCleanupTasks,
  buildRecordOwnershipFilter
} = require('../services/recordCascadeCleanupService');
const { createStorageCleanupWorker } = require('../services/storageCleanupWorker');
const { deleteFileFromGridFS } = require('../services/fileStorageService');
const { UPLOADS_DIR } = require('../middleware/uploadMiddleware');
const { validateDeleteAccount } = require('../middleware/validator');
const { deleteAccountLimiter } = require('../middleware/rateLimiter');
const { protect } = require('../middleware/authMiddleware');
const { runRequiredTransaction } = require('../utils/mongoTransaction');
const { JWT_CONFIG } = require('../config/jwtConfig');

const VALID_TEST_SECRET = 'c9a8f2e1d7b6a5c4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0';

const mockReqRes = (options = {}) => {
  const req = {
    headers: options.headers || {},
    body: options.body || {},
    query: options.query || {},
    params: options.params || {},
    method: options.method || 'DELETE',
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

describe('Delete Account: Validation, Auth, Rate Limiting & Strict Transactions', () => {
  it('validates payload strictly (missing password, >72 UTF-8 byte password, invalid confirmation, unexpected fields)', () => {
    // Missing password
    const missingPw = mockReqRes({ body: { confirmation: 'DELETE' } });
    validateDeleteAccount(missingPw.req, missingPw.res, missingPw.next);
    assert.strictEqual(missingPw.getNextCalled(), false);
    assert.strictEqual(missingPw.res.statusCode, 400);

    // Incorrect confirmation (lowercase, whitespace, or wrong string)
    for (const badConf of ['delete', ' DELETE ', 'YES', '', null]) {
      const badConfReq = mockReqRes({
        body: { currentPassword: 'ValidPassword123', confirmation: badConf }
      });
      validateDeleteAccount(badConfReq.req, badConfReq.res, badConfReq.next);
      assert.strictEqual(badConfReq.getNextCalled(), false);
      assert.strictEqual(badConfReq.res.statusCode, 400);
    }

    // Password exceeding 72 UTF-8 bytes
    const over72Multibyte = `A1${'🔒'.repeat(18)}`;
    assert.ok(Buffer.byteLength(over72Multibyte, 'utf8') > 72);
    const longPwReq = mockReqRes({
      body: { currentPassword: over72Multibyte, confirmation: 'DELETE' }
    });
    validateDeleteAccount(longPwReq.req, longPwReq.res, longPwReq.next);
    assert.strictEqual(longPwReq.getNextCalled(), false);
    assert.strictEqual(longPwReq.res.statusCode, 400);
    assert.match(longPwReq.res.jsonData.message, /72 bytes/);

    // Unexpected request fields (e.g. target userId injection)
    const extraFieldReq = mockReqRes({
      body: {
        currentPassword: 'ValidPassword123',
        confirmation: 'DELETE',
        userId: '673cf9010000000000000099'
      }
    });
    validateDeleteAccount(extraFieldReq.req, extraFieldReq.res, extraFieldReq.next);
    assert.strictEqual(extraFieldReq.getNextCalled(), false);
    assert.strictEqual(extraFieldReq.res.statusCode, 400);
    assert.match(extraFieldReq.res.jsonData.message, /Invalid field/);

    // Valid payload
    const validReq = mockReqRes({
      body: { currentPassword: 'ValidPassword123', confirmation: 'DELETE' }
    });
    validateDeleteAccount(validReq.req, validReq.res, validReq.next);
    assert.strictEqual(validReq.getNextCalled(), true);
    assert.deepStrictEqual(validReq.req.sanitizedDeleteAccount, {
      currentPassword: 'ValidPassword123',
      confirmation: 'DELETE'
    });
  });

  it('rejects unauthenticated and invalid/expired JWT requests on DELETE /api/auth/account via HTTP', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const app = require('../server');
    const server = app.listen(0);
    const { port } = server.address();

    const makeDeleteRequest = (headers = {}, bodyObj = null) =>
      new Promise((resolve, reject) => {
        const payload = bodyObj ? JSON.stringify(bodyObj) : null;
        const reqHeaders = { ...headers };
        if (payload) {
          reqHeaders['Content-Type'] = 'application/json';
          reqHeaders['Content-Length'] = Buffer.byteLength(payload);
        }
        const req = http.request(
          { hostname: '127.0.0.1', port, path: '/api/auth/account', method: 'DELETE', headers: reqHeaders },
          (res) => {
            let raw = '';
            res.on('data', (chunk) => {
              raw += chunk;
            });
            res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
          }
        );
        req.on('error', reject);
        if (payload) req.write(payload);
        req.end();
      });

    try {
      // Unauthenticated
      const unauthRes = await makeDeleteRequest({}, { currentPassword: 'Pass1234', confirmation: 'DELETE' });
      assert.strictEqual(unauthRes.status, 401);

      // Invalid signature JWT
      const invalidToken = jwt.sign({}, 'wrong_secret_key_with_at_least_32_characters_here', {
        algorithm: 'HS256',
        issuer: JWT_CONFIG.issuer,
        subject: '673cf9010000000000000001'
      });
      const invalidRes = await makeDeleteRequest(
        { Authorization: `Bearer ${invalidToken}` },
        { currentPassword: 'Pass1234', confirmation: 'DELETE' }
      );
      assert.strictEqual(invalidRes.status, 401);

      // Expired JWT
      const expiredToken = jwt.sign({}, VALID_TEST_SECRET, {
        algorithm: 'HS256',
        issuer: JWT_CONFIG.issuer,
        subject: '673cf9010000000000000001',
        expiresIn: '-5s'
      });
      const expiredRes = await makeDeleteRequest(
        { Authorization: `Bearer ${expiredToken}` },
        { currentPassword: 'Pass1234', confirmation: 'DELETE' }
      );
      assert.strictEqual(expiredRes.status, 401);
      assert.match(expiredRes.body.message, /expired/i);
    } finally {
      server.close();
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('enforces strict rate limiting on deleteAccountLimiter (blocks on 6th attempt)', () => {
    const testIp = '198.51.100.77';
    for (let i = 1; i <= 5; i += 1) {
      const rr = mockReqRes({ ip: testIp });
      deleteAccountLimiter(rr.req, rr.res, rr.next);
      assert.strictEqual(rr.getNextCalled(), true);
    }

    const blocked = mockReqRes({ ip: testIp });
    deleteAccountLimiter(blocked.req, blocked.res, blocked.next);
    assert.strictEqual(blocked.getNextCalled(), false);
    assert.strictEqual(blocked.res.statusCode, 429);
    assert.match(blocked.res.jsonData.message, /Too many account deletion attempts/);
  });

  it('rejects incorrect current password without opening a transaction or deleting records', async () => {
    const originalFindById = User.findById;
    const originalProfileDeleteMany = PatientProfile.deleteMany;
    const originalUserDeleteOne = User.deleteOne;
    const originalStartSession = mongoose.startSession;

    const ownerId = '673cf9010000000000000301';
    const passwordHash = await bcrypt.hash('CorrectPassword123', 10);

    let sessionOpened = false;
    let deletedAny = false;

    mongoose.startSession = async () => {
      sessionOpened = true;
      return {
        startTransaction: () => {},
        commitTransaction: async () => {},
        abortTransaction: async () => {},
        endSession: async () => {}
      };
    };
    User.findById = () => ({
      select: async () => ({ _id: ownerId, password: passwordHash })
    });
    PatientProfile.deleteMany = async () => {
      deletedAny = true;
    };
    User.deleteOne = async () => {
      deletedAny = true;
    };

    try {
      const rr = mockReqRes({
        user: { _id: ownerId },
        body: { currentPassword: 'WrongPassword123', confirmation: 'DELETE' }
      });
      rr.req.sanitizedDeleteAccount = {
        currentPassword: 'WrongPassword123',
        confirmation: 'DELETE'
      };

      await deleteAccount(rr.req, rr.res);
      assert.strictEqual(rr.res.statusCode, 401);
      assert.strictEqual(rr.res.jsonData.message, 'Current password is incorrect');
      assert.strictEqual(sessionOpened, false);
      assert.strictEqual(deletedAny, false);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findById = originalFindById;
      PatientProfile.deleteMany = originalProfileDeleteMany;
      User.deleteOne = originalUserDeleteOne;
    }
  });

  it('fails cleanly with 503 and performs NO fallback deletion when transactions are unavailable', async () => {
    const originalFindById = User.findById;
    const originalProfileFind = PatientProfile.find;
    const originalProfileDeleteMany = PatientProfile.deleteMany;
    const originalUserDeleteOne = User.deleteOne;
    const originalStartSession = mongoose.startSession;

    const ownerId = '673cf9010000000000000302';
    const passwordHash = await bcrypt.hash('ValidPassword123', 10);
    let writeExecuted = false;

    User.findById = () => ({
      select: async () => ({ _id: ownerId, password: passwordHash })
    });
    PatientProfile.find = async () => {
      writeExecuted = true;
      return [];
    };
    PatientProfile.deleteMany = async () => {
      writeExecuted = true;
      return { deletedCount: 0 };
    };
    User.deleteOne = async () => {
      writeExecuted = true;
      return { deletedCount: 0 };
    };

    try {
      // Case 1: disconnected / no active replica-set session (startSession not overridden)
      const rrNoSession = mockReqRes({ user: { _id: ownerId } });
      rrNoSession.req.sanitizedDeleteAccount = {
        currentPassword: 'ValidPassword123',
        confirmation: 'DELETE'
      };
      await deleteAccount(rrNoSession.req, rrNoSession.res);
      assert.strictEqual(rrNoSession.res.statusCode, 503);
      assert.strictEqual(writeExecuted, false);

      // Case 2: standalone MongoDB throws transaction-unsupported error
      const txEvents = [];
      mongoose.startSession = async () => ({
        startTransaction: () => txEvents.push('start'),
        commitTransaction: async () => txEvents.push('commit'),
        abortTransaction: async () => txEvents.push('abort'),
        endSession: async () => txEvents.push('end')
      });
      PatientProfile.find = async () => {
        const standaloneErr = new Error(
          'Transaction numbers are only allowed on a replica set member or mongos'
        );
        standaloneErr.code = 20;
        throw standaloneErr;
      };

      const rrStandalone = mockReqRes({ user: { _id: ownerId } });
      rrStandalone.req.sanitizedDeleteAccount = {
        currentPassword: 'ValidPassword123',
        confirmation: 'DELETE'
      };
      await deleteAccount(rrStandalone.req, rrStandalone.res);
      assert.strictEqual(rrStandalone.res.statusCode, 503);
      assert.deepStrictEqual(txEvents, ['start', 'abort', 'end']);

      // Direct unit verification on runRequiredTransaction
      await assert.rejects(
        () =>
          runRequiredTransaction(async () => {
            const err = new Error('Sessions are not supported');
            throw err;
          }),
        /Sessions are not supported/
      );
    } finally {
      mongoose.startSession = originalStartSession;
      User.findById = originalFindById;
      PatientProfile.find = originalProfileFind;
      PatientProfile.deleteMany = originalProfileDeleteMany;
      User.deleteOne = originalUserDeleteOne;
    }
  });

  it('commits transaction, deletes User + all owned profiles (self, active, archived), leaves other owners intact, and rejects old JWT afterwards', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const originalStartSession = mongoose.startSession;
    const originalFindById = User.findById;
    const originalProfileFind = PatientProfile.find;
    const originalProfileDeleteMany = PatientProfile.deleteMany;
    const originalUserDeleteOne = User.deleteOne;

    const ownerAId = '673cf9010000000000000401';
    const ownerBId = '673cf9010000000000000402';
    const passwordHash = await bcrypt.hash('OwnerAPassword123', 10);

    // In-memory store with two separate owners (A has self + active spouse + archived child; B has self)
    const store = {
      users: [
        { _id: ownerAId, email: 'ownerA@example.com', password: passwordHash },
        { _id: ownerBId, email: 'ownerB@example.com', password: passwordHash }
      ],
      profiles: [
        { _id: 'prof_a_self', accountOwnerId: ownerAId, relationship: 'self', isActive: true },
        { _id: 'prof_a_spouse', accountOwnerId: ownerAId, relationship: 'spouse', isActive: true },
        { _id: 'prof_a_archived', accountOwnerId: ownerAId, relationship: 'son', isActive: false },
        { _id: 'prof_b_self', accountOwnerId: ownerBId, relationship: 'self', isActive: true }
      ]
    };

    const opLog = [];
    const mockSession = {
      startTransaction: () => opLog.push('startTransaction'),
      commitTransaction: async () => opLog.push('commitTransaction'),
      abortTransaction: async () => opLog.push('abortTransaction'),
      endSession: async () => opLog.push('endSession')
    };

    mongoose.startSession = async () => mockSession;
    User.findById = (id) => ({
      select: async () => store.users.find((u) => String(u._id) === String(id)) || null
    });
    PatientProfile.find = async (filter, _proj, opts) => {
      assert.strictEqual(opts?.session, mockSession);
      return store.profiles.filter((p) => String(p.accountOwnerId) === String(filter.accountOwnerId));
    };
    PatientProfile.deleteMany = async (filter, opts) => {
      opLog.push(`profileDeleteMany:${filter.accountOwnerId}:isActiveFilter=${filter.isActive}`);
      assert.strictEqual(opts?.session, mockSession);
      const before = store.profiles.length;
      store.profiles = store.profiles.filter(
        (p) => String(p.accountOwnerId) !== String(filter.accountOwnerId)
      );
      return { deletedCount: before - store.profiles.length };
    };
    User.deleteOne = async (filter, opts) => {
      opLog.push(`userDeleteOne:${filter._id}`);
      assert.strictEqual(opts?.session, mockSession);
      const before = store.users.length;
      store.users = store.users.filter((u) => String(u._id) !== String(filter._id));
      return { deletedCount: before - store.users.length };
    };

    try {
      const ownerAToken = generateToken(ownerAId);

      // Even if body attempts to inject another user, JWT req.user._id controls deletion
      const rr = mockReqRes({
        user: { _id: ownerAId },
        body: { currentPassword: 'OwnerAPassword123', confirmation: 'DELETE' }
      });
      rr.req.sanitizedDeleteAccount = {
        currentPassword: 'OwnerAPassword123',
        confirmation: 'DELETE'
      };

      await deleteAccount(rr.req, rr.res);
      assert.strictEqual(rr.res.statusCode, 200);
      assert.strictEqual(rr.res.jsonData.success, true);

      // Verify transaction ordering: PatientProfile.deleteMany BEFORE User.deleteOne, with NO isActive restriction
      assert.deepStrictEqual(opLog, [
        'startTransaction',
        `profileDeleteMany:${ownerAId}:isActiveFilter=undefined`,
        `userDeleteOne:${ownerAId}`,
        'commitTransaction',
        'endSession'
      ]);

      // Owner A and ALL Owner A profiles (self, active, archived) are deleted; Owner B untouched
      assert.strictEqual(store.users.length, 1);
      assert.strictEqual(store.users[0]._id, ownerBId);
      assert.strictEqual(store.profiles.length, 1);
      assert.strictEqual(store.profiles[0]._id, 'prof_b_self');
      assert.strictEqual(store.profiles[0].accountOwnerId, ownerBId);

      // Old JWT from Owner A is now rejected with 401 by protect middleware
      const postDeleteAuth = mockReqRes({
        headers: { authorization: `Bearer ${ownerAToken}` }
      });
      await protect(postDeleteAuth.req, postDeleteAuth.res, postDeleteAuth.next);
      assert.strictEqual(postDeleteAuth.getNextCalled(), false);
      assert.strictEqual(postDeleteAuth.res.statusCode, 401);
      assert.strictEqual(
        postDeleteAuth.res.jsonData.message,
        'User session expired or user no longer exists'
      );
    } finally {
      mongoose.startSession = originalStartSession;
      User.findById = originalFindById;
      PatientProfile.find = originalProfileFind;
      PatientProfile.deleteMany = originalProfileDeleteMany;
      User.deleteOne = originalUserDeleteOne;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('aborts transaction and rolls back when PatientProfile deletion or User deletion fails', async () => {
    const originalStartSession = mongoose.startSession;
    const originalFindById = User.findById;
    const originalProfileFind = PatientProfile.find;
    const originalProfileDeleteMany = PatientProfile.deleteMany;
    const originalUserDeleteOne = User.deleteOne;

    const ownerId = '673cf9010000000000000501';
    const passwordHash = await bcrypt.hash('RollbackPass123', 10);

    let txEvents = [];
    const mockSession = {
      startTransaction: () => txEvents.push('startTransaction'),
      commitTransaction: async () => txEvents.push('commitTransaction'),
      abortTransaction: async () => txEvents.push('abortTransaction'),
      endSession: async () => txEvents.push('endSession')
    };

    mongoose.startSession = async () => mockSession;
    User.findById = () => ({
      select: async () => ({ _id: ownerId, password: passwordHash })
    });
    PatientProfile.find = async () => [{ _id: 'p1' }];

    try {
      // 1. PatientProfile deletion fails -> abortTransaction & endSession, User.deleteOne never called
      let userDeleteCalled = false;
      PatientProfile.deleteMany = async () => {
        throw new Error('Simulated PatientProfile deleteMany failure');
      };
      User.deleteOne = async () => {
        userDeleteCalled = true;
        return { deletedCount: 1 };
      };

      const rrProfileFail = mockReqRes({ user: { _id: ownerId } });
      rrProfileFail.req.sanitizedDeleteAccount = {
        currentPassword: 'RollbackPass123',
        confirmation: 'DELETE'
      };
      await deleteAccount(rrProfileFail.req, rrProfileFail.res);
      assert.strictEqual(rrProfileFail.res.statusCode, 500);
      assert.strictEqual(userDeleteCalled, false);
      assert.deepStrictEqual(txEvents, ['startTransaction', 'abortTransaction', 'endSession']);

      // 2. User deletion fails after PatientProfile.deleteMany -> abortTransaction & endSession
      txEvents = [];
      PatientProfile.deleteMany = async () => ({ deletedCount: 1 });
      User.deleteOne = async () => {
        throw new Error('Simulated User deleteOne failure');
      };

      const rrUserFail = mockReqRes({ user: { _id: ownerId } });
      rrUserFail.req.sanitizedDeleteAccount = {
        currentPassword: 'RollbackPass123',
        confirmation: 'DELETE'
      };
      await deleteAccount(rrUserFail.req, rrUserFail.res);
      assert.strictEqual(rrUserFail.res.statusCode, 500);
      assert.deepStrictEqual(txEvents, ['startTransaction', 'abortTransaction', 'endSession']);
    } finally {
      mongoose.startSession = originalStartSession;
      User.findById = originalFindById;
      PatientProfile.find = originalProfileFind;
      PatientProfile.deleteMany = originalProfileDeleteMany;
      User.deleteOne = originalUserDeleteOne;
    }
  });
});

describe('SEC-02: MedicalRecord & GridFS Cascade Cleanup on Account Deletion', () => {
  it('registers cleanupMedicalRecordsForAccount once when server loads', () => {
    require('../server');
    const matches = ACCOUNT_CASCADE_CLEANUP_HANDLERS.filter(
      (handler) => handler === cleanupMedicalRecordsForAccount
    );
    assert.strictEqual(matches.length, 1);
  });

  it('builds strict owner/profile filter without exposing unrelated owners', () => {
    const filter = buildRecordOwnershipFilter('userA', ['prof1', 'prof2']);
    assert.deepStrictEqual(filter, {
      $or: [
        { accountOwnerId: 'userA' },
        { userId: 'userA' },
        { patientProfileId: { $in: ['prof1', 'prof2'] } }
      ]
    });
  });

  it('deletes MedicalRecords across multiple profiles and deletes GridFS/disk files strictly post-commit while isolating Owner B', async () => {
    const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
    const origDbDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'db');
    const origStartSession = mongoose.startSession;
    const origUserFindById = User.findById;
    const origUserDeleteOne = User.deleteOne;
    const origProfileFind = PatientProfile.find;
    const origProfileDeleteMany = PatientProfile.deleteMany;
    const origRecordFind = MedicalRecord.find;
    const origRecordDeleteMany = MedicalRecord.deleteMany;
    const origRiskDeleteMany = RiskAssessment.deleteMany;
    const origTaskInsertMany = StorageCleanupTask.insertMany;
    const origTaskDeleteMany = StorageCleanupTask.deleteMany;

    const ownerAId = '673cf9010000000000000601';
    const ownerBId = '673cf9010000000000000602';
    const profASelf = '673cf9010000000000000611';
    const profASpouse = '673cf9010000000000000612';
    const profAArchived = '673cf9010000000000000613';
    const profBSelf = '673cf9010000000000000621';

    const gridA1 = new mongoose.Types.ObjectId('673cf9010000000000000701');
    const gridA2 = new mongoose.Types.ObjectId('673cf9010000000000000702');
    const gridB1 = new mongoose.Types.ObjectId('673cf9010000000000000709');

    if (!fs.existsSync(UPLOADS_DIR)) {
      fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    }
    const diskAName = `sec02-ownerA-${Date.now()}.pdf`;
    const diskBName = `sec02-ownerB-${Date.now()}.pdf`;
    const diskAPath = path.join(UPLOADS_DIR, diskAName);
    const diskBPath = path.join(UPLOADS_DIR, diskBName);
    fs.writeFileSync(diskAPath, '%PDF-1.4 ownerA');
    fs.writeFileSync(diskBPath, '%PDF-1.4 ownerB');

    const passwordHash = await bcrypt.hash('CascadePass123', 10);

    const store = {
      records: [
        {
          _id: 'rec_a_self_grid',
          accountOwnerId: ownerAId,
          patientProfileId: profASelf,
          gridFsFileId: gridA1,
          storageKey: ''
        },
        {
          _id: 'rec_a_spouse_disk',
          accountOwnerId: ownerAId,
          patientProfileId: profASpouse,
          gridFsFileId: null,
          storageKey: diskAName
        },
        {
          _id: 'rec_a_archived_dup_grid',
          accountOwnerId: ownerAId,
          patientProfileId: profAArchived,
          gridFsFileId: gridA1, // duplicate ref should dedupe cleanly
          storageKey: ''
        },
        {
          _id: 'rec_a_legacy_user_only',
          userId: ownerAId,
          patientProfileId: profASelf,
          gridFsFileId: gridA2,
          storageKey: ''
        },
        {
          _id: 'rec_b_self_grid',
          accountOwnerId: ownerBId,
          patientProfileId: profBSelf,
          gridFsFileId: gridB1,
          storageKey: diskBName
        }
      ],
      tasks: []
    };

    const events = [];
    const deletedGridIds = [];
    let txCommitted = false;

    const mockSession = {
      startTransaction: () => events.push('startTransaction'),
      commitTransaction: async () => {
        txCommitted = true;
        events.push('commitTransaction');
      },
      abortTransaction: async () => events.push('abortTransaction'),
      endSession: async () => events.push('endSession')
    };

    // Mock GridFSBucket.prototype.delete on the real mongodb GridFSBucket class
    const origGridDelete = mongoose.mongo.GridFSBucket.prototype.delete;
    mongoose.mongo.GridFSBucket.prototype.delete = async function mockDelete(objectId) {
      assert.strictEqual(
        txCommitted,
        true,
        'GridFS delete must NOT run before transaction commit'
      );
      deletedGridIds.push(String(objectId));
      events.push(`gridfsDelete:${String(objectId)}`);
    };

    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      get: () => 1
    });
    Object.defineProperty(mongoose.connection, 'db', {
      configurable: true,
      get: () => ({ collection: () => ({}) })
    });

    mongoose.startSession = async () => mockSession;
    User.findById = () => ({
      select: async () => ({ _id: ownerAId, password: passwordHash, isActive: true })
    });
    PatientProfile.find = async (filter) =>
      String(filter.accountOwnerId) === ownerAId
        ? [{ _id: profASelf }, { _id: profASpouse }, { _id: profAArchived }]
        : [];
    RiskAssessment.deleteMany = async () => {
      events.push('riskAssessmentDeleteMany');
      return { deletedCount: 0 };
    };
    PatientProfile.deleteMany = async () => {
      events.push('profileDeleteMany');
      return { deletedCount: 3 };
    };
    User.deleteOne = async () => {
      events.push('userDeleteOne');
      return { deletedCount: 1 };
    };

    const matchesFilter = (rec, filter) => {
      const clauses = filter.$or || [filter];
      return clauses.some((c) => {
        if (c.accountOwnerId && String(rec.accountOwnerId) === String(c.accountOwnerId)) {
          return true;
        }
        if (c.userId && String(rec.userId) === String(c.userId)) {
          return true;
        }
        if (
          c.patientProfileId?.$in &&
          c.patientProfileId.$in.some((id) => String(id) === String(rec.patientProfileId))
        ) {
          return true;
        }
        return false;
      });
    };

    MedicalRecord.find = (filter, _proj, opts) => {
      assert.strictEqual(opts?.session, mockSession);
      return {
        select() {
          return this;
        },
        async lean() {
          events.push('medicalRecordFind');
          return store.records.filter((r) => matchesFilter(r, filter));
        }
      };
    };
    MedicalRecord.deleteMany = async (filter, opts) => {
      assert.strictEqual(opts?.session, mockSession);
      events.push('medicalRecordDeleteMany');
      const before = store.records.length;
      store.records = store.records.filter((r) => !matchesFilter(r, filter));
      return { deletedCount: before - store.records.length };
    };
    StorageCleanupTask.insertMany = async (docs, opts) => {
      assert.strictEqual(opts?.session, mockSession);
      events.push('outboxInsertMany');
      const created = docs.map((d, idx) => ({
        ...d,
        _id: `task_${idx + 1}`
      }));
      store.tasks.push(...created);
      return created;
    };
    StorageCleanupTask.deleteMany = async (filter) => {
      events.push('outboxDeleteMany');
      const ids = new Set((filter?._id?.$in || []).map(String));
      const before = store.tasks.length;
      store.tasks = store.tasks.filter((t) => !ids.has(String(t._id)));
      return { deletedCount: before - store.tasks.length };
    };

    try {
      const rr = mockReqRes({ user: { _id: ownerAId } });
      rr.req.sanitizedDeleteAccount = {
        currentPassword: 'CascadePass123',
        confirmation: 'DELETE'
      };

      await deleteAccount(rr.req, rr.res);
      assert.strictEqual(rr.res.statusCode, 200);

      // Phase 1 committed before ANY GridFS delete occurred
      const commitIdx = events.indexOf('commitTransaction');
      assert.ok(commitIdx > 0);
      assert.ok(events.indexOf('medicalRecordDeleteMany') < commitIdx);
      assert.ok(events.indexOf(`gridfsDelete:${String(gridA1)}`) > commitIdx);
      assert.ok(events.indexOf(`gridfsDelete:${String(gridA2)}`) > commitIdx);

      // Owner A records & files gone; Owner B untouched
      assert.deepStrictEqual(deletedGridIds.sort(), [String(gridA1), String(gridA2)].sort());
      assert.strictEqual(fs.existsSync(diskAPath), false);
      assert.strictEqual(fs.existsSync(diskBPath), true);
      assert.strictEqual(store.records.length, 1);
      assert.strictEqual(store.records[0]._id, 'rec_b_self_grid');
      assert.strictEqual(store.tasks.length, 0);
    } finally {
      if (fs.existsSync(diskAPath)) fs.unlinkSync(diskAPath);
      if (fs.existsSync(diskBPath)) fs.unlinkSync(diskBPath);
      mongoose.mongo.GridFSBucket.prototype.delete = origGridDelete;
      if (origReadyDesc) Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
      else delete mongoose.connection.readyState;
      if (origDbDesc) Object.defineProperty(mongoose.connection, 'db', origDbDesc);
      else delete mongoose.connection.db;
      mongoose.startSession = origStartSession;
      User.findById = origUserFindById;
      User.deleteOne = origUserDeleteOne;
      PatientProfile.find = origProfileFind;
      PatientProfile.deleteMany = origProfileDeleteMany;
      MedicalRecord.find = origRecordFind;
      MedicalRecord.deleteMany = origRecordDeleteMany;
      RiskAssessment.deleteMany = origRiskDeleteMany;
      StorageCleanupTask.insertMany = origTaskInsertMany;
      StorageCleanupTask.deleteMany = origTaskDeleteMany;
    }
  });

  it('handles missing GridFS files (FileNotFound) and missing disk files idempotently', async () => {
    const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
    const origDbDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'db');
    const origGridDelete = mongoose.mongo.GridFSBucket.prototype.delete;

    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      get: () => 1
    });
    Object.defineProperty(mongoose.connection, 'db', {
      configurable: true,
      get: () => ({ collection: () => ({}) })
    });
    mongoose.mongo.GridFSBucket.prototype.delete = async () => {
      throw new Error('FileNotFound: no file exists with given id');
    };

    try {
      const missingRes = await deleteFileFromGridFS(new mongoose.Types.ObjectId());
      assert.deepStrictEqual(missingRes, { status: 'missing' });

      const cleanup = createMedicalRecordCascadeCleanup({
        RecordModel: {
          find: async () => [
            {
              _id: 'rec_missing_files',
              gridFsFileId: new mongoose.Types.ObjectId(),
              storageKey: 'nonexistent-file-12345.pdf'
            }
          ],
          deleteMany: async () => ({ deletedCount: 1 })
        },
        TaskModel: {
          insertMany: async (docs) => docs.map((d, idx) => ({ ...d, _id: `m_task_${idx}` })),
          deleteMany: async () => ({ deletedCount: 2 }),
          updateOne: async () => ({ modifiedCount: 0 })
        },
        deleteGridFsFile: deleteFileFromGridFS
      });

      const postTasks = [];
      const phase1 = await cleanup({
        userId: 'ownerMissing',
        ownedProfileIds: ['p1'],
        session: {},
        registerPostCommitTask: (fn) => postTasks.push(fn)
      });
      assert.strictEqual(phase1.deletedRecordCount, 1);
      assert.strictEqual(phase1.queuedFilesCount, 2);
      assert.strictEqual(postTasks.length, 1);

      const phase2 = await postTasks[0]();
      assert.strictEqual(phase2.failedCount, 0);
    } finally {
      mongoose.mongo.GridFSBucket.prototype.delete = origGridDelete;
      if (origReadyDesc) Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
      else delete mongoose.connection.readyState;
      if (origDbDesc) Object.defineProperty(mongoose.connection, 'db', origDbDesc);
      else delete mongoose.connection.db;
    }
  });

  it('tracks partial binary cleanup failures in StorageCleanupTask and retries cleanly later', async () => {
    const outboxStore = [];
    const MockTaskModel = {
      async insertMany(docs) {
        const created = docs.map((d, i) => ({
          ...d,
          _id: `retry_task_${i + 1}`,
          nextRetryAt: new Date(0)
        }));
        outboxStore.push(...created);
        return created;
      },
      async find(filter) {
        return outboxStore.filter(
          (t) =>
            t.status === filter.status &&
            new Date(t.nextRetryAt).getTime() <= filter.nextRetryAt.$lte.getTime()
        );
      },
      async deleteMany(filter) {
        const ids = new Set((filter?._id?.$in || []).map(String));
        for (let i = outboxStore.length - 1; i >= 0; i -= 1) {
          if (ids.has(String(outboxStore[i]._id))) {
            outboxStore.splice(i, 1);
          }
        }
        return { deletedCount: ids.size };
      },
      async updateOne(filter, update) {
        const target = outboxStore.find((t) => String(t._id) === String(filter._id));
        if (target && update.$set) {
          Object.assign(target, update.$set);
        }
        return { modifiedCount: target ? 1 : 0 };
      }
    };

    const gOk = '673cf9010000000000000801';
    const gFailFirst = '673cf9010000000000000802';
    let transientBroken = true;

    const fakeGridDelete = async (fileId) => {
      if (String(fileId) === gFailFirst && transientBroken) {
        return { status: 'failed', errorName: 'MongoNetworkError', errorCode: 'ETIMEDOUT' };
      }
      return { status: 'deleted' };
    };

    const cleanup = createMedicalRecordCascadeCleanup({
      RecordModel: {
        find: async () => [
          { _id: 'r1', gridFsFileId: gOk, storageKey: '' },
          { _id: 'r2', gridFsFileId: gFailFirst, storageKey: '' }
        ],
        deleteMany: async () => ({ deletedCount: 2 })
      },
      TaskModel: MockTaskModel,
      deleteGridFsFile: fakeGridDelete
    });

    const postTasks = [];
    await cleanup({
      userId: 'ownerPartial',
      ownedProfileIds: ['p1'],
      session: {},
      registerPostCommitTask: (fn) => postTasks.push(fn)
    });

    // Post-commit run: gOk removed, gFailFirst retained for retry
    const firstOutcome = await postTasks[0]();
    assert.strictEqual(firstOutcome.completedCount, 1);
    assert.strictEqual(firstOutcome.failedCount, 1);
    assert.strictEqual(outboxStore.length, 1);
    assert.strictEqual(String(outboxStore[0].gridFsFileId), gFailFirst);
    assert.strictEqual(outboxStore[0].attempts, 1);
    assert.strictEqual(outboxStore[0].status, 'pending');
    assert.strictEqual(outboxStore[0].lastErrorCode, 'ETIMEDOUT');

    // Simulate transient issue resolved and retry window elapsed
    transientBroken = false;
    const retryOutcome = await processPendingStorageCleanupTasks({
      TaskModel: MockTaskModel,
      deleteGridFsFile: fakeGridDelete,
      now: new Date(Date.now() + 5 * 60 * 1000)
    });
    assert.strictEqual(retryOutcome.processedCount, 1);
    assert.strictEqual(retryOutcome.completedCount, 1);
    assert.strictEqual(retryOutcome.failedCount, 0);
    assert.strictEqual(outboxStore.length, 0);
  });

  it('never deletes GridFS or disk files when transaction fails, rolls back, or retries a transient conflict', async () => {
    const origStartSession = mongoose.startSession;
    const origUserFindById = User.findById;
    const origUserDeleteOne = User.deleteOne;
    const origProfileFind = PatientProfile.find;
    const origProfileDeleteMany = PatientProfile.deleteMany;
    const origRecordFind = MedicalRecord.find;
    const origRecordDeleteMany = MedicalRecord.deleteMany;
    const origRiskDeleteMany = RiskAssessment.deleteMany;
    const origTaskInsertMany = StorageCleanupTask.insertMany;
    const origTaskDeleteMany = StorageCleanupTask.deleteMany;
    const origReadyDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'readyState');
    const origDbDesc = Object.getOwnPropertyDescriptor(mongoose.connection, 'db');
    const origGridDelete = mongoose.mongo.GridFSBucket.prototype.delete;

    const ownerId = '673cf9010000000000000901';
    const passwordHash = await bcrypt.hash('TxSafetyPass123', 10);
    let gridDeleteCalls = 0;

    Object.defineProperty(mongoose.connection, 'readyState', {
      configurable: true,
      get: () => 1
    });
    Object.defineProperty(mongoose.connection, 'db', {
      configurable: true,
      get: () => ({ collection: () => ({}) })
    });
    mongoose.mongo.GridFSBucket.prototype.delete = async () => {
      gridDeleteCalls += 1;
    };

    User.findById = () => ({
      select: async () => ({ _id: ownerId, password: passwordHash, isActive: true })
    });
    PatientProfile.find = async () => [{ _id: 'p_rollback' }];
    RiskAssessment.deleteMany = async () => ({ deletedCount: 0 });
    StorageCleanupTask.insertMany = async (docs) =>
      docs.map((d, idx) => ({ ...d, _id: `tx_task_${idx + 1}` }));
    StorageCleanupTask.deleteMany = async () => ({ deletedCount: 1 });
    MedicalRecord.find = () => ({
      select() {
        return this;
      },
      async lean() {
        return [{ _id: 'r_rb', gridFsFileId: new mongoose.Types.ObjectId(), storageKey: '' }];
      }
    });

    try {
      // Case A: User.deleteOne throws -> transaction aborts -> 0 GridFS deletions
      mongoose.startSession = async () => ({
        startTransaction: () => {},
        commitTransaction: async () => {},
        abortTransaction: async () => {},
        endSession: async () => {}
      });
      MedicalRecord.deleteMany = async () => ({ deletedCount: 1 });
      PatientProfile.deleteMany = async () => ({ deletedCount: 1 });
      User.deleteOne = async () => {
        throw new Error('Simulated User.deleteOne failure');
      };

      const rrAbort = mockReqRes({ user: { _id: ownerId } });
      rrAbort.req.sanitizedDeleteAccount = {
        currentPassword: 'TxSafetyPass123',
        confirmation: 'DELETE'
      };
      await deleteAccount(rrAbort.req, rrAbort.res);
      assert.strictEqual(rrAbort.res.statusCode, 500);
      assert.strictEqual(gridDeleteCalls, 0);

      // Case B: Transient WriteConflict on commit attempt 1, succeeds on attempt 2 -> GridFS delete runs ONLY ONCE
      let commitAttempts = 0;
      mongoose.startSession = async () => ({
        startTransaction: () => {},
        commitTransaction: async () => {
          commitAttempts += 1;
          if (commitAttempts === 1) {
            const err = new Error('WriteConflict');
            err.code = 112;
            throw err;
          }
        },
        abortTransaction: async () => {},
        endSession: async () => {}
      });
      User.deleteOne = async () => ({ deletedCount: 1 });

      const rrRetry = mockReqRes({ user: { _id: ownerId } });
      rrRetry.req.sanitizedDeleteAccount = {
        currentPassword: 'TxSafetyPass123',
        confirmation: 'DELETE'
      };
      await deleteAccount(rrRetry.req, rrRetry.res);
      assert.strictEqual(rrRetry.res.statusCode, 200);
      assert.strictEqual(commitAttempts, 2);
      assert.strictEqual(gridDeleteCalls, 1);
    } finally {
      mongoose.mongo.GridFSBucket.prototype.delete = origGridDelete;
      if (origReadyDesc) Object.defineProperty(mongoose.connection, 'readyState', origReadyDesc);
      else delete mongoose.connection.readyState;
      if (origDbDesc) Object.defineProperty(mongoose.connection, 'db', origDbDesc);
      else delete mongoose.connection.db;
      mongoose.startSession = origStartSession;
      User.findById = origUserFindById;
      User.deleteOne = origUserDeleteOne;
      PatientProfile.find = origProfileFind;
      PatientProfile.deleteMany = origProfileDeleteMany;
      MedicalRecord.find = origRecordFind;
      MedicalRecord.deleteMany = origRecordDeleteMany;
      RiskAssessment.deleteMany = origRiskDeleteMany;
      StorageCleanupTask.insertMany = origTaskInsertMany;
      StorageCleanupTask.deleteMany = origTaskDeleteMany;
    }
  });
});

describe('SEC-02 Background Worker: Scheduled Retries, Atomic Lease & Shutdown', () => {
  it('starts cleanup worker automatically after startServer succeeds and stops it cleanly during gracefulShutdown', async () => {
    const { startServer, gracefulShutdown } = require('../server');
    const origPort = process.env.PORT;
    process.env.PORT = '0';

    const events = [];
    let workerStopCalls = 0;

    try {
      // 1. Failing DB connection must NOT start cleanup worker
      await assert.rejects(
        () =>
          startServer({
            validateConfig: () => ({ valid: true }),
            dbConnect: async () => {
              throw new Error('DB down');
            },
            startCleanupWorker: () => {
              events.push('workerStarted');
              return { stop: async () => {} };
            }
          }),
        /DB down/
      );
      assert.deepStrictEqual(events, []);

      // 2. Successful startup starts worker after DB & listen, and gracefulShutdown stops it
      const server = await startServer({
        validateConfig: () => {
          events.push('validateConfig');
          return { valid: true };
        },
        dbConnect: async () => {
          events.push('dbConnect');
        },
        startCleanupWorker: () => {
          events.push('workerStarted');
          return {
            stop: async () => {
              workerStopCalls += 1;
              events.push('workerStopped');
            }
          };
        }
      });

      assert.deepStrictEqual(events, ['validateConfig', 'dbConnect', 'workerStarted']);
      await gracefulShutdown(server, { disconnectDb: async () => events.push('dbDisconnected') });
      assert.ok(workerStopCalls >= 1);
      assert.strictEqual(server.listening, false);
    } finally {
      if (origPort === undefined) delete process.env.PORT;
      else process.env.PORT = origPort;
    }
  });

  it('prevents overlapping runs in one process, isolates errors cleanly, and drains on stop()', async () => {
    let activeCount = 0;
    let maxConcurrent = 0;
    let totalCalls = 0;
    let releaseFirstRun;
    const firstRunEntered = new Promise((resolve) => {
      releaseFirstRun = resolve;
    });
    let resumeFirstRun;
    const gate = new Promise((resolve) => {
      resumeFirstRun = resolve;
    });

    const worker = createStorageCleanupWorker({
      intervalMs: 10000,
      initialDelayMs: 10000,
      runCleanup: async () => {
        totalCalls += 1;
        activeCount += 1;
        maxConcurrent = Math.max(maxConcurrent, activeCount);
        if (totalCalls === 1) {
          releaseFirstRun();
          await gate;
        }
        activeCount -= 1;
        return { processedCount: 1, completedCount: 1, failedCount: 0 };
      }
    });

    // Launch slow runOnce and verify second call is skipped without overlap
    const p1 = worker.runOnce();
    await firstRunEntered;
    const overlapOutcome = await worker.runOnce();
    assert.deepStrictEqual(overlapOutcome, { skipped: true, reason: 'overlap' });

    // stop({ waitForInFlight: true }) waits until p1 completes cleanly
    const stopPromise = worker.stop({ waitForInFlight: true });
    resumeFirstRun();
    const [res1] = await Promise.all([p1, stopPromise]);
    assert.strictEqual(res1.completedCount, 1);
    assert.strictEqual(maxConcurrent, 1);
    assert.strictEqual(totalCalls, 1);
    assert.strictEqual(worker.getState().stopped, true);

    const afterStop = await worker.runOnce();
    assert.deepStrictEqual(afterStop, { skipped: true, reason: 'stopped' });

    // Automatic timer scheduling + error isolation (never throws or leaks PHI)
    const loggedErrors = [];
    const origConsoleError = console.error;
    const consoleCalls = [];
    console.error = (...args) => consoleCalls.push(args.join(' '));

    let scheduledCount = 0;
    const autoWorker = createStorageCleanupWorker({
      initialDelayMs: 10,
      intervalMs: 25,
      onError: (name, code) => loggedErrors.push({ name, code }),
      runCleanup: async () => {
        scheduledCount += 1;
        if (scheduledCount === 1) {
          const secretErr = new Error('sensitive-path-/secret/patient_john_doe');
          secretErr.code = 'ECONNRESET';
          throw secretErr;
        }
        return { processedCount: 0, completedCount: 0, failedCount: 0 };
      }
    });

    try {
      autoWorker.start();
      await new Promise((resolve) => setTimeout(resolve, 90));
      await autoWorker.stop({ waitForInFlight: true });

      assert.ok(scheduledCount >= 2, `Expected >=2 scheduled runs, got ${scheduledCount}`);
      assert.strictEqual(loggedErrors.length, 1);
      assert.deepStrictEqual(loggedErrors[0], { name: 'Error', code: 'ECONNRESET' });
      assert.ok(
        consoleCalls.every((line) => !line.includes('patient_john_doe')),
        'Worker error logs must never contain raw error messages or PHI'
      );
      assert.strictEqual(autoWorker.getState().hasStartupTimer, false);
      assert.strictEqual(autoWorker.getState().hasIntervalTimer, false);
    } finally {
      console.error = origConsoleError;
      await autoWorker.stop({ waitForInFlight: false });
    }
  });

  it('uses atomic lease claiming across concurrent instances, respects nextRetryAt, bounded batches, idempotency, and MAX_CLEANUP_ATTEMPTS', async () => {
    const now = new Date('2026-12-19T02:00:00.000Z');
    const tasks = [
      {
        _id: 'due_1',
        storageType: 'gridfs',
        gridFsFileId: '673cf9010000000000000a01',
        storageKey: '',
        status: 'pending',
        attempts: 0,
        nextRetryAt: new Date(now.getTime() - 5000),
        leaseOwner: '',
        leaseExpiresAt: null,
        createdAt: new Date(now.getTime() - 10000)
      },
      {
        _id: 'due_2_missing',
        storageType: 'gridfs',
        gridFsFileId: '673cf9010000000000000a02',
        storageKey: '',
        status: 'pending',
        attempts: 1,
        nextRetryAt: new Date(now.getTime() - 4000),
        leaseOwner: '',
        leaseExpiresAt: null,
        createdAt: new Date(now.getTime() - 9000)
      },
      {
        _id: 'due_3_expired_lease',
        storageType: 'gridfs',
        gridFsFileId: '673cf9010000000000000a03',
        storageKey: '',
        status: 'pending',
        attempts: MAX_CLEANUP_ATTEMPTS - 1,
        nextRetryAt: new Date(now.getTime() - 3000),
        leaseOwner: 'crashed-worker',
        leaseExpiresAt: new Date(now.getTime() - 1000), // expired lease recovers
        createdAt: new Date(now.getTime() - 8000)
      },
      {
        _id: 'future_retry_not_due',
        storageType: 'gridfs',
        gridFsFileId: '673cf9010000000000000a04',
        storageKey: '',
        status: 'pending',
        attempts: 2,
        nextRetryAt: new Date(now.getTime() + 60000),
        leaseOwner: '',
        leaseExpiresAt: null,
        createdAt: new Date(now.getTime() - 7000)
      },
      {
        _id: 'active_lease_other_instance',
        storageType: 'gridfs',
        gridFsFileId: '673cf9010000000000000a05',
        storageKey: '',
        status: 'pending',
        attempts: 1,
        nextRetryAt: new Date(now.getTime() - 2000),
        leaseOwner: 'other-active-instance',
        leaseExpiresAt: new Date(now.getTime() + 60000),
        createdAt: new Date(now.getTime() - 6000)
      }
    ];

    const AtomicTaskModel = {
      async findOneAndUpdate(query, update) {
        const candidates = tasks
          .filter((t) => {
            if (t.status !== query.status) return false;
            if (t.attempts >= query.attempts.$lt) return false;
            if (t.nextRetryAt > query.nextRetryAt.$lte) return false;
            const leaseFree =
              t.leaseExpiresAt === null ||
              t.leaseExpiresAt === undefined ||
              t.leaseExpiresAt <= now;
            return leaseFree;
          })
          .sort((a, b) => a.nextRetryAt - b.nextRetryAt || a.createdAt - b.createdAt);

        if (candidates.length === 0) return null;
        const winner = candidates[0];
        Object.assign(winner, update.$set);
        return { ...winner };
      },
      async deleteMany(filter) {
        const ids = new Set((filter?._id?.$in || []).map(String));
        let removed = 0;
        for (let i = tasks.length - 1; i >= 0; i -= 1) {
          if (ids.has(String(tasks[i]._id))) {
            tasks.splice(i, 1);
            removed += 1;
          }
        }
        return { deletedCount: removed };
      },
      async updateOne(filter, update) {
        const match = tasks.find(
          (t) =>
            String(t._id) === String(filter._id) &&
            (!filter.leaseOwner || t.leaseOwner === filter.leaseOwner)
        );
        if (match && update.$set) {
          Object.assign(match, update.$set);
        }
        return { modifiedCount: match ? 1 : 0 };
      }
    };

    const deletedCalls = [];
    const mockDeleteGridFs = async (fileId) => {
      // Yield once so concurrent workers actually interleave
      await new Promise((resolve) => setTimeout(resolve, 10));
      deletedCalls.push(String(fileId));
      if (String(fileId).endsWith('a02')) {
        return { status: 'missing' }; // idempotent FileNotFound -> delete outbox task
      }
      if (String(fileId).endsWith('a03')) {
        return { status: 'failed', errorName: 'MongoNetworkError', errorCode: 'EIO' };
      }
      return { status: 'deleted' };
    };

    // Bounded batch limit=2 on Instance A while Instance B runs concurrently
    const [outA, outB] = await Promise.all([
      processPendingStorageCleanupTasks({
        TaskModel: AtomicTaskModel,
        deleteGridFsFile: mockDeleteGridFs,
        limit: 2,
        now,
        workerId: 'instance-a'
      }),
      processPendingStorageCleanupTasks({
        TaskModel: AtomicTaskModel,
        deleteGridFsFile: mockDeleteGridFs,
        limit: 2,
        now,
        workerId: 'instance-b'
      })
    ]);

    // Total processed across both instances is strictly 3 due tasks with 0 duplicates!
    assert.strictEqual(outA.processedCount, 2);
    assert.strictEqual(outB.processedCount, 1);
    assert.deepStrictEqual(deletedCalls.sort(), [
      '673cf9010000000000000a01',
      '673cf9010000000000000a02',
      '673cf9010000000000000a03'
    ]);

    // due_1 (deleted) & due_2_missing (missing/idempotent) were removed from outbox;
    // due_3 hit MAX_CLEANUP_ATTEMPTS -> status: 'failed' with cleared lease;
    // future_retry & active_lease were untouched!
    assert.strictEqual(tasks.find((t) => t._id === 'due_1'), undefined);
    assert.strictEqual(tasks.find((t) => t._id === 'due_2_missing'), undefined);

    const exhaustedTask = tasks.find((t) => t._id === 'due_3_expired_lease');
    assert.ok(exhaustedTask);
    assert.strictEqual(exhaustedTask.status, 'failed');
    assert.strictEqual(exhaustedTask.attempts, MAX_CLEANUP_ATTEMPTS);
    assert.strictEqual(exhaustedTask.leaseOwner, '');
    assert.strictEqual(exhaustedTask.leaseExpiresAt, null);

    assert.ok(tasks.find((t) => t._id === 'future_retry_not_due'));
    assert.ok(tasks.find((t) => t._id === 'active_lease_other_instance'));
  });
});
