import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route, Navigate } from 'react-router-dom';
import Profile from './Profile';
import Login from './Login';
import Dashboard from './Dashboard';
import { AuthProvider, useAuth } from '../services/AuthContext';
import { PatientProvider } from '../services/PatientContext';
import { authService } from '../services/authService';
import api from '../services/api';

jest.mock('../services/api', () => {
  const actualAxios = jest.requireActual('axios');
  const instance = actualAxios.create();
  instance.get = jest.fn();
  instance.put = jest.fn();
  instance.post = jest.fn();
  instance.patch = jest.fn();
  instance.delete = jest.fn();
  return {
    __esModule: true,
    default: instance
  };
});

const sampleUser = {
  _id: '673cf9010000000000000001',
  name: 'Fictional Owner',
  email: 'owner@example.com',
  age: 38,
  gender: 'female',
  bloodGroup: 'A+'
};

const TestProtectedRoute = ({ children }) => {
  const { isAuthenticated, loading } = useAuth();
  if (loading) return <div>Loading session...</div>;
  return isAuthenticated ? children : <Navigate to="/login" replace />;
};

const renderArchiveFlow = (initialPath = '/profile') =>
  render(
    <AuthProvider>
      <PatientProvider>
        <MemoryRouter useTransitions={false} initialEntries={[initialPath]}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route
              path="/profile"
              element={
                <TestProtectedRoute>
                  <Profile />
                </TestProtectedRoute>
              }
            />
            <Route
              path="/"
              element={
                <TestProtectedRoute>
                  <Dashboard />
                </TestProtectedRoute>
              }
            />
          </Routes>
        </MemoryRouter>
      </PatientProvider>
    </AuthProvider>
  );

const mockAuthenticatedProfileGets = () => {
  api.get.mockImplementation((url) => {
    if (url === '/patients') {
      return Promise.resolve({
        data: {
          success: true,
          data: {
            patients: [
              {
                _id: '673cf9010000000000000011',
                name: sampleUser.name,
                relationship: 'self',
                isActive: true
              }
            ]
          }
        }
      });
    }
    if (url === '/patients/archived') {
      return Promise.resolve({
        data: { success: true, data: { patients: [] } }
      });
    }
    return Promise.resolve({
      data: { success: true, data: { user: sampleUser } }
    });
  });
};

