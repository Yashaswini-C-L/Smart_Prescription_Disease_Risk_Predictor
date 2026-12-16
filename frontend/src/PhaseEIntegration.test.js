import React from 'react';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import App from './App.jsx';
import api from './services/api';

jest.mock('./services/api', () => ({
  get: jest.fn(),
  post: jest.fn(),
  put: jest.fn(),
  patch: jest.fn(),
  delete: jest.fn()
}));

const OWNER_ID = '673cf9010000000000000001';
const SELF_ID = '673cf9010000000000000011';
const ARCHIVED_FOREIGN_ID = '673cf9010000000000000099';

const createStatefulBackendHarness = () => {
  const ownerUser = {
    _id: OWNER_ID,
    id: OWNER_ID,
    name: 'Aarav Account Owner',
    email: 'aarav.owner@example.com',
    // Legacy User fields deliberately distinct from any PatientProfile to assert non-leakage
    age: 99,
    gender: 'other',
    bloodGroup: 'AB-',
    allergies: ['OwnerOnlyLegacyAllergy'],
    chronicConditions: ['OwnerOnlyLegacyCondition'],
    isActive: true
  };

  let profiles = [
    {
      _id: SELF_ID,
      accountOwnerId: OWNER_ID,
      name: 'Aarav Self',
      relationship: 'self',
      age: 38,
      gender: 'male',
      bloodGroup: 'O+',
      contactNumber: '+91 90000 00001',
      address: '10 Self Way',
      allergies: ['Penicillin'],
      chronicConditions: ['Hypertension'],
      isActive: true
    }
  ];

  let nextMemberSeq = 20;
  let nextRecordSeq = 50;
  const records = [];
  const dashboardCalls = [];
  const recordCalls = [];
  const authProfileUpdateCalls = [];

  const installApiMocks = () => {
    api.get.mockImplementation(async (url, config = {}) => {
      if (url === '/auth/profile') {
        return { data: { success: true, data: { user: ownerUser } } };
      }

      if (url === '/patients') {
        return {
          data: {
            success: true,
            data: {
              patients: profiles.filter((p) => p.isActive).map((p) => ({ ...p }))
            }
          }
        };
      }

      if (url === '/patients/archived') {
        return {
          data: {
            success: true,
            data: {
              patients: profiles.filter((p) => !p.isActive).map((p) => ({ ...p }))
            }
          }
        };
      }

      if (url === '/dashboard/summary') {
        const patientProfileId = config?.params?.patientProfileId;
        dashboardCalls.push(patientProfileId);

        if (!patientProfileId) {
          const err = new Error('patientProfileId is required');
          err.response = { status: 400, data: { success: false, message: 'patientProfileId is required' } };
          throw err;
        }

        const matched = profiles.find((p) => p._id === patientProfileId && p.isActive);
        if (!matched) {
          const err = new Error('Patient profile not found');
          err.response = { status: 404, data: { success: false, message: 'Patient profile not found' } };
          throw err;
        }

        const matchedRecords = records.filter(
          (r) => r.accountOwnerId === OWNER_ID && r.patientProfileId === patientProfileId
        );
        const totalPrescriptions = matchedRecords.filter((r) => r.recordType === 'prescription').length;
        const totalLabReports = matchedRecords.filter((r) => r.recordType === 'lab_report').length;

        return {
          data: {
            success: true,
            data: {
              user: {
                id: ownerUser.id,
                name: ownerUser.name,
                email: ownerUser.email
              },
              patient: {
                _id: matched._id,
                name: matched.name,
                relationship: matched.relationship,
                age: matched.age ?? null,
                dateOfBirth: matched.dateOfBirth || null,
                gender: matched.gender || null,
                bloodGroup: matched.bloodGroup || null,
                allergies: [...(matched.allergies || [])],
                chronicConditions: [...(matched.chronicConditions || [])]
              },
              stats: {
                totalPrescriptions,
                totalLabReports,
                activeMedicationsCount: 0,
                drugInteractionsDetected: 0
              },
              latestAssessment: null,
              assessmentStatus: {
                available: false,
                message: 'No disease risk assessment has been generated yet.'
              },
              riskTrend: [],
              recentRecords: matchedRecords.slice(0, 5),
              healthRoadmapSummary: [],
              roadmapStatus: {
                available: false,
                message: 'No personalized health roadmap has been generated yet.'
              }
            }
          }
        };
      }

      if (url === '/records') {
        const patientProfileId = config?.params?.patientProfileId;
        recordCalls.push(patientProfileId);
        const matched = profiles.find((p) => p._id === patientProfileId && p.isActive);
        if (!matched) {
          const err = new Error('Patient profile not found');
          err.response = { status: 404, data: { success: false, message: 'Patient profile not found' } };
          throw err;
        }
        return {
          data: {
            success: true,
            data: records
              .filter((r) => r.accountOwnerId === OWNER_ID && r.patientProfileId === patientProfileId)
              .map((r) => ({ ...r }))
          }
        };
      }

      throw new Error(`Unexpected GET ${url}`);
    });

    api.post.mockImplementation(async (url, body, config = {}) => {
      if (url === '/patients') {
        nextMemberSeq += 1;
        const created = {
          _id: `673cf90100000000000000${nextMemberSeq}`,
          accountOwnerId: OWNER_ID,
          name: body.name,
          relationship: body.relationship,
          age: body.age ?? null,
          gender: body.gender || null,
          bloodGroup: body.bloodGroup || null,
          contactNumber: body.contactNumber || '',
          address: body.address || '',
          allergies: body.allergies || [],
          chronicConditions: body.chronicConditions || [],
          isActive: true
        };
        profiles.push(created);
        return {
          data: {
            success: true,
            message: 'Patient profile created successfully',
            data: { patient: { ...created } }
          }
        };
      }

      if (url === '/records') {
        const patientProfileId =
          (typeof FormData !== 'undefined' && body instanceof FormData
            ? body.get('patientProfileId')
            : body?.patientProfileId) || config?.params?.patientProfileId;
        const matched = profiles.find((p) => p._id === patientProfileId && p.isActive);
        if (!matched) {
          const err = new Error('Patient profile not found');
          err.response = { status: 404, data: { success: false, message: 'Patient profile not found' } };
          throw err;
        }
        nextRecordSeq += 1;
        const newRec = {
          _id: `673d0a0000000000000000${nextRecordSeq}`,
          accountOwnerId: OWNER_ID,
          patientProfileId,
          recordType: body.get('recordType'),
          title: body.get('title'),
          recordDate: body.get('recordDate'),
          disease: body.get('disease') || '',
          description: body.get('description') || '',
          medicines: []
        };
        records.push(newRec);
        return {
          data: {
            success: true,
            message: 'Medical record uploaded successfully',
            data: { ...newRec }
          }
        };
      }

      throw new Error(`Unexpected POST ${url}`);
    });

    api.put.mockImplementation(async (url, body) => {
      if (url === '/auth/profile') {
        authProfileUpdateCalls.push(body);
        throw new Error('PUT /auth/profile must never be called when editing PatientProfile');
      }

      const match = /^\/patients\/([a-fA-F0-9]{24})$/.exec(url);
      if (match) {
        const targetId = match[1];
        const idx = profiles.findIndex((p) => p._id === targetId && p.isActive);
        if (idx === -1) {
          const err = new Error('Patient profile not found');
          err.response = { status: 404, data: { success: false, message: 'Patient profile not found' } };
          throw err;
        }
        profiles[idx] = {
          ...profiles[idx],
          ...body,
          relationship:
            profiles[idx].relationship === 'self'
              ? 'self'
              : (body.relationship || profiles[idx].relationship)
        };
        return {
          data: {
            success: true,
            message: 'Patient profile updated successfully',
            data: { patient: { ...profiles[idx] } }
          }
        };
      }

      throw new Error(`Unexpected PUT ${url}`);
    });

    api.patch.mockImplementation(async (url) => {
      const archiveMatch = /^\/patients\/([a-fA-F0-9]{24})\/archive$/.exec(url);
      if (archiveMatch) {
        const idx = profiles.findIndex((p) => p._id === archiveMatch[1] && p.isActive);
        if (idx === -1) {
          const err = new Error('Patient profile not found');
          err.response = { status: 404, data: { success: false, message: 'Patient profile not found' } };
          throw err;
        }
        profiles[idx] = { ...profiles[idx], isActive: false };
        return {
          data: {
            success: true,
            message: 'Patient profile archived successfully',
            data: { patient: { ...profiles[idx] } }
          }
        };
      }

      const restoreMatch = /^\/patients\/([a-fA-F0-9]{24})\/restore$/.exec(url);
      if (restoreMatch) {
        const idx = profiles.findIndex((p) => p._id === restoreMatch[1] && !p.isActive);
        if (idx === -1) {
          const err = new Error('Archived patient profile not found');
          err.response = { status: 404, data: { success: false, message: 'Patient profile not found' } };
          throw err;
        }
        profiles[idx] = { ...profiles[idx], isActive: true };
        return {
          data: {
            success: true,
            message: 'Patient profile restored successfully',
            data: { patient: { ...profiles[idx] } }
          }
        };
      }

      throw new Error(`Unexpected PATCH ${url}`);
    });
  };

  return {
    ownerUser,
    getProfiles: () => profiles,
    dashboardCalls,
    authProfileUpdateCalls,
    installApiMocks
  };
};

