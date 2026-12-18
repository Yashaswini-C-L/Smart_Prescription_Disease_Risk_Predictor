const mongoose = require('mongoose');

const labTestSuggestionSchema = new mongoose.Schema(
  {
    testName: {
      type: String,
      required: true,
      trim: true,
      maxlength: 160
    },
    purpose: {
      type: String,
      required: true,
      trim: true,
      maxlength: 500
    },
    priority: {
      type: String,
      trim: true,
      default: 'Recommended',
      maxlength: 80
    },
    ruleId: {
      type: String,
      trim: true,
      default: '',
      maxlength: 80
    },
    reason: {
      type: String,
      trim: true,
      default: '',
      maxlength: 400
    },
    referenceSource: {
      type: String,
      trim: true,
      default: '',
      maxlength: 250
    }
  },
  { _id: false }
);

const roadmapRecommendedTestSchema = new mongoose.Schema(
  {
    testName: { type: String, required: true, trim: true, maxlength: 160 },
    secondaryDisease: { type: String, trim: true, default: '', maxlength: 200 },
    purpose: { type: String, trim: true, default: '', maxlength: 500 },
    guidelineNote: { type: String, trim: true, default: '', maxlength: 250 }
  },
  { _id: false }
);

const roadmapMilestoneSchema = new mongoose.Schema(
  {
    interval: {
      type: String,
      required: true,
      trim: true,
      maxlength: 30
    },
    intervalKey: {
      type: String,
      enum: ['threeMonth', 'sixMonth', 'oneYear'],
      required: true
    },
    title: {
      type: String,
      trim: true,
      default: '',
      maxlength: 160
    },
    task: {
      type: String,
      required: true,
      trim: true,
      maxlength: 1500
    },
    status: {
      type: String,
      trim: true,
      default: 'Subject to Clinician Review',
      maxlength: 80
    },
    recommendedTests: {
      type: [roadmapRecommendedTestSchema],
      default: []
    }
  },
  { _id: false }
);

const secondaryDiseaseRiskSchema = new mongoose.Schema(
  {
    disease: { type: String, required: true, trim: true, maxlength: 200 },
    riskLevel: {
      type: String,
      enum: ['Low', 'Moderate', 'High'],
      required: true
    },
    sourceType: {
      type: String,
      trim: true,
      default: 'Clinical Guideline',
      maxlength: 100
    },
    matchedConditions: { type: [String], default: [] },
    matchedMedicines: { type: [String], default: [] },
    explanation: { type: String, trim: true, default: '', maxlength: 600 },
    guidelineReference: { type: String, trim: true, default: '', maxlength: 250 }
  },
  { _id: false }
);

const prescriptionSnapshotSchema = new mongoose.Schema(
  {
    recordId: { type: mongoose.Schema.Types.ObjectId, ref: 'MedicalRecord' },
    title: { type: String, trim: true, default: '', maxlength: 160 },
    recordDate: { type: Date, default: null },
    doctorOrLabName: { type: String, trim: true, default: '', maxlength: 120 },
    disease: { type: String, trim: true, default: '', maxlength: 200 },
    medicines: { type: [String], default: [] }
  },
  { _id: false }
);

