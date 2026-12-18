import api from './api';

export const authService = {
  register: async (userData) => {
    const res = await api.post('/auth/register', userData);
    if (res.data?.data?.token) {
      localStorage.setItem('token', res.data.data.token);
      localStorage.setItem('user', JSON.stringify(res.data.data.user));
    }
    return res.data;
  },

  login: async (credentials) => {
    const res = await api.post('/auth/login', credentials);
    if (res.data?.data?.token) {
      localStorage.setItem('token', res.data.data.token);
      localStorage.setItem('user', JSON.stringify(res.data.data.user));
    }
    return res.data;
  },

  getProfile: async () => {
    const res = await api.get('/auth/profile');
    return res.data;
  },

  updateProfile: async (profileData) => {
    const res = await api.put('/auth/profile', profileData);
    if (res.data?.data?.user) {
      localStorage.setItem('user', JSON.stringify(res.data.data.user));
    }
    return res.data;
  },

  deleteAccount: async ({ currentPassword, confirmation }) => {
    const res = await api.delete('/auth/account', {
      data: { currentPassword, confirmation }
    });
    if (res.data?.success) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      localStorage.removeItem('selectedPatientProfileId');
    }
    return res.data;
  },

  archiveAccount: async ({ currentPassword }) => {
    const res = await api.patch('/auth/archive-account', { currentPassword });
    if (res.data?.success) {
      localStorage.removeItem('token');
      localStorage.removeItem('user');
      localStorage.removeItem('selectedPatientProfileId');
    }
    return res.data;
  },

  reactivateAccount: async ({ email, password }) => {
    const res = await api.post('/auth/reactivate-account', { email, password });
    if (res.data?.data?.token) {
      localStorage.setItem('token', res.data.data.token);
      localStorage.setItem('user', JSON.stringify(res.data.data.user));
    }
    return res.data;
  },

  logout: () => {
    const token = localStorage.getItem('token');
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('selectedPatientProfileId');
    if (token && typeof api?.post === 'function') {
      Promise.resolve(
        api.post(
          '/auth/logout',
          {},
          { headers: { Authorization: `Bearer ${token}` } }
        )
      ).catch(() => {});
    }
  },

  getCurrentUser: () => {
    const userStr = localStorage.getItem('user');
    try {
      return userStr ? JSON.parse(userStr) : null;
    } catch {
      return null;
    }
  },

  isAuthenticated: () => {
    return !!localStorage.getItem('token');
  }
};

export const dashboardService = {
  getSummary: async (patientProfileId, { signal } = {}) => {
    if (!patientProfileId) {
      throw new Error('Selected patient profile ID is required to load dashboard summary');
    }

    const res = await api.get('/dashboard/summary', {
      params: { patientProfileId },
      ...(signal ? { signal } : {})
    });
    return res.data;
  }
};
