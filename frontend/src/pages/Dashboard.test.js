import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Dashboard from './Dashboard';
import { dashboardService } from '../services/authService';
import { interactionService } from '../services/interactionService';
import { usePatient, PatientProvider } from '../services/PatientContext';
import { useAuth } from '../services/AuthContext';
import { patientService } from '../services/patientService';

jest.mock('../services/AuthContext', () => ({
  useAuth: jest.fn()
}));

jest.mock('../services/authService', () => ({
  dashboardService: {
    getSummary: jest.fn()
  }
}));

jest.mock('../services/interactionService', () => ({
  interactionService: { summary: jest.fn() }
}));

jest.mock('../services/patientService', () => ({
  patientService: {
    getPatients: jest.fn()
  }
}));

jest.mock('../services/PatientContext', () => {
  const actual = jest.requireActual('../services/PatientContext');
  return {
    ...actual,
    usePatient: jest.fn()
  };
});

const SELF_ID = '673cf9010000000000000011';
const DAUGHTER_ID = '673cf9010000000000000022';
const SON_ID = '673cf9010000000000000033';

const ownerUser = {
  id: '673cf9010000000000000001',
  name: 'Owner Account User',
  email: 'owner@example.com',
  age: 65,
  gender: 'male',
  bloodGroup: 'AB-',
  allergies: ['OwnerOnlyAllergy'],
  chronicConditions: ['OwnerOnlyCondition']
};

