import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Login from './Login';

const mockLogin = jest.fn();

jest.mock('../services/AuthContext', () => ({
  useAuth: () => ({
    login: mockLogin
  })
}));

const renderLogin = () =>
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/" element={<div>Dashboard Home</div>} />
      </Routes>
    </MemoryRouter>
  );

describe('Login Page', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('enforces required-field validation on email and password inputs', () => {
    renderLogin();

    const emailInput = screen.getByPlaceholderText('patient@example.com');
    const passwordInput = screen.getByPlaceholderText('••••••••');

    expect(emailInput).toBeRequired();
    expect(passwordInput).toBeRequired();
  });

  test('submits valid credentials and navigates to dashboard on success', async () => {
    mockLogin.mockResolvedValue({ success: true });

    renderLogin();

    fireEvent.change(screen.getByPlaceholderText('patient@example.com'), {
      target: { value: 'patient@example.com' }
    });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), {
      target: { value: 'SecurePass123' }
    });

    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    await waitFor(() => {
      expect(mockLogin).toHaveBeenCalledWith({
        email: 'patient@example.com',
        password: 'SecurePass123'
      });
    });

    expect(await screen.findByText('Dashboard Home')).toBeInTheDocument();
  });

  test('displays API error message on invalid credentials', async () => {
    mockLogin.mockRejectedValue({
      response: { data: { message: 'Invalid email or password' } }
    });

    renderLogin();

    fireEvent.change(screen.getByPlaceholderText('patient@example.com'), {
      target: { value: 'patient@example.com' }
    });
    fireEvent.change(screen.getByPlaceholderText('••••••••'), {
      target: { value: 'WrongPass123' }
    });

    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));

    expect(await screen.findByText('Invalid email or password')).toBeInTheDocument();
  });
});
