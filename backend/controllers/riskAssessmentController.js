const mongoose = require('mongoose');
const MedicalRecord = require('../models/MedicalRecord');
const RiskAssessment = require('../models/RiskAssessment');
const {
  ACCOUNT_CASCADE_CLEANUP_HANDLERS,
  registerAccountCascadeCleanupHandler
} = require('./authController');
const { predictDiseaseRisk, MlServiceError } = require('../services/mlServiceClient');
const {
  extractTimelineContext,
  analyzeSecondaryDiseaseRisks
} = require('../services/secondaryRiskAnalyzer');

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
const ALLOWED_GENDERS = new Set(['male', 'female', 'other']);
const ASSESSMENT_DISCLAIMER =
  'Combined results include clinical-guideline preventive flags from your saved Medical Timeline and (when vitals are supplied) a non-clinically-validated Framingham 10-year CHD ML estimate. Outputs are informational only and subject to healthcare professional review.';

const nativeRiskAssessmentDeleteMany = RiskAssessment.deleteMany;

const cleanupRiskAssessmentsForAccount = async ({ userId, session }) => {
  if (
    mongoose.connection?.readyState !== 1 &&
    RiskAssessment.deleteMany === nativeRiskAssessmentDeleteMany
  ) {
    return;
  }
  await RiskAssessment.deleteMany({ accountOwnerId: userId }, { session });
};

registerAccountCascadeCleanupHandler(cleanupRiskAssessmentsForAccount);

const computeAgeFromDob = (dob) => {
  if (!dob) return null;
  const parsed = new Date(dob);
  if (Number.isNaN(parsed.getTime())) return null;
  const today = new Date();
  let age = today.getUTCFullYear() - parsed.getUTCFullYear();
  const monthDiff = today.getUTCMonth() - parsed.getUTCMonth();
  if (
    monthDiff < 0 ||
    (monthDiff === 0 && today.getUTCDate() < parsed.getUTCDate())
  ) {
    age -= 1;
  }
  return age;
};

const parseBoundedNumber = (
  value,
  fieldName,
  { required = false, min, max, integer = false }
) => {
  if (value === undefined || value === null || value === '') {
    if (required) {
      return { valid: false, message: `${fieldName} is required` };
    }
    return { valid: true, value: null };
  }

  if (typeof value === 'boolean') {
    return { valid: false, message: `${fieldName} must be a valid number` };
  }

  const num = Number(value);
  if (!Number.isFinite(num)) {
    return { valid: false, message: `${fieldName} must be a finite number` };
  }
  if (integer && !Number.isInteger(num)) {
    return { valid: false, message: `${fieldName} must be a whole number` };
  }
  if (num < min || num > max) {
    return {
      valid: false,
      message: `${fieldName} must be between ${min} and ${max}`
    };
  }
  return { valid: true, value: num };
};

const parseOptionalBoolean = (value, fieldName, { defaultValue = null } = {}) => {
  if (value === undefined || value === null || value === '') {
    return { valid: true, value: defaultValue };
  }
  if (typeof value === 'boolean') {
    return { valid: true, value };
  }
  if (value === 'true') return { valid: true, value: true };
  if (value === 'false') return { valid: true, value: false };
  return { valid: false, message: `${fieldName} must be a boolean` };
};

const hasPresentValue = (value) =>
  value !== undefined && value !== null && value !== '';

/**
 * Validate submitted clinical measurements.
 * Core ML vitals (bmi, systolicBp, diastolicBp) are required ONLY when
 * `requireCoreMlVitals` is true (or when any of the 3 is partially supplied).
 */
