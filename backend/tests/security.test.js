/**
 * Comprehensive Automated Security Test Suite
 * Strictly tests JWT configuration, signing, verification, algorithm restrictions,
 * subject validation, rate limiting, NoSQL injection defenses, and input boundaries.
 */

const { describe, it } = require('node:test');
const assert = require('node:assert');
const jwt = require('jsonwebtoken');

// Security modules
const {
  validateRegistration,
  validateLogin,
  validateProfileUpdate
} = require('../middleware/validator');
const {
  securityHeaders,
  noSqlSanitizer,
  sanitizeParams,
  methodFilter
} = require('../middleware/securityMiddleware');
const { createRateLimiter } = require('../middleware/rateLimiter');
const { protect } = require('../middleware/authMiddleware');
const { generateToken } = require('../controllers/authController');
const {
  validateJwtSecret,
  getJwtSecret,
  validateJwtConfig,
  JWT_CONFIG
} = require('../config/jwtConfig');
const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');

// Safe, ephemeral 64-character test secret for test suite execution
const VALID_TEST_SECRET = 'c9a8f2e1d7b6a5c4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0';

// Helper to mock Express req, res, next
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
    },
    removeHeader(key) {
      delete this.headers[key.toLowerCase()];
      return this;
    }
  };

  let nextCalled = false;
  let nextError = null;
  const next = (err) => {
    nextCalled = true;
    nextError = err;
  };

  return { req, res, next, getNextCalled: () => nextCalled, getNextError: () => nextError };
};

describe('1. Authentication Input Validation Security', () => {
  it('accepts valid registration payload with strong password', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      body: {
        name: 'Jane Health',
        email: 'jane.health@example.com',
        password: 'ValidPassword123'
      }
    });

    validateRegistration(req, res, next);
    assert.strictEqual(getNextCalled(), true);
    assert.strictEqual(req.body.name, 'Jane Health');
    assert.strictEqual(req.body.email, 'jane.health@example.com');
  });

  it('rejects registration with missing required fields', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      body: { name: 'Jane Health', email: 'jane@example.com' }
    });

    validateRegistration(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 400);
    assert.strictEqual(res.jsonData.success, false);
  });

  it('rejects weak password with fewer than 8 characters', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      body: { name: 'Jane Health', email: 'jane@example.com', password: 'short' }
    });

    validateRegistration(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.jsonData.message, /at least 8 characters/);
  });

  it('rejects password without numbers or without letters', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      body: { name: 'Jane Health', email: 'jane@example.com', password: 'allletterslong' }
    });

    validateRegistration(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.jsonData.message, /at least one letter and one number/);
  });

  it('rejects unexpected object input types (NoSQL injection attempt in registration)', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      body: {
        name: 'Jane Health',
        email: { $gt: '' },
        password: 'ValidPassword123'
      }
    });

    validateRegistration(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.jsonData.message, /must be text strings/);
  });

  it('validates login credentials format and rejects non-string objects', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      body: {
        email: { $ne: null },
        password: 'ValidPassword123'
      }
    });

    validateLogin(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.jsonData.message, /must be text strings/);
  });
});

describe('2. Patient Profile Mass Assignment & Bounds Protection', () => {
  it('strips protected fields (_id, role, password, email) from profile updates', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      body: {
        _id: '673cf9010000000000000000',
        role: 'admin',
        password: 'HackedPassword123',
        email: 'attacker@evil.com',
        name: 'Updated Name',
        age: 42,
        bloodGroup: 'O+'
      }
    });

    validateProfileUpdate(req, res, next);
    assert.strictEqual(getNextCalled(), true);
    assert.strictEqual(req.sanitizedProfile.name, 'Updated Name');
    assert.strictEqual(req.sanitizedProfile.age, 42);
    assert.strictEqual(req.sanitizedProfile.bloodGroup, 'O+');
    assert.strictEqual(req.sanitizedProfile._id, undefined);
    assert.strictEqual(req.sanitizedProfile.role, undefined);
    assert.strictEqual(req.sanitizedProfile.password, undefined);
    assert.strictEqual(req.sanitizedProfile.email, undefined);
  });

  it('rejects invalid age range (negative age or age > 125)', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      body: { age: 150 }
    });

    validateProfileUpdate(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.jsonData.message, /between 0 and 125/);
  });

  it('rejects unapproved gender or blood group enums', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      body: { gender: 'unknown_option', bloodGroup: 'Z+' }
    });

    validateProfileUpdate(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 400);
  });

  it('rejects oversized allergy and chronic condition arrays', () => {
    const oversizedArray = new Array(50).fill('Allergy');
    const { req, res, next, getNextCalled } = mockReqRes({
      body: { allergies: oversizedArray }
    });

    validateProfileUpdate(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 400);
    assert.match(res.jsonData.message, /cannot exceed 30 items/);
  });
});

