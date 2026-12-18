const { describe, it } = require('node:test');
const assert = require('node:assert');
const http = require('node:http');

const express = require('express');
const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const RiskAssessment = require('../models/RiskAssessment');
const {
  generateToken,
  ACCOUNT_CASCADE_CLEANUP_HANDLERS
} = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const { resolvePatientContext } = require('../middleware/patientContextMiddleware');
const {
  createRiskAssessmentController,
  buildValidatedMetricsPayload,
  cleanupRiskAssessmentsForAccount
} = require('../controllers/riskAssessmentController');
const { getDashboardSummary } = require('../controllers/dashboardController');

const VALID_TEST_SECRET =
  'c9a8f2e1d7b6a5c4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2c1d0';

const makeJsonRequest = (port, { method = 'GET', path, headers = {}, body = null }) =>
  new Promise((resolve, reject) => {
    const rawBody = body ? JSON.stringify(body) : null;
    const reqHeaders = { ...headers };
    if (rawBody) {
      reqHeaders['Content-Type'] = 'application/json';
      reqHeaders['Content-Length'] = Buffer.byteLength(rawBody);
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
          } catch {
            parsed = raw;
          }
          resolve({ status: res.statusCode, body: parsed });
        });
      }
    );
    req.on('error', reject);
    if (rawBody) req.write(rawBody);
    req.end();
  });

const buildMockRecordModel = (recordsRef) => ({
  find(filter) {
    const matched = recordsRef.filter(
      (rec) =>
        String(rec.accountOwnerId) === String(filter.accountOwnerId) &&
        String(rec.patientProfileId) === String(filter.patientProfileId)
    );
    return {
      sort() {
        return this;
      },
      select() {
        return this;
      },
      async lean() {
        return matched;
      }
    };
  }
});