const buildValidatedMetricsPayload = (
  rawMetrics = {},
  patientProfile = {},
  { inferredFlags = {}, requireCoreMlVitals = true } = {}
) => {
  if (rawMetrics !== null && (typeof rawMetrics !== 'object' || Array.isArray(rawMetrics))) {
    return { valid: false, message: 'inputMetrics object is required' };
  }

  const metrics = rawMetrics || {};
  const anyCoreVitalProvided =
    hasPresentValue(metrics.bmi) ||
    hasPresentValue(metrics.systolicBp) ||
    hasPresentValue(metrics.diastolicBp);

  const shouldRequireCoreVitals = requireCoreMlVitals || anyCoreVitalProvided;

  const profileAge =
    typeof patientProfile?.age === 'number'
      ? patientProfile.age
      : computeAgeFromDob(patientProfile?.dateOfBirth);

  const resolvedAgeInput =
    profileAge !== null && profileAge !== undefined ? profileAge : metrics.age;

  const ageCheck = parseBoundedNumber(resolvedAgeInput, 'age', {
    required: shouldRequireCoreVitals,
    min: 18,
    max: 120,
    integer: true
  });
  if (!ageCheck.valid) return ageCheck;

  const profileGender =
    typeof patientProfile?.gender === 'string' &&
    ALLOWED_GENDERS.has(patientProfile.gender.toLowerCase())
      ? patientProfile.gender.toLowerCase()
      : null;

  let resolvedGender = profileGender;
  if (!resolvedGender) {
    const submittedGender =
      typeof metrics.gender === 'string'
        ? metrics.gender.trim().toLowerCase()
        : 'other';
    if (!ALLOWED_GENDERS.has(submittedGender)) {
      return { valid: false, message: 'gender must be male, female, or other' };
    }
    resolvedGender = submittedGender;
  }

  const bmiCheck = parseBoundedNumber(metrics.bmi, 'bmi', {
    required: shouldRequireCoreVitals,
    min: 10,
    max: 80
  });
  if (!bmiCheck.valid) return bmiCheck;

  const sbpCheck = parseBoundedNumber(metrics.systolicBp, 'systolicBp', {
    required: shouldRequireCoreVitals,
    min: 50,
    max: 300
  });
  if (!sbpCheck.valid) return sbpCheck;

  const dbpCheck = parseBoundedNumber(metrics.diastolicBp, 'diastolicBp', {
    required: shouldRequireCoreVitals,
    min: 30,
    max: 200
  });
  if (!dbpCheck.valid) return dbpCheck;

  if (
    sbpCheck.value !== null &&
    dbpCheck.value !== null &&
    sbpCheck.value <= dbpCheck.value
  ) {
    return {
      valid: false,
      message: 'systolicBp must be strictly greater than diastolicBp'
    };
  }

  const fbsCheck = parseBoundedNumber(
    metrics.fastingBloodSugar,
    'fastingBloodSugar',
    { required: false, min: 20, max: 600 }
  );
  if (!fbsCheck.valid) return fbsCheck;

  const cholCheck = parseBoundedNumber(metrics.cholesterol, 'cholesterol', {
    required: false,
    min: 50,
    max: 700
  });
  if (!cholCheck.valid) return cholCheck;

  const smokingCheck = parseOptionalBoolean(metrics.smoking, 'smoking', {
    defaultValue: false
  });
  if (!smokingCheck.valid) return smokingCheck;

  const cigsCheck = parseBoundedNumber(metrics.cigsPerDay, 'cigsPerDay', {
    required: false,
    min: 0,
    max: 100
  });
  if (!cigsCheck.valid) return cigsCheck;

  if (!smokingCheck.value && cigsCheck.value !== null && cigsCheck.value > 0) {
    return {
      valid: false,
      message: 'cigsPerDay must be 0 or omitted when smoking is false'
    };
  }

  const bpMedsCheck = parseOptionalBoolean(metrics.bpMeds, 'bpMeds', {
    defaultValue: inferredFlags.bpMeds ? true : null
  });
  if (!bpMedsCheck.valid) return bpMedsCheck;

  const strokeCheck = parseOptionalBoolean(
    metrics.prevalentStroke,
    'prevalentStroke',
    { defaultValue: Boolean(inferredFlags.prevalentStroke) }
  );
  if (!strokeCheck.valid) return strokeCheck;

  const hypCheck = parseOptionalBoolean(metrics.prevalentHyp, 'prevalentHyp', {
    defaultValue: inferredFlags.prevalentHyp ? true : null
  });
  if (!hypCheck.valid) return hypCheck;

  const diabetesCheck = parseOptionalBoolean(metrics.diabetes, 'diabetes', {
    defaultValue: inferredFlags.diabetes ? true : null
  });
  if (!diabetesCheck.valid) return diabetesCheck;

  const hrCheck = parseBoundedNumber(metrics.heartRate, 'heartRate', {
    required: false,
    min: 30,
    max: 220
  });
  if (!hrCheck.valid) return hrCheck;

  const eduCheck = parseBoundedNumber(metrics.education, 'education', {
    required: false,
    min: 1,
    max: 4,
    integer: true
  });
  if (!eduCheck.valid) return eduCheck;

  const fhCheck = parseOptionalBoolean(metrics.familyHistory, 'familyHistory');
  if (!fhCheck.valid) return fhCheck;

  const canRunMl =
    ageCheck.value !== null &&
    bmiCheck.value !== null &&
    sbpCheck.value !== null &&
    dbpCheck.value !== null;

  return {
    valid: true,
    canRunMl,
    payload: {
      age: ageCheck.value,
      gender: resolvedGender,
      bmi: bmiCheck.value,
      systolicBp: sbpCheck.value,
      diastolicBp: dbpCheck.value,
      fastingBloodSugar: fbsCheck.value,
      cholesterol: cholCheck.value,
      smoking: smokingCheck.value,
      cigsPerDay: cigsCheck.value,
      bpMeds: bpMedsCheck.value,
      prevalentStroke: strokeCheck.value,
      prevalentHyp: hypCheck.value,
      diabetes: diabetesCheck.value,
      heartRate: hrCheck.value,
      education: eduCheck.value,
      familyHistory: fhCheck.value
    }
  };
};

