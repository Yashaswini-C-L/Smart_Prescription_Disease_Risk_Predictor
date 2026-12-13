const { describe, it } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const { deleteAccount, generateToken } = require('../controllers/authController');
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