describe('Module 4 Backend Integration: Medical Timeline Auto-Fetch, Secondary Risks & ML', () => {
  it('registers RiskAssessment cascade cleanup hook with authController', () => {
    assert.ok(
      ACCOUNT_CASCADE_CLEANUP_HANDLERS.includes(cleanupRiskAssessmentsForAccount)
    );
  });

  it('derives authoritative age and gender from PatientProfile and rejects invalid clinical metrics', () => {
    const valid = buildValidatedMetricsPayload(
      {
        age: 20,
        gender: 'female',
        bmi: 28.4,
        systolicBp: 142,
        diastolicBp: 88,
        fastingBloodSugar: 126,
        cholesterol: 240,
        smoking: true,
        cigsPerDay: 10,
        familyHistory: true
      },
      { age: 55, gender: 'male' }
    );
    assert.strictEqual(valid.valid, true);
    assert.strictEqual(valid.canRunMl, true);
    assert.strictEqual(valid.payload.age, 55);
    assert.strictEqual(valid.payload.gender, 'male');

    const badBp = buildValidatedMetricsPayload(
      { bmi: 24, systolicBp: 85, diastolicBp: 90 },
      { age: 45, gender: 'female' }
    );
    assert.strictEqual(badBp.valid, false);
    assert.match(badBp.message, /systolicBp/i);

    const badCigs = buildValidatedMetricsPayload(
      { bmi: 24, systolicBp: 120, diastolicBp: 80, smoking: false, cigsPerDay: 5 },
      { age: 45, gender: 'female' }
    );
    assert.strictEqual(badCigs.valid, false);
    assert.match(badCigs.message, /cigsPerDay/i);
  });

  it('auto-fetches MedicalRecords, handles timeline-only vs combined ML assessments, and populates interval roadmap tests', async () => {
    const originalEnvSecret = process.env.JWT_SECRET;
    process.env.JWT_SECRET = VALID_TEST_SECRET;

    const ownerAId = '673cf9010000000000000f01';
    const selfProfileAId = '673cf9010000000000000f11';
    const emptyProfileId = '673cf9010000000000000f19';
    const foreignProfileBId = '673cf9010000000000000f21';

    const originalUserFindById = User.findById;
    const originalProfileFindOne = PatientProfile.findOne;
    const originalAssessmentFind = RiskAssessment.find;

    const storedAssessments = [];
    const mlCalls = [];

    const mockRecords = [
      {
        _id: '673d0a010000000000000001',
        accountOwnerId: ownerAId,
        patientProfileId: selfProfileAId,
        recordType: 'prescription',
        title: 'Endocrinology Follow-Up',
        recordDate: '2026-11-20T00:00:00.000Z',
        doctorOrLabName: 'Dr. Rao',
        disease: 'Type 2 Diabetes & Hypertension',
        medicines: [
          { name: 'Metformin', dosage: '500mg' },
          { name: 'Amlodipine', dosage: '5mg' }
        ]
      },
      {
        _id: '673d0a010000000000000002',
        accountOwnerId: ownerAId,
        patientProfileId: selfProfileAId,
        recordType: 'lab_report',
        title: 'Baseline Lipid & Blood Sugar Panel',
        recordDate: '2026-11-18T00:00:00.000Z',
        doctorOrLabName: 'City Diagnostics',
        disease: 'Dyslipidemia',
        description: 'LDL mildly elevated'
      }
    ];

    const mockMlPredictor = async (metrics) => {
      mlCalls.push(metrics);
      return {
        disease: '10-Year Coronary Heart Disease (TenYearCHD)',
        probability: 0.2871,
        riskScore: 28.71,
        riskCategory: 'Moderate',
        predictedOutcome: 1,
        predictedOutcomeLabel: 'Elevated 10-Year CHD Risk (Screening Positive)',
        screeningThreshold: 0.17,
        modelInfo: {
          selectedModel: 'Logistic Regression',
          targetColumn: 'TenYearCHD',
          trainedAtUtc: '2026-12-18T14:01:32Z'
        },
        imputedFields: ['heartRate'],
        excludedFields: ['familyHistory'],
        warnings: [],
        suggestedLabTests: [
          {
            testName: 'Fasting Lipid Panel',
            purpose: 'Measures cholesterol and triglycerides.',
            priority: 'Recommended',
            ruleId: 'ACC_AHA_LIPID_PANEL',
            reason: 'Moderate risk',
            referenceSource: 'ACC/AHA'
          }
        ],
        labRecommendationMeta: {
          matchedRuleIds: ['ACC_AHA_LIPID_PANEL'],
          forClinicianDiscussionOnly: true,
          professionalDiscussionNote: 'Discuss with clinician.'
        },
        roadmap: {
          threeMonth: 'Track home BP.',
          sixMonth: '6-month review.',
          oneYear: 'Annual follow-up.'
        },
        roadmapMeta: {
          configVersion: '1.0.0',
          clinicianReviewRequired: true,
          reviewNotice: 'Subject to clinician review.',
          contextualFocusNotes: []
        },
        clinicallyValidated: false,
        disclaimer: 'Not clinically validated.'
      };
    };

    const MockAssessmentModel = {
      async create(doc) {
        const saved = {
          _id: `673d0b01000000000000000${storedAssessments.length + 1}`,
          ...doc,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString()
        };
        storedAssessments.unshift(saved);
        return saved;
      },
      find(filter) {
        const matched = storedAssessments.filter(
          (item) =>
            String(item.accountOwnerId) === String(filter.accountOwnerId) &&
            String(item.patientProfileId) === String(filter.patientProfileId)
        );
        return {
          sort() {
            return this;
          },
          limit(n) {
            this._limit = n;
            return this;
          },
          select() {
            return this;
          },
          async lean() {
            return this._limit ? matched.slice(0, this._limit) : matched;
          }
        };
      },
      findOne(filter) {
        const found = storedAssessments.find(
          (item) =>
            String(item._id) === String(filter._id) &&
            String(item.accountOwnerId) === String(filter.accountOwnerId) &&
            String(item.patientProfileId) === String(filter.patientProfileId)
        );
        return {
          async lean() {
            return found || null;
          }
        };
      }
    };

    try {
      User.findById = () => ({
        select: async () => ({
          _id: ownerAId,
          name: 'Owner A',
          email: 'owner.a@example.com',
          isActive: true,
          tokenVersion: 0
        })
      });

      PatientProfile.findOne = async (filter) => {
        if (
          String(filter._id) === selfProfileAId &&
          String(filter.accountOwnerId) === ownerAId &&
          filter.isActive === true
        ) {
          return {
            _id: selfProfileAId,
            accountOwnerId: ownerAId,
            name: 'Owner A Self',
            relationship: 'self',
            age: 55,
            gender: 'male',
            chronicConditions: [],
            isActive: true
          };
        }
        if (
          String(filter._id) === emptyProfileId &&
          String(filter.accountOwnerId) === ownerAId &&
          filter.isActive === true
        ) {
          return {
            _id: emptyProfileId,
            accountOwnerId: ownerAId,
            name: 'Empty Child Profile',
            relationship: 'son',
            age: 22,
            gender: 'male',
            chronicConditions: [],
            isActive: true
          };
        }
        return null;
      };

      RiskAssessment.find = MockAssessmentModel.find;

      const {
        getTimelineContext,
        createRiskAssessment,
        getRiskAssessments,
        getRiskAssessmentById
      } = createRiskAssessmentController({
        mlPredictor: mockMlPredictor,
        AssessmentModel: MockAssessmentModel,
        RecordModel: buildMockRecordModel(mockRecords)
      });

      const testApp = express();
      testApp.use(express.json());
      testApp.get('/api/risk-assessments/context', protect, resolvePatientContext(), getTimelineContext);
      testApp.post('/api/risk-assessments', protect, resolvePatientContext(), createRiskAssessment);
      testApp.get('/api/risk-assessments', protect, resolvePatientContext(), getRiskAssessments);
      testApp.get('/api/risk-assessments/:id', protect, resolvePatientContext(), getRiskAssessmentById);
      testApp.get('/api/dashboard/summary', protect, resolvePatientContext(), getDashboardSummary);

      const server = await new Promise((resolve) => {
        const srv = testApp.listen(0, '127.0.0.1', () => resolve(srv));
      });

      try {
        const { port } = server.address();
        const token = generateToken(ownerAId, 0);
        const authHeader = { Authorization: `Bearer ${token}` };

        // 1. GET /context returns auto-fetched prescriptions, lab reports, extracted conditions/medicines
        const ctxRes = await makeJsonRequest(port, {
          method: 'GET',
          path: `/api/risk-assessments/context?patientProfileId=${selfProfileAId}`,
          headers: authHeader
        });
        assert.strictEqual(ctxRes.status, 200);
        assert.strictEqual(ctxRes.body.data.totalPrescriptions, 1);
        assert.strictEqual(ctxRes.body.data.totalLabReports, 1);
        assert.ok(ctxRes.body.data.extractedMedicines.includes('Metformin'));
        assert.ok(ctxRes.body.data.extractedMedicines.includes('Amlodipine'));
        assert.strictEqual(ctxRes.body.data.inferredClinicalFlags.diabetes, true);
        assert.strictEqual(ctxRes.body.data.inferredClinicalFlags.prevalentHyp, true);

        // 2. Empty timeline + no vitals -> 400 (no fabricated vitals or predictions)
        const emptyPost = await makeJsonRequest(port, {
          method: 'POST',
          path: '/api/risk-assessments',
          headers: authHeader,
          body: { patientProfileId: emptyProfileId, inputMetrics: {} }
        });
        assert.strictEqual(emptyPost.status, 400);
        assert.strictEqual(mlCalls.length, 0);

        // 3. Foreign profile -> 404
        const foreignPost = await makeJsonRequest(port, {
          method: 'POST',
          path: '/api/risk-assessments',
          headers: authHeader,
          body: { patientProfileId: foreignProfileBId, inputMetrics: {} }
        });
        assert.strictEqual(foreignPost.status, 404);

        // 4. Timeline-only assessment (no BMI/BP entered) -> runs clinical-guideline secondary risk analyzer without calling ML
        const timelineOnlyPost = await makeJsonRequest(port, {
          method: 'POST',
          path: '/api/risk-assessments',
          headers: authHeader,
          body: { patientProfileId: selfProfileAId, inputMetrics: {} }
        });
        assert.strictEqual(timelineOnlyPost.status, 201);
        assert.strictEqual(timelineOnlyPost.body.data.mlAssessmentRun, false);
        assert.strictEqual(timelineOnlyPost.body.data.riskScore, null);
        assert.strictEqual(mlCalls.length, 0);
        assert.strictEqual(timelineOnlyPost.body.data.analyzedRecordIds.length, 2);
        assert.ok(timelineOnlyPost.body.data.secondaryDiseaseRisks.length >= 4);
        assert.ok(
          timelineOnlyPost.body.data.secondaryDiseaseRisks.some((r) =>
            r.disease.includes('Diabetic Kidney Disease')
          )
        );
        assert.strictEqual(timelineOnlyPost.body.data.roadmapMilestones.length, 3);
        assert.ok(
          timelineOnlyPost.body.data.roadmapMilestones[0].recommendedTests.length >= 1
        );

        // 5. Combined assessment (timeline + manual clinical vitals) -> runs BOTH ML & secondary analyzer
        const combinedPost = await makeJsonRequest(port, {
          method: 'POST',
          path: '/api/risk-assessments',
          headers: authHeader,
          body: {
            patientProfileId: selfProfileAId,
            inputMetrics: {
              bmi: 28.4,
              systolicBp: 142,
              diastolicBp: 88,
              fastingBloodSugar: 126,
              cholesterol: 240,
              smoking: true,
              cigsPerDay: 10,
              familyHistory: true
            }
          }
        });
        assert.strictEqual(combinedPost.status, 201);
        assert.strictEqual(combinedPost.body.data.mlAssessmentRun, true);
        assert.strictEqual(combinedPost.body.data.riskScore, 28.71);
        assert.strictEqual(mlCalls.length, 1);
        assert.strictEqual(mlCalls[0].diabetes, true); // inferred from Metformin / Diabetes
        assert.strictEqual(mlCalls[0].prevalentHyp, true); // inferred from Amlodipine / Hypertension
        assert.strictEqual(combinedPost.body.data.analyzedRecordIds.length, 2);

        // 6. Retrieve history & dashboard summary
        const history = await makeJsonRequest(port, {
          method: 'GET',
          path: `/api/risk-assessments?patientProfileId=${selfProfileAId}`,
          headers: authHeader
        });
        assert.strictEqual(history.status, 200);
        assert.strictEqual(history.body.data.length, 2);

        const single = await makeJsonRequest(port, {
          method: 'GET',
          path: `/api/risk-assessments/${combinedPost.body.data._id}?patientProfileId=${selfProfileAId}`,
          headers: authHeader
        });
        assert.strictEqual(single.status, 200);

        const dash = await makeJsonRequest(port, {
          method: 'GET',
          path: `/api/dashboard/summary?patientProfileId=${selfProfileAId}`,
          headers: authHeader
        });
        assert.strictEqual(dash.status, 200);
        assert.strictEqual(dash.body.data.assessmentStatus.available, true);
        assert.strictEqual(dash.body.data.latestAssessment.riskScore, 28.71);
        assert.strictEqual(dash.body.data.riskTrend.length, 1);
        assert.strictEqual(dash.body.data.healthRoadmapSummary.length, 3);
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    } finally {
      User.findById = originalUserFindById;
      PatientProfile.findOne = originalProfileFindOne;
      RiskAssessment.find = originalAssessmentFind;
      process.env.JWT_SECRET = originalEnvSecret;
    }
  });
});
