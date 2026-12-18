import { render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HealthRoadmap from './HealthRoadmap';
import { usePatient } from '../services/PatientContext';
import { riskAssessmentService } from '../services/riskAssessmentService';

jest.mock('../services/PatientContext', () => ({
  usePatient: jest.fn()
}));

jest.mock('../services/riskAssessmentService', () => ({
  riskAssessmentService: {
    getAssessments: jest.fn()
  }
}));

const PATIENT_ID = '673cf9010000000000000011';

describe('HealthRoadmap Page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    usePatient.mockReturnValue({
      selectedPatientId: PATIENT_ID,
      selectedPatient: {
        _id: PATIENT_ID,
        name: 'John Doe',
        relationship: 'self'
      },
      loading: false,
      error: '',
      refreshPatients: jest.fn()
    });
  });

  it('displays preventive lab tests organized under 3-month, 6-month, and 1-year intervals based on secondary diseases', async () => {
    riskAssessmentService.getAssessments.mockResolvedValue({
      success: true,
      data: [
        {
          _id: '673d0b010000000000000001',
          assessmentDate: '2026-12-18T14:20:00.000Z',
          mlAssessmentRun: true,
          riskScore: 28.71,
          riskCategory: 'Moderate',
          secondaryDiseaseRisks: [
            {
              disease: 'Diabetic Kidney Disease (Nephropathy)',
              riskLevel: 'Moderate'
            }
          ],
          roadmapMilestones: [
            {
              interval: '3-Month',
              intervalKey: 'threeMonth',
              title: '3-Month Short-Term Monitoring & Lab Review',
              task: 'Review glycemic control.',
              status: 'Subject to Clinician Review',
              recommendedTests: [
                {
                  testName: 'Hemoglobin A1c (HbA1c)',
                  secondaryDisease: 'Atherosclerotic Cardiovascular Disease (ASCVD / CHD)',
                  purpose: 'Measures 2–3 month average glycemic control.',
                  guidelineNote: 'ADA Standards of Care'
                }
              ]
            },
            {
              interval: '6-Month',
              intervalKey: 'sixMonth',
              title: '6-Month Metabolic, Organ & Lipid Check',
              task: 'Check renal filtration.',
              status: 'Subject to Clinician Review',
              recommendedTests: [
                {
                  testName: 'Comprehensive Metabolic Panel (CMP / eGFR & Creatinine)',
                  secondaryDisease: 'Diabetic Kidney Disease (Nephropathy)',
                  purpose: 'Monitors serum creatinine and eGFR.',
                  guidelineNote: 'KDIGO / ADA Renal Monitoring Guidance'
                }
              ]
            },
            {
              interval: '1-Year',
              intervalKey: 'oneYear',
              title: '1-Year Comprehensive Preventive Re-Evaluation',
              task: 'Annual albuminuria screening.',
              status: 'Subject to Clinician Review',
              recommendedTests: [
                {
                  testName: 'Urine Albumin-to-Creatinine Ratio (uACR)',
                  secondaryDisease: 'Diabetic Kidney Disease (Nephropathy)',
                  purpose: 'Screens for early kidney albumin leakage.',
                  guidelineNote: 'ADA Annual Kidney Screening'
                }
              ]
            }
          ],
          roadmapMeta: {
            reviewNotice: 'Subject to healthcare professional review; does not automatically prescribe tests or treatments.'
          }
        }
      ]
    });

    render(
      <MemoryRouter>
        <HealthRoadmap />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(riskAssessmentService.getAssessments).toHaveBeenCalledWith(
        PATIENT_ID,
        expect.any(Object)
      );
    });

    const card3m = await screen.findByTestId('roadmap-interval-threeMonth');
    expect(within(card3m).getByText('Hemoglobin A1c (HbA1c)')).toBeInTheDocument();

    const card6m = screen.getByTestId('roadmap-interval-sixMonth');
    expect(
      within(card6m).getByText(/Comprehensive Metabolic Panel/i)
    ).toBeInTheDocument();
    expect(
      within(card6m).getByText(/Monitors: Diabetic Kidney Disease/i)
    ).toBeInTheDocument();

    const card1y = screen.getByTestId('roadmap-interval-oneYear');
    expect(
      within(card1y).getByText(/Urine Albumin-to-Creatinine Ratio/i)
    ).toBeInTheDocument();

    expect(
      screen.getByText(/Subject to healthcare professional review/i)
    ).toBeInTheDocument();
  });

  it('displays empty state when no assessments exist yet', async () => {
    riskAssessmentService.getAssessments.mockResolvedValue({
      success: true,
      data: []
    });

    render(
      <MemoryRouter>
        <HealthRoadmap />
      </MemoryRouter>
    );

    expect(
      await screen.findByText(/No Monitoring Roadmap Available Yet/i)
    ).toBeInTheDocument();
  });
});
