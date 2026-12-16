import api from './api';

// Member 1's client supplies the Bearer token and handles auth:expired on 401.
// Medicine IDs are opaque strings. No health inputs are stored or logged here.
export const interactionService = {
  async summary(patientProfileId, { signal } = {}) {
    const response = await api.get('/interactions/summary', { params: { patientProfileId }, signal });
    return { ...response.data, demoLabel: response.headers['x-ddi-demo'] };
  },
  async prescriptions(patientProfileId, page, limit, { signal } = {}) {
    return (await api.get('/interactions/prescriptions', {
      params: { patientProfileId, page, limit }, signal
    })).data;
  },
  async search(q, { signal, limit = 10 } = {}) {
    return (await api.get('/interactions/medicines/search', { params: { q, limit }, signal })).data;
  },
  async resolve(names, { signal } = {}) {
    return (await api.post('/interactions/resolve', { names }, { signal })).data;
  },
  async check(medicineIds, { signal } = {}) {
    return (await api.post('/interactions/check', { medicineIds }, { signal })).data;
  },
  async meta({ signal } = {}) {
    return (await api.get('/interactions/meta', { signal })).data;
  }
};

export function isCancelled(error) {
  return error?.code === 'ERR_CANCELED' || error?.name === 'AbortError' || error?.name === 'CanceledError';
}

export function interactionError(error) {
  if (error?.response?.status === 401) return 'Your session has expired. Please sign in again.';
  if (!error?.response || error?.code === 'ECONNABORTED') return 'Unable to reach the interaction service. Check your connection and try again.';
  if (error.response.status >= 500) return 'The interaction service is unavailable. Please try again.';
  return error.response.data?.message || 'The request could not be completed. Please try again.';
}
