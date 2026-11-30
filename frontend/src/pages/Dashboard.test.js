import { render, screen, waitFor } from '@testing-library/react';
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

test('renders unavailable assessment state instead of fabricated 28% risk score', async () => {
  dashboardService.getSummary.mockResolvedValue({
    success: true,
    data: {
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
      riskTrend: []
    }
  });

  render(<Dashboard />);

  await waitFor(() => {
    expect(screen.getByText('N/A')).toBeInTheDocument();
  });

  expect(screen.getByText('Assessment Pending')).toBeInTheDocument();
  expect(screen.getByText('No Disease Risk Assessment Available')).toBeInTheDocument();
  expect(screen.queryByText('28%')).not.toBeInTheDocument();
  expect(screen.queryByText('Optimal / Low Risk')).not.toBeInTheDocument();
});