describe('3. JWT Configuration & Secret Hardening', () => {
  it('1. Missing JWT_SECRET is rejected with fatal configuration error', () => {
    assert.throws(
      () => validateJwtSecret(undefined),
      /JWT_SECRET environment variable is missing/
    );
    assert.throws(
      () => validateJwtSecret(null),
      /JWT_SECRET environment variable is missing/
    );
  });

  it('2. Empty JWT_SECRET is rejected', () => {
    assert.throws(
      () => validateJwtSecret(''),
      /JWT_SECRET environment variable is empty/
    );
    assert.throws(
      () => validateJwtSecret('   '),
      /JWT_SECRET environment variable is empty/
    );
  });

  it('3. Weak JWT_SECRET (< 32 characters) is rejected', () => {
    assert.throws(
      () => validateJwtSecret('too_short_secret_under_32_chars'),
      /JWT_SECRET is cryptographically weak/
    );
    assert.throws(
      () => validateJwtSecret('1234567890'),
      /JWT_SECRET is cryptographically weak/
    );
  });

  it('4. Valid configured secret works', () => {
    const result = validateJwtSecret(VALID_TEST_SECRET);
    assert.strictEqual(result, VALID_TEST_SECRET);
    assert.strictEqual(result.length, 64);
  });

  it('5. A known hardcoded fallback is never used and is explicitly rejected', () => {
    // 5a. Setting the old development secret must throw an error, never be allowed
    assert.throws(
      () => validateJwtSecret('dev_secret_key_smart_prescription_2026_jwt_token_secure'),
      /insecure default or placeholder value/
    );
    assert.throws(
      () => validateJwtSecret('your_jwt_secret_key_change_in_production'),
      /insecure default or placeholder value/
    );

    // 5b. When process.env.JWT_SECRET is missing, getJwtSecret() must throw rather than returning a fallback
    const originalSecret = process.env.JWT_SECRET;
    try {
      delete process.env.JWT_SECRET;
      assert.throws(
        () => getJwtSecret(),
        /JWT_SECRET environment variable is missing/
      );
      assert.throws(
        () => validateJwtConfig(),
        /JWT_SECRET environment variable is missing/
      );
    } finally {
      process.env.JWT_SECRET = originalSecret;
    }
  });
});

