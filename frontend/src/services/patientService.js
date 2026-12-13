import api from './api';

export const patientService = {
  getPatients: async () => {
    const res = await api.get('/patients');
    return res.data;
  },

  getArchivedPatients: async () => {
    const res = await api.get('/patients/archived');
    return res.data;
  },

  createPatient: async (patientData) => {
    const res = await api.post('/patients', patientData);
    return res.data;
  },

  updatePatient: async (patientId, patientData) => {
    const res = await api.put(`/patients/${patientId}`, patientData);
    return res.data;
  },

  archivePatient: async (patientId) => {
    const res = await api.patch(`/patients/${patientId}/archive`);
    return res.data;
  },

  restorePatient: async (patientId) => {
    const res = await api.patch(`/patients/${patientId}/restore`);
    return res.data;
  }
};
