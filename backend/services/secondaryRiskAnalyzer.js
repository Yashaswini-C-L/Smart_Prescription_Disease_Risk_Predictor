/**
 * Transparent clinical-guideline secondary disease risk analyzer grounded in standard
 * clinical prevention guidelines (ADA, ACC/AHA, KDIGO, ATA, GINA/GOLD).
 *
 * Extracts primary conditions and medicines from a patient's Medical Timeline
 * records, infers non-fabricated clinical flags, flags potential secondary
 * disease risks with explanations, and maps preventive laboratory tests into
 * 3-month, 6-month, and 1-year monitoring intervals.
 *
 * Outputs are informational discussion aids only—never medical diagnoses or
 * prescriptions.
 */

const CONDITION_RULES = [
  {
    id: 'DIABETES_METABOLIC',
    label: 'Diabetes / Hyperglycemia',
    conditionKeywords: [
      'diabetes',
      't2dm',
      't1dm',
      'type 2',
      'type 1',
      'prediabetes',
      'hyperglycemia',
      'diabetic',
      'hba1c'
    ],
    medicineKeywords: [
      'metformin',
      'insulin',
      'glipizide',
      'glimepiride',
      'glyburide',
      'sitagliptin',
      'linagliptin',
      'empagliflozin',
      'dapagliflozin',
      'canagliflozin',
      'liraglutide',
      'semaglutide',
      'pioglitazone'
    ],
    inferredFlag: 'diabetes',
    secondaryRisks: [
      {
        disease: 'Atherosclerotic Cardiovascular Disease (ASCVD / CHD)',
        riskLevel: 'High',
        explanation:
          'Sustained elevated blood glucose accelerates vascular inflammation and atherosclerosis, raising long-term coronary and cerebrovascular risk.',
        guidelineReference: 'ADA Standards of Care / ACC-AHA Primary Prevention',
        tests: [
          {
            intervalKey: 'threeMonth',
            testName: 'Hemoglobin A1c (HbA1c)',
            purpose: 'Measures 2–3 month average glycemic control to assess metabolic risk reduction.',
            guidelineNote: 'ADA Standards of Care (3-month monitoring when glycemic control is under review)'
          },
          {
            intervalKey: 'sixMonth',
            testName: 'Fasting Lipid Panel',
            purpose: 'Evaluates LDL-C, HDL-C, and triglycerides alongside diabetes-related cardiovascular risk.',
            guidelineNote: 'ACC/AHA & ADA Cardiovascular Risk Reduction Guideline'
          }
        ]
      },
      {
        disease: 'Diabetic Kidney Disease (Nephropathy)',
        riskLevel: 'Moderate',
        explanation:
          'Chronic hyperglycemia and glomerular pressure can gradually reduce kidney filtration before symptoms appear.',
        guidelineReference: 'ADA Standards of Care / KDIGO Diabetes & CKD Guideline',
        tests: [
          {
            intervalKey: 'sixMonth',
            testName: 'Comprehensive Metabolic Panel (CMP / eGFR & Creatinine)',
            purpose: 'Monitors serum creatinine, estimated GFR, and electrolytes for early kidney function changes.',
            guidelineNote: 'KDIGO / ADA Renal Monitoring Guidance'
          },
          {
            intervalKey: 'oneYear',
            testName: 'Urine Albumin-to-Creatinine Ratio (uACR)',
            purpose: 'Screens for early microvascular protein leakage in the kidneys.',
            guidelineNote: 'ADA Annual Kidney Screening Recommendation'
          }
        ]
      },
      {
        disease: 'Diabetic Retinopathy & Peripheral Neuropathy',
        riskLevel: 'Moderate',
        explanation:
          'Microvascular changes from prolonged diabetes can affect retinal vessels and peripheral nerves.',
        guidelineReference: 'ADA Standards of Care (Microvascular Screening)',
        tests: [
          {
            intervalKey: 'oneYear',
            testName: 'Dilated Retinal Exam & Foot Neuropathy Screening (Clinician Referral)',
            purpose: 'Checks retina and peripheral nerve sensation to catch microvascular complications early.',
            guidelineNote: 'ADA Annual Retinopathy & Foot Screening Guideline'
          }
        ]
      }
    ]
  },
  {
    id: 'HYPERTENSION_VASCULAR',
    label: 'Hypertension / Elevated Blood Pressure',
    conditionKeywords: [
      'hypertension',
      'high blood pressure',
      'htn',
      'elevated bp',
      'blood pressure'
    ],
    medicineKeywords: [
      'amlodipine',
      'nifedipine',
      'lisinopril',
      'enalapril',
      'ramipril',
      'losartan',
      'valsartan',
      'telmisartan',
      'olmesartan',
      'atenolol',
      'metoprolol',
      'bisoprolol',
      'carvedilol',
      'propranolol',
      'hydrochlorothiazide',
      'chlorthalidone',
      'furosemide',
      'spironolactone'
    ],
    inferredFlag: 'prevalentHyp',
    inferredBpMeds: true,
    secondaryRisks: [
      {
        disease: 'Coronary Heart Disease & Cerebrovascular Stroke Risk',
        riskLevel: 'High',
        explanation:
          'Persistent arterial pressure increases left ventricular strain and arterial wall injury, raising heart disease and stroke risk.',
        guidelineReference: 'ACC/AHA High Blood Pressure Guideline',
        tests: [
          {
            intervalKey: 'threeMonth',
            testName: 'Structured Blood Pressure Log & Clinic Vitals Check',
            purpose: 'Tracks systolic/diastolic trends across home and clinic readings for clinician review.',
            guidelineNote: 'ACC/AHA Hypertension Follow-Up Guidance'
          },
          {
            intervalKey: 'oneYear',
            testName: 'Resting 12-Lead Electrocardiogram (ECG)',
            purpose: 'Screens for left ventricular strain or rhythm changes linked to chronic hypertension.',
            guidelineNote: 'ACC/AHA Hypertension Baseline Evaluation'
          }
        ]
      },
      {
        disease: 'Hypertensive Nephropathy (Chronic Kidney Disease)',
        riskLevel: 'Moderate',
        explanation:
          'Elevated blood pressure damages renal arterioles over time, while antihypertensive therapy also warrants electrolyte/renal monitoring.',
        guidelineReference: 'KDIGO Blood Pressure in CKD / ACC-AHA',
        tests: [
          {
            intervalKey: 'sixMonth',
            testName: 'Serum Creatinine, eGFR & Electrolytes (BMP/CMP)',
            purpose: 'Evaluates kidney filtration and potassium/sodium balance, especially on BP medications.',
            guidelineNote: 'ACC/AHA Antihypertensive Monitoring Guidance'
          },
          {
            intervalKey: 'oneYear',
            testName: 'Urine Albumin-to-Creatinine Ratio (uACR)',
            purpose: 'Checks for early hypertension-related kidney albumin leakage.',
            guidelineNote: 'KDIGO Annual Albuminuria Check'
          }
        ]
      }
    ]
  },
  {
    id: 'DYSLIPIDEMIA_LIPID',
    label: 'Dyslipidemia / High Cholesterol',
    conditionKeywords: [
      'dyslipidemia',
      'hyperlipidemia',
      'hypercholesterolemia',
      'high cholesterol',
      'triglyceride'
    ],
    medicineKeywords: [
      'atorvastatin',
      'rosuvastatin',
      'simvastatin',
      'pravastatin',
      'lovastatin',
      'ezetimibe',
      'fenofibrate',
      'gemfibrozil'
    ],
    secondaryRisks: [
      {
        disease: 'Progressive Atherosclerosis / Coronary Artery Disease',
        riskLevel: 'Moderate',
        explanation:
          'Elevated LDL cholesterol and triglycerides contribute to arterial plaque accumulation over time.',
        guidelineReference: 'ACC/AHA Guideline on Management of Blood Cholesterol',
        tests: [
          {
            intervalKey: 'threeMonth',
            testName: 'Fasting Lipid Panel',
            purpose: 'Re-evaluates total cholesterol, LDL-C, HDL-C, and triglycerides following lifestyle or medication changes.',
            guidelineNote: 'ACC/AHA Cholesterol Guideline (4–12 week follow-up)'
          },
          {
            intervalKey: 'sixMonth',
            testName: 'Liver Panel (AST/ALT) & Fasting Glucose / HbA1c',
            purpose: 'Provides baseline metabolic and hepatic context for patients discussing lipid-lowering therapy.',
            guidelineNote: 'ACC/AHA Safety & Metabolic Overlap Monitoring'
          },
          {
            intervalKey: 'oneYear',
            testName: 'Annual Fasting Lipid Panel & ASCVD Re-assessment',
            purpose: 'Tracks longitudinal lipid stability and overall cardiovascular risk trajectory.',
            guidelineNote: 'ACC/AHA Annual Preventive Lipid Review'
          }
        ]
      }
    ]
  },
  {
    id: 'THYROID_ENDOCRINE',
    label: 'Thyroid Disorder',
    conditionKeywords: [
      'thyroid',
      'hypothyroid',
      'hyperthyroid',
      'hashimoto',
      'graves'
    ],
    medicineKeywords: [
      'levothyroxine',
      'eltroxin',
      'thyronorm',
      'methimazole',
      'carbimazole',
      'propylthiouracil'
    ],
    secondaryRisks: [
      {
        disease: 'Secondary Dyslipidemia & Cardiac Rhythm Disturbance',
        riskLevel: 'Moderate',
        explanation:
          'Suboptimal thyroid hormone balance affects lipid clearance (raising cholesterol) and cardiac conduction.',
        guidelineReference: 'American Thyroid Association (ATA) Clinical Guidelines',
        tests: [
          {
            intervalKey: 'threeMonth',
            testName: 'Serum TSH & Free T4',
            purpose: 'Assesses thyroid hormone stability to guide clinician review.',
            guidelineNote: 'ATA Monitoring Guidance'
          },
          {
            intervalKey: 'sixMonth',
            testName: 'Fasting Lipid Panel',
            purpose: 'Checks whether thyroid fluctuations are impacting cholesterol levels.',
            guidelineNote: 'ATA / ACC-AHA Metabolic Screening'
          },
          {
            intervalKey: 'oneYear',
            testName: 'Annual TSH & Resting Pulse/ECG Check',
            purpose: 'Confirms long-term endocrine stability and cardiac rhythm health.',
            guidelineNote: 'ATA Annual Follow-Up'
          }
        ]
      }
    ]
  },
  {
    id: 'RESPIRATORY_AIRWAY',
    label: 'Asthma / Chronic Respiratory Condition',
    conditionKeywords: [
      'asthma',
      'copd',
      'bronchitis',
      'chronic obstructive',
      'airway'
    ],
    medicineKeywords: [
      'albuterol',
      'salbutamol',
      'budesonide',
      'fluticasone',
      'beclomethasone',
      'montelukast',
      'tiotropium',
      'formoterol',
      'salmeterol',
      'prednisone',
      'prednisolone'
    ],
    secondaryRisks: [
      {
        disease: 'Airway Remodeling & Corticosteroid Metabolic Effects',
        riskLevel: 'Moderate',
        explanation:
          'Persistent airway inflammation can reduce lung reserve, and recurrent corticosteroid use can raise blood sugar and bone-loss risk.',
        guidelineReference: 'GINA / GOLD Respiratory Prevention Guidelines',
        tests: [
          {
            intervalKey: 'threeMonth',
            testName: 'Peak Expiratory Flow & Symptom Control Review',
            purpose: 'Tracks airway control and trigger frequency between visits.',
            guidelineNote: 'GINA 3-Month Asthma Control Check'
          },
          {
            intervalKey: 'sixMonth',
            testName: 'Spirometry (Pulmonary Function Test)',
            purpose: 'Measures FEV1 and airflow obstruction objectively for clinician review.',
            guidelineNote: 'GINA / GOLD Lung Function Monitoring'
          },
          {
            intervalKey: 'oneYear',
            testName: 'Fasting Glucose / HbA1c & Vitamin D / Bone Health Review',
            purpose: 'Screens for metabolic or bone effects if corticosteroids are used regularly.',
            guidelineNote: 'GOLD / Endocrine Corticosteroid Safety Guidance'
          }
        ]
      }
    ]
  },
  {
    id: 'ESTABLISHED_CVD_ANTITHROMBOTIC',
    label: 'Cardiovascular / Stroke / Antithrombotic Therapy',
    conditionKeywords: [
      'coronary',
      'cad',
      'angina',
      'myocardial',
      'heart failure',
      'stroke',
      'tia',
      'atrial fibrillation',
      'arrhythmia'
    ],
    medicineKeywords: [
      'clopidogrel',
      'ticagrelor',
      'prasugrel',
      'warfarin',
      'apixaban',
      'rivaroxaban',
      'dabigatran',
      'isosorbide',
      'nitroglycerin',
      'digoxin'
    ],
    inferredFlag: 'prevalentStroke',
    secondaryRisks: [
      {
        disease: 'Recurrent Cardiovascular Event or Bleeding/Renal Complication',
        riskLevel: 'High',
        explanation:
          'Documented vascular history or antithrombotic therapy requires ongoing kidney, blood count, and lipid/BP surveillance.',
        guidelineReference: 'ACC/AHA Secondary Cardiovascular Prevention Guideline',
        tests: [
          {
            intervalKey: 'threeMonth',
            testName: 'Complete Blood Count (CBC) & Coagulation Check (INR if on Warfarin)',
            purpose: 'Monitors hemoglobin/platelets and anticoagulation safety for clinician review.',
            guidelineNote: 'ACC/AHA Antithrombotic Safety Monitoring'
          },
          {
            intervalKey: 'sixMonth',
            testName: 'Comprehensive Metabolic Panel (eGFR) & Fasting Lipid Panel',
            purpose: 'Verifies kidney clearance for medications and tracks atherogenic lipid targets.',
            guidelineNote: 'ACC/AHA Secondary Prevention Monitoring'
          },
          {
            intervalKey: 'oneYear',
            testName: 'Annual Resting 12-Lead ECG & Cardiology Follow-Up',
            purpose: 'Re-evaluates cardiac rhythm, ischemic status, and preventive therapy.',
            guidelineNote: 'ACC/AHA Annual Cardiology Review'
          }
        ]
      }
    ]
  },
  {
    id: 'NSAID_GASTRIC_RENAL',
    label: 'Recurring NSAID / Acid-Suppression Use',
    conditionKeywords: ['gastritis', 'ulcer', 'gerd', 'arthritis', 'chronic pain'],
    medicineKeywords: [
      'ibuprofen',
      'naproxen',
      'diclofenac',
      'aceclofenac',
      'ketorolac',
      'celecoxib',
      'etoricoxib',
      'omeprazole',
      'pantoprazole',
      'rabeprazole',
      'esomeprazole'
    ],
    secondaryRisks: [
      {
        disease: 'NSAID-Associated Renal Strain or Gastric Mucosal Injury',
        riskLevel: 'Moderate',
        explanation:
          'Repeated NSAID exposure can lower kidney perfusion and irritate the stomach lining; long-term PPI use can also warrant periodic electrolyte/nutrient checks.',
        guidelineReference: 'ACG / KDIGO Medication Safety Guidance',
        tests: [
          {
            intervalKey: 'threeMonth',
            testName: 'Clinician Medication Reconciliation & Symptom Check',
            purpose: 'Reviews ongoing painkiller/acid-suppressant duration and non-pharmacologic alternatives.',
            guidelineNote: 'ACG / Primary Care Medication Review'
          },
          {
            intervalKey: 'sixMonth',
            testName: 'Serum Creatinine / eGFR & Complete Blood Count (CBC)',
            purpose: 'Screens for subtle kidney filtration strain or occult anemia.',
            guidelineNote: 'KDIGO / ACG Long-Term NSAID Monitoring'
          },
          {
            intervalKey: 'oneYear',
            testName: 'Annual Renal Panel & Serum Magnesium / Vitamin B12 (if long-term PPI)',
            purpose: 'Checks micronutrient and kidney status during prolonged therapy.',
            guidelineNote: 'ACG Long-Term PPI Safety Consideration'
          }
        ]
      }
    ]
  }
];

