import React, { useState, useEffect, useCallback, useRef } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CalendarCheck,
  FlaskConical,
  RefreshCw,
  ShieldCheck,
  Users
} from 'lucide-react';
import { usePatient } from '../services/PatientContext';
import { riskAssessmentService } from '../services/riskAssessmentService';

const buildMilestones = (assessment) => {
  if (!assessment) return [];
  if (
    Array.isArray(assessment.roadmapMilestones) &&
    assessment.roadmapMilestones.length > 0
  ) {
    return assessment.roadmapMilestones;
  }
  const r = assessment.roadmap || {};
  return [
    {
      interval: '3-Month',
      intervalKey: 'threeMonth',
      title: '3-Month Short-Term Monitoring & Lab Review',
      task: r.threeMonth,
      status: 'Subject to Clinician Review',
      recommendedTests: []
    },
    {
      interval: '6-Month',
      intervalKey: 'sixMonth',
      title: '6-Month Metabolic, Organ & Lipid Check',
      task: r.sixMonth,
      status: 'Subject to Clinician Review',
      recommendedTests: []
    },
    {
      interval: '1-Year',
      intervalKey: 'oneYear',
      title: '1-Year Comprehensive Preventive Re-Evaluation',
      task: r.oneYear,
      status: 'Subject to Clinician Review',
      recommendedTests: []
    }
  ].filter((m) => typeof m.task === 'string' && m.task.trim());
};

