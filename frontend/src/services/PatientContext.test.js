import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import {
  PatientProvider,
  usePatient,
  SELECTED_PATIENT_STORAGE_KEY
} from './PatientContext';
import { useAuth } from './AuthContext';
import { patientService } from './patientService';

jest.mock('./AuthContext', () => ({
  useAuth: jest.fn()
}));

jest.mock('./patientService', () => ({
  patientService: {
    getPatients: jest.fn()
  }
}));

const sampleSelf = {
  _id: '673cf9010000000000000001',
  name: 'Owner Self',
  relationship: 'self',
  age: 36,
  gender: 'male',
  bloodGroup: 'O+',
  isActive: true
};

const sampleSpouse = {
  _id: '673cf9010000000000000002',
  name: 'Spouse Member',
  relationship: 'spouse',
  age: 34,
  gender: 'female',
  bloodGroup: 'A+',
  isActive: true
};

const sampleArchived = {
  _id: '673cf9010000000000000003',
  name: 'Archived Member',
  relationship: 'other',
  isActive: false
};

const PatientConsumer = () => {
  const {
    patients,
    selectedPatientId,
    selectedPatient,
    loading,
    error,
    selectPatient,
    refreshPatients
  } = usePatient();

  return (
    <div>
      <span data-testid="loading">{String(loading)}</span>
      <span data-testid="error">{error || 'none'}</span>
      <span data-testid="count">{String(patients.length)}</span>
      <span data-testid="selected-id">{selectedPatientId || 'none'}</span>
      <span data-testid="selected-name">{selectedPatient?.name || 'none'}</span>
      <button type="button" onClick={() => selectPatient(sampleSpouse._id)}>
        Select Spouse
      </button>
      <button type="button" onClick={() => selectPatient(sampleArchived._id)}>
        Select Archived
      </button>
      <button type="button" onClick={() => selectPatient('unowned-foreign-id')}>
        Select Unowned
      </button>
      <button type="button" onClick={() => refreshPatients()}>
        Retry Load
      </button>
    </div>
  );
};

describe('PatientContext', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    useAuth.mockReturnValue({
      isAuthenticated: true,
      loading: false,
      token: 'valid-token',
      user: { id: 'owner-1', name: 'Owner Self' }
    });
  });

  test('defaults to Self profile when no stored selection exists and persists new selection across refresh', async () => {
    patientService.getPatients.mockResolvedValue({
      success: true,
      data: { patients: [sampleSpouse, sampleSelf] }
    });

    const { unmount } = render(
      <PatientProvider>
        <PatientConsumer />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(sampleSelf._id);
    });
    expect(localStorage.getItem(SELECTED_PATIENT_STORAGE_KEY)).toBe(sampleSelf._id);

    // Select spouse
    fireEvent.click(screen.getByRole('button', { name: 'Select Spouse' }));
    expect(screen.getByTestId('selected-id')).toHaveTextContent(sampleSpouse._id);
    expect(localStorage.getItem(SELECTED_PATIENT_STORAGE_KEY)).toBe(sampleSpouse._id);

    // Simulate page refresh by remounting provider
    unmount();
    render(
      <PatientProvider>
        <PatientConsumer />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(sampleSpouse._id);
    });
    expect(screen.getByTestId('selected-name')).toHaveTextContent('Spouse Member');
  });

  test('falls back to Self profile when stored ID is invalid or archived and ignores archived/unowned selection attempts', async () => {
    localStorage.setItem(SELECTED_PATIENT_STORAGE_KEY, sampleArchived._id);
    patientService.getPatients.mockResolvedValue({
      success: true,
      data: { patients: [sampleSelf, sampleSpouse, sampleArchived] }
    });

    render(
      <PatientProvider>
        <PatientConsumer />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('count')).toHaveTextContent('2');
    });

    // Stored archived ID falls back to Self
    expect(screen.getByTestId('selected-id')).toHaveTextContent(sampleSelf._id);
    expect(localStorage.getItem(SELECTED_PATIENT_STORAGE_KEY)).toBe(sampleSelf._id);

    // Attempt selecting archived or unowned ID must not change selection
    fireEvent.click(screen.getByRole('button', { name: 'Select Archived' }));
    expect(screen.getByTestId('selected-id')).toHaveTextContent(sampleSelf._id);

    fireEvent.click(screen.getByRole('button', { name: 'Select Unowned' }));
    expect(screen.getByTestId('selected-id')).toHaveTextContent(sampleSelf._id);
  });

  test('handles API failure cleanly and allows retry recovery', async () => {
    patientService.getPatients
      .mockRejectedValueOnce({ response: { data: { message: 'Service temporarily down' } } })
      .mockResolvedValueOnce({
        success: true,
        data: { patients: [sampleSelf, sampleSpouse] }
      });

    render(
      <PatientProvider>
        <PatientConsumer />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('error')).toHaveTextContent('Service temporarily down');
    });
    expect(screen.getByTestId('selected-id')).toHaveTextContent('none');

    fireEvent.click(screen.getByRole('button', { name: 'Retry Load' }));

    await waitFor(() => {
      expect(screen.getByTestId('selected-id')).toHaveTextContent(sampleSelf._id);
    });
    expect(screen.getByTestId('error')).toHaveTextContent('none');
  });

  test('clears patients and stored selection when user is unauthenticated', async () => {
    localStorage.setItem(SELECTED_PATIENT_STORAGE_KEY, sampleSpouse._id);
    useAuth.mockReturnValue({
      isAuthenticated: false,
      loading: false,
      token: null,
      user: null
    });

    render(
      <PatientProvider>
        <PatientConsumer />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('count')).toHaveTextContent('0');
    });
    expect(patientService.getPatients).not.toHaveBeenCalled();
    expect(localStorage.getItem(SELECTED_PATIENT_STORAGE_KEY)).toBeNull();
  });
});