describe('Phase E — Full Application-Wide Patient Context Integration', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    window.history.pushState({}, '', '/');
  });

  test('executes end-to-end Self -> Member A/B creation, switching, Dashboard/Navbar/Sidebar scoping, Profile edit isolation, Archive/Restore, and stale localStorage fallback', async () => {
    const harness = createStatefulBackendHarness();
    harness.installApiMocks();

    localStorage.setItem('token', 'phase-e-valid-jwt');
    localStorage.setItem('user', JSON.stringify(harness.ownerUser));

    const { unmount } = render(<App />);

    // 1. Initial load: Dashboard defaults to Self and explicitly passes ?patientProfileId=SELF_ID
    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Aarav Self/i)).toBeInTheDocument();
    });
    expect(screen.getByTestId('navbar-active-patient')).toHaveTextContent('Aarav Self');
    screen.getAllByTestId('sidebar-active-patient').forEach((el) => {
      expect(el).toHaveTextContent('Aarav Self');
    });
    expect(screen.queryByText('OwnerOnlyLegacyAllergy')).not.toBeInTheDocument();
    expect(harness.dashboardCalls).toEqual([SELF_ID]);

    // 2. Navigate to Family Management & create Member A (Daughter) and Member B (Son)
    fireEvent.click(screen.getAllByRole('link', { name: /Family Management/i })[0]);
    expect(await screen.findByRole('heading', { name: 'Family Health Profiles' })).toBeInTheDocument();

    // Add Member A
    fireEvent.click(screen.getByRole('button', { name: /Add Family Member/i }));
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Diya Alpha' } });
    fireEvent.change(screen.getByLabelText(/Relationship/i), { target: { value: 'daughter' } });
    fireEvent.change(screen.getByLabelText(/Age \(Years\)/i), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText(/^Gender/i), { target: { value: 'female' } });
    fireEvent.change(screen.getByLabelText(/Blood Group/i), { target: { value: 'A+' } });
    fireEvent.change(screen.getByLabelText(/Allergies/i), { target: { value: 'Peanuts' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Family Member/i }));

    expect(await screen.findByText('Diya Alpha')).toBeInTheDocument();

    // Add Member B
    fireEvent.click(screen.getByRole('button', { name: /Add Family Member/i }));
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Kabir Beta' } });
    fireEvent.change(screen.getByLabelText(/Relationship/i), { target: { value: 'son' } });
    fireEvent.change(screen.getByLabelText(/Age \(Years\)/i), { target: { value: '15' } });
    fireEvent.change(screen.getByLabelText(/^Gender/i), { target: { value: 'male' } });
    fireEvent.change(screen.getByLabelText(/Blood Group/i), { target: { value: 'B+' } });
    fireEvent.change(screen.getByLabelText(/Chronic Conditions/i), { target: { value: 'Dust Allergy' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Family Member/i }));

    expect(await screen.findByText('Kabir Beta')).toBeInTheDocument();
    expect(screen.getByText('3 Active Profiles')).toBeInTheDocument();

    const memberA = harness.getProfiles().find((p) => p.name === 'Diya Alpha');
    const memberB = harness.getProfiles().find((p) => p.name === 'Kabir Beta');

    // 3. Switch to Member A -> verify Navbar, Sidebar, and Dashboard update without owner leakage
    const cardA = screen.getByTestId(`patient-card-${memberA._id}`);
    fireEvent.click(within(cardA).getByRole('button', { name: /Select Profile/i }));
    expect(screen.getByTestId('navbar-active-patient')).toHaveTextContent('Diya Alpha');
    screen.getAllByTestId('sidebar-active-patient').forEach((el) => {
      expect(el).toHaveTextContent('Diya Alpha');
    });

    fireEvent.click(screen.getAllByRole('link', { name: /Dashboard/i })[0]);
    expect(await screen.findByText(/Welcome back, Diya Alpha/i)).toBeInTheDocument();
    expect(screen.getByText('Peanuts')).toBeInTheDocument();
    expect(screen.queryByText('OwnerOnlyLegacyAllergy')).not.toBeInTheDocument();
    expect(harness.dashboardCalls[harness.dashboardCalls.length - 1]).toBe(memberA._id);

    // 4. Switch to Member B -> verify Dashboard switches cleanly
    fireEvent.click(screen.getAllByRole('link', { name: /Family Management/i })[0]);
    const cardB = await screen.findByTestId(`patient-card-${memberB._id}`);
    fireEvent.click(within(cardB).getByRole('button', { name: /Select Profile/i }));
    expect(screen.getByTestId('navbar-active-patient')).toHaveTextContent('Kabir Beta');

    fireEvent.click(screen.getAllByRole('link', { name: /Dashboard/i })[0]);
    expect(await screen.findByText(/Welcome back, Kabir Beta/i)).toBeInTheDocument();
    expect(screen.getByText('Dust Allergy')).toBeInTheDocument();
    expect(screen.queryByText('Peanuts')).not.toBeInTheDocument();
    expect(harness.dashboardCalls[harness.dashboardCalls.length - 1]).toBe(memberB._id);

    // 5. Switch to Member A, open Profile, edit Member A -> verify isolated update & global sync
    fireEvent.click(screen.getAllByRole('link', { name: /Family Management/i })[0]);
    const cardAAgain = await screen.findByTestId(`patient-card-${memberA._id}`);
    fireEvent.click(within(cardAAgain).getByRole('button', { name: /Select Profile/i }));

    fireEvent.click(screen.getAllByRole('link', { name: /My Profile/i })[0]);
    expect(
      await screen.findByText(/Editing Health Profile: Diya Alpha \(Daughter\)/i)
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Account Owner Email/i)).toHaveValue('aarav.owner@example.com');

    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Diya Alpha Updated' } });
    fireEvent.change(screen.getByLabelText(/Known Drug \/ Food Allergies/i), {
      target: { value: 'Peanuts, Eggs' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Profile Changes/i }));

    expect(
      await screen.findByText('Diya Alpha Updated health profile updated successfully')
    ).toBeInTheDocument();
    expect(harness.authProfileUpdateCalls).toHaveLength(0);
    expect(screen.getByTestId('navbar-active-patient')).toHaveTextContent('Diya Alpha Updated');
    screen.getAllByTestId('sidebar-active-patient').forEach((el) => {
      expect(el).toHaveTextContent('Diya Alpha Updated');
    });

    // Dashboard shows edited Member A
    fireEvent.click(screen.getAllByRole('link', { name: /Dashboard/i })[0]);
    expect(await screen.findByText(/Welcome back, Diya Alpha Updated/i)).toBeInTheDocument();
    expect(screen.getByText('Peanuts, Eggs')).toBeInTheDocument();

    // 6. Switch back to Self -> verify Self and Member B untouched
    fireEvent.click(screen.getAllByRole('link', { name: /Family Management/i })[0]);
    const selfCard = await screen.findByTestId(`patient-card-${SELF_ID}`);
    fireEvent.click(within(selfCard).getByRole('button', { name: /Select Profile/i }));

    fireEvent.click(screen.getAllByRole('link', { name: /My Profile/i })[0]);
    expect(
      await screen.findByText(/Editing Health Profile: Aarav Self \(Self\)/i)
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/Known Drug \/ Food Allergies/i)).toHaveValue('Penicillin');

    // 7. Archive Member A -> verify unselectable & moves to Archived section; Restore -> selectable again
    fireEvent.click(screen.getAllByRole('link', { name: /Family Management/i })[0]);
    fireEvent.click(await screen.findByRole('button', { name: 'Archive Diya Alpha Updated' }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Archive/i }));

    const archivedCardA = await screen.findByTestId(`archived-patient-card-${memberA._id}`);
    expect(archivedCardA).toBeInTheDocument();
    expect(screen.queryByTestId(`patient-card-${memberA._id}`)).not.toBeInTheDocument();
    expect(within(archivedCardA).queryByRole('button', { name: /Select Profile/i })).not.toBeInTheDocument();
    expect(localStorage.getItem('selectedPatientProfileId')).toBe(SELF_ID);

    // Restore Member A -> selectable again
    fireEvent.click(screen.getByRole('button', { name: 'Restore Diya Alpha Updated' }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Restore/i }));

    const restoredCardA = await screen.findByTestId(`patient-card-${memberA._id}`);
    fireEvent.click(within(restoredCardA).getByRole('button', { name: /Select Profile/i }));
    expect(screen.getByTestId('navbar-active-patient')).toHaveTextContent('Diya Alpha Updated');

    // 8. Simulate browser refresh with stale/archived ID in localStorage -> falls back safely to Self
    unmount();
    window.history.pushState({}, '', '/');
    localStorage.setItem('selectedPatientProfileId', ARCHIVED_FOREIGN_ID);

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Aarav Self/i)).toBeInTheDocument();
    });
    expect(localStorage.getItem('selectedPatientProfileId')).toBe(SELF_ID);
    // Every single Dashboard request during the entire flow sent a valid non-empty patientProfileId
    expect(harness.dashboardCalls.every((id) => typeof id === 'string' && id.length === 24)).toBe(true);
    expect(harness.dashboardCalls).not.toContain(ARCHIVED_FOREIGN_ID);
  }, 20000);

  test('isolates Medical Timeline uploads and Dashboard record counts when switching between Self and Priya Sharma (Parent)', async () => {
    const harness = createStatefulBackendHarness();
    harness.installApiMocks();

    localStorage.setItem('token', 'phase-e-valid-jwt');
    localStorage.setItem('user', JSON.stringify(harness.ownerUser));

    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Welcome back, Aarav Self/i)).toBeInTheDocument();
    });

    // Create Priya Sharma (Parent)
    fireEvent.click(screen.getAllByRole('link', { name: /Family Management/i })[0]);
    fireEvent.click(await screen.findByRole('button', { name: /Add Family Member/i }));
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Priya Sharma' } });
    fireEvent.change(screen.getByLabelText(/Relationship/i), { target: { value: 'parent' } });
    fireEvent.click(screen.getByRole('button', { name: /Save Family Member/i }));
    expect(await screen.findByText('Priya Sharma')).toBeInTheDocument();
    const priyaProfile = harness.getProfiles().find((p) => p.name === 'Priya Sharma');

    // Upload prescription while Self is selected
    fireEvent.click(screen.getAllByRole('link', { name: /Medical Timeline/i })[0]);
    expect(await screen.findByTestId('timeline-active-patient')).toHaveTextContent('Aarav Self (Self)');

    fireEvent.click(screen.getAllByRole('link', { name: /Upload Prescription/i })[0]);
    expect(await screen.findByTestId('upload-active-patient')).toHaveTextContent('Uploading for: Aarav Self (Self)');
    fireEvent.change(screen.getByLabelText(/Prescription Title \*/i), {
      target: { value: 'Self Cardiology Rx' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Prescription/i }));
    expect(await screen.findByText('Self Cardiology Rx')).toBeInTheDocument();

    // Switch to Priya Sharma -> Medical Timeline MUST NOT display Self Cardiology Rx
    fireEvent.click(screen.getAllByRole('link', { name: /Family Management/i })[0]);
    const priyaCard = await screen.findByTestId(`patient-card-${priyaProfile._id}`);
    fireEvent.click(within(priyaCard).getByRole('button', { name: /Select Profile/i }));

    fireEvent.click(screen.getAllByRole('link', { name: /Medical Timeline/i })[0]);
    expect(await screen.findByTestId('timeline-active-patient')).toHaveTextContent('Priya Sharma (Parent)');
    expect(await screen.findByText('No Medical Records Found')).toBeInTheDocument();
    expect(screen.queryByText('Self Cardiology Rx')).not.toBeInTheDocument();

    // Upload Lab Report for Priya Sharma -> Priya Timeline shows only Priya's lab report
    fireEvent.click(screen.getAllByRole('link', { name: /Upload Lab Report/i })[0]);
    expect(await screen.findByTestId('upload-active-patient')).toHaveTextContent(
      'Uploading for: Priya Sharma (Parent)'
    );
    fireEvent.change(screen.getByLabelText(/Laboratory Report Title \*/i), {
      target: { value: 'Priya Blood Panel' }
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Laboratory Report/i }));
    expect(await screen.findByText('Priya Blood Panel')).toBeInTheDocument();
    expect(screen.queryByText('Self Cardiology Rx')).not.toBeInTheDocument();

    // Switch back to Self -> Self Timeline shows only Self Cardiology Rx
    fireEvent.click(screen.getAllByRole('link', { name: /Family Management/i })[0]);
    const selfCard = await screen.findByTestId(`patient-card-${SELF_ID}`);
    fireEvent.click(within(selfCard).getByRole('button', { name: /Select Profile/i }));
    fireEvent.click(screen.getAllByRole('link', { name: /Medical Timeline/i })[0]);
    expect(await screen.findByText('Self Cardiology Rx')).toBeInTheDocument();
    expect(screen.queryByText('Priya Blood Panel')).not.toBeInTheDocument();
  }, 20000);
});