const HealthRoadmap = () => {
  const {
    selectedPatientId,
    selectedPatient,
    loading: patientLoading,
    error: patientError,
    refreshPatients
  } = usePatient() || {};

  const [assessments, setAssessments] = useState([]);
  const [selectedId, setSelectedId] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');

  const abortRef = useRef(null);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  const fetchAssessments = useCallback(async (patientId) => {
    if (!patientId) return;
    abortRef.current?.abort();
    const controller =
      typeof AbortController !== 'undefined' ? new AbortController() : null;
    abortRef.current = controller;

    setIsLoading(true);
    setError('');
    setAssessments([]);
    setSelectedId('');

    try {
      const res = await riskAssessmentService.getAssessments(patientId, {
        signal: controller?.signal
      });
      if (!isMountedRef.current || controller?.signal?.aborted) return;
      const items = Array.isArray(res?.data) ? res.data : [];
      setAssessments(items);
      setSelectedId(items[0]?._id || '');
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
      setError(
        err.response?.data?.message ||
          'Unable to load monitoring roadmap for this patient.'
      );
    } finally {
      if (isMountedRef.current && !controller?.signal?.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (patientLoading) return;
    if (!selectedPatientId) {
      setIsLoading(false);
      setAssessments([]);
      setSelectedId('');
      return;
    }
    fetchAssessments(selectedPatientId);
  }, [patientLoading, selectedPatientId, fetchAssessments]);

  if (patientLoading || isLoading) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 text-center"
        role="status"
      >
        <p className="text-sm font-medium text-forest-dark">
          Loading health monitoring roadmap...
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
        <p className="text-xs text-red-700">{patientError}</p>
        {typeof refreshPatients === 'function' && (
          <button
            type="button"
            onClick={() => refreshPatients()}
            className="mt-3 bg-forest text-white text-xs px-4 py-2 rounded-lg inline-flex items-center gap-2"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry</span>
          </button>
        )}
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
        <p className="text-xs text-gray-500 mt-1">
          Select a patient profile in Family Management to view their monitoring roadmap.
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-red-200 p-6 flex items-center justify-between gap-4"
        role="alert"
      >
        <div className="flex items-start gap-2.5">
          <AlertCircle className="w-5 h-5 text-red-600 shrink-0" />
          <p className="text-xs text-red-700">{error}</p>
        </div>
        <button
          type="button"
          onClick={() => fetchAssessments(selectedPatientId)}
          className="bg-forest text-white text-xs px-4 py-2 rounded-lg"
        >
          Retry
        </button>
      </div>
    );
  }

  const activeAssessment =
    assessments.find((item) => item._id === selectedId) || assessments[0] || null;
  const milestones = buildMilestones(activeAssessment);

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <span className="text-[11px] font-semibold text-sage uppercase tracking-wider">
            Preventive Follow-Up &amp; Lab Schedule
          </span>
          <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
            Health Monitoring Roadmap
          </h1>
          <p className="text-xs text-gray-500 mt-1">
            Preventive laboratory tests and follow-up intervals for{' '}
            <strong>{selectedPatient?.name || 'Active Patient'}</strong> organized by 3-month, 6-month, and 1-year milestones.
          </p>
        </div>
        <Link
          to="/risk-assessment"
          className="self-start sm:self-auto bg-forest hover:bg-forest-dark text-white text-xs font-semibold px-4 py-2.5 rounded-lg transition-colors shrink-0"
        >
          Run / Update Assessment
        </Link>
      </div>

      {activeAssessment ? (
        <>
          {assessments.length > 1 && (
            <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <label
                htmlFor="roadmap-assessment-select"
                className="text-xs font-semibold text-forest-dark"
              >
                Viewing Roadmap From Assessment:
              </label>
              <select
                id="roadmap-assessment-select"
                value={activeAssessment._id}
                onChange={(e) => setSelectedId(e.target.value)}
                className="rounded-lg border border-ivory-dark px-3 py-2 text-xs text-forest-dark"
              >
                {assessments.map((item) => (
                  <option key={item._id} value={item._id}>
                    {new Date(
                      item.assessmentDate || item.createdAt
                    ).toLocaleString()}{' '}
                    — {item.riskCategory}
                    {item.mlAssessmentRun && item.riskScore !== null
                      ? ` (${item.riskScore}% CHD)`
                      : ' (Timeline Review)'}
                  </option>
                ))}
              </select>
            </div>
          )}

          {Array.isArray(activeAssessment.secondaryDiseaseRisks) &&
            activeAssessment.secondaryDiseaseRisks.length > 0 && (
              <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-5">
                <p className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider mb-2">
                  Monitored Secondary Disease Risks
                </p>
                <div className="flex flex-wrap gap-2">
                  {activeAssessment.secondaryDiseaseRisks.map((risk, idx) => (
                    <span
                      key={idx}
                      className="px-2.5 py-1 rounded-full text-xs font-medium bg-ivory border border-ivory-dark text-forest-dark"
                    >
                      {risk.disease} ({risk.riskLevel})
                    </span>
                  ))}
                </div>
              </div>
            )}

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {milestones.map((m, idx) => {
              const tests = Array.isArray(m.recommendedTests)
                ? m.recommendedTests
                : [];
              return (
                <div
                  key={m.intervalKey || idx}
                  data-testid={`roadmap-interval-${m.intervalKey || idx}`}
                  className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 flex flex-col justify-between space-y-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2.5 py-1 rounded-md bg-sage-light/30 border border-sage/50 text-forest-dark text-xs font-bold">
                        {m.interval}
                      </span>
                      <CalendarCheck className="w-4 h-4 text-forest" />
                    </div>
                    <div>
                      <h2 className="text-sm font-bold text-forest-dark">
                        {m.title || `${m.interval} Follow-Up`}
                      </h2>
                      <p className="text-xs text-gray-600 mt-1.5 leading-relaxed">
                        {m.task}
                      </p>
                    </div>

                    {/* Interval-Organized Preventive Lab Tests */}
                    <div className="pt-2 border-t border-gray-100 space-y-2">
                      <p className="text-[11px] font-semibold text-forest-dark flex items-center gap-1.5">
                        <FlaskConical className="w-3.5 h-3.5 text-forest" />
                        <span>Preventive Laboratory Tests ({tests.length})</span>
                      </p>
                      {tests.length > 0 ? (
                        <div className="space-y-2">
                          {tests.map((test, tIdx) => (
                            <div
                              key={tIdx}
                              className="p-2.5 rounded-lg bg-ivory-light/50 border border-ivory-dark space-y-1"
                            >
                              <p className="text-xs font-semibold text-forest-dark">
                                {test.testName}
                              </p>
                              {test.secondaryDisease && (
                                <p className="text-[10px] font-medium text-forest bg-sage-light/25 inline-block px-2 py-0.5 rounded">
                                  Monitors: {test.secondaryDisease}
                                </p>
                              )}
                              {test.purpose && (
                                <p className="text-[11px] text-gray-600 leading-snug">
                                  {test.purpose}
                                </p>
                              )}
                              {test.guidelineNote && (
                                <p className="text-[10px] text-gray-400">
                                  {test.guidelineNote}
                                </p>
                              )}
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p className="text-[11px] text-gray-500">
                          Continue routine preventive tracking for this interval.
                        </p>
                      )}
                    </div>
                  </div>

                  <p className="text-[11px] font-medium text-forest pt-3 border-t border-gray-100">
                    {m.status || 'Subject to Healthcare Professional Review'}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-5 flex items-start gap-3">
            <ShieldCheck className="w-4 h-4 text-forest shrink-0 mt-0.5" />
            <p className="text-xs text-gray-600 leading-relaxed">
              {activeAssessment.roadmapMeta?.reviewNotice ||
                'These monitoring intervals and suggested preventive tests are subject to healthcare professional review and do not automatically prescribe tests or treatments.'}
            </p>
          </div>
        </>
      ) : (
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center">
          <CalendarCheck className="w-8 h-8 text-sage-dark mx-auto mb-2" />
          <h2 className="text-sm font-semibold text-forest-dark">
            No Monitoring Roadmap Available Yet
          </h2>
          <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
            Run a Disease Risk Assessment for this patient profile to analyze their Medical Timeline and generate a 3-month, 6-month, and 1-year preventive monitoring plan.
          </p>
          <Link
            to="/risk-assessment"
            className="inline-flex items-center gap-2 mt-4 bg-forest hover:bg-forest-dark text-white text-xs font-semibold px-4 py-2 rounded-lg"
          >
            Go to Risk Assessment
          </Link>
        </div>
      )}
    </div>
  );
};

export default HealthRoadmap;
