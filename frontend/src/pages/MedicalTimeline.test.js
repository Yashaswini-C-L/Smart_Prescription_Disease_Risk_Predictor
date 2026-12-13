import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import MedicalTimeline from './MedicalTimeline';
import UploadPrescription from './UploadPrescription';
import UploadLabReport from './UploadLabReport';
import RecordDetail from './RecordDetail';
import { recordService } from '../services/recordService';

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

const sampleRecords = [
  {
    _id: '673d0a000000000000000001',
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

describe('Member 2: Medical Record Management Frontend', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('renders MedicalTimeline with combined records, filters, sort toggle, and delete confirmation', async () => {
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
      expect(recordService.getRecords).toHaveBeenLastCalledWith({
        type: 'prescription',
        sort: 'desc',
        search: ''
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /Newest First/i }));
    await waitFor(() => {
      expect(recordService.getRecords).toHaveBeenLastCalledWith({
        type: 'prescription',
        sort: 'asc',
        search: ''
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /Delete Cardiology Visit/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Delete/i }));

    await waitFor(() => {
      expect(recordService.deleteRecord).toHaveBeenCalledWith('673d0a000000000000000001');
    });
    expect(screen.queryByText('Cardiology Visit')).not.toBeInTheDocument();
  });

  test('UploadPrescription submits manual disease, medicine details, and prescription metadata', async () => {
    recordService.uploadRecord.mockResolvedValue({
      success: true,
      message: 'Medical record uploaded successfully'
    });
    recordService.getRecords.mockResolvedValue({ success: true, data: sampleRecords });

    render(
      <MemoryRouter initialEntries={['/timeline/upload-prescription']}>
        <Routes>
          <Route path="/timeline/upload-prescription" element={<UploadPrescription />} />
          <Route path="/timeline" element={<MedicalTimeline />} />
        </Routes>
      </MemoryRouter>
    );

    fireEvent.change(screen.getByLabelText(/Prescription Title \*/i), {
      target: { value: 'Diabetes Follow-up Rx' }
    });
    fireEvent.change(screen.getByLabelText(/Disease \/ Condition Information/i), {
      target: { value: 'Type 2 Diabetes' }
    });
    fireEvent.change(screen.getByLabelText('Medicine 1 name'), {
      target: { value: 'Metformin' }
    });
    fireEvent.change(screen.getByLabelText('Medicine 1 dosage'), {
      target: { value: '500mg' }
    });
    fireEvent.change(screen.getByLabelText(/Clinical Description/i), {
      target: { value: 'Take with meals' }
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Prescription/i }));

    await waitFor(() => {
      expect(recordService.uploadRecord).toHaveBeenCalledTimes(1);
    });

    const submitted = recordService.uploadRecord.mock.calls[0][0];
    expect(submitted.get('recordType')).toBe('prescription');
    expect(submitted.get('title')).toBe('Diabetes Follow-up Rx');
    expect(submitted.get('disease')).toBe('Type 2 Diabetes');
    expect(submitted.get('description')).toBe('Take with meals');
    expect(submitted.get('medicines')).toContain('Metformin');
  });

  test('UploadLabReport submits lab_report metadata and hides medicine inputs', async () => {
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

    const submitted = recordService.uploadRecord.mock.calls[0][0];
    expect(submitted.get('recordType')).toBe('lab_report');
    expect(submitted.get('title')).toBe('HbA1c Diagnostic Report');
    expect(submitted.get('description')).toBe('HbA1c 6.4% measured');
  });

  test('RecordDetail renders individual record view and supports authorized deletion', async () => {
    recordService.getRecordById.mockResolvedValue({
      success: true,
      data: sampleRecords[0]
    });
    recordService.deleteRecord.mockResolvedValue({
      success: true,
      message: 'Record deleted successfully'
    });
    recordService.getRecords.mockResolvedValue({ success: true, data: [sampleRecords[1]] });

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

    expect(screen.getByText('Hypertension')).toBeInTheDocument();
    expect(screen.getByText('Aspirin')).toBeInTheDocument();
    expect(screen.getByText('Take after breakfast')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Delete Record/i }));
    fireEvent.click(screen.getByRole('button', { name: /Confirm Delete/i }));

    await waitFor(() => {
      expect(recordService.deleteRecord).toHaveBeenCalledWith('673d0a000000000000000001');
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
});