const buildSummaryResponse = (patientOverrides) => ({
  success: true,
  data: {
    user: {
      id: ownerUser.id,
      name: ownerUser.name,
      email: ownerUser.email
    },
    patient: {
      _id: SELF_ID,
      name: 'Fictional Self',
      relationship: 'self',
      age: 42,
      dateOfBirth: null,
      gender: 'female',
      bloodGroup: 'A+',
      allergies: ['Penicillin'],
      chronicConditions: ['Hypertension'],
      ...patientOverrides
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
});

const renderDashboard = () =>
  render(
    <MemoryRouter>
      <Dashboard />
    </MemoryRouter>
  );

describe('Dashboard Page Data Handling, Patient Context & Switch Safety', () => {
  const refreshPatientsMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    interactionService.summary.mockResolvedValue({ data: { prescriptions: [] } });
    localStorage.clear();
    useAuth.mockReturnValue({
      isAuthenticated: true,
      loading: false,
      token: 'tok',
      user: ownerUser
    });
    usePatient.mockReturnValue({
      selectedPatientId: SELF_ID,
      selectedPatient: {
        _id: SELF_ID,
        name: 'Fictional Self',
        relationship: 'self'
      },
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });
  });

  test('loads the selected profile’s interaction summary instead of displaying the placeholder count', async () => {
    dashboardService.getSummary.mockResolvedValue(buildSummaryResponse());
    renderDashboard();

    expect(await screen.findByText('No saved prescriptions found for this patient profile.')).toBeInTheDocument();
    expect(interactionService.summary).toHaveBeenCalledWith(SELF_ID, expect.objectContaining({
      signal: expect.any(Object)
    }));
    expect(screen.queryByText('Active Interactions')).not.toBeInTheDocument();
  });

  test('waits until PatientContext finishes loading before fetching dashboard summary and avoids fetch when no patient is selected', () => {
    usePatient.mockReturnValue({
      selectedPatientId: null,
      selectedPatient: null,
      loading: true,
      error: '',
      refreshPatients: refreshPatientsMock
    });

    const { rerender } = renderDashboard();
    expect(screen.getByText('Loading patient dashboard...')).toBeInTheDocument();
    expect(dashboardService.getSummary).not.toHaveBeenCalled();

    // Finishes loading with no active patient profile
    usePatient.mockReturnValue({
      selectedPatientId: null,
      selectedPatient: null,
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });

    rerender(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    );

    expect(screen.getByText('No Active Patient Profile Selected')).toBeInTheDocument();
    expect(dashboardService.getSummary).not.toHaveBeenCalled();
    expect(interactionService.summary).not.toHaveBeenCalled();
  });

  test('renders loading state while dashboard summary is being fetched for selected patient', () => {
    dashboardService.getSummary.mockReturnValue(new Promise(() => {}));

    renderDashboard();

    expect(screen.getByText('Loading patient dashboard...')).toBeInTheDocument();
    expect(screen.queryByText('Patient Profile Summary')).not.toBeInTheDocument();
    expect(dashboardService.getSummary).toHaveBeenCalledWith(
      SELF_ID,
      expect.objectContaining({ signal: expect.any(Object) })
    );
  });

  test('renders verified PatientProfile summary without falling back to account-owner health data or fabricated risk metrics', async () => {
    dashboardService.getSummary.mockResolvedValue(
      buildSummaryResponse({
        _id: DAUGHTER_ID,
        name: 'Diya Patel',
        relationship: 'daughter',
        age: 9,
        gender: 'female',
        bloodGroup: null,
        allergies: [],
        chronicConditions: []
      })
    );

    usePatient.mockReturnValue({
      selectedPatientId: DAUGHTER_ID,
      selectedPatient: { _id: DAUGHTER_ID, name: 'Diya Patel', relationship: 'daughter' },
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });

    renderDashboard();

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Diya Patel/i)).toBeInTheDocument();
    });

    expect(dashboardService.getSummary).toHaveBeenCalledWith(
      DAUGHTER_ID,
      expect.objectContaining({ signal: expect.any(Object) })
    );
    expect(screen.getByTestId('dashboard-patient-relationship')).toHaveTextContent('Daughter');
    expect(screen.getByText('9 years')).toBeInTheDocument();
    expect(screen.getByText('Female')).toBeInTheDocument();
    // Unset family member fields must NOT fall back to owner's AB- / OwnerOnlyAllergy
    expect(screen.getByText('Not set')).toBeInTheDocument();
    expect(screen.getAllByText('None recorded').length).toBe(2);
    expect(screen.queryByText('AB-')).not.toBeInTheDocument();
    expect(screen.queryByText('OwnerOnlyAllergy')).not.toBeInTheDocument();
    expect(screen.queryByText('OwnerOnlyCondition')).not.toBeInTheDocument();

    // Unavailable risk & roadmap states without fabricated data
    expect(screen.getByText('Assessment Pending')).toBeInTheDocument();
    expect(screen.getByText('No Disease Risk Assessment Available')).toBeInTheDocument();
    expect(screen.getByText('No Personalized Roadmap Available')).toBeInTheDocument();
    expect(screen.getByText('No medical records uploaded yet')).toBeInTheDocument();
    expect(screen.queryByText('28%')).not.toBeInTheDocument();
  });

  test('switches cleanly Self -> Daughter -> Son -> Self, immediately clearing previous patient summary', async () => {
    let resolveSon;
    dashboardService.getSummary
      .mockResolvedValueOnce(
        buildSummaryResponse({
          _id: SELF_ID,
          name: 'Fictional Self',
          relationship: 'self',
          age: 42,
          bloodGroup: 'A+',
          allergies: ['Penicillin']
        })
      )
      .mockResolvedValueOnce(
        buildSummaryResponse({
          _id: DAUGHTER_ID,
          name: 'Maya Patel',
          relationship: 'daughter',
          age: 11,
          bloodGroup: 'O+',
          allergies: ['Peanuts']
        })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSon = resolve;
          })
      )
      .mockResolvedValueOnce(
        buildSummaryResponse({
          _id: SELF_ID,
          name: 'Fictional Self',
          relationship: 'self',
          age: 42,
          bloodGroup: 'A+',
          allergies: ['Penicillin']
        })
      );

    const { rerender } = renderDashboard();

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Fictional Self/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Penicillin')).toBeInTheDocument();

    // Switch 1: Self -> Daughter
    usePatient.mockReturnValue({
      selectedPatientId: DAUGHTER_ID,
      selectedPatient: { _id: DAUGHTER_ID, name: 'Maya Patel', relationship: 'daughter' },
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });
    rerender(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Maya Patel/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Peanuts')).toBeInTheDocument();
    expect(screen.queryByText('Penicillin')).not.toBeInTheDocument();

    // Switch 2: Daughter -> Son (pending request: Daughter data must disappear immediately)
    usePatient.mockReturnValue({
      selectedPatientId: SON_ID,
      selectedPatient: { _id: SON_ID, name: 'Kabir Patel', relationship: 'son' },
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });
    rerender(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    );

    expect(screen.getByText('Loading patient dashboard...')).toBeInTheDocument();
    expect(screen.queryByText(/Welcome back, Maya Patel/i)).not.toBeInTheDocument();
    expect(screen.queryByText('Peanuts')).not.toBeInTheDocument();

    resolveSon(
      buildSummaryResponse({
        _id: SON_ID,
        name: 'Kabir Patel',
        relationship: 'son',
        age: 15,
        bloodGroup: 'B+',
        allergies: ['Dust']
      })
    );

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Kabir Patel/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Dust')).toBeInTheDocument();

    // Switch 3: Son -> Back to Self
    usePatient.mockReturnValue({
      selectedPatientId: SELF_ID,
      selectedPatient: { _id: SELF_ID, name: 'Fictional Self', relationship: 'self' },
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });
    rerender(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Fictional Self/i)).toBeInTheDocument();
    });
    expect(screen.getByText('Penicillin')).toBeInTheDocument();
    expect(dashboardService.getSummary).toHaveBeenCalledTimes(4);
  });

  test('aborts in-flight request and ignores stale out-of-order response during rapid patient switching', async () => {
    let resolveDaughter;
    let capturedDaughterSignal;
    let resolveSon;

    dashboardService.getSummary
      .mockImplementationOnce((_id, opts) => {
        capturedDaughterSignal = opts?.signal;
        return new Promise((resolve) => {
          resolveDaughter = resolve;
        });
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSon = resolve;
          })
      );

    usePatient.mockReturnValue({
      selectedPatientId: DAUGHTER_ID,
      selectedPatient: { _id: DAUGHTER_ID, name: 'Maya Patel', relationship: 'daughter' },
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });

    const { rerender } = renderDashboard();
    expect(dashboardService.getSummary).toHaveBeenCalledTimes(1);
    expect(capturedDaughterSignal.aborted).toBe(false);

    // Rapid switch to Son BEFORE Daughter finishes
    usePatient.mockReturnValue({
      selectedPatientId: SON_ID,
      selectedPatient: { _id: SON_ID, name: 'Kabir Patel', relationship: 'son' },
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });
    rerender(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>
    );

    expect(capturedDaughterSignal.aborted).toBe(true);
    expect(dashboardService.getSummary).toHaveBeenCalledTimes(2);

    // Son finishes first
    resolveSon(
      buildSummaryResponse({
        _id: SON_ID,
        name: 'Kabir Patel',
        relationship: 'son',
        age: 15,
        allergies: ['SonAllergy']
      })
    );

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Kabir Patel/i)).toBeInTheDocument();
    });

    // Late Daughter response arrives out of order -> MUST be ignored
    resolveDaughter(
      buildSummaryResponse({
        _id: DAUGHTER_ID,
        name: 'Maya Patel',
        relationship: 'daughter',
        age: 11,
        allergies: ['StaleDaughterAllergy']
      })
    );

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Kabir Patel/i)).toBeInTheDocument();
    });
    expect(screen.queryByText(/Welcome back, Maya Patel/i)).not.toBeInTheDocument();
    expect(screen.queryByText('StaleDaughterAllergy')).not.toBeInTheDocument();
    expect(screen.getByText('SonAllergy')).toBeInTheDocument();
  });

  test('renders user-friendly error state and retries successfully on Retry click', async () => {
    dashboardService.getSummary
      .mockRejectedValueOnce({
        response: { status: 500, data: { message: 'Service temporarily unavailable' } }
      })
      .mockResolvedValueOnce(buildSummaryResponse({ _id: SELF_ID }));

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

  test('preserves selected family member across simulated browser refresh using PatientProvider and localStorage', async () => {
    const actualContext = jest.requireActual('../services/PatientContext');
    usePatient.mockImplementation(actualContext.usePatient);

    localStorage.setItem('selectedPatientProfileId', DAUGHTER_ID);
    patientService.getPatients.mockResolvedValue({
      success: true,
      data: {
        patients: [
          { _id: SELF_ID, name: 'Fictional Self', relationship: 'self', isActive: true },
          { _id: DAUGHTER_ID, name: 'Maya Patel', relationship: 'daughter', isActive: true }
        ]
      }
    });
    dashboardService.getSummary.mockResolvedValue(
      buildSummaryResponse({
        _id: DAUGHTER_ID,
        name: 'Maya Patel',
        relationship: 'daughter',
        age: 11,
        bloodGroup: 'O+'
      })
    );

    render(
      <PatientProvider>
        <MemoryRouter>
          <Dashboard />
        </MemoryRouter>
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Maya Patel/i)).toBeInTheDocument();
    });
    expect(dashboardService.getSummary).toHaveBeenCalledWith(
      DAUGHTER_ID,
      expect.objectContaining({ signal: expect.any(Object) })
    );
    expect(localStorage.getItem('selectedPatientProfileId')).toBe(DAUGHTER_ID);
  });
});
