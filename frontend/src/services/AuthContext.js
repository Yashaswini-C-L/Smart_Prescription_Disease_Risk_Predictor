import React, { createContext, useContext, useState, useEffect } from 'react';
import { authService } from '../services/authService';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(authService.getCurrentUser());
  const [token, setToken] = useState(localStorage.getItem('token'));
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const initializeAuth = async () => {
      const storedToken = localStorage.getItem('token');
      if (storedToken) {
        try {
          const profileRes = await authService.getProfile();
          if (
            profileRes?.success &&
            profileRes?.data?.user &&
            profileRes.data.user.isActive !== false
          ) {
            setUser(profileRes.data.user);
          } else {
            authService.logout();
            setUser(null);
            setToken(null);
          }
        } catch (error) {
          authService.logout();
          setUser(null);
          setToken(null);
        }
      }
      setLoading(false);
    };

    initializeAuth();

    // Listen for cross-tab or interceptor session expiration events
    const handleAuthExpired = () => {
      authService.logout();
      setUser(null);
      setToken(null);
    };

    window.addEventListener('auth:expired', handleAuthExpired);
    return () => window.removeEventListener('auth:expired', handleAuthExpired);
  }, []);

  const login = async (credentials) => {
    const res = await authService.login(credentials);
    if (res.success && res.data) {
      setUser(res.data.user);
      setToken(res.data.token);
    }
    return res;
  };

  const register = async (userData) => {
    const res = await authService.register(userData);
    if (res.success && res.data) {
      setUser(res.data.user);
      setToken(res.data.token);
    }
    return res;
  };

  const updateProfile = async (profileData) => {
    const res = await authService.updateProfile(profileData);
    if (res.success && res.data?.user) {
      setUser(res.data.user);
    }
    return res;
  };

  const deleteAccount = async ({ currentPassword, confirmation }) => {
    const res = await authService.deleteAccount({ currentPassword, confirmation });
    if (res?.success) {
      authService.logout();
      setUser(null);
      setToken(null);
    }
    return res;
  };

  const archiveAccount = async ({ currentPassword }) => {
    const res = await authService.archiveAccount({ currentPassword });
    if (res?.success) {
      authService.logout();
      setUser(null);
      setToken(null);
    }
    return res;
  };

  const reactivateAccount = async ({ email, password }) => {
    const res = await authService.reactivateAccount({ email, password });
    if (res?.success && res?.data) {
      setUser(res.data.user);
      setToken(res.data.token);
    }
    return res;
  };

  const logout = () => {
    authService.logout();
    setUser(null);
    setToken(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        loading,
        isAuthenticated: !!token,
        login,
        register,
        updateProfile,
        deleteAccount,
        archiveAccount,
        reactivateAccount,
        logout
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
