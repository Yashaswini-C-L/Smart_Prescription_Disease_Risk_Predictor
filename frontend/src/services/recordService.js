import api from './api';

const requirePatientProfileId = (patientProfileId) => {
  if (!patientProfileId || typeof patientProfileId !== 'string' || !patientProfileId.trim()) {
    throw new Error('Selected patient profile ID is required');
  }
  return patientProfileId.trim();
};

export const parseBlobErrorMessage = async (err, fallbackMessage) => {
  const data = err?.response?.data;
  if (data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text);
      if (parsed?.message) {
        return parsed.message;
      }
    } catch {
      // Non-JSON blob response; fall through to fallback
    }
  }
  return err?.response?.data?.message || fallbackMessage;
};

export const recordService = {
  getRecords: async (
    { patientProfileId, type = 'all', sort = 'desc', search = '' } = {},
    { signal } = {}
  ) => {
    const normalizedPatientId = requirePatientProfileId(patientProfileId);
    const params = { patientProfileId: normalizedPatientId, type, sort };
    if (search && search.trim()) {
      params.search = search.trim();
    }
    const res = await api.get('/records', {
      params,
      ...(signal ? { signal } : {})
    });
    return res.data;
  },

  getRecordById: async (recordId, patientProfileId, { signal } = {}) => {
    const normalizedPatientId = requirePatientProfileId(patientProfileId);
    const res = await api.get(`/records/${recordId}`, {
      params: { patientProfileId: normalizedPatientId },
      ...(signal ? { signal } : {})
    });
    return res.data;
  },

  uploadRecord: async (formData, patientProfileId) => {
    const resolvedPatientId = requirePatientProfileId(
      patientProfileId ||
        (typeof FormData !== 'undefined' && formData instanceof FormData
          ? formData.get('patientProfileId')
          : undefined)
    );

    if (
      typeof FormData !== 'undefined' &&
      formData instanceof FormData &&
      !formData.has('patientProfileId')
    ) {
      formData.append('patientProfileId', resolvedPatientId);
    }

    const res = await api.post('/records', formData, {
      params: { patientProfileId: resolvedPatientId },
      headers: {
        'Content-Type': 'multipart/form-data'
      },
      timeout: 30000
    });
    return res.data;
  },

  deleteRecord: async (recordId, patientProfileId) => {
    const normalizedPatientId = requirePatientProfileId(patientProfileId);
    const res = await api.delete(`/records/${recordId}`, {
      params: { patientProfileId: normalizedPatientId }
    });
    return res.data;
  },

  fetchRecordFileBlob: async (recordId, patientProfileId, { signal } = {}) => {
    const normalizedPatientId = requirePatientProfileId(patientProfileId);
    const res = await api.get(`/records/${recordId}/file`, {
      params: { patientProfileId: normalizedPatientId },
      responseType: 'blob',
      ...(signal ? { signal } : {})
    });
    return res.data;
  }
};

export default recordService;
