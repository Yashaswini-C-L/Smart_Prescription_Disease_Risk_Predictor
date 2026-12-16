import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MedicalTimeline from './MedicalTimeline';
import UploadPrescription from './UploadPrescription';
import UploadLabReport from './UploadLabReport';
import RecordDetail from './RecordDetail';
import { recordService } from '../services/recordService';
import { usePatient } from '../services/PatientContext';

jest.mock('../services/PatientContext', () => ({
  usePatient: jest.fn()
}));

jest.mock('../services/recordService', () => ({
  recordService: {
    getRecords: jest.fn(),
    getRecordById: jest.fn(),
    uploadRecord: jest.fn(),
    deleteRecord: jest.fn(),
    fetchRecordFileBlob: jest.fn()
  },
  parseBlobErrorMessage: jest.fn(async (err, fallback) => {
    if (err?.response?.data instanceof Blob) {
      try {
        const parsed = JSON.parse(await err.response.data.text());
        if (parsed?.message) return parsed.message;
      } catch {
        // ignore
      }
    }
    return err?.response?.data?.message || fallback;
  })
}));

const JOHN_SELF_ID = '673cf9010000000000000011';
const PRIYA_PARENT_ID = '673cf9010000000000000012';

const johnPatient = {
  _id: JOHN_SELF_ID,
  name: 'John',
  relationship: 'self',
  isActive: true
};

const priyaPatient = {
  _id: PRIYA_PARENT_ID,
  name: 'Priya Sharma',
  relationship: 'parent',
  isActive: true
};

const sampleRecords = [
  {
    _id: '673d0a000000000000000001',
    patientProfileId: JOHN_SELF_ID,
    recordType: 'prescription',
    title: 'Cardiology Visit',
    recordDate: '2026-11-20T00:00:00.000Z',
    doctorOrLabName: 'City Heart Clinic',
    disease: 'Hypertension',
    description: 'Take after breakfast',
    fileName: 'rx-1.pdf',
    fileUrl: '/api/records/673d0a000000000000000001/file',
    medicines: [{ name: 'Aspirin', dosage: '75mg', frequency: 'Once daily', duration: '30 days' }]
  },
  {
    _id: '673d0a000000000000000002',
    patientProfileId: JOHN_SELF_ID,
    recordType: 'lab_report',
    title: 'Lipid Profile Panel',
    recordDate: '2026-11-10T00:00:00.000Z',
    doctorOrLabName: 'Metro Diagnostics',
    disease: 'Dyslipidemia',
    description: 'Fasting lipid panel summary',
    fileName: '',
    fileUrl: '',
    medicines: []
  }
];

const priyaRecords = [
  {
    _id: '673d0a000000000000000099',
    patientProfileId: PRIYA_PARENT_ID,
    recordType: 'lab_report',
    title: 'Priya Thyroid Panel',
    recordDate: '2026-11-21T00:00:00.000Z',
    doctorOrLabName: 'Care Diagnostics',
    disease: 'Hypothyroidism',
    description: 'TSH checkup',
    fileName: '',
    fileUrl: '',
    medicines: []
  }
];

