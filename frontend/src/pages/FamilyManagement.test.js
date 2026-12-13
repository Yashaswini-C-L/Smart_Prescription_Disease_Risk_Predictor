import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import FamilyManagement from './FamilyManagement';
import { PatientProvider } from '../services/PatientContext';
import { useAuth } from '../services/AuthContext';
import { patientService } from '../services/patientService';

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

const sampleSelf = {
  _id: '673cf9010000000000000001',
  name: 'Fictional Owner',
  relationship: 'self',
  age: 40,
  gender: 'male',
  bloodGroup: 'O+'
};

const sampleDaughter = {
  _id: '673cf9010000000000000002',
  name: 'Fictional Daughter',
  relationship: 'daughter',
  dateOfBirth: '2016-05-10T00:00:00.000Z',
  gender: 'female',
  bloodGroup: 'A+'
};

describe('FamilyManagement Page (Step 1 Overview & Selection)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    patientService.getArchivedPatients.mockResolvedValue({
      success: true,
      data: { patients: [] }
    });
  });

  test('renders loading state while patient profiles are loading', () => {
    useAuth.mockReturnValue({ isAuthenticated: true, loading: false, token: 'tok', user: { id: '1' } });
    patientService.getPatients.mockReturnValue(new Promise(() => {}));

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );
    expect(screen.getByRole('status')).toHaveTextContent('Loading family profiles...');
  });

  test('renders error state with functional Retry button', async () => {
    useAuth.mockReturnValue({ isAuthenticated: true, loading: false, token: 'tok', user: { id: '1' } });
    patientService.getPatients
      .mockRejectedValueOnce({ response: { data: { message: 'Network timeout while fetching profiles' } } })
      .mockResolvedValueOnce({ success: true, data: { patients: [sampleSelf] } });

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Network timeout while fetching profiles');
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Fictional Owner' })).toBeInTheDocument();
    });
    expect(patientService.getPatients).toHaveBeenCalledTimes(2);
  });

  test('renders empty state when no active profiles are returned', async () => {
    useAuth.mockReturnValue({ isAuthenticated: true, loading: false, token: 'tok', user: { id: '1' } });
    patientService.getPatients.mockResolvedValue({ success: true, data: { patients: [] } });

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('No Active Family Profiles Found')).toBeInTheDocument();
    });
  });

  test('renders profiles cleanly, distinguishes Self, updates selection, and restricts Archive to non-Self profiles', async () => {
    useAuth.mockReturnValue({ isAuthenticated: true, loading: false, token: 'tok', user: { id: '1' } });
    patientService.getPatients.mockResolvedValue({
      success: true,
      data: { patients: [sampleSelf, sampleDaughter] }
    });

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('active-selection-summary')).toHaveTextContent('Fictional Owner');
    });

    expect(screen.getByText('2 Active Profiles')).toBeInTheDocument();
    expect(screen.getByText('Self · Account Owner')).toBeInTheDocument();
    expect(screen.getByText('40 yrs')).toBeInTheDocument();
    expect(screen.getByText('O+')).toBeInTheDocument();

    expect(screen.getByText('Daughter')).toBeInTheDocument();
    expect(screen.getByText('Fictional Daughter')).toBeInTheDocument();
    expect(screen.getByText('Date of Birth')).toBeInTheDocument();
    expect(screen.getByText('A+')).toBeInTheDocument();

    // Select daughter
    fireEvent.click(screen.getByRole('button', { name: /^Select Profile$/i }));
    expect(screen.getByTestId('active-selection-summary')).toHaveTextContent('Fictional Daughter');

    // Step 3 actions: Add Family Member + Edit on all active cards, Archive only on non-Self cards
    expect(screen.getByRole('button', { name: /Add Family Member/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Fictional Owner' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Fictional Daughter' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Archive Fictional Daughter' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Archive Fictional Owner' })).not.toBeInTheDocument();
  });
});