const INTERVAL_METADATA = {
  threeMonth: {
    interval: '3-Month',
    title: '3-Month Short-Term Monitoring & Lab Review'
  },
  sixMonth: {
    interval: '6-Month',
    title: '6-Month Metabolic, Organ & Lipid Check'
  },
  oneYear: {
    interval: '1-Year',
    title: '1-Year Comprehensive Preventive Re-Evaluation'
  }
};

const BASELINE_INTERVAL_TESTS = {
  threeMonth: [
    {
      testName: 'Home Blood Pressure & Weight Self-Check',
      secondaryDisease: 'General Cardiovascular Prevention',
      purpose: 'Establishes baseline blood pressure and BMI trends to share with your physician.',
      guidelineNote: 'ACC/AHA Life-Course Preventive Health'
    }
  ],
  sixMonth: [
    {
      testName: 'Fasting Blood Glucose & Basic Metabolic Check (if clinically indicated)',
      secondaryDisease: 'General Metabolic Prevention',
      purpose: 'Provides periodic baseline metabolic tracking for preventive review.',
      guidelineNote: 'USPSTF / Primary Prevention Discussion'
    }
  ],
  oneYear: [
    {
      testName: 'Annual Fasting Lipid Panel & Comprehensive Preventive Wellness Exam',
      secondaryDisease: 'General Cardiovascular & Metabolic Prevention',
      purpose: 'Reviews cholesterol, blood pressure, and preventive screening intervals once yearly.',
      guidelineNote: 'ACC/AHA & USPSTF Annual Wellness Guidance'
    }
  ]
};

