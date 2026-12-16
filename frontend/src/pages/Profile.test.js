import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import Profile from './Profile';
import Navbar from '../components/Navbar';
import Sidebar from '../components/Sidebar';
import { PatientProvider, usePatient } from '../services/PatientContext';
import { useAuth } from '../services/AuthContext';
import { patientService } from '../services/patientService';
import { authService } from '../services/authService';

jest.mock('../services/AuthContext', () => ({
  useAuth: jest.fn()
}));

jest.mock('../services/patientService', () => ({
  patientService: {
    getPatients: jest.fn(),
    getArchivedPatients: jest.fn(),
    createPatient: jest.fn(),
    updatePatient: jest.fn(),
    archivePatient: jest.fn(),
    restorePatient: jest.fn()
  }
}));

jest.mock('../services/authService', () => ({
  authService: {
    getProfile: jest.fn(),
    updateProfile: jest.fn()
  }
}));

const OWNER_ID = '673cf9010000000000000001';
const SELF_ID = '673cf9010000000000000011';
const DAUGHTER_ID = '673cf9010000000000000022';

const ownerUser = {
  _id: OWNER_ID,
  id: OWNER_ID,
  name: 'Account Owner Login Name',
  email: 'owner@example.com',
  age: 60,
  gender: 'female',
  bloodGroup: 'AB-',
  allergies: ['OwnerOnlyLegacyAllergy'],
  chronicConditions: ['OwnerOnlyLegacyCondition']
};

const sampleSelfPatient = {
  _id: SELF_ID,
  accountOwnerId: OWNER_ID,
  name: 'Asha Self Patient',
  relationship: 'self',
  age: 42,
  dateOfBirth: '1984-04-12T00:00:00.000Z',
  gender: 'female',
  bloodGroup: 'A+',
  contactNumber: '+91 90000 00001',
  address: '100 Sample Clinic Road, Test City',
  allergies: ['Penicillin', 'Sulfa drugs'],
  chronicConditions: ['Hypertension'],
  isActive: true
};

const sampleDaughterPatient = {
  _id: DAUGHTER_ID,
  accountOwnerId: OWNER_ID,
  name: 'Maya Daughter Patient',
  relationship: 'daughter',
  age: 11,
  dateOfBirth: '2015-08-20T00:00:00.000Z',
  gender: 'female',
  bloodGroup: 'O+',
  contactNumber: '+91 90000 00002',
  address: '200 Family Lane, Test City',
  allergies: ['Peanuts'],
  chronicConditions: ['Asthma'],
  isActive: true
};

// Test helper to switch active patient inside live PatientProvider
const PatientSwitchControls = () => {
  const { patients, selectPatient } = usePatient();
  return (
    <div data-testid="test-patient-switcher">
      {patients.map((p) => (
        <button
          key={p._id}
          type="button"
          onClick={() => selectPatient(p._id)}
        >
          Switch to {p.name}
        </button>
      ))}
    </div>
  );
};

const LocationObserver = () => {
  const location = useLocation();
  return (
    <div data-testid="location-observer">
      {location.pathname}|{location.state?.successMessage || ''}
    </div>
  );
};