describe('FamilyManagement Page (Step 2 Add Family Member)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    useAuth.mockReturnValue({ isAuthenticated: true, loading: false, token: 'tok', user: { id: '1' } });
    patientService.getPatients.mockResolvedValue({
      success: true,
      data: { patients: [sampleSelf] }
    });
    patientService.getArchivedPatients.mockResolvedValue({
      success: true,
      data: { patients: [] }
    });
  });

  const openAddForm = async () => {
    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Add Family Member/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Add Family Member/i }));
    expect(screen.getByRole('heading', { name: /Add Family Member/i })).toBeInTheDocument();
  };

  test('opens and closes the Add Family Member form and omits Self and default blood group', async () => {
    await openAddForm();

    // Relationship dropdown must not offer Self; Blood Group must default empty (not O+)
    const relationshipSelect = screen.getByLabelText(/Relationship/i);
    const relationshipOptions = Array.from(relationshipSelect.querySelectorAll('option')).map(
      (o) => o.value
    );
    expect(relationshipOptions).not.toContain('self');
    expect(screen.getByLabelText(/Blood Group/i).value).toBe('');

    // Cancel closes the form
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    expect(screen.queryByRole('heading', { name: /Add Family Member/i })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Add Family Member/i })).toBeInTheDocument();
  });

  test('validates required fields before submitting to backend', async () => {
    await openAddForm();

    fireEvent.click(screen.getByRole('button', { name: /Save Family Member/i }));

    expect(screen.getByText('Full name is required.')).toBeInTheDocument();
    expect(screen.getByText('Please select a family relationship.')).toBeInTheDocument();
    expect(patientService.createPatient).not.toHaveBeenCalled();
  });

  test('creates a family member, updates the family list without reload, shows success, and preserves selected patient', async () => {
    const createdSpouse = {
      _id: '673cf9010000000000000099',
      name: 'Priya Sharma',
      relationship: 'spouse',
      age: 34,
      gender: 'female',
      bloodGroup: 'B+',
      allergies: ['Penicillin'],
      chronicConditions: ['Asthma'],
      isActive: true
    };

    patientService.createPatient.mockResolvedValue({
      success: true,
      message: 'Patient profile created successfully',
      data: { patient: createdSpouse }
    });

    await openAddForm();

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Priya Sharma' } });
    fireEvent.change(screen.getByLabelText(/Relationship/i), { target: { value: 'spouse' } });
    fireEvent.change(screen.getByLabelText(/Age \(Years\)/i), { target: { value: '34' } });
    fireEvent.change(screen.getByLabelText(/^Gender/i), { target: { value: 'female' } });
    fireEvent.change(screen.getByLabelText(/Blood Group/i), { target: { value: 'B+' } });
    fireEvent.change(screen.getByLabelText(/Allergies/i), { target: { value: 'Penicillin' } });
    fireEvent.change(screen.getByLabelText(/Chronic Conditions/i), { target: { value: 'Asthma' } });

    fireEvent.click(screen.getByRole('button', { name: /Save Family Member/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(
        'Added Priya Sharma (Spouse) to your family profiles.'
      );
    });

    expect(patientService.createPatient).toHaveBeenCalledWith({
      name: 'Priya Sharma',
      relationship: 'spouse',
      age: 34,
      gender: 'female',
      bloodGroup: 'B+',
      allergies: ['Penicillin'],
      chronicConditions: ['Asthma']
    });

    // Family list updates immediately
    expect(screen.getByText('2 Active Profiles')).toBeInTheDocument();
    expect(screen.getByText('Priya Sharma')).toBeInTheDocument();

    // Existing selected patient (Self) remains preserved
    expect(screen.getByTestId('active-selection-summary')).toHaveTextContent('Fictional Owner');
    expect(localStorage.getItem('selectedPatientProfileId')).toBe(sampleSelf._id);
  });

  test('displays maximum-profile-limit and backend validation errors cleanly', async () => {
    patientService.createPatient
      .mockRejectedValueOnce({
        response: {
          status: 400,
          data: { message: 'Maximum limit of 15 active patient profiles per account reached' }
        }
      })
      .mockRejectedValueOnce({
        response: {
          status: 400,
          data: { message: 'Date of birth must be a valid past date within the last 125 years' }
        }
      });

    await openAddForm();

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Member 16' } });
    fireEvent.change(screen.getByLabelText(/Relationship/i), { target: { value: 'other' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Family Member/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Maximum limit of 15 active patient profiles per account reached'
      );
    });

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Member Retry' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Family Member/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Date of birth must be a valid past date within the last 125 years'
      );
    });
  });

  test('prevents duplicate submissions while saving', async () => {
    let resolveCreate;
    patientService.createPatient.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveCreate = resolve;
        })
    );

    await openAddForm();

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Arjun Sharma' } });
    fireEvent.change(screen.getByLabelText(/Relationship/i), { target: { value: 'son' } });

    const submitBtn = screen.getByRole('button', { name: /Save Family Member/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(patientService.createPatient).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Adding Family Member/i })).toBeDisabled();

    resolveCreate({
      success: true,
      data: {
        patient: {
          _id: '673cf9010000000000000088',
          name: 'Arjun Sharma',
          relationship: 'son',
          isActive: true
        }
      }
    });

    await waitFor(() => {
      expect(screen.getByText('Arjun Sharma')).toBeInTheDocument();
    });
  });
});