describe('Member 2: Medical Record Management Frontend (Patient-Scoped)', () => {
  const refreshPatientsMock = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
    usePatient.mockReturnValue({
      selectedPatientId: JOHN_SELF_ID,
      selectedPatient: johnPatient,
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });
  });

  test('renders MedicalTimeline with active patient badge, scoped queries, filters, sort toggle, and delete confirmation', async () => {
    recordService.getRecords.mockResolvedValue({ success: true, data: sampleRecords });
    recordService.deleteRecord.mockResolvedValue({ success: true, message: 'Record deleted successfully' });

    render(
      <MemoryRouter initialEntries={['/timeline']}>
        <Routes>
          <Route path="/timeline" element={<MedicalTimeline />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByText('Loading medical timeline...')).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByText('Cardiology Visit')).toBeInTheDocument();
    });

    expect(screen.getByTestId('timeline-active-patient')).toHaveTextContent('John (Self)');
    expect(recordService.getRecords).toHaveBeenCalledWith(
      {
        patientProfileId: JOHN_SELF_ID,
        type: 'all',
        sort: 'desc',
        search: ''
      },
      expect.objectContaining({ signal: expect.any(Object) })
    );

    expect(screen.getByText('Lipid Profile Panel')).toBeInTheDocument();
    expect(screen.getByText('Hypertension')).toBeInTheDocument();
    expect(screen.getByText('Aspirin')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Upload Prescription/i })).toHaveAttribute(
      'href',
      '/timeline/upload-prescription'
    );
    expect(screen.getByRole('link', { name: /Upload Lab Report/i })).toHaveAttribute(
      'href',
      '/timeline/upload-lab-report'
    );

    fireEvent.click(screen.getByRole('button', { name: 'Prescriptions' }));
    await waitFor(() => {
      expect(recordService.getRecords).toHaveBeenLastCalledWith(
        {
          patientProfileId: JOHN_SELF_ID,
          type: 'prescription',
          sort: 'desc',
          search: ''
        },
        expect.objectContaining({ signal: expect.any(Object) })
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /Newest First/i }));
    await waitFor(() => {
      expect(recordService.getRecords).toHaveBeenLastCalledWith(
        {
          patientProfileId: JOHN_SELF_ID,
          type: 'prescription',
          sort: 'asc',
          search: ''
        },
        expect.objectContaining({ signal: expect.any(Object) })
      );
    });

    fireEvent.click(screen.getByRole('button', { name: /Delete Cardiology Visit/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Delete/i }));

    await waitFor(() => {
      expect(recordService.deleteRecord).toHaveBeenCalledWith(
        '673d0a000000000000000001',
        JOHN_SELF_ID
      );
    });
    expect(screen.queryByText('Cardiology Visit')).not.toBeInTheDocument();
  });

  test('switching John -> Priya immediately clears John records and previews, aborts pending/stale requests, and displays Priya records only', async () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:http://localhost:3000/john-rx');
    URL.revokeObjectURL = jest.fn();

    let resolvePriya;
    let priyaSignal;
    let resolveJohnSecond;

    recordService.getRecords
      .mockResolvedValueOnce({ success: true, data: sampleRecords })
      .mockImplementationOnce((_params, opts) => {
        priyaSignal = opts?.signal;
        return new Promise((resolve) => {
          resolvePriya = resolve;
        });
      })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveJohnSecond = resolve;
          })
      );

    recordService.fetchRecordFileBlob.mockResolvedValue(
      new Blob(['%PDF-1.4'], { type: 'application/pdf' })
    );

    try {
      const { rerender } = render(
        <MemoryRouter initialEntries={['/timeline']}>
          <Routes>
            <Route path="/timeline" element={<MedicalTimeline />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Cardiology Visit')).toBeInTheDocument();
      });

      // Open inline preview for John's document
      fireEvent.click(screen.getByRole('button', { name: /View File/i }));
      await waitFor(() => {
        expect(
          screen.getByTestId('inline-file-preview-673d0a000000000000000001')
        ).toBeInTheDocument();
      });

      // Switch to Priya Sharma: John's records and preview URL MUST disappear immediately
      usePatient.mockReturnValue({
        selectedPatientId: PRIYA_PARENT_ID,
        selectedPatient: priyaPatient,
        loading: false,
        error: '',
        refreshPatients: refreshPatientsMock
      });
      rerender(
        <MemoryRouter initialEntries={['/timeline']}>
          <Routes>
            <Route path="/timeline" element={<MedicalTimeline />} />
          </Routes>
        </MemoryRouter>
      );

      expect(screen.getByText('Loading medical timeline...')).toBeInTheDocument();
      expect(screen.queryByText('Cardiology Visit')).not.toBeInTheDocument();
      expect(
        screen.queryByTestId('inline-file-preview-673d0a000000000000000001')
      ).not.toBeInTheDocument();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:http://localhost:3000/john-rx');
      expect(screen.getByTestId('timeline-active-patient')).toHaveTextContent('Priya Sharma (Parent)');

      // Rapid switch back to John BEFORE Priya finishes -> Priya's request must abort
      usePatient.mockReturnValue({
        selectedPatientId: JOHN_SELF_ID,
        selectedPatient: johnPatient,
        loading: false,
        error: '',
        refreshPatients: refreshPatientsMock
      });
      rerender(
        <MemoryRouter initialEntries={['/timeline']}>
          <Routes>
            <Route path="/timeline" element={<MedicalTimeline />} />
          </Routes>
        </MemoryRouter>
      );

      expect(priyaSignal.aborted).toBe(true);

      resolveJohnSecond({ success: true, data: sampleRecords });
      await waitFor(() => {
        expect(screen.getByText('Cardiology Visit')).toBeInTheDocument();
      });

      // Stale Priya response arrives late -> MUST NOT overwrite John's timeline
      resolvePriya({ success: true, data: priyaRecords });
      await waitFor(() => {
        expect(screen.getByText('Cardiology Visit')).toBeInTheDocument();
      });
      expect(screen.queryByText('Priya Thyroid Panel')).not.toBeInTheDocument();
    } finally {
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  test('UploadPrescription shows active patient and submits selected patientProfileId (Priya)', async () => {
    usePatient.mockReturnValue({
      selectedPatientId: PRIYA_PARENT_ID,
      selectedPatient: priyaPatient,
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });

    recordService.uploadRecord.mockResolvedValue({
      success: true,
      message: 'Medical record uploaded successfully'
    });
    recordService.getRecords.mockResolvedValue({ success: true, data: priyaRecords });

    render(
      <MemoryRouter initialEntries={['/timeline/upload-prescription']}>
        <Routes>
          <Route path="/timeline/upload-prescription" element={<UploadPrescription />} />
          <Route path="/timeline" element={<MedicalTimeline />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.getByTestId('upload-active-patient')).toHaveTextContent(
      'Uploading for: Priya Sharma (Parent)'
    );

    fireEvent.change(screen.getByLabelText(/Prescription Title \*/i), {
      target: { value: 'Priya Thyroid Follow-up Rx' }
    });
    fireEvent.change(screen.getByLabelText(/Disease \/ Condition Information/i), {
      target: { value: 'Hypothyroidism' }
    });
    fireEvent.change(screen.getByLabelText('Medicine 1 name'), {
      target: { value: 'Levothyroxine' }
    });
    fireEvent.change(screen.getByLabelText('Medicine 1 dosage'), {
      target: { value: '50mcg' }
    });
    fireEvent.change(screen.getByLabelText(/Clinical Description/i), {
      target: { value: 'Take before breakfast' }
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Prescription/i }));

    await waitFor(() => {
      expect(recordService.uploadRecord).toHaveBeenCalledTimes(1);
    });

    const [submitted, passedPatientId] = recordService.uploadRecord.mock.calls[0];
    expect(passedPatientId).toBe(PRIYA_PARENT_ID);
    expect(submitted.get('patientProfileId')).toBe(PRIYA_PARENT_ID);
    expect(submitted.get('recordType')).toBe('prescription');
    expect(submitted.get('title')).toBe('Priya Thyroid Follow-up Rx');
    expect(submitted.get('disease')).toBe('Hypothyroidism');
    expect(submitted.get('description')).toBe('Take before breakfast');
    expect(submitted.get('medicines')).toContain('Levothyroxine');
  });

  test('UploadLabReport submits lab_report metadata for selected patient and hides medicine inputs', async () => {
    recordService.uploadRecord.mockResolvedValue({
      success: true,
      message: 'Medical record uploaded successfully'
    });
    recordService.getRecords.mockResolvedValue({ success: true, data: sampleRecords });

    render(
      <MemoryRouter initialEntries={['/timeline/upload-lab-report']}>
        <Routes>
          <Route path="/timeline/upload-lab-report" element={<UploadLabReport />} />
          <Route path="/timeline" element={<MedicalTimeline />} />
        </Routes>
      </MemoryRouter>
    );

    expect(screen.queryByLabelText('Medicine 1 name')).not.toBeInTheDocument();
    expect(screen.getByTestId('upload-active-patient')).toHaveTextContent('Uploading for: John (Self)');

    fireEvent.change(screen.getByLabelText(/Laboratory Report Title \*/i), {
      target: { value: 'HbA1c Diagnostic Report' }
    });
    fireEvent.change(screen.getByLabelText(/Laboratory Report Description/i), {
      target: { value: 'HbA1c 6.4% measured' }
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Laboratory Report/i }));

    await waitFor(() => {
      expect(recordService.uploadRecord).toHaveBeenCalledTimes(1);
    });

    const [submitted, passedPatientId] = recordService.uploadRecord.mock.calls[0];
    expect(passedPatientId).toBe(JOHN_SELF_ID);
    expect(submitted.get('patientProfileId')).toBe(JOHN_SELF_ID);
    expect(submitted.get('recordType')).toBe('lab_report');
    expect(submitted.get('title')).toBe('HbA1c Diagnostic Report');
    expect(submitted.get('description')).toBe('HbA1c 6.4% measured');
  });

  test('RecordDetail enforces selected patientProfileId, clears details on profile switch, and supports authorized deletion', async () => {
    recordService.getRecordById
      .mockResolvedValueOnce({
        success: true,
        data: sampleRecords[0]
      })
      .mockRejectedValueOnce({
        response: { status: 404, data: { message: 'Medical record not found' } }
      });
    recordService.deleteRecord.mockResolvedValue({
      success: true,
      message: 'Record deleted successfully'
    });
    recordService.getRecords.mockResolvedValue({ success: true, data: [sampleRecords[1]] });

    const { rerender, unmount } = render(
      <MemoryRouter initialEntries={['/timeline/673d0a000000000000000001']}>
        <Routes>
          <Route path="/timeline/:id" element={<RecordDetail />} />
          <Route path="/timeline" element={<MedicalTimeline />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Cardiology Visit')).toBeInTheDocument();
    });

    expect(recordService.getRecordById).toHaveBeenCalledWith(
      '673d0a000000000000000001',
      JOHN_SELF_ID,
      expect.objectContaining({ signal: expect.any(Object) })
    );
    expect(screen.getByTestId('record-detail-active-patient')).toHaveTextContent('John (Self)');
    expect(screen.getByText('Hypertension')).toBeInTheDocument();
    expect(screen.getByText('Aspirin')).toBeInTheDocument();
    expect(screen.getByText('Take after breakfast')).toBeInTheDocument();

    // Switch to Priya while viewing John's record detail -> clears John's record & receives 404
    usePatient.mockReturnValue({
      selectedPatientId: PRIYA_PARENT_ID,
      selectedPatient: priyaPatient,
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });
    rerender(
      <MemoryRouter initialEntries={['/timeline/673d0a000000000000000001']}>
        <Routes>
          <Route path="/timeline/:id" element={<RecordDetail />} />
          <Route path="/timeline" element={<MedicalTimeline />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Record Unavailable')).toBeInTheDocument();
    });
    expect(screen.queryByText('Cardiology Visit')).not.toBeInTheDocument();
    expect(recordService.getRecordById).toHaveBeenLastCalledWith(
      '673d0a000000000000000001',
      PRIYA_PARENT_ID,
      expect.objectContaining({ signal: expect.any(Object) })
    );

    unmount();

    // Re-render as John and verify delete passes JOHN_SELF_ID
    usePatient.mockReturnValue({
      selectedPatientId: JOHN_SELF_ID,
      selectedPatient: johnPatient,
      loading: false,
      error: '',
      refreshPatients: refreshPatientsMock
    });
    recordService.getRecordById.mockResolvedValueOnce({
      success: true,
      data: sampleRecords[0]
    });

    render(
      <MemoryRouter initialEntries={['/timeline/673d0a000000000000000001']}>
        <Routes>
          <Route path="/timeline/:id" element={<RecordDetail />} />
          <Route path="/timeline" element={<MedicalTimeline />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Cardiology Visit')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Delete Record/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Delete/i }));

    await waitFor(() => {
      expect(recordService.deleteRecord).toHaveBeenCalledWith(
        '673d0a000000000000000001',
        JOHN_SELF_ID
      );
    });
  });

  test('renders error state and retries loading records', async () => {
    recordService.getRecords
      .mockRejectedValueOnce({ response: { data: { message: 'Timeline service unavailable' } } })
      .mockResolvedValueOnce({ success: true, data: [] });

    render(
      <MemoryRouter initialEntries={['/timeline']}>
        <Routes>
          <Route path="/timeline" element={<MedicalTimeline />} />
        </Routes>
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Failed to Load Records')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.getByText('No Medical Records Found')).toBeInTheDocument();
    });
  });

  test('RecordDetail views PDF and JPEG/PNG documents with loading state and supports direct download', async () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:http://localhost:3000/mock-doc');
    URL.revokeObjectURL = jest.fn();
    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      let resolveBlob;
      recordService.getRecordById.mockResolvedValueOnce({
        success: true,
        data: sampleRecords[0]
      });
      recordService.fetchRecordFileBlob.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveBlob = resolve;
          })
      );

      const { unmount } = render(
        <MemoryRouter initialEntries={['/timeline/673d0a000000000000000001']}>
          <Routes>
            <Route path="/timeline/:id" element={<RecordDetail />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Cardiology Visit')).toBeInTheDocument();
      });

      expect(screen.getByText('Doctor / Clinic')).toBeInTheDocument();
      expect(screen.getByText('City Heart Clinic')).toBeInTheDocument();
      expect(screen.getByText('Disease / Condition')).toBeInTheDocument();
      expect(screen.getByText('Attached File')).toBeInTheDocument();
      expect(screen.getByText('rx-1.pdf')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /View \/ Download Document/i }));
      expect(screen.getByRole('button', { name: /Loading Document.../i })).toBeDisabled();

      resolveBlob(new Blob(['%PDF-1.4'], { type: 'application/pdf' }));

      await waitFor(() => {
        expect(screen.getByTestId('document-preview-section')).toBeInTheDocument();
      });
      expect(screen.getByTitle('Cardiology Visit')).toHaveAttribute(
        'src',
        'blob:http://localhost:3000/mock-doc'
      );
      expect(recordService.fetchRecordFileBlob).toHaveBeenCalledWith(
        '673d0a000000000000000001',
        JOHN_SELF_ID
      );

      fireEvent.click(screen.getByRole('button', { name: /^Download$/i }));
      await waitFor(() => {
        expect(clickSpy).toHaveBeenCalledTimes(1);
      });

      unmount();

      // Verify JPEG image preview support
      recordService.getRecordById.mockResolvedValueOnce({
        success: true,
        data: {
          ...sampleRecords[1],
          fileName: 'lab-scan.jpeg',
          fileMimeType: 'image/jpeg',
          fileUrl: '/api/records/673d0a000000000000000002/file'
        }
      });
      recordService.fetchRecordFileBlob.mockResolvedValueOnce(
        new Blob(['jpegdata'], { type: 'image/jpeg' })
      );

      render(
        <MemoryRouter initialEntries={['/timeline/673d0a000000000000000002']}>
          <Routes>
            <Route path="/timeline/:id" element={<RecordDetail />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Lipid Profile Panel')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('button', { name: /View \/ Download Document/i }));

      await waitFor(() => {
        expect(screen.getByAltText('Lipid Profile Panel')).toHaveAttribute(
          'src',
          'blob:http://localhost:3000/mock-doc'
        );
      });
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  test('MedicalTimeline shows View File inline inside card without navigation and provides Download Document button', async () => {
    const originalCreateObjectURL = URL.createObjectURL;
    const originalRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = jest.fn(() => 'blob:http://localhost:3000/timeline-rx');
    URL.revokeObjectURL = jest.fn();
    const openSpy = jest.spyOn(window, 'open').mockImplementation(() => null);
    const clickSpy = jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      recordService.getRecords.mockResolvedValue({ success: true, data: sampleRecords });
      recordService.fetchRecordFileBlob.mockResolvedValue(
        new Blob(['%PDF-1.4'], { type: 'application/pdf' })
      );

      render(
        <MemoryRouter initialEntries={['/timeline']}>
          <Routes>
            <Route path="/timeline" element={<MedicalTimeline />} />
          </Routes>
        </MemoryRouter>
      );

      await waitFor(() => {
        expect(screen.getByText('Cardiology Visit')).toBeInTheDocument();
      });

      const viewBtn = screen.getByRole('button', { name: /View File/i });
      const downloadBtn = screen.getByRole('button', { name: /Download Document/i });
      expect(viewBtn).toBeInTheDocument();
      expect(downloadBtn).toBeInTheDocument();

      fireEvent.click(viewBtn);

      await waitFor(() => {
        expect(
          screen.getByTestId('inline-file-preview-673d0a000000000000000001')
        ).toBeInTheDocument();
      });
      expect(openSpy).not.toHaveBeenCalled();
      expect(screen.getByTitle('rx-1.pdf')).toHaveAttribute(
        'src',
        'blob:http://localhost:3000/timeline-rx'
      );

      fireEvent.click(downloadBtn);
      await waitFor(() => {
        expect(clickSpy).toHaveBeenCalledTimes(1);
      });
      expect(openSpy).not.toHaveBeenCalled();
    } finally {
      clickSpy.mockRestore();
      openSpy.mockRestore();
      URL.createObjectURL = originalCreateObjectURL;
      URL.revokeObjectURL = originalRevokeObjectURL;
    }
  });

  test('UploadLabReport opens calendar picker and selects report date', async () => {
    render(
      <MemoryRouter initialEntries={['/timeline/upload-lab-report']}>
        <Routes>
          <Route path="/timeline/upload-lab-report" element={<UploadLabReport />} />
        </Routes>
      </MemoryRouter>
    );

    const dateInput = screen.getByLabelText(/Report Date \*/i);
    fireEvent.change(dateInput, { target: { value: '2026-12-10' } });

    fireEvent.click(screen.getByRole('button', { name: /Select date from calendar/i }));
    expect(screen.getByRole('dialog', { name: /Calendar date picker/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '15' }));
    expect(dateInput).toHaveValue('2026-12-15');
    expect(screen.queryByRole('dialog', { name: /Calendar date picker/i })).not.toBeInTheDocument();
  });
});