const RISK_LEVEL_RANK = { Low: 1, Moderate: 2, High: 3 };

const normalizeText = (value) =>
  typeof value === 'string' ? value.trim().toLowerCase() : '';

const matchesAnyKeyword = (text, keywords) => {
  if (!text) return false;
  return keywords.some((kw) => text.includes(kw));
};

/**
 * Extract structured clinical context from a patient's MedicalRecords and PatientProfile.
 */
const extractTimelineContext = (records = [], patientProfile = {}) => {
  const safeRecords = Array.isArray(records) ? records : [];
  const prescriptions = [];
  const labReports = [];
  const conditionSet = new Map();
  const medicineSet = new Map();

  const addCondition = (raw) => {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!conditionSet.has(key)) conditionSet.set(key, trimmed);
  };

  const addMedicine = (raw) => {
    const trimmed = typeof raw === 'string' ? raw.trim() : '';
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (!medicineSet.has(key)) medicineSet.set(key, trimmed);
  };

  if (Array.isArray(patientProfile?.chronicConditions)) {
    patientProfile.chronicConditions.forEach(addCondition);
  }

  for (const rec of safeRecords) {
    if (rec?.disease) addCondition(rec.disease);

    const medNames = Array.isArray(rec?.medicines)
      ? rec.medicines
          .map((m) => (typeof m === 'string' ? m.trim() : m?.name?.trim()))
          .filter(Boolean)
      : [];

    medNames.forEach(addMedicine);

    if (rec?.recordType === 'prescription') {
      prescriptions.push({
        recordId: rec._id,
        title: rec.title || 'Prescription',
        recordDate: rec.recordDate || null,
        doctorOrLabName: rec.doctorOrLabName || '',
        disease: rec.disease || '',
        medicines: medNames
      });
    } else if (rec?.recordType === 'lab_report') {
      labReports.push({
        recordId: rec._id,
        title: rec.title || 'Laboratory Report',
        recordDate: rec.recordDate || null,
        doctorOrLabName: rec.doctorOrLabName || '',
        disease: rec.disease || '',
        description: rec.description || ''
      });
    }
  }

  const extractedConditions = Array.from(conditionSet.values());
  const extractedMedicines = Array.from(medicineSet.values());

  // Infer non-fabricated boolean flags from documented history
  const inferredClinicalFlags = {
    diabetes: false,
    prevalentHyp: false,
    bpMeds: false,
    prevalentStroke: false
  };

  for (const rule of CONDITION_RULES) {
    const condMatched = extractedConditions.some((c) =>
      matchesAnyKeyword(normalizeText(c), rule.conditionKeywords)
    );
    const medMatched = extractedMedicines.some((m) =>
      matchesAnyKeyword(normalizeText(m), rule.medicineKeywords)
    );
    if (condMatched || medMatched) {
      if (rule.inferredFlag === 'diabetes') inferredClinicalFlags.diabetes = true;
      if (rule.inferredFlag === 'prevalentHyp') {
        inferredClinicalFlags.prevalentHyp = true;
        if (medMatched && rule.inferredBpMeds) {
          inferredClinicalFlags.bpMeds = true;
        }
      }
      if (rule.inferredFlag === 'prevalentStroke') {
        // Only infer stroke flag if a stroke/TIA keyword is explicitly documented
        const strokeExplicit = extractedConditions.some((c) =>
          matchesAnyKeyword(normalizeText(c), ['stroke', 'tia'])
        );
        if (strokeExplicit) inferredClinicalFlags.prevalentStroke = true;
      }
    }
  }

  return {
    analyzedRecordIds: safeRecords.map((r) => r._id).filter(Boolean),
    totalRecords: safeRecords.length,
    totalPrescriptions: prescriptions.length,
    totalLabReports: labReports.length,
    prescriptions,
    labReports,
    extractedConditions,
    extractedMedicines,
    inferredClinicalFlags
  };
};