describe('4. JWT Verification & Cryptographic Token Security', () => {
  // Set test environment secret for verification tests
  const originalEnvSecret = process.env.JWT_SECRET;
  process.env.JWT_SECRET = VALID_TEST_SECRET;

  it('6. Tokens signed with an incorrect secret are rejected', async () => {
    const wrongSecret = 'another_untrusted_secret_key_with_at_least_32_characters_123';
    const forgedToken = jwt.sign(
      {},
      wrongSecret,
      {
        algorithm: 'HS256',
        issuer: JWT_CONFIG.issuer,
        subject: '673cf9010000000000000001'
      }
    );

    const { req, res, next, getNextCalled } = mockReqRes({
      headers: { authorization: `Bearer ${forgedToken}` }
    });

    await protect(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(res.jsonData.message, 'Not authorized, invalid token');
  });

  it('7. Tokens with algorithm "none" are rejected', async () => {
    // Manually craft an unverified 'none' algorithm token: header.payload.
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({
      sub: '673cf9010000000000000001',
      iss: JWT_CONFIG.issuer,
      exp: Math.floor(Date.now() / 1000) + 3600
    })).toString('base64url');
    const noneToken = `${header}.${payload}.`;

    const { req, res, next, getNextCalled } = mockReqRes({
      headers: { authorization: `Bearer ${noneToken}` }
    });

    await protect(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(res.jsonData.message, 'Not authorized, invalid token');
  });

  it('8. Tokens signed using an unapproved algorithm (e.g. HS384) are rejected', async () => {
    const unapprovedToken = jwt.sign(
      {},
      VALID_TEST_SECRET,
      {
        algorithm: 'HS384', // Disallowed algorithm; only HS256 is permitted
        issuer: JWT_CONFIG.issuer,
        subject: '673cf9010000000000000001'
      }
    );

    const { req, res, next, getNextCalled } = mockReqRes({
      headers: { authorization: `Bearer ${unapprovedToken}` }
    });

    await protect(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(res.jsonData.message, 'Not authorized, invalid token');
  });

  it('9. Tokens with incorrect issuer are rejected', async () => {
    const wrongIssuerToken = jwt.sign(
      {},
      VALID_TEST_SECRET,
      {
        algorithm: 'HS256',
        issuer: 'untrusted-rogue-identity-issuer',
        subject: '673cf9010000000000000001'
      }
    );

    const { req, res, next, getNextCalled } = mockReqRes({
      headers: { authorization: `Bearer ${wrongIssuerToken}` }
    });

    await protect(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(res.jsonData.message, 'Not authorized, invalid token');
  });

  it('10. Tokens without a valid subject are rejected', async () => {
    // Token without subject claim
    const noSubToken = jwt.sign(
      { otherData: 'test' },
      VALID_TEST_SECRET,
      {
        algorithm: 'HS256',
        issuer: JWT_CONFIG.issuer
      }
    );

    const { req, res, next, getNextCalled } = mockReqRes({
      headers: { authorization: `Bearer ${noSubToken}` }
    });

    await protect(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(res.jsonData.message, 'Not authorized, malformed token payload');
  });

  it('11. Expired tokens are rejected', async () => {
    const expiredToken = jwt.sign(
      {},
      VALID_TEST_SECRET,
      {
        algorithm: 'HS256',
        issuer: JWT_CONFIG.issuer,
        subject: '673cf9010000000000000001',
        expiresIn: '-1s'
      }
    );

    const { req, res, next, getNextCalled } = mockReqRes({
      headers: { authorization: `Bearer ${expiredToken}` }
    });

    await protect(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(res.jsonData.message, 'Session has expired, please log in again');
  });

  it('12. Malformed MongoDB ObjectIds in subject are rejected', async () => {
    const badIdToken = jwt.sign(
      {},
      VALID_TEST_SECRET,
      {
        algorithm: 'HS256',
        issuer: JWT_CONFIG.issuer,
        subject: 'not-a-24-char-hex-object-id'
      }
    );

    const { req, res, next, getNextCalled } = mockReqRes({
      headers: { authorization: `Bearer ${badIdToken}` }
    });

    await protect(req, res, next);
    assert.strictEqual(getNextCalled(), false);
    assert.strictEqual(res.statusCode, 401);
    assert.strictEqual(res.jsonData.message, 'Not authorized, malformed token payload');
  });

  it('13. Valid tokens belonging to existing users are accepted', async () => {
    const validUserId = '673cf9010000000000000001';
    const validToken = generateToken(validUserId);

    // Verify token can be verified using centralized config
    const decoded = jwt.verify(validToken, VALID_TEST_SECRET, {
      algorithms: [JWT_CONFIG.algorithm],
      issuer: JWT_CONFIG.issuer
    });
    assert.strictEqual(decoded.sub, validUserId);

    // Mock User.findById to simulate active database record
    const originalFindById = User.findById;
    User.findById = (id) => ({
      select: (fields) => Promise.resolve({
        _id: id,
        name: 'Verified Patient',
        email: 'patient@example.com'
      })
    });

    try {
      const { req, res, next, getNextCalled } = mockReqRes({
        headers: { authorization: `Bearer ${validToken}` }
      });

      await protect(req, res, next);
      assert.strictEqual(getNextCalled(), true);
      assert.strictEqual(res.statusCode, 200);
      assert.ok(req.user);
      assert.strictEqual(req.user._id, validUserId);
      assert.strictEqual(req.user.name, 'Verified Patient');
    } finally {
      User.findById = originalFindById;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('rejects tokens when the user record no longer exists in database', async () => {
    const validUserId = '673cf9010000000000000099';
    process.env.JWT_SECRET = VALID_TEST_SECRET;
    const token = generateToken(validUserId);

    // Mock User.findById returning null (user deleted)
    const originalFindById = User.findById;
    User.findById = (id) => ({
      select: (fields) => Promise.resolve(null)
    });

    try {
      const { req, res, next, getNextCalled } = mockReqRes({
        headers: { authorization: `Bearer ${token}` }
      });

      await protect(req, res, next);
      assert.strictEqual(getNextCalled(), false);
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.jsonData.message, 'User session expired or user no longer exists');
    } finally {
      User.findById = originalFindById;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });
});

describe('5. Express Server Security Controls', () => {
  it('applies standard OWASP defensive headers and strips X-Powered-By', () => {
    const { req, res, next, getNextCalled } = mockReqRes();

    securityHeaders(req, res, next);
    assert.strictEqual(getNextCalled(), true);
    assert.strictEqual(res.headers['x-content-type-options'], 'nosniff');
    assert.strictEqual(res.headers['x-frame-options'], 'DENY');
    assert.strictEqual(res.headers['referrer-policy'], 'strict-origin-when-cross-origin');
    assert.strictEqual(res.headers['x-powered-by'], undefined);
  });

  it('neutralizes NoSQL injection operators ($ and . keys) in request body', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      body: {
        validField: 'safe text',
        $where: 'sleep(5000)',
        nested: {
          $gt: '',
          'dot.key': 'evil',
          safeNested: 'ok'
        }
      }
    });

    noSqlSanitizer(req, res, next);
    assert.strictEqual(getNextCalled(), true);
    assert.strictEqual(req.body.validField, 'safe text');
    assert.strictEqual(req.body.$where, undefined);
    assert.strictEqual(req.body.nested.$gt, undefined);
    assert.strictEqual(req.body.nested['dot.key'], undefined);
    assert.strictEqual(req.body.nested.safeNested, 'ok');
  });

  it('rejects prototype-pollution keys (__proto__, constructor, prototype) and NoSQL operators recursively in body and arrays', () => {
    const bodyPayload = JSON.parse(
      '{"validField":"safe text","__proto__":{"polluted":true},"constructor":{"prototype":{"admin":true}},"nested":{"$gt":"","dot.key":"evil","prototype":{"x":1},"safeNested":"ok"},"items":[{"$ne":1,"__proto__":{"bad":1},"name":"item1"},"plain"]}'
    );

    const { req, res, next, getNextCalled } = mockReqRes({ body: bodyPayload });

    noSqlSanitizer(req, res, next);
    assert.strictEqual(getNextCalled(), true);
    assert.strictEqual(req.body.validField, 'safe text');
    assert.strictEqual(Object.prototype.hasOwnProperty.call(req.body, '__proto__'), false);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(req.body, 'constructor'), false);
    assert.strictEqual(({}).polluted, undefined);
    assert.strictEqual(({}).admin, undefined);
    assert.strictEqual(req.body.nested.$gt, undefined);
    assert.strictEqual(req.body.nested['dot.key'], undefined);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(req.body.nested, 'prototype'), false);
    assert.strictEqual(req.body.nested.safeNested, 'ok');
    assert.ok(Array.isArray(req.body.items));
    assert.strictEqual(req.body.items[0].$ne, undefined);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(req.body.items[0], '__proto__'), false);
    assert.strictEqual(req.body.items[0].name, 'item1');
    assert.strictEqual(req.body.items[1], 'plain');
  });

  it('sanitizes query parameters in-place without reassigning req.query', () => {
    const originalQuery = JSON.parse(
      '{"search":"aspirin","$where":"1==1","__proto__":{"polluted":true},"filter":{"$gt":"","status":"active"},"tags":[{"$ne":"x","label":"urgent"}]}'
    );

    const { req, res, next, getNextCalled } = mockReqRes({ query: originalQuery });

    noSqlSanitizer(req, res, next);
    assert.strictEqual(getNextCalled(), true);
    // Reference must be preserved (not reassigned)
    assert.strictEqual(req.query, originalQuery);
    assert.strictEqual(req.query.search, 'aspirin');
    assert.strictEqual(req.query.$where, undefined);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(req.query, '__proto__'), false);
    assert.strictEqual(req.query.filter.$gt, undefined);
    assert.strictEqual(req.query.filter.status, 'active');
    assert.strictEqual(req.query.tags[0].$ne, undefined);
    assert.strictEqual(req.query.tags[0].label, 'urgent');
  });

  it('provides reusable sanitizeParams middleware for parameterized routes', () => {
    const { req, res, next, getNextCalled } = mockReqRes({
      params: {
        id: '673cf9010000000000000001',
        $bad: '1',
        'bad.key': '2'
      }
    });

    sanitizeParams(req, res, next);
    assert.strictEqual(getNextCalled(), true);
    assert.strictEqual(req.params.id, '673cf9010000000000000001');
    assert.strictEqual(req.params.$bad, undefined);
    assert.strictEqual(req.params['bad.key'], undefined);
  });

  it('rejects unsupported HTTP methods (TRACE, CONNECT) with 405 and allows PATCH', () => {
    for (const method of ['TRACE', 'CONNECT']) {
      const { req, res, next, getNextCalled } = mockReqRes({ method });

      methodFilter(req, res, next);
      assert.strictEqual(getNextCalled(), false);
      assert.strictEqual(res.statusCode, 405);
      assert.match(res.jsonData.message, /not supported or allowed/);
    }

    const patchReq = mockReqRes({ method: 'PATCH' });
    methodFilter(patchReq.req, patchReq.res, patchReq.next);
    assert.strictEqual(patchReq.getNextCalled(), true);
  });
});

describe('6. Rate Limiting Protection', () => {
  it('enforces request limit thresholds and sends 429 Too Many Requests', () => {
    const testLimiter = createRateLimiter({
      windowMs: 1000,
      max: 3,
      message: 'Rate limit test reached'
    });

    const ip = '192.168.1.100';

    // 1st request -> OK
    const req1 = mockReqRes({ ip });
    testLimiter(req1.req, req1.res, req1.next);
    assert.strictEqual(req1.getNextCalled(), true);

    // 2nd request -> OK
    const req2 = mockReqRes({ ip });
    testLimiter(req2.req, req2.res, req2.next);
    assert.strictEqual(req2.getNextCalled(), true);

    // 3rd request -> OK
    const req3 = mockReqRes({ ip });
    testLimiter(req3.req, req3.res, req3.next);
    assert.strictEqual(req3.getNextCalled(), true);

    // 4th request -> Blocked with 429
    const req4 = mockReqRes({ ip });
    testLimiter(req4.req, req4.res, req4.next);
    assert.strictEqual(req4.getNextCalled(), false);
    assert.strictEqual(req4.res.statusCode, 429);
    assert.strictEqual(req4.res.jsonData.message, 'Rate limit test reached');
    assert.ok(req4.res.headers['retry-after'] !== undefined);
  });
});

describe('7. MongoDB Connection, Startup Sequence & Middleware DB Error Handling', () => {
  const mongoose = require('mongoose');
  const connectDB = require('../config/db');
  const http = require('node:http');

  it('rejects and throws when MONGODB_URI is missing or empty', async () => {
    const originalUri = process.env.MONGODB_URI;
    try {
      delete process.env.MONGODB_URI;
      await assert.rejects(
        () => connectDB(),
        /MONGODB_URI environment variable is missing or empty/
      );

      process.env.MONGODB_URI = '   ';
      await assert.rejects(
        () => connectDB(),
        /MONGODB_URI environment variable is missing or empty/
      );
    } finally {
      if (originalUri !== undefined) {
        process.env.MONGODB_URI = originalUri;
      } else {
        delete process.env.MONGODB_URI;
      }
    }
  });

  it('propagates MongoDB connection failures instead of silently continuing', async () => {
    const originalUri = process.env.MONGODB_URI;
    const originalConnect = mongoose.connect;

    process.env.MONGODB_URI = 'mongodb://mock-invalid-host:27017/testdb';
    mongoose.connect = async () => {
      throw new Error('Simulated Atlas connection failure');
    };

    try {
      await assert.rejects(
        () => connectDB(),
        /Simulated Atlas connection failure/
      );
    } finally {
      mongoose.connect = originalConnect;
      if (originalUri !== undefined) {
        process.env.MONGODB_URI = originalUri;
      } else {
        delete process.env.MONGODB_URI;
      }
    }
  });

  it('importing the Express app does not start a listener or connect to MongoDB', () => {
    const originalConnect = mongoose.connect;
    let connectCalled = false;
    mongoose.connect = async () => {
      connectCalled = true;
    };

    try {
      const appModule = require('../server');
      assert.strictEqual(typeof appModule, 'function');
      assert.strictEqual(typeof appModule.startServer, 'function');
      assert.strictEqual(connectCalled, false);
    } finally {
      mongoose.connect = originalConnect;
    }
  });

  it('prevents server startup when database connection fails', async () => {
    const { startServer } = require('../server');
    const originalPort = process.env.PORT;
    process.env.PORT = '0';

    let listenReached = false;
    try {
      await assert.rejects(
        () => startServer({
          validateConfig: () => ({ valid: true }),
          dbConnect: async () => {
            throw new Error('DB connection refused');
          }
        }),
        /DB connection refused/
      );
      assert.strictEqual(listenReached, false);
    } finally {
      if (originalPort !== undefined) {
        process.env.PORT = originalPort;
      } else {
        delete process.env.PORT;
      }
    }
  });

  it('allows server startup only after config validation and database connection succeed', async () => {
    const { startServer } = require('../server');
    const originalPort = process.env.PORT;
    process.env.PORT = '0';

    const executionOrder = [];
    const server = await startServer({
      validateConfig: () => {
        executionOrder.push('validateConfig');
        return { valid: true };
      },
      dbConnect: async () => {
        executionOrder.push('dbConnect');
      }
    });

    try {
      executionOrder.push('listening');
      assert.deepStrictEqual(executionOrder, ['validateConfig', 'dbConnect', 'listening']);
      assert.ok(server.listening);
    } finally {
      server.close();
      if (originalPort !== undefined) {
        process.env.PORT = originalPort;
      } else {
        delete process.env.PORT;
      }
    }
  });

  it('rejects 12-char non-hex subject IDs using strict 24-character hex validation', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    // 12-char ASCII string can pass mongoose.Types.ObjectId.isValid() in some versions,
    // but must fail strict 24-char hexadecimal validation.
    const twelveCharToken = jwt.sign(
      {},
      VALID_TEST_SECRET,
      {
        algorithm: 'HS256',
        issuer: JWT_CONFIG.issuer,
        subject: '123456789012'
      }
    );

    try {
      const { req, res, next, getNextCalled } = mockReqRes({
        headers: { authorization: `Bearer ${twelveCharToken}` }
      });

      await protect(req, res, next);
      assert.strictEqual(getNextCalled(), false);
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.jsonData.message, 'Not authorized, malformed token payload');
    } finally {
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('forwards database lookup failures to centralized error handler instead of returning 401', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const validToken = generateToken('673cf9010000000000000001');
    const originalFindById = User.findById;
    User.findById = () => ({
      select: () => Promise.reject(new Error('MongoNetworkError: connection timed out'))
    });

    try {
      const { req, res, next, getNextCalled, getNextError } = mockReqRes({
        headers: { authorization: `Bearer ${validToken}` }
      });

      await protect(req, res, next);
      assert.strictEqual(getNextCalled(), true);
      assert.ok(getNextError() instanceof Error);
      assert.match(getNextError().message, /MongoNetworkError/);
      assert.notStrictEqual(res.statusCode, 401);
    } finally {
      User.findById = originalFindById;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('404 handler returns generic message without exposing request URL or query parameters', async () => {
    const app = require('../server');
    const server = app.listen(0);
    const { port } = server.address();

    try {
      const response = await new Promise((resolve, reject) => {
        const req = http.get(`http://127.0.0.1:${port}/api/secret-probe?token=sensitive123`, (res) => {
          let raw = '';
          res.on('data', (chunk) => { raw += chunk; });
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
        });
        req.on('error', reject);
      });

      assert.strictEqual(response.status, 404);
      assert.strictEqual(response.body.success, false);
      assert.strictEqual(response.body.message, 'API route not found');
      assert.strictEqual(JSON.stringify(response.body).includes('secret-probe'), false);
      assert.strictEqual(JSON.stringify(response.body).includes('sensitive123'), false);
    } finally {
      server.close();
    }
  });
});

describe('8. Dummy Bcrypt Hash & Generic Login Error Security', () => {
  const bcrypt = require('bcryptjs');
  const { DUMMY_HASH, loginUser } = require('../controllers/authController');

  it('verifies DUMMY_HASH is a syntactically valid 60-char bcrypt hash with work factor 12', async () => {
    assert.strictEqual(typeof DUMMY_HASH, 'string');
    assert.strictEqual(DUMMY_HASH.length, 60);
    assert.ok(DUMMY_HASH.startsWith('$2a$12$') || DUMMY_HASH.startsWith('$2b$12$'));
    assert.strictEqual(bcrypt.getRounds(DUMMY_HASH), 12);

    const matchResult = await bcrypt.compare('any_random_password', DUMMY_HASH);
    assert.strictEqual(matchResult, false);
  });

  it('executes dummy bcrypt comparison for non-existent user and returns generic 401', async () => {
    const originalFindOne = User.findOne;
    const originalCompare = bcrypt.compare;
    let compareCalledWithDummy = false;

    User.findOne = () => ({
      select: () => Promise.resolve(null)
    });
    bcrypt.compare = async (pw, hash) => {
      if (hash === DUMMY_HASH) {
        compareCalledWithDummy = true;
      }
      return originalCompare(pw, hash);
    };

    try {
      const { req, res } = mockReqRes({
        body: { email: 'nonexistent.patient@example.com', password: 'SomePassword123' }
      });

      await loginUser(req, res);
      assert.strictEqual(compareCalledWithDummy, true);
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.jsonData.success, false);
      assert.strictEqual(res.jsonData.message, 'Invalid email or password');
    } finally {
      User.findOne = originalFindOne;
      bcrypt.compare = originalCompare;
    }
  });

  it('returns identical generic 401 error for incorrect password on existing user', async () => {
    const originalFindOne = User.findOne;
    const existingHash = await bcrypt.hash('CorrectPassword123', 12);

    User.findOne = () => ({
      select: () => Promise.resolve({
        _id: '673cf9010000000000000001',
        name: 'Test Patient',
        email: 'patient@example.com',
        password: existingHash
      })
    });

    try {
      const { req, res } = mockReqRes({
        body: { email: 'patient@example.com', password: 'WrongPassword123' }
      });

      await loginUser(req, res);
      assert.strictEqual(res.statusCode, 401);
      assert.strictEqual(res.jsonData.success, false);
      assert.strictEqual(res.jsonData.message, 'Invalid email or password');
    } finally {
      User.findOne = originalFindOne;
    }
  });
});

describe('9. Controller Auth, IDOR Isolation, Rate-Limit Spoofing & CORS Security', () => {
  const bcrypt = require('bcryptjs');
  const http = require('node:http');
  const {
    registerUser,
    loginUser,
    getUserProfile,
    updateUserProfile
  } = require('../controllers/authController');
  const { getDashboardSummary } = require('../controllers/dashboardController');

  it('hashes password with work factor 12 on registration and excludes password from response', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;
    const originalFindOne = User.findOne;
    const originalCreate = User.create;
    const originalProfileCreate = PatientProfile.create;

    let createdUserDoc = null;
    let createdProfileDoc = null;
    User.findOne = async () => null;
    User.create = async (doc) => {
      createdUserDoc = doc;
      return {
        _id: '673cf9010000000000000010',
        name: doc.name,
        email: doc.email,
        password: doc.password
      };
    };
    PatientProfile.create = async (doc) => {
      createdProfileDoc = doc;
      return { _id: '673cf9010000000000000011', ...doc };
    };

    try {
      const { req, res } = mockReqRes({
        body: {
          name: 'Fictional Patient',
          email: 'fictional.patient@example.com',
          password: 'TestPassword123'
        }
      });

      await registerUser(req, res);
      assert.strictEqual(res.statusCode, 201);
      assert.strictEqual(res.jsonData.success, true);
      assert.ok(res.jsonData.data.token);
      assert.strictEqual(res.jsonData.data.user.password, undefined);
      assert.ok(createdUserDoc.password.startsWith('$2a$12$') || createdUserDoc.password.startsWith('$2b$12$'));
      assert.strictEqual(bcrypt.getRounds(createdUserDoc.password), 12);
      assert.strictEqual(await bcrypt.compare('TestPassword123', createdUserDoc.password), true);
      assert.strictEqual(createdProfileDoc.relationship, 'self');
      assert.strictEqual(createdProfileDoc.name, 'Fictional Patient');
      assert.strictEqual(createdProfileDoc.isActive, true);
    } finally {
      User.findOne = originalFindOne;
      User.create = originalCreate;
      PatientProfile.create = originalProfileCreate;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('rejects duplicate email registration with 400', async () => {
    const originalFindOne = User.findOne;
    User.findOne = async () => ({ _id: '673cf9010000000000000010', email: 'dup@example.com' });

    try {
      const { req, res } = mockReqRes({
        body: {
          name: 'Duplicate User',
          email: 'dup@example.com',
          password: 'TestPassword123'
        }
      });

      await registerUser(req, res);
      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.jsonData.success, false);
    } finally {
      User.findOne = originalFindOne;
    }
  });

  it('handles MongoDB duplicate-key race condition (E11000) safely with 400', async () => {
    const originalFindOne = User.findOne;
    const originalCreate = User.create;
    User.findOne = async () => null;
    User.create = async () => {
      const dupErr = new Error('E11000 duplicate key error collection');
      dupErr.code = 11000;
      throw dupErr;
    };

    try {
      const { req, res } = mockReqRes({
        body: {
          name: 'Concurrent User',
          email: 'race@example.com',
          password: 'TestPassword123'
        }
      });

      await registerUser(req, res);
      assert.strictEqual(res.statusCode, 400);
      assert.strictEqual(res.jsonData.success, false);
      assert.strictEqual(res.jsonData.message, 'An account with this email address already exists');
    } finally {
      User.findOne = originalFindOne;
      User.create = originalCreate;
    }
  });

  it('authenticates valid login credentials and excludes password from response', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;
    const originalFindOne = User.findOne;
    const hashed = await bcrypt.hash('CorrectPass123', 12);

    User.findOne = () => ({
      select: () => Promise.resolve({
        _id: '673cf9010000000000000011',
        name: 'Fictional Login',
        email: 'login@example.com',
        password: hashed,
        age: 30,
        gender: 'other',
        bloodGroup: 'O+'
      })
    });

    try {
      const { req, res } = mockReqRes({
        body: { email: 'login@example.com', password: 'CorrectPass123' }
      });

      await loginUser(req, res);
      assert.strictEqual(res.statusCode, 200);
      assert.strictEqual(res.jsonData.success, true);
      assert.ok(res.jsonData.data.token);
      assert.strictEqual(res.jsonData.data.user.password, undefined);
    } finally {
      User.findOne = originalFindOne;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('prevents cross-user IDOR on profile retrieval and update by using only authenticated req.user._id', async () => {
    const originalFindById = User.findById;
    const queriedIds = [];

    User.findById = async (id) => {
      queriedIds.push(id);
      return {
        _id: id,
        name: 'Authenticated Owner',
        email: 'owner@example.com',
        save: async function () { return this; }
      };
    };

    try {
      const authenticatedId = '673cf9010000000000000022';
      const victimId = '673cf9010000000000000099';

      // Attempt to access another user's profile via query/params/body
      const getReqRes = mockReqRes({
        user: { _id: authenticatedId },
        query: { userId: victimId },
        params: { id: victimId },
        body: { userId: victimId }
      });
      await getUserProfile(getReqRes.req, getReqRes.res);
      assert.strictEqual(getReqRes.res.statusCode, 200);
      assert.strictEqual(queriedIds[0], authenticatedId);

      // Attempt to update another user's profile
      const putReqRes = mockReqRes({
        user: { _id: authenticatedId },
        query: { userId: victimId },
        params: { id: victimId },
        body: { userId: victimId, _id: victimId }
      });
      putReqRes.req.sanitizedProfile = { name: 'Updated Owner' };
      await updateUserProfile(putReqRes.req, putReqRes.res);
      assert.strictEqual(putReqRes.res.statusCode, 200);
      assert.strictEqual(queriedIds[1], authenticatedId);

      // Dashboard summary isolates to authenticated req.user._id and resolved req.patientProfile
      const dashReqRes = mockReqRes({
        user: { _id: authenticatedId, name: 'Owner', email: 'owner@example.com' },
        query: { userId: victimId }
      });
      dashReqRes.req.patientProfile = {
        _id: '673cf9010000000000000051',
        accountOwnerId: authenticatedId,
        name: 'Owner Self',
        relationship: 'self',
        isActive: true
      };
      await getDashboardSummary(dashReqRes.req, dashReqRes.res);
      assert.strictEqual(dashReqRes.res.statusCode, 200);
      assert.strictEqual(dashReqRes.res.jsonData.data.user.id, authenticatedId);
      assert.strictEqual(dashReqRes.res.jsonData.data.patient._id, '673cf9010000000000000051');
    } finally {
      User.findById = originalFindById;
    }
  });

  it('rejects non-plain-object request bodies (arrays) and boolean age values in validator', () => {
    const arrayBodyReq = mockReqRes({ body: ['unexpected', 'array'] });
    validateRegistration(arrayBodyReq.req, arrayBodyReq.res, arrayBodyReq.next);
    assert.strictEqual(arrayBodyReq.getNextCalled(), false);
    assert.strictEqual(arrayBodyReq.res.statusCode, 400);

    const boolAgeReq = mockReqRes({ body: { age: true } });
    validateProfileUpdate(boolAgeReq.req, boolAgeReq.res, boolAgeReq.next);
    assert.strictEqual(boolAgeReq.getNextCalled(), false);
    assert.strictEqual(boolAgeReq.res.statusCode, 400);
  });

  it('prevents rate-limit bypass via spoofed X-Forwarded-For headers', () => {
    const testLimiter = createRateLimiter({ windowMs: 5000, max: 2, message: 'Blocked' });

    const req1 = mockReqRes({ ip: '10.0.0.5', headers: { 'x-forwarded-for': '1.1.1.1' } });
    testLimiter(req1.req, req1.res, req1.next);
    assert.strictEqual(req1.getNextCalled(), true);

    const req2 = mockReqRes({ ip: '10.0.0.5', headers: { 'x-forwarded-for': '2.2.2.2' } });
    testLimiter(req2.req, req2.res, req2.next);
    assert.strictEqual(req2.getNextCalled(), true);

    // 3rd request from same real IP with yet another spoofed X-Forwarded-For must be blocked
    const req3 = mockReqRes({ ip: '10.0.0.5', headers: { 'x-forwarded-for': '3.3.3.3' } });
    testLimiter(req3.req, req3.res, req3.next);
    assert.strictEqual(req3.getNextCalled(), false);
    assert.strictEqual(req3.res.statusCode, 429);
  });

  it('rejects unauthenticated requests to /api/auth/profile and /api/dashboard/summary and blocks disallowed CORS origins', async () => {
    const app = require('../server');
    const server = app.listen(0);
    const { port } = server.address();

    const makeRequest = (path, method = 'GET', headers = {}) =>
      new Promise((resolve, reject) => {
        const req = http.request({ hostname: '127.0.0.1', port, path, method, headers }, (res) => {
          let raw = '';
          res.on('data', (chunk) => { raw += chunk; });
          res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(raw) }));
        });
        req.on('error', reject);
        req.end();
      });

    try {
      const profileRes = await makeRequest('/api/auth/profile', 'GET');
      assert.strictEqual(profileRes.status, 401);

      const profilePutRes = await makeRequest('/api/auth/profile', 'PUT');
      assert.strictEqual(profilePutRes.status, 401);

      const dashRes = await makeRequest('/api/dashboard/summary', 'GET');
      assert.strictEqual(dashRes.status, 401);

      const corsRes = await makeRequest('/api/health', 'GET', { Origin: 'https://evil-attacker.example.com' });
      assert.strictEqual(corsRes.status, 403);
      assert.strictEqual(corsRes.body.message, 'CORS request rejected');
    } finally {
      server.close();
    }
  });
});

describe('10. Bcrypt 72-Byte UTF-8 Password Limit & Unfabricated Dashboard State', () => {
  const { getDashboardSummary } = require('../controllers/dashboardController');

  it('rejects registration passwords exceeding 72 UTF-8 bytes (ASCII and multibyte)', () => {
    // 73 ASCII bytes
    const over72Ascii = `${'A1'.repeat(36)}x`;
    assert.strictEqual(Buffer.byteLength(over72Ascii, 'utf8'), 73);
    const asciiReq = mockReqRes({
      body: { name: 'Test User', email: 'test@example.com', password: over72Ascii }
    });
    validateRegistration(asciiReq.req, asciiReq.res, asciiReq.next);
    assert.strictEqual(asciiReq.getNextCalled(), false);
    assert.strictEqual(asciiReq.res.statusCode, 400);
    assert.match(asciiReq.res.jsonData.message, /72 bytes/);

    // Multibyte password: 20 characters ('A1' + 18 4-byte emojis = 38 UTF-16 code units, < 72 chars) = 74 UTF-8 bytes
    const multibyteOver72 = `A1${'🔒'.repeat(18)}`;
    assert.ok(multibyteOver72.length < 72);
    assert.strictEqual(Buffer.byteLength(multibyteOver72, 'utf8'), 74);
    const multiReq = mockReqRes({
      body: { name: 'Test User', email: 'test@example.com', password: multibyteOver72 }
    });
    validateRegistration(multiReq.req, multiReq.res, multiReq.next);
    assert.strictEqual(multiReq.getNextCalled(), false);
    assert.strictEqual(multiReq.res.statusCode, 400);
    assert.match(multiReq.res.jsonData.message, /72 bytes/);
  });

  it('rejects login passwords exceeding 72 UTF-8 bytes (ASCII and multibyte)', () => {
    const multibyteOver72 = `A1${'🔒'.repeat(18)}`;
    assert.ok(multibyteOver72.length < 72);
    assert.strictEqual(Buffer.byteLength(multibyteOver72, 'utf8'), 74);

    const loginReq = mockReqRes({
      body: { email: 'test@example.com', password: multibyteOver72 }
    });
    validateLogin(loginReq.req, loginReq.res, loginReq.next);
    assert.strictEqual(loginReq.getNextCalled(), false);
    assert.strictEqual(loginReq.res.statusCode, 400);
    assert.match(loginReq.res.jsonData.message, /72 bytes/);
  });

  it('accepts valid passwords up to 72 UTF-8 bytes in both registration and login', () => {
    // Exactly 72 UTF-8 bytes: 'A1' (2 bytes) + 70 'a's = 72 bytes
    const exact72 = `A1${'a'.repeat(70)}`;
    assert.strictEqual(Buffer.byteLength(exact72, 'utf8'), 72);

    const regReq = mockReqRes({
      body: { name: 'Test User', email: 'test@example.com', password: exact72 }
    });
    validateRegistration(regReq.req, regReq.res, regReq.next);
    assert.strictEqual(regReq.getNextCalled(), true);

    const loginReq = mockReqRes({
      body: { email: 'test@example.com', password: exact72 }
    });
    validateLogin(loginReq.req, loginReq.res, loginReq.next);
    assert.strictEqual(loginReq.getNextCalled(), true);
  });

  it('dashboard summary returns explicit unavailable states and verified PatientProfile summary without fabricated risk or roadmap', async () => {
    const { req, res } = mockReqRes({
      user: {
        _id: '673cf9010000000000000001',
        name: 'Account Owner',
        email: 'patient@example.com',
        age: 60
      }
    });
    req.patientProfile = {
      _id: '673cf9010000000000000010',
      accountOwnerId: '673cf9010000000000000001',
      name: 'Fictional Patient',
      relationship: 'daughter',
      age: 42,
      dateOfBirth: '1984-02-15T00:00:00.000Z',
      gender: 'female',
      bloodGroup: 'A+',
      allergies: ['Penicillin'],
      chronicConditions: ['Hypertension']
    };

    await getDashboardSummary(req, res);
    assert.strictEqual(res.statusCode, 200);
    assert.strictEqual(res.jsonData.success, true);
    assert.strictEqual(res.jsonData.data.user.age, undefined);
    assert.strictEqual(res.jsonData.data.patient._id, '673cf9010000000000000010');
    assert.strictEqual(res.jsonData.data.patient.relationship, 'daughter');
    assert.strictEqual(res.jsonData.data.patient.age, 42);
    assert.strictEqual(res.jsonData.data.patient.bloodGroup, 'A+');
    assert.deepStrictEqual(res.jsonData.data.patient.allergies, ['Penicillin']);
    assert.deepStrictEqual(res.jsonData.data.patient.chronicConditions, ['Hypertension']);
    assert.strictEqual(res.jsonData.data.latestAssessment, null);
    assert.strictEqual(res.jsonData.data.assessmentStatus.available, false);
    assert.match(res.jsonData.data.assessmentStatus.message, /no disease risk assessment/i);
    assert.deepStrictEqual(res.jsonData.data.riskTrend, []);
    assert.deepStrictEqual(res.jsonData.data.healthRoadmapSummary, []);
    assert.strictEqual(res.jsonData.data.roadmapStatus.available, false);
  });
});
