import React from 'react';
import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { AuthProvider, useAuth } from './AuthContext';
import { authService } from './authService';

jest.mock('./authService', () => ({
  authService: {
    getCurrentUser: jest.fn(),
    getProfile: jest.fn(),
    login: jest.fn(),
    register: jest.fn(),
    updateProfile: jest.fn(),
    logout: jest.fn()
  }
}));

const AuthConsumer = () => {
  const { user, token, loading, isAuthenticated, login, logout } = useAuth();
  return (
    <div>
      <span data-testid="loading">{String(loading)}</span>
      <span data-testid="authenticated">{String(isAuthenticated)}</span>
      <span data-testid="user-email">{user?.email || 'none'}</span>
      <span data-testid="token">{token || 'none'}</span>
      <button
        type="button"
        onClick={() => login({ email: 'patient@example.com', password: 'Password123' })}
      >
        Trigger Login
      </button>
      <button type="button" onClick={logout}>
        Trigger Logout
      </button>
    </div>
  );
};

describe('AuthContext', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
  });

  test('initializes unauthenticated when no token is stored', async () => {
    authService.getCurrentUser.mockReturnValue(null);

    render(
      <AuthProvider>
        <AuthConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('false');
    });

    expect(screen.getByTestId('authenticated')).toHaveTextContent('false');
    expect(screen.getByTestId('user-email')).toHaveTextContent('none');
    expect(authService.getProfile).not.toHaveBeenCalled();
  });

  test('initializes and hydrates authenticated user when valid token exists', async () => {
    localStorage.setItem('token', 'valid-test-token');
    authService.getCurrentUser.mockReturnValue({ email: 'patient@example.com' });
    authService.getProfile.mockResolvedValue({
      success: true,
      data: { user: { id: '1', name: 'Fictional Patient', email: 'patient@example.com' } }
    });

    render(
      <AuthProvider>
        <AuthConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('false');
    });

    expect(authService.getProfile).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('authenticated')).toHaveTextContent('true');
    expect(screen.getByTestId('user-email')).toHaveTextContent('patient@example.com');
  });

  test('updates authentication state on successful login and clears it on logout', async () => {
    authService.getCurrentUser.mockReturnValue(null);
    authService.login.mockResolvedValue({
      success: true,
      data: {
        user: { id: '1', name: 'Fictional Patient', email: 'patient@example.com' },
        token: 'new-jwt-token'
      }
    });

    render(
      <AuthProvider>
        <AuthConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('false');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Login' }));

    await waitFor(() => {
      expect(screen.getByTestId('authenticated')).toHaveTextContent('true');
    });
    expect(screen.getByTestId('user-email')).toHaveTextContent('patient@example.com');
    expect(screen.getByTestId('token')).toHaveTextContent('new-jwt-token');

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Logout' }));

    expect(authService.logout).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('authenticated')).toHaveTextContent('false');
    expect(screen.getByTestId('user-email')).toHaveTextContent('none');
    expect(screen.getByTestId('token')).toHaveTextContent('none');
  });

  test('clears state when stored session is expired/invalid or auth:expired event fires', async () => {
    localStorage.setItem('token', 'expired-test-token');
    authService.getCurrentUser.mockReturnValue({ email: 'patient@example.com' });
    authService.getProfile.mockRejectedValueOnce(new Error('401 Unauthorized'));

    render(
      <AuthProvider>
        <AuthConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('loading')).toHaveTextContent('false');
    });

    expect(authService.logout).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('authenticated')).toHaveTextContent('false');
    expect(screen.getByTestId('user-email')).toHaveTextContent('none');

    // Also verify auth:expired custom event clears an active session
    authService.login.mockResolvedValue({
      success: true,
      data: {
        user: { id: '1', email: 'patient@example.com' },
        token: 'active-token'
      }
    });

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Login' }));
    await waitFor(() => {
      expect(screen.getByTestId('authenticated')).toHaveTextContent('true');
    });

    act(() => {
      window.dispatchEvent(new Event('auth:expired'));
    });

    expect(screen.getByTestId('authenticated')).toHaveTextContent('false');
    expect(screen.getByTestId('token')).toHaveTextContent('none');
  });
});