describe('Archive Account & Self-Reactivation UI Flows', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  test('renders Archive Account section distinctly, opens/closes accessible dialog, and validates password + confirmation checkbox', async () => {
    localStorage.setItem('token', 'valid-jwt-token');
    localStorage.setItem('user', JSON.stringify(sampleUser));
    mockAuthenticatedProfileGets();

    renderArchiveFlow('/profile');

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /^Archive Account$/i })).toBeInTheDocument();
    });

    // Both Archive Account (warning) and Delete Account (danger) are present distinctly
    expect(screen.getByRole('heading', { name: /Account Settings & Danger Zone/i })).toBeInTheDocument();
    const archiveTrigger = screen.getByRole('button', { name: /^Archive Account$/i });
    fireEvent.click(archiveTrigger);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'archive-account-dialog-title');
    expect(dialog).toHaveAttribute('aria-describedby', 'archive-account-dialog-desc');
    expect(screen.getByText(/family patient profiles and health data remain preserved/i)).toBeInTheDocument();

    const passwordInput = screen.getByLabelText(/Current Password/i);
    const confirmCheckbox = screen.getByRole('checkbox');
    const submitBtn = screen.getByRole('button', { name: /Archive My Account/i });

    expect(submitBtn).toBeDisabled();

    // Password alone keeps submit disabled until confirmation checkbox is checked
    fireEvent.change(passwordInput, { target: { value: 'ValidPassword123' } });
    expect(submitBtn).toBeDisabled();

    // Over 72 UTF-8 bytes disables submit with error feedback
    const over72 = `A1${'🔒'.repeat(18)}`;
    fireEvent.change(passwordInput, { target: { value: over72 } });
    fireEvent.click(confirmCheckbox);
    expect(screen.getByText(/Password cannot exceed 72 bytes in UTF-8 encoding/i)).toBeInTheDocument();
    expect(submitBtn).toBeDisabled();

    // Valid password + checkbox enables submit
    fireEvent.change(passwordInput, { target: { value: 'ValidPassword123' } });
    expect(submitBtn).toBeEnabled();

    // Close via Escape and Cancel
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(archiveTrigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('calls PATCH /api/auth/archive-account, prevents duplicate submits, clears storage, and redirects to /login with status', async () => {
    localStorage.setItem('token', 'pre-archive-token');
    localStorage.setItem('user', JSON.stringify(sampleUser));
    localStorage.setItem('selectedPatientProfileId', '673cf9010000000000000011');

    mockAuthenticatedProfileGets();

    let resolveArchive;
    api.patch.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveArchive = resolve;
        })
    );

    renderArchiveFlow('/profile');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Archive Account$/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Archive Account$/i }));
    fireEvent.change(screen.getByLabelText(/Current Password/i), {
      target: { value: 'OwnerPassword123' }
    });
    fireEvent.click(screen.getByRole('checkbox'));

    const submitBtn = screen.getByRole('button', { name: /Archive My Account/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(api.patch).toHaveBeenCalledTimes(1);
    expect(api.patch).toHaveBeenCalledWith('/auth/archive-account', {
      currentPassword: 'OwnerPassword123'
    });
    expect(screen.getByRole('button', { name: /Archiving Account/i })).toBeDisabled();

    resolveArchive({
      data: {
        success: true,
        message: 'Account archived'
      }
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sign In/i })).toBeInTheDocument();
    });

    expect(screen.getByRole('status')).toHaveTextContent(
      /Your account has been archived/i
    );
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();
    expect(localStorage.getItem('selectedPatientProfileId')).toBeNull();
  });

  test('keeps Archive dialog open and preserves session when password is incorrect', async () => {
    localStorage.setItem('token', 'valid-jwt-token');
    localStorage.setItem('user', JSON.stringify(sampleUser));

    mockAuthenticatedProfileGets();
    api.patch.mockRejectedValueOnce({
      response: {
        status: 401,
        data: { message: 'Current password is incorrect' }
      }
    });

    renderArchiveFlow('/profile');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Archive Account$/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Archive Account$/i }));
    fireEvent.change(screen.getByLabelText(/Current Password/i), {
      target: { value: 'WrongPassword123' }
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Archive My Account/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The current password you entered is incorrect. Please try again.'
      );
    });

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText(/Current Password/i)).toHaveValue('');
    expect(localStorage.getItem('token')).toBe('valid-jwt-token');
    expect(authService.getCurrentUser()).not.toBeNull();
  });

  test('validates reactivation inputs, calls POST /api/auth/reactivate-account once, stores fresh JWT, updates AuthContext, and redirects to dashboard', async () => {
    const reactivatedUser = {
      id: sampleUser._id,
      name: sampleUser.name,
      email: sampleUser.email,
      age: 38,
      gender: 'female',
      bloodGroup: 'A+'
    };

    let resolveReactivate;
    api.post.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveReactivate = resolve;
        })
    );
    api.get.mockImplementation((url) => {
      if (url === '/interactions/summary') {
        return Promise.resolve({
          headers: {},
          data: { success: true, data: { prescriptions: [] } }
        });
      }
      if (url === '/patients') {
        return Promise.resolve({
          data: {
            success: true,
            data: {
              patients: [
                {
                  _id: '673cf9010000000000000011',
                  name: reactivatedUser.name,
                  relationship: 'self',
                  isActive: true
                }
              ]
            }
          }
        });
      }
      return Promise.resolve({
        data: {
          success: true,
          data: {
            user: reactivatedUser,
            patient: {
              _id: '673cf9010000000000000011',
              name: reactivatedUser.name,
              relationship: 'self',
              age: 38,
              gender: 'female',
              bloodGroup: 'A+',
              allergies: [],
              chronicConditions: []
            },
            stats: {
              totalPrescriptions: 0,
              totalLabReports: 0,
              drugInteractionsDetected: 0,
              latestRiskScore: null
            },
            latestAssessment: null,
            assessmentStatus: { available: false, message: 'No disease risk assessment has been generated yet.' },
            riskTrend: [],
            healthRoadmapSummary: [],
            roadmapStatus: { available: false, message: 'No personalized health roadmap has been generated yet.' },
            recentRecords: []
          }
        }
      });
    });

    renderArchiveFlow('/login');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Reactivate archived account/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Reactivate archived account/i }));
    expect(screen.getByRole('heading', { name: /Reactivate archived account/i })).toBeInTheDocument();

    // Validation: invalid email & missing password
    fireEvent.change(screen.getByLabelText(/Email Address/i), { target: { value: 'invalid-email' } });
    fireEvent.click(screen.getByRole('button', { name: /^Reactivate Account$/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/valid registered email/i);
    expect(api.post).not.toHaveBeenCalled();

    // Validation: missing password
    fireEvent.change(screen.getByLabelText(/Email Address/i), { target: { value: 'owner@example.com' } });
    fireEvent.click(screen.getByRole('button', { name: /^Reactivate Account$/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/enter your account password/i);
    expect(api.post).not.toHaveBeenCalled();

    // Valid submit & prevent duplicate submissions
    fireEvent.change(screen.getByLabelText(/Email Address/i), { target: { value: '  OWNER@Example.com ' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'OwnerPassword123' } });

    const reactivateSubmitBtn = screen.getByRole('button', { name: /^Reactivate Account$/i });
    fireEvent.click(reactivateSubmitBtn);
    fireEvent.click(reactivateSubmitBtn);

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(api.post).toHaveBeenCalledWith('/auth/reactivate-account', {
      email: 'owner@example.com',
      password: 'OwnerPassword123'
    });
    expect(screen.getByRole('button', { name: /Reactivating/i })).toBeDisabled();

    resolveReactivate({
      data: {
        success: true,
        message: 'Account reactivated successfully',
        data: {
          user: reactivatedUser,
          token: 'fresh-reactivated-jwt'
        }
      }
    });

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Fictional Owner/i)).toBeInTheDocument();
    });

    expect(screen.getByText(/Your account has been reactivated/i).closest('[role="status"]')).toBeInTheDocument();
    expect(localStorage.getItem('token')).toBe('fresh-reactivated-jwt');
    expect(JSON.parse(localStorage.getItem('user')).email).toBe('owner@example.com');
  });

  test('displays safe errors on invalid reactivation credentials and already-active responses without leaking archive state', async () => {
    api.post
      .mockRejectedValueOnce({
        response: {
          status: 401,
          data: { message: 'Invalid email or password' }
        }
      })
      .mockRejectedValueOnce({
        response: {
          status: 400,
          data: { message: 'Account is already active. Please sign in.' }
        }
      });

    renderArchiveFlow('/login');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Reactivate archived account/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Reactivate archived account/i }));
    fireEvent.change(screen.getByLabelText(/Email Address/i), { target: { value: 'owner@example.com' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'WrongPassword123' } });

    fireEvent.click(screen.getByRole('button', { name: /^Reactivate Account$/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Invalid email or password. Please check your credentials and try again.'
      );
    });
    expect(localStorage.getItem('token')).toBeNull();

    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'ValidPassword123' } });
    fireEvent.click(screen.getByRole('button', { name: /^Reactivate Account$/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Your account is already active. Please sign in normally.'
      );
    });
    expect(localStorage.getItem('token')).toBeNull();
  });

  test('blocks archived accounts with an old localStorage token from entering protected routes', async () => {
    localStorage.setItem('token', 'old-archived-jwt');
    localStorage.setItem('user', JSON.stringify(sampleUser));

    api.get.mockRejectedValueOnce({
      response: {
        status: 401,
        data: { message: 'Account is archived. Please reactivate your account to continue.' }
      }
    });

    renderArchiveFlow('/profile');

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sign In/i })).toBeInTheDocument();
    });

    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();
    expect(screen.queryByRole('heading', { name: /Patient Profile/i })).not.toBeInTheDocument();
  });
});