const riskAssessmentSchema = new mongoose.Schema(
  {
    accountOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Account owner ID is required'],
      immutable: true,
      index: true
    },
    patientProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PatientProfile',
      required: [true, 'Patient profile ID is required'],
      immutable: true,
      index: true
    },
    assessmentDate: {
      type: Date,
      default: Date.now,
      required: true
    },
    analyzedRecordIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'MedicalRecord' }],
      default: []
    },
    timelineSummary: {
      totalRecords: { type: Number, default: 0 },
      totalPrescriptions: { type: Number, default: 0 },
      totalLabReports: { type: Number, default: 0 },
      extractedConditions: { type: [String], default: [] },
      extractedMedicines: { type: [String], default: [] },
      prescriptionsAnalyzed: { type: [prescriptionSnapshotSchema], default: [] }
    },
    mlAssessmentRun: {
      type: Boolean,
      default: false
    },
    mlSkipReason: {
      type: String,
      trim: true,
      default: ''
    },
    inputMetrics: {
      age: { type: Number, default: null, min: 18, max: 120 },
      gender: {
        type: String,
        enum: ['male', 'female', 'other'],
        default: 'other'
      },
      bmi: { type: Number, default: null, min: 10, max: 80 },
      systolicBp: { type: Number, default: null, min: 50, max: 300 },
      diastolicBp: { type: Number, default: null, min: 30, max: 200 },
      fastingBloodSugar: { type: Number, default: null, min: 20, max: 600 },
      cholesterol: { type: Number, default: null, min: 50, max: 700 },
      smoking: { type: Boolean, default: false },
      cigsPerDay: { type: Number, default: null, min: 0, max: 100 },
      bpMeds: { type: Boolean, default: null },
      prevalentStroke: { type: Boolean, default: false },
      prevalentHyp: { type: Boolean, default: null },
      diabetes: { type: Boolean, default: null },
      heartRate: { type: Number, default: null, min: 30, max: 220 },
      education: { type: Number, default: null, min: 1, max: 4 },
      familyHistory: { type: Boolean, default: null }
    },
    predictedDisease: {
      type: String,
      required: true,
      trim: true,
      maxlength: 200
    },
    probability: {
      type: Number,
      default: null,
      min: 0,
      max: 1
    },
    riskScore: {
      type: Number,
      default: null,
      min: 0,
      max: 100
    },
    riskCategory: {
      type: String,
      enum: ['Low', 'Moderate', 'High'],
      required: true
    },
    mlRiskCategory: {
      type: String,
      enum: ['Low', 'Moderate', 'High', null],
      default: null
    },
    predictedOutcome: {
      type: Number,
      enum: [0, 1, null],
      default: null
    },
    predictedOutcomeLabel: {
      type: String,
      trim: true,
      default: ''
    },
    screeningThreshold: {
      type: Number,
      default: 0.17
    },
    modelInfo: {
      selectedModel: { type: String, trim: true, default: '' },
      targetColumn: { type: String, trim: true, default: '' },
      trainedAtUtc: { type: String, trim: true, default: '' }
    },
    imputedFields: {
      type: [String],
      default: []
    },
    excludedFields: {
      type: [String],
      default: []
    },
    warnings: {
      type: [String],
      default: []
    },
    secondaryDiseaseRisks: {
      type: [secondaryDiseaseRiskSchema],
      default: []
    },
    suggestedLabTests: {
      type: [labTestSuggestionSchema],
      default: []
    },
    labRecommendationMeta: {
      matchedRuleIds: { type: [String], default: [] },
      forClinicianDiscussionOnly: { type: Boolean, default: true },
      professionalDiscussionNote: { type: String, trim: true, default: '' }
    },
    roadmap: {
      threeMonth: { type: String, trim: true, default: '' },
      sixMonth: { type: String, trim: true, default: '' },
      oneYear: { type: String, trim: true, default: '' }
    },
    roadmapMilestones: {
      type: [roadmapMilestoneSchema],
      default: []
    },
    roadmapMeta: {
      configVersion: { type: String, trim: true, default: '' },
      clinicianReviewRequired: { type: Boolean, default: true },
      reviewNotice: { type: String, trim: true, default: '' },
      contextualFocusNotes: { type: [String], default: [] }
    },
    clinicallyValidated: {
      type: Boolean,
      default: false
    },
    disclaimer: {
      type: String,
      trim: true,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

riskAssessmentSchema.index({
  accountOwnerId: 1,
  patientProfileId: 1,
  assessmentDate: -1,
  createdAt: -1
});

module.exports = mongoose.model('RiskAssessment', riskAssessmentSchema);
