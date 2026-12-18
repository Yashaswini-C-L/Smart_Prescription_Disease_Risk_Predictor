import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  Activity,
  AlertCircle,
  CalendarCheck,
  CheckCircle2,
  ClipboardList,
  FileText,
  HeartPulse,
  Info,
  Pill,
  RefreshCw,
  ShieldAlert,
  Users
} from 'lucide-react';
import { usePatient } from '../services/PatientContext';
import { riskAssessmentService } from '../services/riskAssessmentService';

const RISK_BADGE_CLASSES = {
  Low: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  Moderate: 'bg-amber-50 text-amber-800 border-amber-200',
  High: 'bg-red-50 text-red-800 border-red-200'
};

const computeAgeFromDob = (dob) => {
  if (!dob) return '';
  const parsed = new Date(dob);
  if (Number.isNaN(parsed.getTime())) return '';
  const today = new Date();
  let age = today.getUTCFullYear() - parsed.getUTCFullYear();
  const m = today.getUTCMonth() - parsed.getUTCMonth();
  if (m < 0 || (m === 0 && today.getUTCDate() < parsed.getUTCDate())) {
    age -= 1;
  }
  return age >= 18 && age <= 120 ? String(age) : '';
};

const buildInitialForm = (patient, inferredFlags = {}) => {
  const derivedAge =
    typeof patient?.age === 'number'
      ? String(patient.age)
      : computeAgeFromDob(patient?.dateOfBirth);

  return {
    age: derivedAge,
    gender: patient?.gender || 'other',
    bmi: '',
    systolicBp: '',
    diastolicBp: '',
    fastingBloodSugar: '',
    cholesterol: '',
    smoking: false,
    cigsPerDay: '',
    bpMeds: inferredFlags.bpMeds ? 'true' : '',
    prevalentStroke: Boolean(inferredFlags.prevalentStroke),
    prevalentHyp: inferredFlags.prevalentHyp ? 'true' : '',
    diabetes: inferredFlags.diabetes ? 'true' : '',
    heartRate: '',
    education: '',
    familyHistory: ''
  };
};

const parseOptionalBooleanSelect = (val) => {
  if (val === 'true') return true;
  if (val === 'false') return false;
  return null;
};

