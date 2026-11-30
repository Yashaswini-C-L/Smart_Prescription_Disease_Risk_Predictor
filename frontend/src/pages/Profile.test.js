import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import Profile from './Profile';
import { authService } from '../services/authService';

const mockUpdateProfile = jest.fn();

jest.mock('../services/AuthContext', () => ({
  useAuth: () => ({
    updateProfile: mockUpdateProfile
  })
}));

jest.mock('../services/authService', () => ({
  authService: {
    getProfile: jest.fn()
  }
}));

const sampleProfileUser = {
  _id: '673cf9010000000000000001',
  name: 'Fictional Patient',
  email: 'patient@example.com',
  age: 42,
  gender: 'female',
  bloodGroup: 'A+',
  contactNumber: '+91 90000 00000',
  address: '100 Sample Clinic Road, Test City',
  allergies: ['Penicillin', 'Sulfa drugs'],
  chronicConditions: ['Hypertension']
};

describe('Profile Page Hydration & Updates', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('shows loading state while fetching profile and does not show empty form inputs', () => {
    authService.getProfile.mockReturnValue(new Promise(() => {}));

    render(<Profile />);

    expect(screen.getByText('Loading patient profile...')).toBeInTheDocument();
    expect(screen.queryByLabelText('Full Name')).not.toBeInTheDocument();
  });

  test('hydrates all personal and medical profile fields from GET /api/auth/profile on mount', async () => {
    authService.getProfile.mockResolvedValue({
      success: true,
      data: { user: sampleProfileUser }
    });

    render(<Profile />);

    await waitFor(() => {
      expect(screen.getByLabelText('Full Name')).toHaveValue('Fictional Patient');
    });

    expect(screen.getByLabelText('Email Address')).toHaveValue('patient@example.com');
    expect(screen.getByLabelText('Age (Years)')).toHaveValue(42);
    expect(screen.getByLabelText('Biological Gender')).toHaveValue('female');
    expect(screen.getByLabelText('Blood Group')).toHaveValue('A+');
    expect(screen.getByLabelText('Contact Phone')).toHaveValue('+91 90000 00000');
    expect(screen.getByLabelText('Address / Location')).toHaveValue('100 Sample Clinic Road, Test City');
    expect(screen.getByLabelText('Known Drug / Food Allergies')).toHaveValue('Penicillin, Sulfa drugs');
    expect(screen.getByLabelText('Existing Chronic Conditions')).toHaveValue('Hypertension');
  });

  test('shows error state on loading failure and retries successfully', async () => {
    authService.getProfile
      .mockRejectedValueOnce({
        response: { data: { message: 'Network unavailable' } }
      })
      .mockResolvedValueOnce({
        success: true,
        data: { user: sampleProfileUser }
      });

    render(<Profile />);

    await waitFor(() => {
      expect(screen.getByText('Failed to Load Profile')).toBeInTheDocument();
    });
    expect(screen.getByText('Network unavailable')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.getByLabelText('Contact Phone')).toHaveValue('+91 90000 00000');
    });
    expect(authService.getProfile).toHaveBeenCalledTimes(2);
  });

  test('preserves profile update functionality and reflects saved changes', async () => {
    authService.getProfile.mockResolvedValue({
      success: true,
      data: { user: sampleProfileUser }
    });

    const updatedUser = {
      ...sampleProfileUser,
      contactNumber: '+91 98888 77777',
      allergies: ['Penicillin', 'Latex']
    };

    mockUpdateProfile.mockResolvedValue({
      success: true,
      message: 'Profile updated successfully',
      data: { user: updatedUser }
    });

    render(<Profile />);

    await waitFor(() => {
      expect(screen.getByLabelText('Contact Phone')).toHaveValue('+91 90000 00000');
    });

    fireEvent.change(screen.getByLabelText('Contact Phone'), {
      target: { name: 'contactNumber', value: '+91 98888 77777' }
    });
    fireEvent.change(screen.getByLabelText('Known Drug / Food Allergies'), {
      target: { name: 'allergies', value: 'Penicillin, Latex' }
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Profile Changes/i }));

    await waitFor(() => {
      expect(screen.getByText('Profile updated successfully')).toBeInTheDocument();
    });

    expect(mockUpdateProfile).toHaveBeenCalledWith({
      name: 'Fictional Patient',
      age: 42,
      gender: 'female',
      bloodGroup: 'A+',
      contactNumber: '+91 98888 77777',
      address: '100 Sample Clinic Road, Test City',
      allergies: ['Penicillin', 'Latex'],
      chronicConditions: ['Hypertension']
    });

    expect(screen.getByLabelText('Contact Phone')).toHaveValue('+91 98888 77777');
    expect(screen.getByLabelText('Known Drug / Food Allergies')).toHaveValue('Penicillin, Latex');
  });

  test('displays API error message when profile update fails without clearing form', async () => {
    authService.getProfile.mockResolvedValue({
      success: true,
      data: { user: sampleProfileUser }
    });

    mockUpdateProfile.mockRejectedValue({
      response: { data: { message: 'Failed to save profile parameters' } }
    });

    render(<Profile />);

    await waitFor(() => {
      expect(screen.getByLabelText('Full Name')).toHaveValue('Fictional Patient');
    });

    fireEvent.click(screen.getByRole('button', { name: /Save Profile Changes/i }));

    expect(
      await screen.findByText('Failed to save profile parameters')
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Full Name')).toHaveValue('Fictional Patient');
  });
});
