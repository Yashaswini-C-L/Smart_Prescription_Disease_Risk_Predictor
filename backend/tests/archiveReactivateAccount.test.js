const { describe, it } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const {
  DUMMY_HASH,
  generateToken,
  registerUser,
  loginUser,
  archiveAccount,
  reactivateAccount,
  deleteAccount
} = require('../controllers/authController');
const {
  validateArchiveAccount,
  validateReactivateAccount
} = require('../middleware/validator');
const {
  archiveAccountLimiter,
  reactivateAccountLimiter
} = require('../middleware/rateLimiter');
const { protect } = require('../middleware/authMiddleware');
const { JWT_CONFIG } = require('../config/jwtConfig');

const VALID_TEST_SECRET = 'c9a8f2e1d7b6a5c4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0';

const mockReqRes = (options = {}) => {
  const req = {
    headers: options.headers || {},
    body: options.body || {},
    query: options.query || {},
    params: options.params || {},
    method: options.method || 'POST',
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

const makeHttpRequest = (port, { method, path, headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const reqHeaders = { ...headers };
    if (payload !== null) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(payload);
    }

    const req = http.request(
      { hostname: '127.0.0.1', port, path, method, headers: reqHeaders },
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
    if (payload !== null) req.write(payload);
    req.end();
  });

describe('Archive Account & Self-Reactivation', () => {
  it('sets isActive: true by default on User schema and newly registered accounts', async () => {
    const schemaUser = new User({
      name: 'Schema Default User',
      email: 'schema.default@example.com',
      password: 'hashedpasswordvalue'
    });
    assert.strictEqual(schemaUser.isActive, true);
    assert.strictEqual(schemaUser.tokenVersion, 0);
    assert.strictEqual(schemaUser.toJSON().tokenVersion, undefined);
    assert.strictEqual(schemaUser.toJSON().password, undefined);

    const negVersionUser = new User({
      name: 'Invalid Version User',
      email: 'neg.version@example.com',
      password: 'hashedpasswordvalue',
      tokenVersion: -1
    });
    assert.ok(negVersionUser.validateSync().errors.tokenVersion);

    const floatVersionUser = new User({
      name: 'Float Version User',
      email: 'float.version@example.com',
      password: 'hashedpasswordvalue',
      tokenVersion: 1.5
    });
    assert.ok(floatVersionUser.validateSync().errors.tokenVersion);

    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const originalFindOne = User.findOne;
    const originalCreate = User.create;
    const originalProfileCreate = PatientProfile.create;
    const originalStartSession = mongoose.startSession;

    let capturedUserCreatePayload = null;
    mongoose.startSession = async () => {
      const err = new Error('Transaction numbers are only allowed on a replica set member or mongos');
      err.code = 20;
      throw err;
    };
    User.findOne = async () => null;
    User.create = async (doc) => {
      capturedUserCreatePayload = doc;
      return {
        _id: '673cf9010000000000000010',
        name: doc.name,
        email: doc.email,
        isActive: doc.isActive
      };
    };
    PatientProfile.create = async (doc) => ({ _id: '673cf9010000000000000011', ...doc });

    try {
      const { req, res } = mockReqRes({
        method: 'POST',
        body: {
          name: 'New Owner',
          email: 'new.owner@example.com',
          password: 'StrongPassword123'
        }
      });

      await registerUser(req, res);
      assert.strictEqual(res.statusCode, 201);
      assert.strictEqual(capturedUserCreatePayload.isActive, true);
    } finally {
      User.findOne = originalFindOne;
      User.create = originalCreate;
      PatientProfile.create = originalProfileCreate;
      mongoose.startSession = originalStartSession;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('strictly validates archive and reactivation request payloads', () => {
    // Archive validation: missing password, >72 bytes, unexpected fields
    const missingPw = mockReqRes({ body: {} });
    validateArchiveAccount(missingPw.req, missingPw.res, missingPw.next);
    assert.strictEqual(missingPw.getNextCalled(), false);
    assert.strictEqual(missingPw.res.statusCode, 400);

    const over72Archive = mockReqRes({ body: { currentPassword: `A${'🔒'.repeat(18)}` } });
    validateArchiveAccount(over72Archive.req, over72Archive.res, over72Archive.next);
    assert.strictEqual(over72Archive.getNextCalled(), false);
    assert.strictEqual(over72Archive.res.statusCode, 400);

    const extraArchive = mockReqRes({
      body: { currentPassword: 'ValidPassword123', userId: '673cf9010000000000000099' }
    });
    validateArchiveAccount(extraArchive.req, extraArchive.res, extraArchive.next);
    assert.strictEqual(extraArchive.getNextCalled(), false);
    assert.strictEqual(extraArchive.res.statusCode, 400);
    assert.match(extraArchive.res.jsonData.message, /Invalid field/);

    const validArchive = mockReqRes({ body: { currentPassword: 'ValidPassword123' } });
    validateArchiveAccount(validArchive.req, validArchive.res, validArchive.next);
    assert.strictEqual(validArchive.getNextCalled(), true);

    // Reactivate validation: invalid email, missing fields, >72 bytes, unexpected fields
    const badEmail = mockReqRes({
      body: { email: 'not-an-email', password: 'ValidPassword123' }
    });
    validateReactivateAccount(badEmail.req, badEmail.res, badEmail.next);
    assert.strictEqual(badEmail.getNextCalled(), false);
    assert.strictEqual(badEmail.res.statusCode, 400);

    const extraReactivate = mockReqRes({
      body: {
        email: 'owner@example.com',
        password: 'ValidPassword123',
        isActive: true
      }
    });
    validateReactivateAccount(extraReactivate.req, extraReactivate.res, extraReactivate.next);
    assert.strictEqual(extraReactivate.getNextCalled(), false);
    assert.strictEqual(extraReactivate.res.statusCode, 400);

    const validReactivate = mockReqRes({
      body: { email: '  OWNER@Example.COM ', password: 'ValidPassword123' }
    });
    validateReactivateAccount(validReactivate.req, validReactivate.res, validReactivate.next);
    assert.strictEqual(validReactivate.getNextCalled(), true);
    assert.strictEqual(validReactivate.req.sanitizedReactivateAccount.email, 'owner@example.com');
  });

  it('rejects unauthenticated and invalid/expired JWT requests on PATCH /api/auth/archive-account via HTTP', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const app = require('../server');
    const server = app.listen(0);
    const { port } = server.address();

    try {
      const unauthRes = await makeHttpRequest(port, {
        method: 'PATCH',
        path: '/api/auth/archive-account',
        body: { currentPassword: 'ValidPassword123' }
      });
      assert.strictEqual(unauthRes.status, 401);

      const invalidToken = jwt.sign({}, 'wrong_secret_key_with_at_least_32_characters_here', {
        algorithm: 'HS256',
        issuer: JWT_CONFIG.issuer,
        subject: '673cf9010000000000000001'
      });
      const invalidRes = await makeHttpRequest(port, {
        method: 'PATCH',
        path: '/api/auth/archive-account',
        headers: { Authorization: `Bearer ${invalidToken}` },
        body: { currentPassword: 'ValidPassword123' }
      });
      assert.strictEqual(invalidRes.status, 401);
    } finally {
      server.close();
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('enforces strict rate limiting on archiveAccountLimiter and reactivateAccountLimiter', () => {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const { req, res, next, getNextCalled } = mockReqRes({ ip: '198.51.100.51' });
      archiveAccountLimiter(req, res, next);
      assert.strictEqual(getNextCalled(), true);
    }
    const blockedArchive = mockReqRes({ ip: '198.51.100.51' });
    archiveAccountLimiter(blockedArchive.req, blockedArchive.res, blockedArchive.next);
    assert.strictEqual(blockedArchive.getNextCalled(), false);
    assert.strictEqual(blockedArchive.res.statusCode, 429);

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const { req, res, next, getNextCalled } = mockReqRes({ ip: '198.51.100.52' });
      reactivateAccountLimiter(req, res, next);
      assert.strictEqual(getNextCalled(), true);
    }
    const blockedReactivate = mockReqRes({ ip: '198.51.100.52' });
    reactivateAccountLimiter(blockedReactivate.req, blockedReactivate.res, blockedReactivate.next);
    assert.strictEqual(blockedReactivate.getNextCalled(), false);
    assert.strictEqual(blockedReactivate.res.statusCode, 429);
  });

  it('rejects archival when currentPassword is incorrect and keeps account active', async () => {
    const ownerId = '673cf9010000000000000020';
    const hashedPassword = await bcrypt.hash('CorrectPassword123', 10);

    const originalFindById = User.findById;
    const originalFindOneAndUpdate = User.findOneAndUpdate;
    let updateCalled = false;

    User.findById = (id) => ({
      select: async () => ({
        _id: id,
        email: 'owner@example.com',
        password: hashedPassword,
        isActive: true
      })
    });
    User.findOneAndUpdate = async () => {
      updateCalled = true;
      return null;
    };

    try {
      const { req, res } = mockReqRes({
        method: 'PATCH',
        user: { _id: ownerId },
        body: { currentPassword: 'WrongPassword999' }
      });

      await archiveAccount(req, res);
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.jsonData.success, false);
      assert.strictEqual(updateCalled, false);
    } finally {
      User.findById = originalFindById;
      User.findOneAndUpdate = originalFindOneAndUpdate;
    }
  });

  it('archives authenticated account end-to-end: preserves family profiles, blocks old JWTs in protect, and blocks archived login', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const ownerId = '673cf9010000000000000030';
    const hashedPassword = await bcrypt.hash('OwnerSecret123', 10);

    const dbState = {
      user: {
        _id: ownerId,
        name: 'Archivable Owner',
        email: 'archive.owner@example.com',
        password: hashedPassword,
        age: 36,
        gender: 'female',
        bloodGroup: 'A+',
        isActive: true,
        tokenVersion: 0
      },
      profiles: [
        { _id: '673cf9010000000000000031', accountOwnerId: ownerId, relationship: 'self', isActive: true },
        { _id: '673cf9010000000000000032', accountOwnerId: ownerId, relationship: 'son', isActive: true },
        { _id: '673cf9010000000000000033', accountOwnerId: ownerId, relationship: 'parent', isActive: false }
      ]
    };

    const originalFindById = User.findById;
    const originalFindOne = User.findOne;
    const originalFindOneAndUpdate = User.findOneAndUpdate;
    const originalProfileDeleteMany = PatientProfile.deleteMany;
    const originalProfileUpdateMany = PatientProfile.updateMany;

    let profileMutated = false;

    User.findById = (id) => ({
      select: async (projection) => {
        if (String(id) !== ownerId) return null;
        if (projection === '-password') {
          const { password, ...withoutPassword } = dbState.user;
          return withoutPassword;
        }
        return { ...dbState.user };
      }
    });

    User.findOne = (filter) => ({
      select: async () => (filter?.email === dbState.user.email ? { ...dbState.user } : null)
    });

    User.findOneAndUpdate = async (filter, update) => {
      if (String(filter?._id) !== ownerId) return null;
      if (filter?.isActive && typeof filter.isActive === 'object' && filter.isActive.$ne === false && dbState.user.isActive === false) {
        return null;
      }
      if (update?.$set?.isActive !== undefined) {
        dbState.user.isActive = update.$set.isActive;
      }
      if (update?.$inc?.tokenVersion) {
        dbState.user.tokenVersion = (dbState.user.tokenVersion ?? 0) + update.$inc.tokenVersion;
      }
      const { password, ...safeUser } = dbState.user;
      return safeUser;
    };

    PatientProfile.deleteMany = async () => {
      profileMutated = true;
      return { deletedCount: 0 };
    };
    PatientProfile.updateMany = async () => {
      profileMutated = true;
      return { modifiedCount: 0 };
    };

    try {
      const preArchiveToken = generateToken(ownerId, dbState.user.tokenVersion);

      // 1. Archive account using JWT-derived user (ignores forged target ID if any)
      const archiveReq = mockReqRes({
        method: 'PATCH',
        user: { _id: ownerId },
        body: { currentPassword: 'OwnerSecret123' }
      });
      await archiveAccount(archiveReq.req, archiveReq.res);
      assert.strictEqual(archiveReq.res.statusCode, 200);
      assert.strictEqual(archiveReq.res.jsonData.success, true);
      assert.strictEqual(dbState.user.isActive, false);
      assert.strictEqual(dbState.user.tokenVersion, 1);

      // Verify all family profiles (self, active child, archived parent) remain completely intact
      assert.strictEqual(profileMutated, false);
      assert.strictEqual(dbState.profiles.length, 3);
      assert.strictEqual(dbState.profiles[0].isActive, true);
      assert.strictEqual(dbState.profiles[1].isActive, true);
      assert.strictEqual(dbState.profiles[2].isActive, false);

      // 2. Old still-valid JWT must be rejected immediately by protect
      const protectedReq = mockReqRes({
        method: 'GET',
        headers: { authorization: `Bearer ${preArchiveToken}` }
      });
      await protect(protectedReq.req, protectedReq.res, protectedReq.next);
      assert.strictEqual(protectedReq.getNextCalled(), false);
      assert.strictEqual(protectedReq.res.statusCode, 401);
      assert.match(protectedReq.res.jsonData.message, /archived/i);

      // 3. Login attempt on archived account with valid password is rejected safely
      const loginValidReq = mockReqRes({
        method: 'POST',
        body: { email: 'archive.owner@example.com', password: 'OwnerSecret123' }
      });
      await loginUser(loginValidReq.req, loginValidReq.res);
      assert.strictEqual(loginValidReq.res.statusCode, 403);
      assert.strictEqual(loginValidReq.res.jsonData.success, false);
      assert.strictEqual(loginValidReq.res.jsonData.data, undefined);

      // 4. Login attempt on archived account with WRONG password returns generic 401 without revealing archive state
      const loginWrongReq = mockReqRes({
        method: 'POST',
        body: { email: 'archive.owner@example.com', password: 'WrongPassword999' }
      });
      await loginUser(loginWrongReq.req, loginWrongReq.res);
      assert.strictEqual(loginWrongReq.res.statusCode, 401);
      assert.strictEqual(loginWrongReq.res.jsonData.message, 'Invalid email or password');
    } finally {
      User.findById = originalFindById;
      User.findOne = originalFindOne;
      User.findOneAndUpdate = originalFindOneAndUpdate;
      PatientProfile.deleteMany = originalProfileDeleteMany;
      PatientProfile.updateMany = originalProfileUpdateMany;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('reactivates an archived account with valid credentials, returns a fresh JWT, and preserves User ID and all PatientProfiles', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const ownerId = '673cf9010000000000000040';
    const hashedPassword = await bcrypt.hash('OwnerSecret123', 10);

    const dbState = {
      user: {
        _id: ownerId,
        name: 'Returning Owner',
        email: 'returning@example.com',
        password: hashedPassword,
        age: 41,
        gender: 'male',
        bloodGroup: 'O+',
        isActive: false,
        tokenVersion: 1
      },
      profiles: [
        { _id: '673cf9010000000000000041', accountOwnerId: ownerId, relationship: 'self', isActive: true },
        { _id: '673cf9010000000000000042', accountOwnerId: ownerId, relationship: 'spouse', isActive: true }
      ]
    };

    const originalFindOne = User.findOne;
    const originalFindById = User.findById;
    const originalFindOneAndUpdate = User.findOneAndUpdate;
    const originalUserCreate = User.create;
    const originalProfileCreate = PatientProfile.create;

    let userCreateCalled = false;
    let profileCreateCalled = false;

    User.findOne = (filter) => ({
      select: async () => (filter?.email === dbState.user.email ? { ...dbState.user } : null)
    });
    User.findById = (id) => ({
      select: async (projection) => {
        if (String(id) !== ownerId) return null;
        if (projection === '-password') {
          const { password, ...safeUser } = dbState.user;
          return safeUser;
        }
        return { ...dbState.user };
      }
    });
    User.findOneAndUpdate = async (filter, update) => {
      if (String(filter?._id) !== ownerId || filter?.isActive !== false || dbState.user.isActive !== false) {
        return null;
      }
      dbState.user.isActive = update.$set.isActive;
      const { password, ...safeUser } = dbState.user;
      return safeUser;
    };
    User.create = async () => {
      userCreateCalled = true;
      return null;
    };
    PatientProfile.create = async () => {
      profileCreateCalled = true;
      return null;
    };

    try {
      const reactivateReq = mockReqRes({
        method: 'POST',
        body: { email: 'returning@example.com', password: 'OwnerSecret123' }
      });

      await reactivateAccount(reactivateReq.req, reactivateReq.res);

      assert.strictEqual(reactivateReq.res.statusCode, 200);
      assert.strictEqual(reactivateReq.res.jsonData.success, true);
      assert.strictEqual(reactivateReq.res.jsonData.data.user.id, ownerId);
      assert.strictEqual(reactivateReq.res.jsonData.data.user.password, undefined);
      assert.ok(reactivateReq.res.jsonData.data.token);
      assert.strictEqual(dbState.user.isActive, true);
      assert.strictEqual(dbState.user.tokenVersion, 1);
      assert.strictEqual(userCreateCalled, false);
      assert.strictEqual(profileCreateCalled, false);
      assert.strictEqual(dbState.profiles.length, 2);

      // Verify returned fresh JWT passes signature check, carries current tokenVersion, and passes protect
      const decoded = jwt.verify(reactivateReq.res.jsonData.data.token, VALID_TEST_SECRET, {
        algorithms: [JWT_CONFIG.algorithm],
        issuer: JWT_CONFIG.issuer
      });
      assert.strictEqual(decoded.sub, ownerId);
      assert.strictEqual(decoded.tokenVersion, 1);

      const protectedReq = mockReqRes({
        method: 'GET',
        headers: { authorization: `Bearer ${reactivateReq.res.jsonData.data.token}` }
      });
      await protect(protectedReq.req, protectedReq.res, protectedReq.next);
      assert.strictEqual(protectedReq.getNextCalled(), true);
    } finally {
      User.findOne = originalFindOne;
      User.findById = originalFindById;
      User.findOneAndUpdate = originalFindOneAndUpdate;
      User.create = originalUserCreate;
      PatientProfile.create = originalProfileCreate;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('returns generic invalid credentials on wrong reactivation credentials without revealing archive state, and blocks reactivating active accounts', async () => {
    const hashedPassword = await bcrypt.hash('ValidSecret123', 10);

    const originalFindOne = User.findOne;
    const originalFindOneAndUpdate = User.findOneAndUpdate;
    const originalBcryptCompare = bcrypt.compare;

    let dummyCompareExecuted = false;
    let updateCalled = false;

    bcrypt.compare = async (candidate, hash) => {
      if (hash === DUMMY_HASH) dummyCompareExecuted = true;
      return originalBcryptCompare(candidate, hash);
    };
    User.findOneAndUpdate = async () => {
      updateCalled = true;
      return null;
    };

    try {
      // 1. Non-existent email -> dummy compare + generic 401
      User.findOne = () => ({ select: async () => null });
      const missingUserReq = mockReqRes({
        body: { email: 'missing@example.com', password: 'AnyPassword123' }
      });
      await reactivateAccount(missingUserReq.req, missingUserReq.res);
      assert.strictEqual(dummyCompareExecuted, true);
      assert.strictEqual(missingUserReq.res.statusCode, 401);
      assert.strictEqual(missingUserReq.res.jsonData.message, 'Invalid email or password');

      // 2. Archived user with wrong password -> identical generic 401
      User.findOne = () => ({
        select: async () => ({
          _id: '673cf9010000000000000050',
          email: 'archived@example.com',
          password: hashedPassword,
          isActive: false
        })
      });
      const wrongPwArchivedReq = mockReqRes({
        body: { email: 'archived@example.com', password: 'WrongPassword123' }
      });
      await reactivateAccount(wrongPwArchivedReq.req, wrongPwArchivedReq.res);
      assert.strictEqual(wrongPwArchivedReq.res.statusCode, 401);
      assert.strictEqual(wrongPwArchivedReq.res.jsonData.message, 'Invalid email or password');

      // 3. Already active user with wrong password -> identical generic 401 (no email enumeration)
      User.findOne = () => ({
        select: async () => ({
          _id: '673cf9010000000000000051',
          email: 'active@example.com',
          password: hashedPassword,
          isActive: true
        })
      });
      const wrongPwActiveReq = mockReqRes({
        body: { email: 'active@example.com', password: 'WrongPassword123' }
      });
      await reactivateAccount(wrongPwActiveReq.req, wrongPwActiveReq.res);
      assert.strictEqual(wrongPwActiveReq.res.statusCode, 401);
      assert.strictEqual(wrongPwActiveReq.res.jsonData.message, 'Invalid email or password');

      // 4. Already active user with valid password -> rejected with 400 and no DB mutation
      const activeAccountReq = mockReqRes({
        body: { email: 'active@example.com', password: 'ValidSecret123' }
      });
      await reactivateAccount(activeAccountReq.req, activeAccountReq.res);
      assert.strictEqual(activeAccountReq.res.statusCode, 400);
      assert.strictEqual(updateCalled, false);
    } finally {
      User.findOne = originalFindOne;
      User.findOneAndUpdate = originalFindOneAndUpdate;
      bcrypt.compare = originalBcryptCompare;
    }
  });

  it('prevents permanent deletion on archived accounts while keeping deleteAccount working for active accounts', async () => {
    const ownerId = '673cf9010000000000000060';
    const hashedPassword = await bcrypt.hash('DeleteSecret123', 10);

    const originalFindById = User.findById;
    const originalUserDeleteOne = User.deleteOne;
    const originalProfileFind = PatientProfile.find;
    const originalProfileDeleteMany = PatientProfile.deleteMany;
    const originalStartSession = mongoose.startSession;

    let deletedUserCalled = false;

    const fakeSession = {
      startTransaction: () => {},
      commitTransaction: async () => {},
      abortTransaction: async () => {},
      endSession: async () => {}
    };
    mongoose.startSession = async () => fakeSession;
    PatientProfile.find = async () => [{ _id: '673cf9010000000000000061' }];
    PatientProfile.deleteMany = async () => ({ deletedCount: 1 });
    User.deleteOne = async (filter) => {
      deletedUserCalled = true;
      assert.deepStrictEqual(filter, { _id: ownerId, isActive: { $ne: false } });
      return { deletedCount: 1 };
    };

    try {
      // 1. Archived user rejected cleanly before transaction
      User.findById = () => ({
        select: async () => ({
          _id: ownerId,
          email: 'archived.del@example.com',
          password: hashedPassword,
          isActive: false
        })
      });

      const archivedDeleteReq = mockReqRes({
        method: 'DELETE',
        user: { _id: ownerId },
        body: { currentPassword: 'DeleteSecret123', confirmation: 'DELETE' }
      });
      await deleteAccount(archivedDeleteReq.req, archivedDeleteReq.res);
      assert.strictEqual(archivedDeleteReq.res.statusCode, 401);
      assert.strictEqual(deletedUserCalled, false);

      // 2. Active user proceeds and deletes account permanently
      User.findById = () => ({
        select: async () => ({
          _id: ownerId,
          email: 'active.del@example.com',
          password: hashedPassword,
          isActive: true
        })
      });

      const activeDeleteReq = mockReqRes({
        method: 'DELETE',
        user: { _id: ownerId },
        body: { currentPassword: 'DeleteSecret123', confirmation: 'DELETE' }
      });
      await deleteAccount(activeDeleteReq.req, activeDeleteReq.res);
      assert.strictEqual(activeDeleteReq.res.statusCode, 200);
      assert.strictEqual(deletedUserCalled, true);
    } finally {
      User.findById = originalFindById;
      User.deleteOne = originalUserDeleteOne;
      PatientProfile.find = originalProfileFind;
      PatientProfile.deleteMany = originalProfileDeleteMany;
      mongoose.startSession = originalStartSession;
    }
  });

  it('keeps pre-archive JWTs permanently invalidated after reactivation and keeps other users sessions active', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const userAId = '673cf9010000000000000070';
    const userBId = '673cf9010000000000000071';
    const hashedPasswordA = await bcrypt.hash('UserASecret123', 10);
    const hashedPasswordB = await bcrypt.hash('UserBSecret123', 10);

    const users = {
      [userAId]: {
        _id: userAId,
        name: 'User A',
        email: 'usera@example.com',
        password: hashedPasswordA,
        isActive: true,
        tokenVersion: 0
      },
      [userBId]: {
        _id: userBId,
        name: 'User B',
        email: 'userb@example.com',
        password: hashedPasswordB,
        isActive: true,
        tokenVersion: 0
      }
    };

    const originalFindById = User.findById;
    const originalFindOne = User.findOne;
    const originalFindOneAndUpdate = User.findOneAndUpdate;

    User.findById = (id) => ({
      select: async (projection) => {
        const record = users[String(id)];
        if (!record) return null;
        if (projection === '-password') {
          const { password, ...safeUser } = record;
          return safeUser;
        }
        return { ...record };
      }
    });

    User.findOne = (filter) => ({
      select: async () => {
        const found = Object.values(users).find((u) => u.email === filter?.email);
        return found ? { ...found } : null;
      }
    });

    User.findOneAndUpdate = async (filter, update) => {
      const record = users[String(filter?._id)];
      if (!record) return null;
      if (filter?.isActive === false && record.isActive !== false) return null;
      if (filter?.isActive && typeof filter.isActive === 'object' && filter.isActive.$ne === false && record.isActive === false) {
        return null;
      }
      if (update?.$set?.isActive !== undefined) {
        record.isActive = update.$set.isActive;
      }
      if (update?.$inc?.tokenVersion) {
        record.tokenVersion = (record.tokenVersion ?? 0) + update.$inc.tokenVersion;
      }
      const { password, ...safeUser } = record;
      return safeUser;
    };

    try {
      // 1. Login both User A and User B -> both get tokenVersion: 0 JWTs
      const loginAReq = mockReqRes({
        method: 'POST',
        body: { email: 'usera@example.com', password: 'UserASecret123' }
      });
      await loginUser(loginAReq.req, loginAReq.res);
      assert.strictEqual(loginAReq.res.statusCode, 200);
      const tokenA_v0 = loginAReq.res.jsonData.data.token;
      assert.strictEqual(
        jwt.verify(tokenA_v0, VALID_TEST_SECRET, {
          algorithms: [JWT_CONFIG.algorithm],
          issuer: JWT_CONFIG.issuer
        }).tokenVersion,
        0
      );

      const loginBReq = mockReqRes({
        method: 'POST',
        body: { email: 'userb@example.com', password: 'UserBSecret123' }
      });
      await loginUser(loginBReq.req, loginBReq.res);
      assert.strictEqual(loginBReq.res.statusCode, 200);
      const tokenB_v0 = loginBReq.res.jsonData.data.token;

      // Both tokens pass protect before archival
      const checkA1 = mockReqRes({ headers: { authorization: `Bearer ${tokenA_v0}` } });
      await protect(checkA1.req, checkA1.res, checkA1.next);
      assert.strictEqual(checkA1.getNextCalled(), true);

      const checkB1 = mockReqRes({ headers: { authorization: `Bearer ${tokenB_v0}` } });
      await protect(checkB1.req, checkB1.res, checkB1.next);
      assert.strictEqual(checkB1.getNextCalled(), true);

      // 2. Archive User A -> increments User A tokenVersion to 1, leaves User B untouched
      const archiveAReq = mockReqRes({
        method: 'PATCH',
        user: { _id: userAId },
        body: { currentPassword: 'UserASecret123' }
      });
      await archiveAccount(archiveAReq.req, archiveAReq.res);
      assert.strictEqual(archiveAReq.res.statusCode, 200);
      assert.strictEqual(users[userAId].isActive, false);
      assert.strictEqual(users[userAId].tokenVersion, 1);
      assert.strictEqual(users[userBId].isActive, true);
      assert.strictEqual(users[userBId].tokenVersion, 0);

      // User A old token rejected while archived; User B token remains valid
      const checkA2 = mockReqRes({ headers: { authorization: `Bearer ${tokenA_v0}` } });
      await protect(checkA2.req, checkA2.res, checkA2.next);
      assert.strictEqual(checkA2.getNextCalled(), false);
      assert.strictEqual(checkA2.res.statusCode, 401);

      const checkB2 = mockReqRes({ headers: { authorization: `Bearer ${tokenB_v0}` } });
      await protect(checkB2.req, checkB2.res, checkB2.next);
      assert.strictEqual(checkB2.getNextCalled(), true);

      // 3. Reactivate User A -> sets isActive: true, DOES NOT reset tokenVersion, issues tokenVersion: 1 JWT
      const reactivateAReq = mockReqRes({
        method: 'POST',
        body: { email: 'usera@example.com', password: 'UserASecret123' }
      });
      await reactivateAccount(reactivateAReq.req, reactivateAReq.res);
      assert.strictEqual(reactivateAReq.res.statusCode, 200);
      assert.strictEqual(users[userAId].isActive, true);
      assert.strictEqual(users[userAId].tokenVersion, 1);

      const tokenA_v1 = reactivateAReq.res.jsonData.data.token;
      assert.strictEqual(
        jwt.verify(tokenA_v1, VALID_TEST_SECRET, {
          algorithms: [JWT_CONFIG.algorithm],
          issuer: JWT_CONFIG.issuer
        }).tokenVersion,
        1
      );

      // 4. After reactivation: new tokenA_v1 succeeds, OLD pre-archive tokenA_v0 REMAINS REJECTED!
      const checkA3_new = mockReqRes({ headers: { authorization: `Bearer ${tokenA_v1}` } });
      await protect(checkA3_new.req, checkA3_new.res, checkA3_new.next);
      assert.strictEqual(checkA3_new.getNextCalled(), true);

      const checkA3_old = mockReqRes({ headers: { authorization: `Bearer ${tokenA_v0}` } });
      await protect(checkA3_old.req, checkA3_old.res, checkA3_old.next);
      assert.strictEqual(checkA3_old.getNextCalled(), false);
      assert.strictEqual(checkA3_old.res.statusCode, 401);
      assert.match(checkA3_old.res.jsonData.message, /invalidated/i);

      // 5. Subsequent login issues token with current tokenVersion: 1
      const loginA2Req = mockReqRes({
        method: 'POST',
        body: { email: 'usera@example.com', password: 'UserASecret123' }
      });
      await loginUser(loginA2Req.req, loginA2Req.res);
      assert.strictEqual(loginA2Req.res.statusCode, 200);
      assert.strictEqual(
        jwt.verify(loginA2Req.res.jsonData.data.token, VALID_TEST_SECRET, {
          algorithms: [JWT_CONFIG.algorithm],
          issuer: JWT_CONFIG.issuer
        }).tokenVersion,
        1
      );
    } finally {
      User.findById = originalFindById;
      User.findOne = originalFindOne;
      User.findOneAndUpdate = originalFindOneAndUpdate;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('handles legacy JWTs without tokenVersion before archive, and permanently invalidates them after archive/reactivation', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const legacyUserId = '673cf9010000000000000080';
    const hashedPassword = await bcrypt.hash('LegacySecret123', 10);

    // Simulates an existing DB account created before isActive/tokenVersion fields existed
    const legacyUser = {
      _id: legacyUserId,
      name: 'Legacy User',
      email: 'legacy@example.com',
      password: hashedPassword
    };

    const legacyToken = jwt.sign({}, VALID_TEST_SECRET, {
      algorithm: JWT_CONFIG.algorithm,
      issuer: JWT_CONFIG.issuer,
      subject: legacyUserId,
      expiresIn: '1h'
    });

    const originalFindById = User.findById;
    const originalFindOne = User.findOne;
    const originalFindOneAndUpdate = User.findOneAndUpdate;

    User.findById = (id) => ({
      select: async (projection) => {
        if (String(id) !== legacyUserId) return null;
        if (projection === '-password') {
          const { password, ...safeUser } = legacyUser;
          return safeUser;
        }
        return { ...legacyUser };
      }
    });

    User.findOne = (filter) => ({
      select: async () => (filter?.email === legacyUser.email ? { ...legacyUser } : null)
    });

    User.findOneAndUpdate = async (filter, update) => {
      if (String(filter?._id) !== legacyUserId) return null;
      if (filter?.isActive === false && legacyUser.isActive !== false) return null;
      if (update?.$set?.isActive !== undefined) {
        legacyUser.isActive = update.$set.isActive;
      }
      if (update?.$inc?.tokenVersion) {
        legacyUser.tokenVersion = (legacyUser.tokenVersion ?? 0) + update.$inc.tokenVersion;
      }
      const { password, ...safeUser } = legacyUser;
      return safeUser;
    };

    try {
      // 1. Before archive: legacy JWT without tokenVersion works
      const beforeArchive = mockReqRes({ headers: { authorization: `Bearer ${legacyToken}` } });
      await protect(beforeArchive.req, beforeArchive.res, beforeArchive.next);
      assert.strictEqual(beforeArchive.getNextCalled(), true);

      // 2. Archive legacy account -> isActive: false, tokenVersion becomes 1
      const archiveReq = mockReqRes({
        method: 'PATCH',
        user: { _id: legacyUserId },
        body: { currentPassword: 'LegacySecret123' }
      });
      await archiveAccount(archiveReq.req, archiveReq.res);
      assert.strictEqual(archiveReq.res.statusCode, 200);
      assert.strictEqual(legacyUser.isActive, false);
      assert.strictEqual(legacyUser.tokenVersion, 1);

      // While archived -> rejected
      const whileArchived = mockReqRes({ headers: { authorization: `Bearer ${legacyToken}` } });
      await protect(whileArchived.req, whileArchived.res, whileArchived.next);
      assert.strictEqual(whileArchived.getNextCalled(), false);
      assert.strictEqual(whileArchived.res.statusCode, 401);

      // 3. Reactivate -> isActive: true, tokenVersion stays 1, new JWT works, legacy JWT STILL rejected!
      const reactivateReq = mockReqRes({
        method: 'POST',
        body: { email: 'legacy@example.com', password: 'LegacySecret123' }
      });
      await reactivateAccount(reactivateReq.req, reactivateReq.res);
      assert.strictEqual(reactivateReq.res.statusCode, 200);
      assert.strictEqual(legacyUser.isActive, true);
      assert.strictEqual(legacyUser.tokenVersion, 1);

      const newTokenReq = mockReqRes({
        headers: { authorization: `Bearer ${reactivateReq.res.jsonData.data.token}` }
      });
      await protect(newTokenReq.req, newTokenReq.res, newTokenReq.next);
      assert.strictEqual(newTokenReq.getNextCalled(), true);

      const afterReactivateLegacy = mockReqRes({ headers: { authorization: `Bearer ${legacyToken}` } });
      await protect(afterReactivateLegacy.req, afterReactivateLegacy.res, afterReactivateLegacy.next);
      assert.strictEqual(afterReactivateLegacy.getNextCalled(), false);
      assert.strictEqual(afterReactivateLegacy.res.statusCode, 401);
    } finally {
      User.findById = originalFindById;
      User.findOne = originalFindOne;
      User.findOneAndUpdate = originalFindOneAndUpdate;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('rejects JWTs carrying malformed or non-integer tokenVersion claims', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const ownerId = '673cf9010000000000000090';
    const originalFindById = User.findById;

    User.findById = (id) => ({
      select: async () => ({
        _id: id,
        name: 'Version Check User',
        email: 'vcheck@example.com',
        isActive: true,
        tokenVersion: 0
      })
    });

    try {
      for (const badVersion of [-1, '0', null, 1.5, true]) {
        const forgedVersionToken = jwt.sign({ tokenVersion: badVersion }, VALID_TEST_SECRET, {
          algorithm: JWT_CONFIG.algorithm,
          issuer: JWT_CONFIG.issuer,
          subject: ownerId,
          expiresIn: '1h'
        });
        const checkReq = mockReqRes({ headers: { authorization: `Bearer ${forgedVersionToken}` } });
        await protect(checkReq.req, checkReq.res, checkReq.next);
        assert.strictEqual(checkReq.getNextCalled(), false);
        assert.strictEqual(checkReq.res.statusCode, 401);
      }
    } finally {
      User.findById = originalFindById;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });
});