const fetchPatientTimelineRecords = async (
  RecordModel,
  accountOwnerId,
  patientProfileId
) =>
  RecordModel.find({
    accountOwnerId,
    patientProfileId
  })
    .sort({ recordDate: -1, createdAt: -1 })
    .select('recordType title recordDate doctorOrLabName disease description medicines')
    .lean();

const createRiskAssessmentController = ({
  mlPredictor = predictDiseaseRisk,
  AssessmentModel = RiskAssessment,
  RecordModel = MedicalRecord
} = {}) => {
  const getTimelineContext = async (req, res) => {
    try {
      const accountOwnerId = req.accountOwnerId || req.user?._id || req.user?.id;
      const patientProfile = req.patientProfile;

      if (!accountOwnerId || !patientProfile?._id) {
        return res.status(404).json({
          success: false,
          message: 'Patient profile not found'
        });
      }

      const records = await fetchPatientTimelineRecords(
        RecordModel,
        accountOwnerId,
        patientProfile._id
      );
      const timelineContext = extractTimelineContext(records, patientProfile);

      return res.status(200).json({
        success: true,
        data: timelineContext
      });
    } catch (error) {
      const errorName = error?.name || 'RiskAssessmentContextError';
      const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
      console.error(
        `[RiskAssessment Error] Timeline context failure: ${errorName}${errorCode}`
      );
      return res.status(500).json({
        success: false,
        message: 'Server error retrieving patient medical timeline context'
      });
    }
  };

  const createRiskAssessment = async (req, res) => {
    try {
      const accountOwnerId = req.accountOwnerId || req.user?._id || req.user?.id;
      const patientProfile = req.patientProfile;

      if (!accountOwnerId || !patientProfile?._id) {
        return res.status(404).json({
          success: false,
          message: 'Patient profile not found'
        });
      }

      // 1. Auto-fetch patient's Medical Timeline records on the server
      const records = await fetchPatientTimelineRecords(
        RecordModel,
        accountOwnerId,
        patientProfile._id
      );
      const timelineContext = extractTimelineContext(records, patientProfile);

      // 2. Validate optional/manual clinical metrics alongside timeline context
      const rawMetrics = req.body?.inputMetrics ?? {};
      const hasTimelineData =
        timelineContext.totalRecords > 0 ||
        timelineContext.extractedConditions.length > 0;

      const validation = buildValidatedMetricsPayload(rawMetrics, patientProfile, {
        inferredFlags: timelineContext.inferredClinicalFlags,
        requireCoreMlVitals: !hasTimelineData
      });
      if (!validation.valid) {
        return res.status(400).json({
          success: false,
          message: validation.message
        });
      }

      // 3. Run Framingham ML model only when required vitals (age, bmi, sysBP, diaBP) are present
      let mlResult = null;
      let mlAssessmentRun = false;
      let mlSkipReason = '';

      if (validation.canRunMl) {
        mlResult = await mlPredictor(validation.payload);
        mlAssessmentRun = true;
      } else {
        mlSkipReason =
          'Framingham 10-year CHD ML model was not run because BMI, Systolic BP, and Diastolic BP (plus adult age >= 18) were not supplied; clinical-guideline secondary risk analysis used your saved Medical Timeline.';
      }

      // 4. Run transparent clinical-guideline secondary disease risk analysis from prescriptions & conditions
      const secondaryAnalysis = analyzeSecondaryDiseaseRisks({
        timelineContext,
        inputMetrics: validation.payload,
        mlResult
      });

      const warnings = [...(mlResult?.warnings || [])];
      if (!mlAssessmentRun && mlSkipReason) {
        warnings.push(mlSkipReason);
      }

      const reviewNotice =
        mlResult?.roadmapMeta?.reviewNotice ||
        'These preventive monitoring intervals and test suggestions are subject to review by a qualified healthcare professional and do not automatically prescribe tests or treatments.';

      const discussionNote =
        mlResult?.labRecommendationMeta?.professionalDiscussionNote ||
        'Suggested preventive laboratory tests are informational discussion points grounded in clinical prevention guidelines (ADA, ACC/AHA, KDIGO, ATA, GINA) and must be reviewed with a qualified healthcare professional.';

      const created = await AssessmentModel.create({
        accountOwnerId,
        patientProfileId: patientProfile._id,
        assessmentDate: new Date(),
        analyzedRecordIds: timelineContext.analyzedRecordIds,
        timelineSummary: {
          totalRecords: timelineContext.totalRecords,
          totalPrescriptions: timelineContext.totalPrescriptions,
          totalLabReports: timelineContext.totalLabReports,
          extractedConditions: timelineContext.extractedConditions,
          extractedMedicines: timelineContext.extractedMedicines,
          prescriptionsAnalyzed: timelineContext.prescriptions
        },
        mlAssessmentRun,
        mlSkipReason,
        inputMetrics: validation.payload,
        predictedDisease: mlAssessmentRun
          ? mlResult.disease || '10-Year Coronary Heart Disease (TenYearCHD)'
          : 'Medical Timeline Secondary Disease Risk Review',
        probability: mlAssessmentRun ? mlResult.probability : null,
        riskScore: mlAssessmentRun ? mlResult.riskScore : null,
        riskCategory: secondaryAnalysis.overallRiskCategory,
        mlRiskCategory: mlAssessmentRun ? mlResult.riskCategory : null,
        predictedOutcome: mlAssessmentRun ? mlResult.predictedOutcome ?? 0 : null,
        predictedOutcomeLabel: mlAssessmentRun
          ? mlResult.predictedOutcomeLabel || ''
          : 'Clinical Guideline Timeline Screening',
        screeningThreshold: mlResult?.screeningThreshold ?? 0.17,
        modelInfo: {
          selectedModel: mlAssessmentRun
            ? mlResult.modelInfo?.selectedModel || ''
            : 'Clinical Guideline Analyzer',
          targetColumn: mlAssessmentRun ? mlResult.modelInfo?.targetColumn || '' : '',
          trainedAtUtc: mlAssessmentRun ? mlResult.modelInfo?.trainedAtUtc || '' : ''
        },
        imputedFields: Array.isArray(mlResult?.imputedFields)
          ? mlResult.imputedFields
          : [],
        excludedFields: Array.isArray(mlResult?.excludedFields)
          ? mlResult.excludedFields
          : [],
        warnings,
        secondaryDiseaseRisks: secondaryAnalysis.secondaryDiseaseRisks,
        suggestedLabTests: secondaryAnalysis.suggestedLabTests,
        labRecommendationMeta: {
          matchedRuleIds:
            mlResult?.labRecommendationMeta?.matchedRuleIds || [],
          forClinicianDiscussionOnly: true,
          professionalDiscussionNote: discussionNote
        },
        roadmap: secondaryAnalysis.roadmap,
        roadmapMilestones: secondaryAnalysis.roadmapMilestones,
        roadmapMeta: {
          configVersion: mlResult?.roadmapMeta?.configVersion || '1.0.0',
          clinicianReviewRequired: true,
          reviewNotice,
          contextualFocusNotes: mlResult?.roadmapMeta?.contextualFocusNotes || []
        },
        clinicallyValidated: false,
        disclaimer: mlResult?.disclaimer || ASSESSMENT_DISCLAIMER
      });

      return res.status(201).json({
        success: true,
        message: 'Risk assessment saved successfully',
        data: created
      });
    } catch (error) {
      if (error instanceof MlServiceError) {
        return res.status(error.statusCode).json({
          success: false,
          message: error.message
        });
      }

      const errorName = error?.name || 'RiskAssessmentError';
      const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
      console.error(
        `[RiskAssessment Error] Creation failure: ${errorName}${errorCode}`
      );
      return res.status(500).json({
        success: false,
        message: 'Server error creating risk assessment'
      });
    }
  };

  const getRiskAssessments = async (req, res) => {
    try {
      const accountOwnerId = req.accountOwnerId || req.user?._id || req.user?.id;
      const patientProfile = req.patientProfile;

      if (!accountOwnerId || !patientProfile?._id) {
        return res.status(404).json({
          success: false,
          message: 'Patient profile not found'
        });
      }

      const parsedLimit = Number.parseInt(req.query?.limit, 10);
      const limit =
        Number.isFinite(parsedLimit) && parsedLimit >= 1 && parsedLimit <= 50
          ? parsedLimit
          : 20;

      const assessments = await AssessmentModel.find({
        accountOwnerId,
        patientProfileId: patientProfile._id
      })
        .sort({ assessmentDate: -1, createdAt: -1 })
        .limit(limit)
        .lean();

      return res.status(200).json({
        success: true,
        data: assessments
      });
    } catch (error) {
      const errorName = error?.name || 'RiskAssessmentError';
      const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
      console.error(
        `[RiskAssessment Error] History retrieval failure: ${errorName}${errorCode}`
      );
      return res.status(500).json({
        success: false,
        message: 'Server error retrieving risk assessments'
      });
    }
  };

  const getRiskAssessmentById = async (req, res) => {
    try {
      const accountOwnerId = req.accountOwnerId || req.user?._id || req.user?.id;
      const patientProfile = req.patientProfile;
      const { id } = req.params;

      if (!id || !OBJECT_ID_HEX_REGEX.test(String(id).trim())) {
        return res.status(400).json({
          success: false,
          message: 'Invalid assessment ID'
        });
      }

      const assessment = await AssessmentModel.findOne({
        _id: String(id).trim(),
        accountOwnerId,
        patientProfileId: patientProfile._id
      }).lean();

      if (!assessment) {
        return res.status(404).json({
          success: false,
          message: 'Risk assessment not found'
        });
      }

      return res.status(200).json({
        success: true,
        data: assessment
      });
    } catch (error) {
      const errorName = error?.name || 'RiskAssessmentError';
      const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
      console.error(
        `[RiskAssessment Error] Single retrieval failure: ${errorName}${errorCode}`
      );
      return res.status(500).json({
        success: false,
        message: 'Server error retrieving risk assessment'
      });
    }
  };

  return {
    getTimelineContext,
    createRiskAssessment,
    getRiskAssessments,
    getRiskAssessmentById
  };
};

const defaultHandlers = createRiskAssessmentController();

module.exports = {
  ...defaultHandlers,
  createRiskAssessmentController,
  buildValidatedMetricsPayload,
  cleanupRiskAssessmentsForAccount
};
