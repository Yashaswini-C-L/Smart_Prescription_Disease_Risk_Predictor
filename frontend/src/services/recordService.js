import api from './api';

export const recordService = {
  getRecords: async ({ type = 'all', sort = 'desc', search = '' } = {}) => {
    const params = { type, sort };
    if (search && search.trim()) {
      params.search = search.trim();
    }
    const res = await api.get('/records', { params });
    return res.data;
  },

  getRecordById: async (recordId) => {
    const res = await api.get(`/records/${recordId}`);
    return res.data;
  },

  uploadRecord: async (formData) => {
    const res = await api.post('/records', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      },
      timeout: 30000
    });
    return res.data;
  },

  deleteRecord: async (recordId) => {
    const res = await api.delete(`/records/${recordId}`);
    return res.data;
  },

  fetchRecordFileBlob: async (recordId) => {
    const res = await api.get(`/records/${recordId}/file`, {
      responseType: 'blob'
    });
    return res.data;
  }
};

export default recordService;
