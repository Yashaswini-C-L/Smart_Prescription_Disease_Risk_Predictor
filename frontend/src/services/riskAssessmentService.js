import api from './api';

export const riskAssessmentService = {
  getTimelineContext: async (patientProfileId, { signal } = {}) => {
    if (!patientProfileId) {
      throw new Error('Selected patient profile ID is required to load medical timeline context');
    }

    const res = await api.get('/risk-assessments/context', {
      params: { patientProfileId },
      ...(signal ? { signal } : {})
    });
    return res.data;
  },

  createAssessment: async (patientProfileId, inputMetrics = {}) => {
    if (!patientProfileId) {
      throw new Error('Selected patient profile ID is required to run an assessment');
    }

    const res = await api.post('/risk-assessments', {
      patientProfileId,
      inputMetrics
    });
    return res.data;
  },

  getAssessments: async (patientProfileId, { signal, limit = 20 } = {}) => {
    if (!patientProfileId) {
      throw new Error('Selected patient profile ID is required to retrieve assessments');
    }

    const res = await api.get('/risk-assessments', {
      params: { patientProfileId, limit },
      ...(signal ? { signal } : {})
    });
    return res.data;
  },

  getAssessmentById: async (assessmentId, patientProfileId, { signal } = {}) => {
    if (!assessmentId || !patientProfileId) {
      throw new Error('Assessment ID and patient profile ID are required');
    }

    const res = await api.get(`/risk-assessments/${assessmentId}`, {
      params: { patientProfileId },
      ...(signal ? { signal } : {})
    });
    return res.data;
  }
};

export default riskAssessmentService;