describe('FamilyManagement Page (Step 3 Edit & Archive Family Members)', () => {
  const richDaughter = {
    _id: '673cf9010000000000000002',
    name: 'Fictional Daughter',
    relationship: 'daughter',
    dateOfBirth: '2016-05-10T00:00:00.000Z',
    age: 10,
    gender: 'female',
    bloodGroup: 'A+',
    contactNumber: '+91 90000 11111',
    address: '12 Pine St',
    allergies: ['Peanuts'],
    chronicConditions: ['Asthma'],
    isActive: true
  };

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    useAuth.mockReturnValue({ isAuthenticated: true, loading: false, token: 'tok', user: { id: '1' } });
    patientService.getPatients.mockResolvedValue({
      success: true,
      data: { patients: [sampleSelf, richDaughter] }
    });
    patientService.getArchivedPatients.mockResolvedValue({
      success: true,
      data: { patients: [] }
    });
  });

  test('prefills Edit form with selected patient details, validates inputs, updates PatientContext and active selection on success', async () => {
    let resolveUpdate;
    patientService.updatePatient.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUpdate = resolve;
        })
    );

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Edit Fictional Daughter' })).toBeInTheDocument();
    });

    // Select daughter first so we can verify selectedPatient stays synchronized after edit
    fireEvent.click(screen.getByRole('button', { name: /^Select Profile$/i }));
    expect(screen.getByTestId('active-selection-summary')).toHaveTextContent('Fictional Daughter');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Fictional Daughter' }));

    expect(screen.getByRole('heading', { name: /Edit Profile: Fictional Daughter/i })).toBeInTheDocument();
    expect(screen.getByLabelText(/Full Name/i)).toHaveValue('Fictional Daughter');
    expect(screen.getByLabelText(/Relationship/i)).toHaveValue('daughter');
    expect(screen.getByLabelText(/Date of Birth/i)).toHaveValue('2016-05-10');
    expect(screen.getByLabelText(/Age/i)).toHaveValue(10);
    expect(screen.getByLabelText(/Gender/i)).toHaveValue('female');
    expect(screen.getByLabelText(/Blood Group/i)).toHaveValue('A+');
    expect(screen.getByLabelText(/Contact Number/i)).toHaveValue('+91 90000 11111');
    expect(screen.getByLabelText(/Address/i)).toHaveValue('12 Pine St');
    expect(screen.getByLabelText(/Allergies/i)).toHaveValue('Peanuts');
    expect(screen.getByLabelText(/Chronic Conditions/i)).toHaveValue('Asthma');

    // Validation: empty name shows error and prevents API call
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: ' ' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));
    expect(screen.getByText(/Full name is required/i)).toBeInTheDocument();
    expect(patientService.updatePatient).not.toHaveBeenCalled();

    // Enter valid updates and test duplicate submission prevention
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Maya Sharma' } });
    fireEvent.change(screen.getByLabelText(/Age/i), { target: { value: '11' } });
    fireEvent.change(screen.getByLabelText(/Allergies/i), { target: { value: 'Peanuts, Pollen' } });

    const saveBtn = screen.getByRole('button', { name: /Save Changes/i });
    fireEvent.click(saveBtn);
    fireEvent.click(saveBtn);

    expect(patientService.updatePatient).toHaveBeenCalledTimes(1);
    expect(patientService.updatePatient).toHaveBeenCalledWith(richDaughter._id, {
      name: 'Maya Sharma',
      relationship: 'daughter',
      dateOfBirth: '2016-05-10',
      age: 11,
      gender: 'female',
      bloodGroup: 'A+',
      contactNumber: '+91 90000 11111',
      address: '12 Pine St',
      allergies: ['Peanuts', 'Pollen'],
      chronicConditions: ['Asthma']
    });
    expect(screen.getByRole('button', { name: /Saving Changes/i })).toBeDisabled();

    resolveUpdate({
      success: true,
      data: {
        patient: {
          ...richDaughter,
          name: 'Maya Sharma',
          age: 11,
          allergies: ['Peanuts', 'Pollen']
        }
      }
    });

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Updated Maya Sharma/i);
    });
    expect(screen.queryByRole('heading', { name: /Edit Profile:/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('active-selection-summary')).toHaveTextContent('Maya Sharma');
    expect(screen.getByText('11 yrs')).toBeInTheDocument();
  });

  test('displays safe error feedback when Edit API fails and locks Self relationship field', async () => {
    patientService.updatePatient.mockRejectedValueOnce({
      response: {
        status: 400,
        data: { message: 'Validation failed on patient update' }
      }
    });

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Edit Fictional Owner' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Edit Fictional Owner' }));
    expect(screen.getByLabelText(/Relationship/i)).toBeDisabled();
    expect(screen.getByLabelText(/Relationship/i)).toHaveValue('Self (Account Owner)');

    fireEvent.click(screen.getByRole('button', { name: /Save Changes/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Validation failed on patient update');
    });
    expect(screen.getByRole('heading', { name: /Edit Profile: Fictional Owner/i })).toBeInTheDocument();
  });

  test('opens accessible Archive dialog, prevents duplicate submits, archives profile, refreshes context, and falls back to Self when selected member was archived', async () => {
    let resolveArchive;
    patientService.archivePatient.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveArchive = resolve;
        })
    );
    patientService.getPatients
      .mockResolvedValueOnce({
        success: true,
        data: { patients: [sampleSelf, richDaughter] }
      })
      .mockResolvedValueOnce({
        success: true,
        data: { patients: [sampleSelf] }
      });

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Archive Fictional Daughter' })).toBeInTheDocument();
    });

    // Self profile must never expose an Archive button
    expect(screen.queryByRole('button', { name: 'Archive Fictional Owner' })).not.toBeInTheDocument();

    // Select daughter before archiving her
    fireEvent.click(screen.getByRole('button', { name: /^Select Profile$/i }));
    expect(screen.getByTestId('active-selection-summary')).toHaveTextContent('Fictional Daughter');
    expect(localStorage.getItem('selectedPatientProfileId')).toBe(richDaughter._id);

    // Open archive dialog & verify record preservation notice + Escape close
    fireEvent.click(screen.getByRole('button', { name: 'Archive Fictional Daughter' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveTextContent(/health records and medical history are preserved/i);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Re-open and test duplicate submission guard
    fireEvent.click(screen.getByRole('button', { name: 'Archive Fictional Daughter' }));
    const confirmBtn = screen.getByRole('button', { name: /Confirm Archive/i });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(patientService.archivePatient).toHaveBeenCalledTimes(1);
    expect(patientService.archivePatient).toHaveBeenCalledWith(richDaughter._id);
    expect(screen.getByRole('button', { name: /Archiving Profile/i })).toBeDisabled();

    resolveArchive({
      success: true,
      message: 'Patient profile archived successfully'
    });

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Archived Fictional Daughter/i);
    });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId(`patient-card-${richDaughter._id}`)).not.toBeInTheDocument();
    // Selected profile falls back to Self automatically and updates localStorage
    expect(screen.getByTestId('active-selection-summary')).toHaveTextContent('Fictional Owner');
    expect(localStorage.getItem('selectedPatientProfileId')).toBe(sampleSelf._id);
    expect(patientService.getPatients).toHaveBeenCalledTimes(2);
  });

  test('keeps Archive dialog open and displays safe error on Archive API failure', async () => {
    patientService.archivePatient.mockRejectedValueOnce({
      response: {
        status: 400,
        data: { message: 'Self profile cannot be archived' }
      }
    });

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Archive Fictional Daughter' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Archive Fictional Daughter' }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Archive/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Self profile cannot be archived');
    });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });
});