/**
 * Analyze extracted prescriptions/conditions + optional vitals to identify
 * clinical-guideline secondary disease risks and organize preventive tests by interval.
 */
const analyzeSecondaryDiseaseRisks = ({
  timelineContext,
  inputMetrics = null,
  mlResult = null
}) => {
  const conditions = timelineContext?.extractedConditions || [];
  const medicines = timelineContext?.extractedMedicines || [];

  const secondaryDiseaseRisks = [];
  const intervalBuckets = {
    threeMonth: [],
    sixMonth: [],
    oneYear: []
  };
  const seenTestKeys = new Set();

  const pushIntervalTest = (intervalKey, testObj) => {
    if (!intervalBuckets[intervalKey]) return;
    const dedupeKey = `${intervalKey}::${testObj.testName.toLowerCase()}`;
    if (seenTestKeys.has(dedupeKey)) {
      const existing = intervalBuckets[intervalKey].find(
        (t) => t.testName.toLowerCase() === testObj.testName.toLowerCase()
      );
      if (
        existing &&
        testObj.secondaryDisease &&
        !existing.secondaryDisease.includes(testObj.secondaryDisease)
      ) {
        existing.secondaryDisease = `${existing.secondaryDisease}; ${testObj.secondaryDisease}`;
      }
      return;
    }
    seenTestKeys.add(dedupeKey);
    intervalBuckets[intervalKey].push({ ...testObj });
  };

  for (const rule of CONDITION_RULES) {
    const matchedConditions = conditions.filter((c) =>
      matchesAnyKeyword(normalizeText(c), rule.conditionKeywords)
    );
    const matchedMedicines = medicines.filter((m) =>
      matchesAnyKeyword(normalizeText(m), rule.medicineKeywords)
    );

    const metricTriggered =
      (rule.id === 'DIABETES_METABOLIC' &&
        (inputMetrics?.diabetes === true ||
          (inputMetrics?.fastingBloodSugar !== null &&
            inputMetrics?.fastingBloodSugar !== undefined &&
            Number(inputMetrics.fastingBloodSugar) >= 126))) ||
      (rule.id === 'HYPERTENSION_VASCULAR' &&
        (inputMetrics?.prevalentHyp === true ||
          inputMetrics?.bpMeds === true ||
          (inputMetrics?.systolicBp !== null &&
            inputMetrics?.systolicBp !== undefined &&
            Number(inputMetrics.systolicBp) >= 130) ||
          (inputMetrics?.diastolicBp !== null &&
            inputMetrics?.diastolicBp !== undefined &&
            Number(inputMetrics.diastolicBp) >= 80))) ||
      (rule.id === 'DYSLIPIDEMIA_LIPID' &&
        inputMetrics?.cholesterol !== null &&
        inputMetrics?.cholesterol !== undefined &&
        Number(inputMetrics.cholesterol) >= 200) ||
      (rule.id === 'ESTABLISHED_CVD_ANTITHROMBOTIC' &&
        inputMetrics?.prevalentStroke === true);

    if (
      matchedConditions.length === 0 &&
      matchedMedicines.length === 0 &&
      !metricTriggered
    ) {
      continue;
    }

    for (const risk of rule.secondaryRisks) {
      secondaryDiseaseRisks.push({
        disease: risk.disease,
        riskLevel: risk.riskLevel,
        sourceType: 'Clinical Guideline',
        matchedConditions,
        matchedMedicines,
        explanation: risk.explanation,
        guidelineReference: risk.guidelineReference
      });

      for (const test of risk.tests) {
        pushIntervalTest(test.intervalKey, {
          testName: test.testName,
          secondaryDisease: risk.disease,
          purpose: test.purpose,
          guidelineNote: test.guidelineNote
        });
      }
    }
  }

  // Merge ML-generated lab tests (e.g., 10-Year CHD risk tests) into intervals
  if (mlResult && Array.isArray(mlResult.suggestedLabTests)) {
    for (const test of mlResult.suggestedLabTests) {
      const nameLower = normalizeText(test.testName);
      let targetInterval = 'sixMonth';
      if (
        nameLower.includes('hba1c') ||
        nameLower.includes('fasting plasma glucose') ||
        nameLower.includes('lipid')
      ) {
        targetInterval = 'threeMonth';
      } else if (
        nameLower.includes('uacr') ||
        nameLower.includes('electrocardiogram') ||
        nameLower.includes('ecg') ||
        nameLower.includes('risk-enhancing')
      ) {
        targetInterval = 'oneYear';
      }

      pushIntervalTest(targetInterval, {
        testName: test.testName,
        secondaryDisease: '10-Year Coronary Heart Disease (ML Estimate)',
        purpose: test.purpose,
        guidelineNote: test.referenceSource || test.reason || 'ACC/AHA Primary Prevention'
      });
    }
  }

  // Ensure every interval has at least baseline non-prescriptive preventive items
  for (const key of ['threeMonth', 'sixMonth', 'oneYear']) {
    if (intervalBuckets[key].length === 0) {
      BASELINE_INTERVAL_TESTS[key].forEach((baseTest) =>
        pushIntervalTest(key, baseTest)
      );
    }
  }

  // Compute overall categorical tier across ML + clinical-guideline flags
  let highestRank = mlResult?.riskCategory
    ? RISK_LEVEL_RANK[mlResult.riskCategory] || 1
    : 1;
  for (const item of secondaryDiseaseRisks) {
    const rank = RISK_LEVEL_RANK[item.riskLevel] || 1;
    if (rank > highestRank) highestRank = rank;
  }
  const overallRiskCategory =
    highestRank >= 3 ? 'High' : highestRank === 2 ? 'Moderate' : 'Low';

  const buildSummarySentence = (intervalKey) => {
    const tests = intervalBuckets[intervalKey];
    const testNames = tests.map((t) => t.testName).join(', ');
    if (mlResult?.roadmap?.[intervalKey]) {
      return `${mlResult.roadmap[intervalKey]} Suggested tests for clinician discussion: ${testNames}.`;
    }
    return `Discuss preventive follow-up and review: ${testNames}.`;
  };

  const roadmap = {
    threeMonth: buildSummarySentence('threeMonth'),
    sixMonth: buildSummarySentence('sixMonth'),
    oneYear: buildSummarySentence('oneYear')
  };

  const roadmapMilestones = ['threeMonth', 'sixMonth', 'oneYear'].map((key) => ({
    interval: INTERVAL_METADATA[key].interval,
    intervalKey: key,
    title: INTERVAL_METADATA[key].title,
    task: roadmap[key],
    status: 'Subject to Clinician Review',
    recommendedTests: intervalBuckets[key]
  }));

  // Flat suggestedLabTests list (unique by testName)
  const flatTestsMap = new Map();
  for (const key of ['threeMonth', 'sixMonth', 'oneYear']) {
    for (const t of intervalBuckets[key]) {
      const k = t.testName.toLowerCase();
      if (!flatTestsMap.has(k)) {
        flatTestsMap.set(k, {
          testName: t.testName,
          purpose: t.purpose,
          priority: key === 'threeMonth' ? 'Recommended' : 'Periodic Follow-Up',
          ruleId: key.toUpperCase(),
          reason: `Monitors/prevents: ${t.secondaryDisease}`,
          referenceSource: t.guidelineNote
        });
      }
    }
  }

  return {
    overallRiskCategory,
    secondaryDiseaseRisks,
    suggestedLabTests: Array.from(flatTestsMap.values()),
    roadmap,
    roadmapMilestones
  };
};

module.exports = {
  CONDITION_RULES,
  extractTimelineContext,
  analyzeSecondaryDiseaseRisks
};
