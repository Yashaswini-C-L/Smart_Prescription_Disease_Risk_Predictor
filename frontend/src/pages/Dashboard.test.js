import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Dashboard from './Dashboard';
import { dashboardService } from '../services/authService';

jest.mock('../services/AuthContext', () => ({
  useAuth: () => ({
    user: { id: '673cf9010000000000000001', name: 'Fictional Patient', email: 'patient@example.com' }
  })
}));

jest.mock('../services/authService', () => ({
  dashboardService: {
    getSummary: jest.fn()
  }
}));

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>
  );

const unavailableDashboardPayload = {
  success: true,
  data: {
    user: {
      id: '673cf9010000000000000001',
      name: 'Fictional Patient',
      email: 'patient@example.com',
      age: 42,
      gender: 'female',
      bloodGroup: 'A+',
      allergies: ['Penicillin'],
      chronicConditions: ['Hypertension']
    },
    stats: {
      totalPrescriptions: 0,
      totalLabReports: 0,
      activeMedicationsCount: 0,
      drugInteractionsDetected: 0
    },
    latestAssessment: null,
    assessmentStatus: {
      available: false,
      message: 'No disease risk assessment has been generated yet.'
    },
    riskTrend: [],
    recentRecords: [],
    healthRoadmapSummary: [],
    roadmapStatus: {
      available: false,
      message: 'No personalized health roadmap has been generated yet.'
    }
  }
};

describe('Dashboard Page Data Handling & UX', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders loading state while dashboard summary is being fetched', () => {
    dashboardService.getSummary.mockReturnValue(new Promise(() => {}));

    renderDashboard();

    expect(screen.getByText('Loading patient dashboard...')).toBeInTheDocument();
    expect(screen.queryByText('Patient Profile Summary')).not.toBeInTheDocument();
  });

  test('renders patient profile summary and explicit unavailable states without fabricated data', async () => {
    dashboardService.getSummary.mockResolvedValue(unavailableDashboardPayload);

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('N/A')).toBeInTheDocument();
    });

    // Real profile summary fields
    expect(screen.getByText('Patient Profile Summary')).toBeInTheDocument();
    expect(screen.getByText('42 years')).toBeInTheDocument();
    expect(screen.getByText('Female')).toBeInTheDocument();
    expect(screen.getByText('A+')).toBeInTheDocument();
    expect(screen.getByText('Penicillin')).toBeInTheDocument();
    expect(screen.getByText('Hypertension')).toBeInTheDocument();

    // Unavailable risk & roadmap states
    expect(screen.getByText('Assessment Pending')).toBeInTheDocument();
    expect(screen.getByText('No Disease Risk Assessment Available')).toBeInTheDocument();
    expect(screen.getByText('No Personalized Roadmap Available')).toBeInTheDocument();
    expect(screen.getByText('No medical records uploaded yet')).toBeInTheDocument();

    // Ensure fabricated values are absent
    expect(screen.queryByText('28%')).not.toBeInTheDocument();
    expect(screen.queryByText('Optimal / Low Risk')).not.toBeInTheDocument();
    expect(screen.queryByText('Last visit recorded: None')).not.toBeInTheDocument();
    expect(screen.queryByText('Fasting Blood Sugar (FBS)')).not.toBeInTheDocument();
  });

  test('renders user-friendly error state and retries successfully on Retry click', async () => {
    dashboardService.getSummary
      .mockRejectedValueOnce({
        response: { data: { message: 'Service temporarily unavailable' } }
      })
      .mockResolvedValueOnce(unavailableDashboardPayload);

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText('Failed to Load Dashboard')).toBeInTheDocument();
    });
    expect(screen.getByText('Service temporarily unavailable')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.getByText('Patient Profile Summary')).toBeInTheDocument();
    });
    expect(dashboardService.getSummary).toHaveBeenCalledTimes(2);
  });
});
