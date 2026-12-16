const { describe, it } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const { generateToken } = require('../controllers/authController');
const { resolvePatientContext } = require('../middleware/patientContextMiddleware');
const { getDashboardSummary } = require('../controllers/dashboardController');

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
    }
  };

  let nextCalled = false;
  let nextError = null;
  const next = (err) => {
    nextCalled = true;
    nextError = err || null;
  };

  return {
    req,
    res,
    next,
    getNextCalled: () => nextCalled,
    getNextError: () => nextError
  };
};

const makeHttpRequest = (port, { method = 'GET', path, headers = {} }) =>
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

describe('Phase B: resolvePatientContext Middleware & Patient-Scoped Dashboard', () => {
  it('enforces strict patientProfileId requirement when allowDefaultSelfFallback is disabled (default)', async () => {
    const ownerId = '673cf9010000000000000c01';
    const strictMiddleware = resolvePatientContext();

    // Missing query param -> 400
    const missingGet = mockReqRes({ method: 'GET', user: { _id: ownerId }, query: {} });
    await strictMiddleware(missingGet.req, missingGet.res, missingGet.next);
    assert.strictEqual(missingGet.getNextCalled(), false);
    assert.strictEqual(missingGet.res.statusCode, 400);
    assert.strictEqual(missingGet.res.jsonData.message, 'patientProfileId is required');

    // Missing body param on POST -> 400
    const missingPost = mockReqRes({ method: 'POST', user: { _id: ownerId }, body: {} });
    await strictMiddleware(missingPost.req, missingPost.res, missingPost.next);
    assert.strictEqual(missingPost.getNextCalled(), false);
    assert.strictEqual(missingPost.res.statusCode, 400);

    // Unauthenticated call -> 401
    const unauthReq = mockReqRes({ method: 'GET', user: null, query: {} });
    await strictMiddleware(unauthReq.req, unauthReq.res, unauthReq.next);
    assert.strictEqual(unauthReq.getNextCalled(), false);
    assert.strictEqual(unauthReq.res.statusCode, 401);
  });

  it('HTTP GET /api/dashboard/summary enforces explicit patientProfileId, scopes strictly to selected PatientProfile, supports profile switching, and rejects unauthorized/missing/invalid/archived/cross-owner access', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const ownerAId = '673cf9010000000000000d01';
    const ownerBId = '673cf9010000000000000d02';

    const selfProfileAId = '673cf9010000000000000e01';
    const daughterProfileAId = '673cf9010000000000000e02';
    const sonProfileAId = '673cf9010000000000000e03';
    const archivedProfileAId = '673cf9010000000000000e04';
    const foreignProfileBId = '673cf9010000000000000e05';

    const ownerUserDoc = {
      _id: ownerAId,
      name: 'Owner Account Legacy Name',
      email: 'owner.a@example.com',
      age: 99,
      gender: 'male',
      bloodGroup: 'AB-',
      allergies: ['LegacyUserAllergy'],
      chronicConditions: ['LegacyUserCondition'],
      isActive: true,
      tokenVersion: 0
    };

    const profileStore = [
      {
        _id: selfProfileAId,
        accountOwnerId: ownerAId,
        name: 'Aarav Patel',
        relationship: 'self',
        age: 38,
        dateOfBirth: '1988-03-15T00:00:00.000Z',
        gender: 'male',
        bloodGroup: 'O+',
        allergies: ['Aspirin'],
        chronicConditions: [],
        isActive: true
      },
      {
        _id: daughterProfileAId,
        accountOwnerId: ownerAId,
        name: 'Diya Patel',
        relationship: 'daughter',
        age: 9,
        dateOfBirth: '2017-07-22T00:00:00.000Z',
        gender: 'female',
        bloodGroup: 'A+',
        allergies: ['Peanuts'],
        chronicConditions: ['Mild Asthma'],
        isActive: true
      },
      {
        _id: sonProfileAId,
        accountOwnerId: ownerAId,
        name: 'Kabir Patel',
        relationship: 'son',
        age: 14,
        dateOfBirth: '2012-11-04T00:00:00.000Z',
        gender: 'male',
        bloodGroup: 'B+',
        allergies: [],
        chronicConditions: ['Dust Allergy'],
        isActive: true
      },
      {
        _id: archivedProfileAId,
        accountOwnerId: ownerAId,
        name: 'Archived Parent',
        relationship: 'parent',
        age: 72,
        isActive: false
      },
      {
        _id: foreignProfileBId,
        accountOwnerId: ownerBId,
        name: 'Foreign Owner Self',
        relationship: 'self',
        age: 45,
        isActive: true
      }
    ];

    const originalUserFindById = User.findById;
    const originalProfileFindOne = PatientProfile.findOne;

    User.findById = (id) => ({
      select: async () => (String(id) === ownerAId ? { ...ownerUserDoc } : null)
    });

    PatientProfile.findOne = async (filter) =>
      profileStore.find((doc) => {
        if (filter._id && String(doc._id) !== String(filter._id)) return false;
        if (filter.accountOwnerId && String(doc.accountOwnerId) !== String(filter.accountOwnerId)) {
          return false;
        }
        if (filter.relationship && doc.relationship !== filter.relationship) return false;
        if (filter.isActive !== undefined && doc.isActive !== filter.isActive) return false;
        return true;
      }) || null;

    const app = require('../server');
    const server = app.listen(0);
    const { port } = server.address();
    const tokenA = generateToken(ownerAId, 0);

    try {
      // 1. Unauthenticated request -> 401
      const unauthRes = await makeHttpRequest(port, {
        path: `/api/dashboard/summary?patientProfileId=${selfProfileAId}`
      });
      assert.strictEqual(unauthRes.status, 401);

      // 2. Missing query param -> strict explicit patientProfileId required (400)
      const missingRes = await makeHttpRequest(port, {
        path: '/api/dashboard/summary',
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(missingRes.status, 400);
      assert.strictEqual(missingRes.body.success, false);
      assert.strictEqual(missingRes.body.message, 'patientProfileId is required');

      const emptyParamRes = await makeHttpRequest(port, {
        path: '/api/dashboard/summary?patientProfileId=',
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(emptyParamRes.status, 400);
      assert.strictEqual(emptyParamRes.body.message, 'patientProfileId is required');

      // 3. Explicit Self profile query -> 200 with Self clinical details (never User legacy fields)
      const selfRes = await makeHttpRequest(port, {
        path: `/api/dashboard/summary?patientProfileId=${selfProfileAId}`,
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(selfRes.status, 200);
      assert.strictEqual(selfRes.body.data.patient._id, selfProfileAId);
      assert.strictEqual(selfRes.body.data.patient.name, 'Aarav Patel');
      assert.strictEqual(selfRes.body.data.patient.relationship, 'self');
      // Demographics come from PatientProfile (age 38, O+, Aspirin), NOT User (99, AB-, LegacyUserAllergy)
      assert.strictEqual(selfRes.body.data.patient.age, 38);
      assert.strictEqual(selfRes.body.data.patient.bloodGroup, 'O+');
      assert.deepStrictEqual(selfRes.body.data.patient.allergies, ['Aspirin']);
      // Account-owner user metadata remains separated without patient clinical fields
      assert.deepStrictEqual(selfRes.body.data.user, {
        id: ownerAId,
        name: 'Owner Account Legacy Name',
        email: 'owner.a@example.com'
      });

      // 4. Switch to Daughter profile -> 200 with Daughter clinical details
      const daughterRes = await makeHttpRequest(port, {
        path: `/api/dashboard/summary?patientProfileId=${daughterProfileAId}`,
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(daughterRes.status, 200);
      assert.strictEqual(daughterRes.body.data.patient._id, daughterProfileAId);
      assert.strictEqual(daughterRes.body.data.patient.name, 'Diya Patel');
      assert.strictEqual(daughterRes.body.data.patient.relationship, 'daughter');
      assert.strictEqual(daughterRes.body.data.patient.age, 9);
      assert.strictEqual(daughterRes.body.data.patient.dateOfBirth, '2017-07-22T00:00:00.000Z');
      assert.strictEqual(daughterRes.body.data.patient.gender, 'female');
      assert.strictEqual(daughterRes.body.data.patient.bloodGroup, 'A+');
      assert.deepStrictEqual(daughterRes.body.data.patient.allergies, ['Peanuts']);
      assert.deepStrictEqual(daughterRes.body.data.patient.chronicConditions, ['Mild Asthma']);
      // Honest unavailable/empty module stats preserved
      assert.deepStrictEqual(daughterRes.body.data.stats, {
        totalPrescriptions: 0,
        totalLabReports: 0,
        activeMedicationsCount: 0,
        drugInteractionsDetected: 0
      });
      assert.strictEqual(daughterRes.body.data.latestAssessment, null);
      assert.strictEqual(daughterRes.body.data.assessmentStatus.available, false);
      assert.deepStrictEqual(daughterRes.body.data.riskTrend, []);
      assert.deepStrictEqual(daughterRes.body.data.recentRecords, []);
      assert.deepStrictEqual(daughterRes.body.data.healthRoadmapSummary, []);
      assert.strictEqual(daughterRes.body.data.roadmapStatus.available, false);

      // 5. Switch between two profiles (Daughter -> Son) -> 200 with Son clinical details
      const sonRes = await makeHttpRequest(port, {
        path: `/api/dashboard/summary?patientProfileId=${sonProfileAId}`,
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(sonRes.status, 200);
      assert.strictEqual(sonRes.body.data.patient._id, sonProfileAId);
      assert.strictEqual(sonRes.body.data.patient.name, 'Kabir Patel');
      assert.strictEqual(sonRes.body.data.patient.relationship, 'son');
      assert.strictEqual(sonRes.body.data.patient.age, 14);
      assert.strictEqual(sonRes.body.data.patient.bloodGroup, 'B+');
      assert.deepStrictEqual(sonRes.body.data.patient.chronicConditions, ['Dust Allergy']);

      // 6. Malformed ObjectId -> 400
      const malformedRes = await makeHttpRequest(port, {
        path: '/api/dashboard/summary?patientProfileId=not-a-valid-object-id',
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(malformedRes.status, 400);
      assert.strictEqual(malformedRes.body.message, 'Invalid patient profile ID');

      // 7. Archived profile -> 404
      const archivedRes = await makeHttpRequest(port, {
        path: `/api/dashboard/summary?patientProfileId=${archivedProfileAId}`,
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(archivedRes.status, 404);
      assert.strictEqual(archivedRes.body.message, 'Patient profile not found');

      // 8. Cross-owner profile -> 404
      const crossOwnerRes = await makeHttpRequest(port, {
        path: `/api/dashboard/summary?patientProfileId=${foreignProfileBId}`,
        headers: { Authorization: `Bearer ${tokenA}` }
      });
      assert.strictEqual(crossOwnerRes.status, 404);
      assert.strictEqual(crossOwnerRes.body.message, 'Patient profile not found');
    } finally {
      server.close();
      User.findById = originalUserFindById;
      PatientProfile.findOne = originalProfileFindOne;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });

  it('dashboardController rejects calls without resolved req.patientProfile rather than leaking req.user as patient', async () => {
    const { req, res } = mockReqRes({
      user: {
        _id: '673cf9010000000000000001',
        name: 'Owner User',
        email: 'owner@example.com',
        age: 50,
        bloodGroup: 'O+'
      }
    });

    await getDashboardSummary(req, res);
    assert.strictEqual(res.statusCode, 404);
    assert.strictEqual(res.jsonData.success, false);
    assert.strictEqual(res.jsonData.message, 'Patient profile not found');
  });
});
