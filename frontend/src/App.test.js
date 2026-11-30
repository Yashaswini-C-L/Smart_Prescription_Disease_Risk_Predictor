import { render, screen, waitFor } from '@testing-library/react';
import App from './App.jsx';
import { authService, dashboardService } from './services/authService';

jest.mock('./services/authService', () => ({
  authService: {
    getCurrentUser: jest.fn(),
    getProfile: jest.fn(),
    login: jest.fn(),
    register: jest.fn(),
    updateProfile: jest.fn(),
    logout: jest.fn()
  },
  dashboardService: {
    getSummary: jest.fn()
  }
}));

describe('App & ProtectedRoute', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    window.history.pushState({}, '', '/');
  });

  test('renders Smart Prescription authentication portal header', async () => {
    authService.getCurrentUser.mockReturnValue(null);
    render(<App />);
    const portalHeading = await screen.findByText(/Smart Prescription/i);
    expect(portalHeading).toBeInTheDocument();
  });

  test('ProtectedRoute redirects unauthenticated users to Login page', async () => {
    authService.getCurrentUser.mockReturnValue(null);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sign In/i })).toBeInTheDocument();
    });
    expect(window.location.pathname).toBe('/login');
  });

  test('ProtectedRoute allows authenticated users to access protected Dashboard content', async () => {
    localStorage.setItem('token', 'valid-session-token');
    const mockUser = {
      id: '673cf9010000000000000001',
      name: 'Fictional Patient',
      email: 'patient@example.com'
    };
    authService.getCurrentUser.mockReturnValue(mockUser);
    authService.getProfile.mockResolvedValue({
      success: true,
      data: { user: mockUser }
    });
    dashboardService.getSummary.mockResolvedValue({
      success: true,
      data: {
        user: mockUser,
        stats: {
          totalPrescriptions: 0,
          totalLabReports: 0,
          activeMedicationsCount: 0,
          drugInteractionsDetected: 0
        },
        latestAssessment: null,
        assessmentStatus: { available: false, message: 'No disease risk assessment has been generated yet.' },
        riskTrend: [],
        recentRecords: [],
        healthRoadmapSummary: [],
        roadmapStatus: { available: false, message: 'No personalized health roadmap has been generated yet.' }
      }
    });

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Fictional Patient/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Patient Profile Summary')).toBeInTheDocument();
  });
});