describe('Profile Page — Phase D Selected-Patient Profile & Owner Account Separation', () => {
  let mockAuthUpdateProfile;
  let mockArchiveAccount;
  let mockDeleteAccount;

  const renderProfileWithProviders = ({
    withGlobalChrome = false,
    withSwitcher = false
  } = {}) =>
    render(
      <MemoryRouter initialEntries={['/profile']}>
        <PatientProvider>
          {withGlobalChrome && (
            <>
              <Navbar pageTitle="Patient Profile" onMenuClick={jest.fn()} />
              <Sidebar isOpen={false} onClose={jest.fn()} />
            </>
          )}
          {withSwitcher && <PatientSwitchControls />}
          <Routes>
            <Route path="/profile" element={<Profile />} />
            <Route path="/login" element={<LocationObserver />} />
          </Routes>
        </PatientProvider>
      </MemoryRouter>
    );

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();

    mockAuthUpdateProfile = jest.fn();
    mockArchiveAccount = jest.fn().mockResolvedValue({ success: true });
    mockDeleteAccount = jest.fn().mockResolvedValue({ success: true });

    useAuth.mockReturnValue({
      user: ownerUser,
      token: 'valid-jwt-token',
      isAuthenticated: true,
      loading: false,
      logout: jest.fn(),
      updateProfile: mockAuthUpdateProfile,
      archiveAccount: mockArchiveAccount,
      deleteAccount: mockDeleteAccount
    });

    patientService.getPatients.mockResolvedValue({
      success: true,
      data: { patients: [sampleSelfPatient, sampleDaughterPatient] }
    });
    patientService.getArchivedPatients.mockResolvedValue({
      success: true,
      data: { patients: [] }
    });
  });

  test('shows loading state while PatientContext is initializing and prevents premature editing', () => {
    patientService.getPatients.mockReturnValue(new Promise(() => {}));

    renderProfileWithProviders();

    expect(screen.getByText('Loading patient profile...')).toBeInTheDocument();
    expect(screen.queryByLabelText(/Full Name/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save Profile Changes/i })).not.toBeInTheDocument();
    expect(patientService.updatePatient).not.toHaveBeenCalled();
  });

  test('renders error state when PatientContext loading fails and recovers on Retry', async () => {
    patientService.getPatients.mockRejectedValueOnce({
      response: { data: { message: 'Unable to reach patient profile server.' } }
    });

    renderProfileWithProviders();

    expect(await screen.findByText('Failed to Load Profile')).toBeInTheDocument();
    expect(screen.getByText('Unable to reach patient profile server.')).toBeInTheDocument();

    patientService.getPatients.mockResolvedValueOnce({
      success: true,
      data: { patients: [sampleSelfPatient] }
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    expect(
      await screen.findByText(/Editing Health Profile: Asha Self Patient \(Self\)/i)
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Asha Self Patient');
  });

  test('views Self health profile, locks Self relationship, and keeps owner email separate', async () => {
    renderProfileWithProviders();

    const banner = await screen.findByTestId('editing-patient-banner');
    expect(banner).toHaveTextContent('Editing Health Profile: Asha Self Patient (Self)');

    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Asha Self Patient');
    expect(screen.getByLabelText(/^Date of Birth/i)).toHaveValue('1984-04-12');
    expect(screen.getByLabelText(/Age \(Years\)/i)).toHaveValue(42);
    expect(screen.getByLabelText(/Biological Gender/i)).toHaveValue('female');
    expect(screen.getByLabelText(/Blood Group/i)).toHaveValue('A+');
    expect(screen.getByLabelText(/Contact Phone/i)).toHaveValue('+91 90000 00001');
    expect(screen.getByLabelText(/Address \/ Location/i)).toHaveValue(
      '100 Sample Clinic Road, Test City'
    );
    expect(screen.getByLabelText(/Known Drug \/ Food Allergies/i)).toHaveValue(
      'Penicillin, Sulfa drugs'
    );
    expect(screen.getByLabelText(/Existing Chronic Conditions/i)).toHaveValue('Hypertension');

    const relationshipInput = screen.getByLabelText(/^Relationship/i);
    expect(relationshipInput).toHaveValue('Self (Account Owner)');
    expect(relationshipInput).toBeDisabled();
    expect(
      screen.getByText(/The primary Self relationship cannot be changed\./i)
    ).toBeInTheDocument();

    const ownerEmailInput = screen.getByLabelText(/Account Owner Email/i);
    expect(ownerEmailInput).toHaveValue('owner@example.com');
    expect(ownerEmailInput).toBeDisabled();
  });

  test('edits selected non-Self family member without mutating owner User record and updates Navbar & Sidebar', async () => {
    localStorage.setItem('selectedPatientProfileId', DAUGHTER_ID);

    const updatedDaughter = {
      ...sampleDaughterPatient,
      name: 'Maya Updated Daughter',
      age: 12,
      bloodGroup: 'O-',
      allergies: ['Peanuts', 'Dust mites'],
      chronicConditions: ['Mild Asthma']
    };

    patientService.updatePatient.mockResolvedValue({
      success: true,
      data: { patient: updatedDaughter }
    });

    renderProfileWithProviders({ withGlobalChrome: true });

    expect(
      await screen.findByText(/Editing Health Profile: Maya Daughter Patient \(Daughter\)/i)
    ).toBeInTheDocument();

    // Ensure Daughter's clinical profile is loaded (NOT owner's legacy health fields)
    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Maya Daughter Patient');
    expect(screen.getByLabelText(/Known Drug \/ Food Allergies/i)).toHaveValue('Peanuts');
    expect(screen.getByLabelText(/Relationship/i)).not.toBeDisabled();
    expect(screen.getByLabelText(/Relationship/i)).toHaveValue('daughter');

    // Owner email stays strictly owner's email
    expect(screen.getByLabelText(/Account Owner Email/i)).toHaveValue('owner@example.com');

    // Verify Navbar & Sidebar currently show Daughter
    expect(screen.getByTestId('navbar-active-patient')).toHaveTextContent('Maya Daughter Patient');
    screen.getAllByTestId('sidebar-active-patient').forEach((el) => {
      expect(el).toHaveTextContent('Maya Daughter Patient');
    });

    fireEvent.change(screen.getByLabelText(/Full Name/i), {
      target: { value: 'Maya Updated Daughter' }
    });
    fireEvent.change(screen.getByLabelText(/Age \(Years\)/i), {
      target: { value: '12' }
    });
    fireEvent.change(screen.getByLabelText(/Blood Group/i), {
      target: { value: 'O-' }
    });
    fireEvent.change(screen.getByLabelText(/Known Drug \/ Food Allergies/i), {
      target: { value: 'Peanuts, Dust mites' }
    });
    fireEvent.change(screen.getByLabelText(/Existing Chronic Conditions/i), {
      target: { value: 'Mild Asthma' }
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Profile Changes/i }));

    await waitFor(() => {
      expect(patientService.updatePatient).toHaveBeenCalledWith(
        DAUGHTER_ID,
        expect.objectContaining({
          name: 'Maya Updated Daughter',
          relationship: 'daughter',
          age: 12,
          bloodGroup: 'O-',
          allergies: ['Peanuts', 'Dust mites'],
          chronicConditions: ['Mild Asthma']
        })
      );
    });

    expect(
      await screen.findByText('Maya Updated Daughter health profile updated successfully')
    ).toBeInTheDocument();

    // Shared PatientContext & global indicators update immediately
    expect(screen.getByTestId('editing-patient-banner')).toHaveTextContent(
      'Editing Health Profile: Maya Updated Daughter (Daughter)'
    );
    expect(screen.getByTestId('navbar-active-patient')).toHaveTextContent('Maya Updated Daughter');
    screen.getAllByTestId('sidebar-active-patient').forEach((el) => {
      expect(el).toHaveTextContent('Maya Updated Daughter');
    });

    // Never touch owner User update endpoint for family profile updates
    expect(authService.updateProfile).not.toHaveBeenCalled();
    expect(mockAuthUpdateProfile).not.toHaveBeenCalled();
  });

  test('updating Self profile goes through PatientContext.updatePatient and updates Navbar & Sidebar', async () => {
    const updatedSelf = {
      ...sampleSelfPatient,
      name: 'Asha Self Updated',
      allergies: ['Penicillin', 'Aspirin']
    };

    patientService.updatePatient.mockResolvedValue({
      success: true,
      data: { patient: updatedSelf }
    });

    renderProfileWithProviders({ withGlobalChrome: true });

    await screen.findByText(/Editing Health Profile: Asha Self Patient \(Self\)/i);

    fireEvent.change(screen.getByLabelText(/Full Name/i), {
      target: { value: 'Asha Self Updated' }
    });
    fireEvent.change(screen.getByLabelText(/Known Drug \/ Food Allergies/i), {
      target: { value: 'Penicillin, Aspirin' }
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Profile Changes/i }));

    await waitFor(() => {
      expect(patientService.updatePatient).toHaveBeenCalledWith(
        SELF_ID,
        expect.objectContaining({
          name: 'Asha Self Updated',
          allergies: ['Penicillin', 'Aspirin']
        })
      );
    });

    // Self relationship payload should NOT attempt changing relationship
    const calledPayload = patientService.updatePatient.mock.calls[0][1];
    expect(calledPayload.relationship).toBeUndefined();

    expect(
      await screen.findByText('Asha Self Updated health profile updated successfully')
    ).toBeInTheDocument();
    expect(screen.getByTestId('navbar-active-patient')).toHaveTextContent('Asha Self Updated');
    screen.getAllByTestId('sidebar-active-patient').forEach((el) => {
      expect(el).toHaveTextContent('Asha Self Updated');
    });

    expect(authService.updateProfile).not.toHaveBeenCalled();
    expect(mockAuthUpdateProfile).not.toHaveBeenCalled();
  });

  test('switches form values cleanly and clears previous alerts when active patient changes while Profile is open', async () => {
    patientService.updatePatient.mockResolvedValue({
      success: true,
      data: { patient: sampleSelfPatient }
    });

    renderProfileWithProviders({ withSwitcher: true });

    await screen.findByText(/Editing Health Profile: Asha Self Patient \(Self\)/i);

    // Save once so a status banner is visible on Self
    fireEvent.click(screen.getByRole('button', { name: /Save Profile Changes/i }));
    expect(
      await screen.findByText('Asha Self Patient health profile updated successfully')
    ).toBeInTheDocument();

    // Switch active patient to Daughter while Profile remains open
    fireEvent.click(screen.getByRole('button', { name: 'Switch to Maya Daughter Patient' }));

    expect(
      await screen.findByText(/Editing Health Profile: Maya Daughter Patient \(Daughter\)/i)
    ).toBeInTheDocument();

    // Form immediately hydrates with Daughter's fields, relationship unlocks, and stale banner disappears
    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Maya Daughter Patient');
    expect(screen.getByLabelText(/Blood Group/i)).toHaveValue('O+');
    expect(screen.getByLabelText(/Known Drug \/ Food Allergies/i)).toHaveValue('Peanuts');
    expect(screen.getByLabelText(/Relationship/i)).not.toBeDisabled();
    expect(
      screen.queryByText('Asha Self Patient health profile updated successfully')
    ).not.toBeInTheDocument();
  });

  test('validates required fields and displays safe error while keeping entered values on API failure', async () => {
    renderProfileWithProviders();

    await screen.findByLabelText(/Full Name/i);

    // Client-side validation: empty name
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Profile Changes/i }));

    expect(
      await screen.findByText('Please fix the highlighted fields before saving.')
    ).toBeInTheDocument();
    expect(patientService.updatePatient).not.toHaveBeenCalled();

    // API failure test: restore valid name and simulate server error
    patientService.updatePatient.mockRejectedValueOnce({
      response: { status: 400, data: { message: 'Blood group selection is invalid.' } }
    });

    fireEvent.change(screen.getByLabelText(/Full Name/i), {
      target: { value: 'Asha Preserved Name' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Profile Changes/i }));

    expect(await screen.findByText('Blood group selection is invalid.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Asha Preserved Name');
  });

  test('prevents duplicate submissions while update request is in flight', async () => {
    let resolveSave;
    patientService.updatePatient.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve;
        })
    );

    renderProfileWithProviders();
    await screen.findByLabelText(/Full Name/i);

    const submitButton = screen.getByRole('button', { name: /Save Profile Changes/i });
    fireEvent.click(submitButton);
    fireEvent.click(submitButton);

    expect(patientService.updatePatient).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Saving Updates\.\.\./i })).toBeDisabled();

    resolveSave({ success: true, data: { patient: sampleSelfPatient } });

    expect(
      await screen.findByText('Asha Self Patient health profile updated successfully')
    ).toBeInTheDocument();
  });

  test('keeps Owner Account Settings owner-scoped even when a family member is selected', async () => {
    localStorage.setItem('selectedPatientProfileId', DAUGHTER_ID);

    renderProfileWithProviders();

    await screen.findByText(/Editing Health Profile: Maya Daughter Patient \(Daughter\)/i);

    // Section heading and clear owner-scope wording
    expect(screen.getByRole('heading', { name: 'Owner Account Settings' })).toBeInTheDocument();
    expect(
      screen.getByText(/This affects all family profiles under your account \(not just the selected patient\)/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Permanently delete the entire owner account, including your Self profile, all family patient profiles \(active and archived\), and associated data—not just the currently selected patient/i)
    ).toBeInTheDocument();

    // Archive account operates on owner account & clears selectedPatientProfileId
    fireEvent.click(screen.getByRole('button', { name: /Archive Account/i }));
    fireEvent.change(screen.getByLabelText(/Current Password/i), {
      target: { value: 'OwnerPass123!' }
    });
    fireEvent.click(screen.getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: /Archive My Account/i }));

    await waitFor(() => {
      expect(mockArchiveAccount).toHaveBeenCalledWith({
        currentPassword: 'OwnerPass123!'
      });
    });
    expect(localStorage.getItem('selectedPatientProfileId')).toBeNull();
    expect(await screen.findByTestId('location-observer')).toHaveTextContent('/login|');
  });
});