describe('FamilyManagement Page (Step 4 Archived Members & Restore Workflow)', () => {
  const archivedFather = {
    _id: '673cf9010000000000000091',
    name: 'Arvind Sharma',
    relationship: 'parent',
    age: 68,
    gender: 'male',
    bloodGroup: 'B+',
    isActive: false
  };

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    useAuth.mockReturnValue({ isAuthenticated: true, loading: false, token: 'tok', user: { id: '1' } });
    patientService.getPatients.mockResolvedValue({
      success: true,
      data: { patients: [sampleSelf] }
    });
    patientService.getArchivedPatients.mockResolvedValue({
      success: true,
      data: { patients: [] }
    });
  });

  test('renders loading state for archived profiles, then displays separate Archived Members section with details and empty state support', async () => {
    let resolveArchived;
    patientService.getArchivedPatients.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveArchived = resolve;
        })
    );

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Loading archived family profiles...')).toBeInTheDocument();
    });

    resolveArchived({
      success: true,
      data: { patients: [archivedFather] }
    });

    await waitFor(() => {
      expect(screen.getByTestId(`archived-patient-card-${archivedFather._id}`)).toBeInTheDocument();
    });

    expect(screen.getByRole('heading', { name: /Archived Members/i })).toBeInTheDocument();
    expect(screen.getByText('1 Archived Profile')).toBeInTheDocument();
    expect(screen.getByText('Arvind Sharma')).toBeInTheDocument();
    expect(screen.getByText('68 yrs')).toBeInTheDocument();
    expect(screen.getByText('B+')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore Arvind Sharma' })).toBeInTheDocument();
    // Archived member is kept separate from active cards and selection summary
    expect(screen.queryByTestId(`patient-card-${archivedFather._id}`)).not.toBeInTheDocument();
    expect(screen.getByTestId('active-selection-summary')).toHaveTextContent('Fictional Owner');
  });

  test('renders empty archived state when no archived profiles exist and recovers from archived fetch failure via Retry', async () => {
    patientService.getArchivedPatients
      .mockRejectedValueOnce({
        response: { status: 500, data: { message: 'Failed to retrieve archived profiles' } }
      })
      .mockResolvedValueOnce({
        success: true,
        data: { patients: [] }
      });

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByText('Failed to Load Archived Profiles')).toBeInTheDocument();
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to retrieve archived profiles');
    // Active profiles remain intact even when archived section fails
    expect(screen.getByTestId(`patient-card-${sampleSelf._id}`)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.getByText('No Archived Family Members')).toBeInTheDocument();
    });
    expect(screen.getByText('0 Archived Profiles')).toBeInTheDocument();
  });

  test('opens accessible Restore dialog, prevents duplicate submits, restores via PATCH /api/patients/:id/restore, syncs lists, and preserves Self selection', async () => {
    patientService.getPatients
      .mockResolvedValueOnce({
        success: true,
        data: { patients: [sampleSelf] }
      })
      .mockResolvedValueOnce({
        success: true,
        data: { patients: [sampleSelf, { ...archivedFather, isActive: true }] }
      });

    patientService.getArchivedPatients
      .mockResolvedValueOnce({
        success: true,
        data: { patients: [archivedFather] }
      })
      .mockResolvedValueOnce({
        success: true,
        data: { patients: [] }
      });

    let resolveRestore;
    patientService.restorePatient.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveRestore = resolve;
        })
    );

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Restore Arvind Sharma' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Restore Arvind Sharma' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveTextContent(/makes this profile active again/i);
    expect(dialog).toHaveTextContent(/available for selection and health-record management/i);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Restore Arvind Sharma' }));
    const confirmBtn = screen.getByRole('button', { name: /Confirm Restore/i });
    fireEvent.click(confirmBtn);
    fireEvent.click(confirmBtn);

    expect(patientService.restorePatient).toHaveBeenCalledTimes(1);
    expect(patientService.restorePatient).toHaveBeenCalledWith(archivedFather._id);
    expect(screen.getByRole('button', { name: /Restoring Profile/i })).toBeDisabled();

    resolveRestore({
      success: true,
      message: 'Patient profile restored successfully',
      data: {
        patient: { ...archivedFather, isActive: true }
      }
    });

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/Restored Arvind Sharma/i);
    });

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByTestId(`archived-patient-card-${archivedFather._id}`)).not.toBeInTheDocument();
    expect(screen.getByTestId(`patient-card-${archivedFather._id}`)).toBeInTheDocument();
    expect(screen.getByText('2 Active Profiles')).toBeInTheDocument();
    expect(screen.getByText('No Archived Family Members')).toBeInTheDocument();
    // Preserves Self selection instead of switching automatically
    expect(screen.getByTestId('active-selection-summary')).toHaveTextContent('Fictional Owner');
    expect(localStorage.getItem('selectedPatientProfileId')).toBe(sampleSelf._id);
  });

  test('shows clear 15-active-profile limit error when restoration is rejected at capacity', async () => {
    patientService.getArchivedPatients.mockResolvedValue({
      success: true,
      data: { patients: [archivedFather] }
    });
    patientService.restorePatient.mockRejectedValueOnce({
      response: {
        status: 400,
        data: { message: 'Maximum limit of 15 active patient profiles per account reached' }
      }
    });

    render(
      <PatientProvider>
        <FamilyManagement />
      </PatientProvider>
    );

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'Restore Arvind Sharma' })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Restore Arvind Sharma' }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Restore/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        /Maximum limit of 15 active family profiles reached/i
      );
    });

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByTestId(`archived-patient-card-${archivedFather._id}`)).toBeInTheDocument();
  });
});
