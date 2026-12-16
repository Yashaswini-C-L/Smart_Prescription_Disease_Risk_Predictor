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
    deleteAccount: jest.fn(),
    archiveAccount: jest.fn(),
    reactivateAccount: jest.fn(),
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

  test('deleteAccount clears authentication state on success', async () => {
    localStorage.setItem('token', 'active-token');
    authService.getCurrentUser.mockReturnValue({ id: '1', email: 'patient@example.com' });
    authService.getProfile.mockResolvedValue({
      success: true,
      data: { user: { id: '1', name: 'Fictional Patient', email: 'patient@example.com' } }
    });
    authService.deleteAccount.mockResolvedValue({
      success: true,
      message: 'Account deleted permanently'
    });

    const DeleteConsumer = () => {
      const { isAuthenticated, deleteAccount } = useAuth();
      return (
        <div>
          <span data-testid="auth-flag">{String(isAuthenticated)}</span>
          <button
            type="button"
            onClick={() =>
              deleteAccount({ currentPassword: 'ValidPassword123', confirmation: 'DELETE' })
            }
          >
            Trigger Delete Account
          </button>
        </div>
      );
    };

    render(
      <AuthProvider>
        <DeleteConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('auth-flag')).toHaveTextContent('true');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Trigger Delete Account' }));

    await waitFor(() => {
      expect(screen.getByTestId('auth-flag')).toHaveTextContent('false');
    });
    expect(authService.deleteAccount).toHaveBeenCalledWith({
      currentPassword: 'ValidPassword123',
      confirmation: 'DELETE'
    });
    expect(authService.logout).toHaveBeenCalledTimes(1);
  });

  test('archiveAccount clears state and reactivateAccount restores user and fresh token', async () => {
    localStorage.setItem('token', 'pre-archive-token');
    authService.getCurrentUser.mockReturnValue({ id: '1', email: 'patient@example.com' });
    authService.getProfile.mockResolvedValue({
      success: true,
      data: { user: { id: '1', name: 'Fictional Patient', email: 'patient@example.com', isActive: true } }
    });
    authService.archiveAccount.mockResolvedValue({
      success: true,
      message: 'Account archived'
    });
    authService.reactivateAccount.mockResolvedValue({
      success: true,
      data: {
        user: { id: '1', name: 'Fictional Patient', email: 'patient@example.com' },
        token: 'fresh-reactivated-token'
      }
    });

    const ArchiveReactivateConsumer = () => {
      const { isAuthenticated, token, user, archiveAccount, reactivateAccount } = useAuth();
      return (
        <div>
          <span data-testid="ar-auth">{String(isAuthenticated)}</span>
          <span data-testid="ar-token">{token || 'none'}</span>
          <span data-testid="ar-email">{user?.email || 'none'}</span>
          <button type="button" onClick={() => archiveAccount({ currentPassword: 'ValidPassword123' })}>
            Archive Account Action
          </button>
          <button
            type="button"
            onClick={() => reactivateAccount({ email: 'patient@example.com', password: 'ValidPassword123' })}
          >
            Reactivate Account Action
          </button>
        </div>
      );
    };

    render(
      <AuthProvider>
        <ArchiveReactivateConsumer />
      </AuthProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('ar-auth')).toHaveTextContent('true');
    });

    fireEvent.click(screen.getByRole('button', { name: 'Archive Account Action' }));
    await waitFor(() => {
      expect(screen.getByTestId('ar-auth')).toHaveTextContent('false');
    });
    expect(screen.getByTestId('ar-token')).toHaveTextContent('none');
    expect(authService.archiveAccount).toHaveBeenCalledWith({
      currentPassword: 'ValidPassword123'
    });

    fireEvent.click(screen.getByRole('button', { name: 'Reactivate Account Action' }));
    await waitFor(() => {
      expect(screen.getByTestId('ar-auth')).toHaveTextContent('true');
    });
    expect(screen.getByTestId('ar-token')).toHaveTextContent('fresh-reactivated-token');
    expect(screen.getByTestId('ar-email')).toHaveTextContent('patient@example.com');
  });

  test('rejects stored session if profile hydration indicates account is archived', async () => {
    localStorage.setItem('token', 'stale-token');
    authService.getCurrentUser.mockReturnValue({ id: '1', email: 'archived@example.com' });
    authService.getProfile.mockResolvedValueOnce({
      success: true,
      data: { user: { id: '1', email: 'archived@example.com', isActive: false } }
    });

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
    expect(screen.getByTestId('token')).toHaveTextContent('none');
  });
});