const RiskAssessment = () => {
  const {
    selectedPatientId,
    selectedPatient,
    loading: patientLoading,
    error: patientError,
    refreshPatients
  } = usePatient() || {};

  const [timelineContext, setTimelineContext] = useState(null);
  const [form, setForm] = useState(() => buildInitialForm(selectedPatient));
  const [assessments, setAssessments] = useState([]);
  const [activeAssessment, setActiveAssessment] = useState(null);
  const [isLoadingData, setIsLoadingData] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitSuccess, setSubmitSuccess] = useState('');

  const abortRef = useRef(null);
  const isMountedRef = useRef(true);
  const selectedPatientRef = useRef(selectedPatient);

  useEffect(() => {
    selectedPatientRef.current = selectedPatient;
  }, [selectedPatient]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    setForm(buildInitialForm(selectedPatientRef.current));
    setSubmitError('');
    setSubmitSuccess('');
  }, [selectedPatientId]);

  const loadPatientData = useCallback(async (patientId) => {
    if (!patientId) return;
    abortRef.current?.abort();
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortRef.current = controller;

    setIsLoadingData(true);
    setLoadError('');
    setTimelineContext(null);
    setAssessments([]);
    setActiveAssessment(null);

    try {
      const [ctxRes, histRes] = await Promise.all([
        riskAssessmentService.getTimelineContext(patientId, {
          signal: controller?.signal
        }),
        riskAssessmentService.getAssessments(patientId, {
          signal: controller?.signal
        })
      ]);

      if (!isMountedRef.current || controller?.signal?.aborted) return;

      const ctx = ctxRes?.data || null;
      setTimelineContext(ctx);
      setForm(
        buildInitialForm(
          selectedPatientRef.current,
          ctx?.inferredClinicalFlags || {}
        )
      );

      const items = Array.isArray(histRes?.data) ? histRes.data : [];
      setAssessments(items);
      setActiveAssessment(items[0] || null);
    } catch (err) {
      if (
        !isMountedRef.current ||
        err?.name === 'AbortError' ||
        err?.name === 'CanceledError' ||
        err?.code === 'ERR_CANCELED' ||
        controller?.signal?.aborted
      ) {
        return;
      }
      setLoadError(
        err.response?.data?.message ||
          'Unable to load patient medical timeline and assessment history.'
      );
    } finally {
      if (isMountedRef.current && !controller?.signal?.aborted) {
        setIsLoadingData(false);
      }
    }
  }, []);

  useEffect(() => {
    if (patientLoading) return;
    if (!selectedPatientId) {
      setIsLoadingData(false);
      setTimelineContext(null);
      setAssessments([]);
      setActiveAssessment(null);
      return;
    }
    loadPatientData(selectedPatientId);
  }, [patientLoading, selectedPatientId, loadPatientData]);

  const handleFieldChange = (field, value) => {
    setForm((prev) => {
      const next = { ...prev, [field]: value };
      if (field === 'smoking' && !value) {
        next.cigsPerDay = '';
      }
      return next;
    });
  };

  const hasTimelineRecords = Boolean(
    timelineContext &&
      (timelineContext.totalRecords > 0 ||
        (timelineContext.extractedConditions &&
          timelineContext.extractedConditions.length > 0))
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedPatientId || isSubmitting) return;

    setSubmitError('');
    setSubmitSuccess('');

    const hasBmi = form.bmi !== '';
    const hasSbp = form.systolicBp !== '';
    const hasDbp = form.diastolicBp !== '';
    const anyVitalEntered = hasBmi || hasSbp || hasDbp;

    if (!hasTimelineRecords && (!hasBmi || !hasSbp || !hasDbp)) {
      setSubmitError(
        'No saved prescriptions or lab reports were found on the timeline. Enter BMI, Systolic BP, and Diastolic BP (or upload a Medical Timeline record) to run an assessment.'
      );
      return;
    }

    if (anyVitalEntered && (!hasBmi || !hasSbp || !hasDbp)) {
      setSubmitError(
        'To include the Framingham ML 10-year CHD score, provide all three core vitals: BMI, Systolic BP, and Diastolic BP.'
      );
      return;
    }

    if (hasSbp && hasDbp && Number(form.systolicBp) <= Number(form.diastolicBp)) {
      setSubmitError('Systolic BP must be strictly greater than Diastolic BP.');
      return;
    }

    const payload = {
      age: form.age !== '' ? Number(form.age) : null,
      gender: form.gender || 'other',
      bmi: hasBmi ? Number(form.bmi) : null,
      systolicBp: hasSbp ? Number(form.systolicBp) : null,
      diastolicBp: hasDbp ? Number(form.diastolicBp) : null,
      fastingBloodSugar:
        form.fastingBloodSugar !== '' ? Number(form.fastingBloodSugar) : null,
      cholesterol: form.cholesterol !== '' ? Number(form.cholesterol) : null,
      smoking: Boolean(form.smoking),
      cigsPerDay:
        form.smoking && form.cigsPerDay !== '' ? Number(form.cigsPerDay) : null,
      bpMeds: parseOptionalBooleanSelect(form.bpMeds),
      prevalentStroke: Boolean(form.prevalentStroke),
      prevalentHyp: parseOptionalBooleanSelect(form.prevalentHyp),
      diabetes: parseOptionalBooleanSelect(form.diabetes),
      heartRate: form.heartRate !== '' ? Number(form.heartRate) : null,
      education: form.education !== '' ? Number(form.education) : null,
      familyHistory: parseOptionalBooleanSelect(form.familyHistory)
    };

    setIsSubmitting(true);
    try {
      const res = await riskAssessmentService.createAssessment(
        selectedPatientId,
        payload
      );
      if (res?.success && res?.data) {
        setAssessments((prev) => [res.data, ...prev]);
        setActiveAssessment(res.data);
        setSubmitSuccess(
          res.data.mlAssessmentRun
            ? 'Combined Medical Timeline & Framingham ML risk assessment saved.'
            : 'Medical Timeline secondary disease risk review generated and saved.'
        );
      } else {
        setSubmitError('Unable to save risk assessment. Please try again.');
      }
    } catch (err) {
      setSubmitError(
        err.response?.data?.message ||
          'Unable to generate risk assessment. Ensure backend and ML services are running.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (patientLoading) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 text-center"
        role="status"
      >
        <p className="text-sm font-medium text-forest-dark">
          Loading active patient profile...
        </p>
      </div>
    );
  }

  if (patientError && !selectedPatientId) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-red-200 p-6"
        role="alert"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-red-800">
                Unable to Load Patient Profile
              </h2>
              <p className="text-xs text-red-700 mt-1">{patientError}</p>
            </div>
          </div>
          {typeof refreshPatients === 'function' && (
            <button
              type="button"
              onClick={() => refreshPatients()}
              className="bg-forest hover:bg-forest-dark text-white text-xs font-medium py-2 px-4 rounded-lg inline-flex items-center gap-2"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!selectedPatientId) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center">
        <Users className="w-8 h-8 text-forest mx-auto mb-2" />
        <h2 className="text-base font-semibold text-forest-dark">
          No Active Patient Profile Selected
        </h2>
        <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
          Select an active patient profile in Family Management before running or viewing disease risk assessments.
        </p>
        <Link
          to="/family"
          className="inline-flex items-center gap-2 mt-4 bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2 px-4 rounded-lg transition-colors"
        >
          <span>Go to Family Management</span>
        </Link>
      </div>
    );
  }

  const profileAgeLocked =
    typeof selectedPatient?.age === 'number' ||
    Boolean(computeAgeFromDob(selectedPatient?.dateOfBirth));
  const profileGenderLocked = Boolean(
    selectedPatient?.gender &&
      ['male', 'female', 'other'].includes(selectedPatient.gender)
  );

  const prescriptions = timelineContext?.prescriptions || [];
  const labReports = timelineContext?.labReports || [];
  const extractedConditions = timelineContext?.extractedConditions || [];
  const extractedMedicines = timelineContext?.extractedMedicines || [];

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold text-sage uppercase tracking-wider">
            Timeline + ML Prevention Module
          </span>
          <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
            Disease Risk &amp; Prescription Analysis
          </h1>
          <p className="text-xs text-gray-500 mt-1 max-w-2xl leading-relaxed">
            Automatically evaluates saved prescriptions &amp; lab reports for{' '}
            <strong>{selectedPatient?.name || 'Active Patient'}</strong> to flag guideline-based secondary disease risks, optionally combined with the Framingham ML 10-year CHD model.
          </p>
        </div>
        <Link
          to="/roadmap"
          className="self-start sm:self-auto px-3.5 py-2 rounded-lg bg-ivory hover:bg-ivory-dark/40 text-xs font-semibold text-forest border border-ivory-dark inline-flex items-center gap-2 transition-colors shrink-0"
        >
          <CalendarCheck className="w-4 h-4" />
          <span>View Health Roadmap</span>
        </Link>
      </div>

      {/* Non-Clinical-Validation Banner */}
      <div
        className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-2.5"
        role="note"
      >
        <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          <strong>Important Notice:</strong> Secondary disease risk flags use transparent clinical prevention guidelines (ADA, ACC/AHA, KDIGO, ATA, GINA), and the Framingham 10-year CHD ML score is <strong>not clinically validated</strong>. All results are informational estimates for discussion with a qualified healthcare professional.
        </p>
      </div>

      {/* Auto-Fetched Medical Timeline Context Card */}
      <section
        aria-labelledby="timeline-context-heading"
        data-testid="timeline-context-panel"
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-gray-100">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-forest" />
            <h2
              id="timeline-context-heading"
              className="text-sm font-semibold text-forest-dark"
            >
              Auto-Fetched Medical Timeline Summary
            </h2>
          </div>
          <div className="flex items-center gap-2 text-xs text-gray-500">
            <span>
              {prescriptions.length}{' '}
              {prescriptions.length === 1 ? 'Prescription' : 'Prescriptions'}
            </span>
            <span>·</span>
            <span>
              {labReports.length}{' '}
              {labReports.length === 1 ? 'Lab Report' : 'Lab Reports'}
            </span>
          </div>
        </div>

        {isLoadingData ? (
          <p className="text-xs text-gray-500" role="status">
            Fetching saved prescriptions and lab reports from Medical Timeline...
          </p>
        ) : loadError ? (
          <div className="flex items-center justify-between gap-3 text-xs text-red-700">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => loadPatientData(selectedPatientId)}
              className="bg-forest text-white px-3 py-1.5 rounded-lg"
            >
              Retry
            </button>
          </div>
        ) : prescriptions.length === 0 && labReports.length === 0 ? (
          <div className="p-4 rounded-lg border border-dashed border-ivory-dark bg-ivory-light/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-forest-dark">
                No Prescriptions or Lab Reports Found in Medical Timeline
              </p>
              <p className="text-[11px] text-gray-500 mt-0.5">
                Upload a prescription or lab report to analyze conditions and medicines automatically, or enter clinical vitals below for Framingham 10-year CHD ML screening.
              </p>
            </div>
            <Link
              to="/timeline/upload-prescription"
              className="self-start sm:self-auto px-3 py-1.5 rounded-lg bg-forest text-white text-xs font-semibold shrink-0"
            >
              Upload Prescription
            </Link>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Extracted Conditions & Medicines */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="p-3 rounded-lg bg-ivory-light/60 border border-ivory-dark">
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                  Documented Conditions ({extractedConditions.length})
                </p>
                {extractedConditions.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {extractedConditions.map((cond, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded-full text-xs font-medium bg-sage-light/30 text-forest-dark border border-sage/50"
                      >
                        {cond}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-gray-500">No conditions explicitly tagged.</p>
                )}
              </div>

              <div className="p-3 rounded-lg bg-ivory-light/60 border border-ivory-dark">
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-1.5">
                  Prescribed Medicines ({extractedMedicines.length})
                </p>
                {extractedMedicines.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {extractedMedicines.map((med, idx) => (
                      <span
                        key={idx}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-white text-forest-dark border border-ivory-dark"
                      >
                        <Pill className="w-3 h-3 text-forest" />
                        <span>{med}</span>
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-gray-500">No medicines recorded.</p>
                )}
              </div>
            </div>

            {/* Records List Preview */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {prescriptions.slice(0, 4).map((rx) => (
                <div
                  key={rx.recordId}
                  className="p-3 rounded-lg border border-ivory-dark bg-white text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-forest-dark truncate">
                      {rx.title}
                    </span>
                    <span className="text-[11px] text-gray-400 shrink-0">
                      {rx.recordDate
                        ? new Date(rx.recordDate).toLocaleDateString()
                        : 'No date'}
                    </span>
                  </div>
                  {rx.disease && (
                    <p className="text-[11px] text-gray-600">
                      <strong>Condition:</strong> {rx.disease}
                    </p>
                  )}
                  {Array.isArray(rx.medicines) && rx.medicines.length > 0 && (
                    <p className="text-[11px] text-gray-500">
                      <strong>Medicines:</strong> {rx.medicines.join(', ')}
                    </p>
                  )}
                </div>
              ))}
              {labReports.slice(0, 2).map((lab) => (
                <div
                  key={lab.recordId}
                  className="p-3 rounded-lg border border-ivory-dark bg-ivory-light/30 text-xs space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-forest-dark truncate">
                      {lab.title} (Lab Report)
                    </span>
                    <span className="text-[11px] text-gray-400 shrink-0">
                      {lab.recordDate
                        ? new Date(lab.recordDate).toLocaleDateString()
                        : 'No date'}
                    </span>
                  </div>
                  {(lab.disease || lab.description) && (
                    <p className="text-[11px] text-gray-600 line-clamp-2">
                      {lab.disease || lab.description}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-6">
        {/* Input / Override Form */}
        <section
          aria-labelledby="risk-form-heading"
          className="lg:col-span-5 bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6"
        >
          <div className="flex items-center justify-between gap-2 pb-3 mb-4 border-b border-gray-100">
            <div className="flex items-center gap-2">
              <HeartPulse className="w-4 h-4 text-forest" />
              <h2
                id="risk-form-heading"
                className="text-sm font-semibold text-forest-dark"
              >
                Run Analysis &amp; Optional Clinical Vitals
              </h2>
            </div>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="text-[11px] text-gray-500 leading-relaxed">
              {hasTimelineRecords
                ? 'You can run a secondary disease risk review directly from your Medical Timeline above, or optionally fill in BMI and blood pressure to also run the Framingham 10-year CHD ML model.'
                : 'Enter BMI, Systolic BP, and Diastolic BP below to run the Framingham 10-year CHD ML model.'}
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="risk-age"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Age (years)
                </label>
                <input
                  id="risk-age"
                  type="number"
                  min="18"
                  max="120"
                  disabled={profileAgeLocked}
                  value={form.age}
                  onChange={(e) => handleFieldChange('age', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark bg-ivory-light/40 px-3 py-2 text-sm text-forest-dark disabled:bg-gray-100 disabled:text-gray-600"
                />
              </div>

              <div>
                <label
                  htmlFor="risk-gender"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Gender
                </label>
                <select
                  id="risk-gender"
                  disabled={profileGenderLocked}
                  value={form.gender}
                  onChange={(e) => handleFieldChange('gender', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark bg-ivory-light/40 px-3 py-2 text-sm text-forest-dark disabled:bg-gray-100 disabled:text-gray-600"
                >
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other / Prefer not to say</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="risk-bmi"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  BMI (kg/m²){!hasTimelineRecords ? ' *' : ''}
                </label>
                <input
                  id="risk-bmi"
                  type="number"
                  step="0.1"
                  min="10"
                  max="80"
                  placeholder="Optional"
                  value={form.bmi}
                  onChange={(e) => handleFieldChange('bmi', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-3 py-2 text-sm text-forest-dark"
                />
              </div>

              <div>
                <label
                  htmlFor="risk-sbp"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Systolic BP{!hasTimelineRecords ? ' *' : ''}
                </label>
                <input
                  id="risk-sbp"
                  type="number"
                  step="0.5"
                  min="50"
                  max="300"
                  placeholder="Optional"
                  value={form.systolicBp}
                  onChange={(e) => handleFieldChange('systolicBp', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-3 py-2 text-sm text-forest-dark"
                />
              </div>

              <div>
                <label
                  htmlFor="risk-dbp"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Diastolic BP{!hasTimelineRecords ? ' *' : ''}
                </label>
                <input
                  id="risk-dbp"
                  type="number"
                  step="0.5"
                  min="30"
                  max="200"
                  placeholder="Optional"
                  value={form.diastolicBp}
                  onChange={(e) => handleFieldChange('diastolicBp', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-3 py-2 text-sm text-forest-dark"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="risk-glucose"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Glucose (mg/dL)
                </label>
                <input
                  id="risk-glucose"
                  type="number"
                  min="20"
                  max="600"
                  placeholder="Optional"
                  value={form.fastingBloodSugar}
                  onChange={(e) =>
                    handleFieldChange('fastingBloodSugar', e.target.value)
                  }
                  className="w-full rounded-lg border border-ivory-dark px-3 py-2 text-sm text-forest-dark"
                />
              </div>

              <div>
                <label
                  htmlFor="risk-chol"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Total Cholesterol
                </label>
                <input
                  id="risk-chol"
                  type="number"
                  min="50"
                  max="700"
                  placeholder="Optional"
                  value={form.cholesterol}
                  onChange={(e) => handleFieldChange('cholesterol', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-3 py-2 text-sm text-forest-dark"
                />
              </div>

              <div>
                <label
                  htmlFor="risk-hr"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Heart Rate (bpm)
                </label>
                <input
                  id="risk-hr"
                  type="number"
                  min="30"
                  max="220"
                  placeholder="Optional"
                  value={form.heartRate}
                  onChange={(e) => handleFieldChange('heartRate', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-3 py-2 text-sm text-forest-dark"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <label className="flex items-center gap-2 text-xs font-medium text-forest-dark">
                <input
                  type="checkbox"
                  checked={form.smoking}
                  onChange={(e) => handleFieldChange('smoking', e.target.checked)}
                  className="rounded border-ivory-dark text-forest"
                />
                <span>Current Smoker</span>
              </label>

              <label className="flex items-center gap-2 text-xs font-medium text-forest-dark">
                <input
                  type="checkbox"
                  checked={form.prevalentStroke}
                  onChange={(e) =>
                    handleFieldChange('prevalentStroke', e.target.checked)
                  }
                  className="rounded border-ivory-dark text-forest"
                />
                <span>Prior Stroke History</span>
              </label>
            </div>

            {form.smoking && (
              <div>
                <label
                  htmlFor="risk-cigs"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Cigarettes Per Day
                </label>
                <input
                  id="risk-cigs"
                  type="number"
                  min="0"
                  max="100"
                  placeholder="Optional"
                  value={form.cigsPerDay}
                  onChange={(e) => handleFieldChange('cigsPerDay', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-3 py-2 text-sm text-forest-dark"
                />
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="risk-bpmeds"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  On BP Meds
                </label>
                <select
                  id="risk-bpmeds"
                  value={form.bpMeds}
                  onChange={(e) => handleFieldChange('bpMeds', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-2.5 py-2 text-xs text-forest-dark"
                >
                  <option value="">Unknown</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="risk-hyp"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Hypertension
                </label>
                <select
                  id="risk-hyp"
                  value={form.prevalentHyp}
                  onChange={(e) => handleFieldChange('prevalentHyp', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-2.5 py-2 text-xs text-forest-dark"
                >
                  <option value="">Unknown</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="risk-diabetes"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Diabetes
                </label>
                <select
                  id="risk-diabetes"
                  value={form.diabetes}
                  onChange={(e) => handleFieldChange('diabetes', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-2.5 py-2 text-xs text-forest-dark"
                >
                  <option value="">Unknown</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="risk-education"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Education Level
                </label>
                <select
                  id="risk-education"
                  value={form.education}
                  onChange={(e) => handleFieldChange('education', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-2.5 py-2 text-xs text-forest-dark"
                >
                  <option value="">Unspecified</option>
                  <option value="1">Some High School</option>
                  <option value="2">High School / GED</option>
                  <option value="3">Some College / Vocational</option>
                  <option value="4">College Degree+</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="risk-fh"
                  className="block text-xs font-medium text-forest-dark mb-1"
                >
                  Family History (Display-only)
                </label>
                <select
                  id="risk-fh"
                  value={form.familyHistory}
                  onChange={(e) => handleFieldChange('familyHistory', e.target.value)}
                  className="w-full rounded-lg border border-ivory-dark px-2.5 py-2 text-xs text-forest-dark"
                >
                  <option value="">Not specified</option>
                  <option value="true">Yes</option>
                  <option value="false">No</option>
                </select>
                <p className="text-[10px] text-gray-500 mt-0.5">
                  Excluded from Framingham scoring.
                </p>
              </div>
            </div>

            {submitError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{submitError}</span>
              </div>
            )}

            {submitSuccess && (
              <div
                role="status"
                className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 flex items-start gap-2"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{submitSuccess}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={isSubmitting || isLoadingData}
              className="w-full bg-forest hover:bg-forest-dark disabled:opacity-60 text-white font-semibold text-sm py-2.5 px-4 rounded-lg transition-colors shadow-sm min-h-[44px]"
            >
              {isSubmitting
                ? 'Analyzing Timeline & Risk...'
                : hasTimelineRecords
                  ? 'Analyze Timeline & Calculate Risk'
                  : 'Run Risk Assessment'}
            </button>
          </form>
        </section>

        {/* Results Panel */}
        <section className="lg:col-span-7 space-y-4 sm:space-y-6">
          {isLoadingData ? (
            <div
              className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 text-center"
              role="status"
            >
              <p className="text-sm font-medium text-forest-dark">
                Loading saved assessments...
              </p>
            </div>
          ) : activeAssessment ? (
            <>
              {/* Active Assessment Summary Card */}
              <div
                data-testid="active-assessment-card"
                className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 space-y-4"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-gray-100">
                  <div>
                    <span className="text-[11px] font-semibold text-sage uppercase tracking-wider">
                      Assessed{' '}
                      {new Date(
                        activeAssessment.assessmentDate || activeAssessment.createdAt
                      ).toLocaleDateString()}
                    </span>
                    <h2 className="text-base font-bold text-forest-dark">
                      {activeAssessment.predictedDisease}
                    </h2>
                  </div>
                  <span
                    className={`self-start sm:self-auto px-3 py-1 rounded-full text-xs font-semibold border ${
                      RISK_BADGE_CLASSES[activeAssessment.riskCategory] ||
                      'bg-ivory text-forest-dark border-ivory-dark'
                    }`}
                  >
                    Overall {activeAssessment.riskCategory} Risk
                  </span>
                </div>

                {/* Section A: ML-Estimated 10-Year CHD Risk */}
                <div className="p-3.5 rounded-lg bg-ivory-light/60 border border-ivory-dark space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-forest-dark">
                      Framingham ML Model (10-Year CHD Estimate)
                    </span>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-white border border-ivory-dark text-gray-600">
                      {activeAssessment.mlAssessmentRun ? 'ML Executed' : 'ML Skipped'}
                    </span>
                  </div>

                  {activeAssessment.mlAssessmentRun ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 pt-1">
                      <div>
                        <p className="text-[11px] text-gray-500">Estimated 10Y Risk</p>
                        <p className="text-xl font-bold text-forest-dark">
                          {activeAssessment.riskScore}%
                        </p>
                      </div>
                      <div>
                        <p className="text-[11px] text-gray-500">Model Probability</p>
                        <p className="text-xl font-bold text-forest-dark">
                          {activeAssessment.probability}
                        </p>
                      </div>
                      <div className="col-span-2 sm:col-span-1">
                        <p className="text-[11px] text-gray-500">Screening Flag</p>
                        <p className="text-xs font-semibold text-forest-dark mt-1">
                          {activeAssessment.predictedOutcomeLabel || 'Evaluated'}
                        </p>
                      </div>
                    </div>
                  ) : (
                    <p className="text-xs text-gray-600 leading-relaxed">
                      {activeAssessment.mlSkipReason ||
                        'Framingham ML model was not run because BMI, Systolic BP, and Diastolic BP were not entered.'}
                    </p>
                  )}
                </div>

                {/* Section B: Clinical Guideline Secondary Disease Risks */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-xs sm:text-sm font-semibold text-forest-dark">
                      Secondary Disease Risk Flags (From Timeline)
                    </h3>
                    <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-sage-light/30 text-forest-dark border border-sage/50">
                      Clinical Guideline Screening
                    </span>
                  </div>

                  {Array.isArray(activeAssessment.secondaryDiseaseRisks) &&
                  activeAssessment.secondaryDiseaseRisks.length > 0 ? (
                    <div className="space-y-2.5">
                      {activeAssessment.secondaryDiseaseRisks.map((risk, idx) => (
                        <div
                          key={idx}
                          className="p-3 rounded-lg border border-ivory-dark bg-white space-y-1.5"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs sm:text-sm font-semibold text-forest-dark">
                              {risk.disease}
                            </p>
                            <span
                              className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${
                                RISK_BADGE_CLASSES[risk.riskLevel] ||
                                'bg-ivory text-forest-dark border-ivory-dark'
                              }`}
                            >
                              {risk.riskLevel} Flag
                            </span>
                          </div>
                          <p className="text-xs text-gray-600 leading-relaxed">
                            {risk.explanation}
                          </p>
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-gray-500">
                            {risk.matchedConditions?.length > 0 && (
                              <span>
                                <strong>Conditions:</strong>{' '}
                                {risk.matchedConditions.join(', ')}
                              </span>
                            )}
                            {risk.matchedMedicines?.length > 0 && (
                              <span>
                                <strong>Medicines:</strong>{' '}
                                {risk.matchedMedicines.join(', ')}
                              </span>
                            )}
                          </div>
                          {risk.guidelineReference && (
                            <p className="text-[10px] text-gray-400">
                              Guideline: {risk.guidelineReference}
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-gray-500">
                      No chronic condition or medication secondary-risk triggers were identified in the saved prescriptions.
                    </p>
                  )}
                </div>

                {Array.isArray(activeAssessment.warnings) &&
                  activeAssessment.warnings.length > 0 && (
                    <div className="p-3 rounded-lg bg-ivory border border-ivory-dark text-xs text-forest-dark space-y-1">
                      <p className="font-semibold flex items-center gap-1.5">
                        <Info className="w-3.5 h-3.5 text-forest" />
                        <span>Input &amp; Model Notes</span>
                      </p>
                      <ul className="list-disc pl-5 space-y-0.5 text-gray-600">
                        {activeAssessment.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                {activeAssessment.disclaimer && (
                  <p className="text-[11px] text-gray-500 leading-relaxed border-t border-gray-100 pt-3">
                    {activeAssessment.disclaimer}
                  </p>
                )}
              </div>
            </>
          ) : (
            <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center">
              <Activity className="w-8 h-8 text-sage-dark mx-auto mb-2" />
              <h2 className="text-sm font-semibold text-forest-dark">
                No Risk Assessments Saved Yet
              </h2>
              <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
                Click &ldquo;Analyze Timeline &amp; Calculate Risk&rdquo; to evaluate the active patient&rsquo;s saved prescriptions and generate a preventive monitoring roadmap.
              </p>
            </div>
          )}

          {/* Previous Assessments History */}
          {assessments.length > 0 && (
            <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6">
              <div className="flex items-center gap-2 pb-3 mb-3 border-b border-gray-100">
                <ClipboardList className="w-4 h-4 text-forest" />
                <h3 className="text-sm font-semibold text-forest-dark">
                  Previous Assessments ({assessments.length})
                </h3>
              </div>
              <div className="space-y-2">
                {assessments.map((item) => {
                  const isSelected = activeAssessment?._id === item._id;
                  return (
                    <button
                      key={item._id}
                      type="button"
                      onClick={() => setActiveAssessment(item)}
                      className={`w-full text-left p-3 rounded-lg border transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                        isSelected
                          ? 'border-forest bg-sage-light/20'
                          : 'border-ivory-dark hover:bg-ivory-light/60'
                      }`}
                    >
                      <div>
                        <p className="text-xs font-semibold text-forest-dark">
                          {new Date(
                            item.assessmentDate || item.createdAt
                          ).toLocaleString()}
                        </p>
                        <p className="text-[11px] text-gray-500">
                          {item.timelineSummary?.totalPrescriptions ?? 0} prescriptions ·{' '}
                          {item.secondaryDiseaseRisks?.length ?? 0} secondary risk flags
                          {item.mlAssessmentRun && item.riskScore !== null
                            ? ` · ML 10Y CHD: ${item.riskScore}%`
                            : ' · Clinical guideline timeline review'}
                        </p>
                      </div>
                      <span
                        className={`self-start sm:self-auto text-[11px] font-semibold px-2.5 py-0.5 rounded-full border ${
                          RISK_BADGE_CLASSES[item.riskCategory] ||
                          'bg-ivory text-forest-dark border-ivory-dark'
                        }`}
                      >
                        {item.riskCategory}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
};

export default RiskAssessment;
