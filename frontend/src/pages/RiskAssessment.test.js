import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import RiskAssessment from './RiskAssessment';
import { usePatient } from '../services/PatientContext';
import { riskAssessmentService } from '../services/riskAssessmentService';

jest.mock('../services/PatientContext', () => ({
  usePatient: jest.fn()
}));

jest.mock('../services/riskAssessmentService', () => ({
  riskAssessmentService: {
    getTimelineContext: jest.fn(),
    getAssessments: jest.fn(),
    createAssessment: jest.fn()
  }
}));

const PATIENT_ID = '673cf9010000000000000011';

const timelineWithPrescriptions = {
  totalRecords: 2,
  totalPrescriptions: 1,
  totalLabReports: 1,
  prescriptions: [
    {
      recordId: 'rec1',
      title: 'Endocrinology Follow-Up',
      recordDate: '2026-11-20T00:00:00.000Z',
      disease: 'Type 2 Diabetes',
      medicines: ['Metformin']
    }
  ],
  labReports: [
    {
      recordId: 'rec2',
      title: 'Lipid Panel Report',
      recordDate: '2026-11-18T00:00:00.000Z',
      disease: 'Dyslipidemia',
      description: 'Elevated LDL'
    }
  ],
  extractedConditions: ['Type 2 Diabetes', 'Dyslipidemia'],
  extractedMedicines: ['Metformin'],
  inferredClinicalFlags: {
    diabetes: true,
    prevalentHyp: false,
    bpMeds: false,
    prevalentStroke: false
  }
};

const timelineOnlyAssessment = {
  _id: '673d0b010000000000000099',
  assessmentDate: '2026-12-18T14:50:00.000Z',
  mlAssessmentRun: false,
  mlSkipReason: 'Framingham ML model was not run because BMI/BP were omitted.',
  predictedDisease: 'Medical Timeline Secondary Disease Risk Review',
  probability: null,
  riskScore: null,
  riskCategory: 'High',
  timelineSummary: { totalPrescriptions: 1, totalLabReports: 1 },
  secondaryDiseaseRisks: [
    {
      disease: 'Diabetic Kidney Disease (Nephropathy)',
      riskLevel: 'Moderate',
      sourceType: 'Clinical Guideline',
      matchedConditions: ['Type 2 Diabetes'],
      matchedMedicines: ['Metformin'],
      explanation: 'Chronic hyperglycemia can reduce kidney filtration over time.',
      guidelineReference: 'ADA Standards of Care / KDIGO'
    }
  ],
  suggestedLabTests: [
    {
      testName: 'Hemoglobin A1c (HbA1c)',
      purpose: 'Measures 2–3 month average glycemic control.',
      priority: 'Recommended',
      reason: 'Monitors/prevents: ASCVD',
      referenceSource: 'ADA Standards of Care'
    }
  ],
  labRecommendationMeta: {
    professionalDiscussionNote: 'Discuss suggested tests with a healthcare professional.'
  },
  disclaimer: 'Informational only.'
};

describe('RiskAssessment Page (Timeline + ML)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    usePatient.mockReturnValue({
      selectedPatientId: PATIENT_ID,
      selectedPatient: {
        _id: PATIENT_ID,
        name: 'John Doe',
        relationship: 'self',
        age: 55,
        gender: 'male'
      },
      loading: false,
      error: '',
      refreshPatients: jest.fn()
    });
  });

  it('auto-fetches Medical Timeline prescriptions and allows running timeline-only secondary risk assessment', async () => {
    riskAssessmentService.getTimelineContext.mockResolvedValue({
      success: true,
      data: timelineWithPrescriptions
    });
    riskAssessmentService.getAssessments.mockResolvedValue({
      success: true,
      data: []
    });
    riskAssessmentService.createAssessment.mockResolvedValue({
      success: true,
      data: timelineOnlyAssessment
    });

    render(
      <MemoryRouter>
        <RiskAssessment />
      </MemoryRouter>
    );

    const timelinePanel = await screen.findByTestId('timeline-context-panel');
    expect(
      await within(timelinePanel).findByText('Endocrinology Follow-Up')
    ).toBeInTheDocument();
    expect(within(timelinePanel).getAllByText('Type 2 Diabetes').length).toBeGreaterThanOrEqual(1);
    expect(within(timelinePanel).getAllByText('Metformin').length).toBeGreaterThanOrEqual(1);

    // Run directly from timeline without entering BMI/BP
    fireEvent.click(
      screen.getByRole('button', { name: /Analyze Timeline & Calculate Risk/i })
    );

    await waitFor(() => {
      expect(riskAssessmentService.createAssessment).toHaveBeenCalledWith(
        PATIENT_ID,
        expect.objectContaining({
          bmi: null,
          systolicBp: null,
          diastolicBp: null,
          diabetes: true
        })
      );
    });

    const activeCard = await screen.findByTestId('active-assessment-card');
    expect(within(activeCard).getByText(/Diabetic Kidney Disease/i)).toBeInTheDocument();
    expect(within(activeCard).getByText(/ML Skipped/i)).toBeInTheDocument();
    expect(screen.queryByText(/Suggested Preventive Laboratory Tests/i)).not.toBeInTheDocument();
  });

  it('handles empty Medical Timeline cleanly and requires BMI/BP before submitting', async () => {
    riskAssessmentService.getTimelineContext.mockResolvedValue({
      success: true,
      data: {
        totalRecords: 0,
        totalPrescriptions: 0,
        totalLabReports: 0,
        prescriptions: [],
        labReports: [],
        extractedConditions: [],
        extractedMedicines: [],
        inferredClinicalFlags: {}
      }
    });
    riskAssessmentService.getAssessments.mockResolvedValue({
      success: true,
      data: []
    });

    render(
      <MemoryRouter>
        <RiskAssessment />
      </MemoryRouter>
    );

    expect(
      await screen.findByText(/No Prescriptions or Lab Reports Found in Medical Timeline/i)
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole('button', { name: /Run Risk Assessment/i })
    );

    expect(
      await screen.findByText(/No saved prescriptions or lab reports were found on the timeline/i)
    ).toBeInTheDocument();
    expect(riskAssessmentService.createAssessment).not.toHaveBeenCalled();
  });
});
