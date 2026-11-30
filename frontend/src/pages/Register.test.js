import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Register from './Register';

const mockRegister = jest.fn();

jest.mock('../services/AuthContext', () => ({
  useAuth: () => ({
    register: mockRegister
  })
}));

const renderRegister = () =>
  render(
    <MemoryRouter initialEntries={['/register']}>
      <Routes>
        <Route path="/register" element={<Register />} />
        <Route path="/" element={<div>Dashboard Home</div>} />
      </Routes>
    </MemoryRouter>
  );

describe('Register Page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('enforces required-field attributes and client-side password validation', async () => {
    renderRegister();

    const nameInput = screen.getByPlaceholderText('e.g. John Doe');
    const emailInput = screen.getByPlaceholderText('patient@example.com');
    const passwordInputs = screen.getAllByPlaceholderText('••••••••');

    expect(nameInput).toBeRequired();
    expect(emailInput).toBeRequired();
    expect(passwordInputs[0]).toBeRequired();
    expect(passwordInputs[1]).toBeRequired();

    // Password mismatch
    fireEvent.change(nameInput, { target: { value: 'Fictional Patient' } });
    fireEvent.change(emailInput, { target: { value: 'patient@example.com' } });
    fireEvent.change(passwordInputs[0], { target: { value: 'Password123' } });
    fireEvent.change(passwordInputs[1], { target: { value: 'Different123' } });
    fireEvent.click(screen.getByRole('button', { name: /^Register$/i }));

    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
    expect(mockRegister).not.toHaveBeenCalled();

    // Weak password (< 8 characters)
    fireEvent.change(passwordInputs[0], { target: { value: 'Short1' } });
    fireEvent.change(passwordInputs[1], { target: { value: 'Short1' } });
    fireEvent.click(screen.getByRole('button', { name: /^Register$/i }));

    expect(await screen.findByText('Password must be at least 8 characters long')).toBeInTheDocument();
    expect(mockRegister).not.toHaveBeenCalled();
  });

  test('submits valid registration details and navigates to dashboard', async () => {
    mockRegister.mockResolvedValue({ success: true });

    renderRegister();

    fireEvent.change(screen.getByPlaceholderText('e.g. John Doe'), {
      target: { value: 'Fictional Patient' }
    });
    fireEvent.change(screen.getByPlaceholderText('patient@example.com'), {
      target: { value: 'patient@example.com' }
    });
    const passwordInputs = screen.getAllByPlaceholderText('••••••••');
    fireEvent.change(passwordInputs[0], { target: { value: 'Password123' } });
    fireEvent.change(passwordInputs[1], { target: { value: 'Password123' } });

    fireEvent.click(screen.getByRole('button', { name: /^Register$/i }));

    await waitFor(() => {
      expect(mockRegister).toHaveBeenCalledWith({
        name: 'Fictional Patient',
        email: 'patient@example.com',
        password: 'Password123'
      });
    });

    expect(await screen.findByText('Dashboard Home')).toBeInTheDocument();
  });

  test('displays duplicate email / API error message when registration fails', async () => {
    mockRegister.mockRejectedValue({
      response: { data: { message: 'An account with this email address already exists' } }
    });

    renderRegister();

    fireEvent.change(screen.getByPlaceholderText('e.g. John Doe'), {
      target: { value: 'Fictional Patient' }
    });
    fireEvent.change(screen.getByPlaceholderText('patient@example.com'), {
      target: { value: 'duplicate@example.com' }
    });
    const passwordInputs = screen.getAllByPlaceholderText('••••••••');
    fireEvent.change(passwordInputs[0], { target: { value: 'Password123' } });
    fireEvent.change(passwordInputs[1], { target: { value: 'Password123' } });

    fireEvent.click(screen.getByRole('button', { name: /^Register$/i }));

    expect(
      await screen.findByText('An account with this email address already exists')
    ).toBeInTheDocument();
  });
});
