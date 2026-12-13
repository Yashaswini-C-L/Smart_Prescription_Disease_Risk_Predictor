import React from 'react';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';
import Profile from './Profile';
import Login from './Login';
import { AuthProvider } from '../services/AuthContext';
import { authService } from '../services/authService';
import api from '../services/api';

jest.mock('../services/api', () => {
  const actualAxios = jest.requireActual('axios');
  const instance = actualAxios.create();
  instance.get = jest.fn();
  instance.put = jest.fn();
  instance.post = jest.fn();
  instance.delete = jest.fn();
  return {
    __esModule: true,
    default: instance
  };
});

const sampleUser = {
  _id: '673cf9010000000000000001',
  name: 'Fictional Owner',
  email: 'owner@example.com',
  age: 38,
  gender: 'female',
  bloodGroup: 'A+'
};

const renderProfileFlow = () =>
  render(
    <AuthProvider>
      <MemoryRouter initialEntries={['/profile']}>
        <Routes>
          <Route path="/profile" element={<Profile />} />
          <Route path="/login" element={<Login />} />
        </Routes>
      </MemoryRouter>
    </AuthProvider>
  );

describe('Profile Delete Account Flow (Frontend Integration)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    localStorage.setItem('token', 'valid-jwt-token');
    localStorage.setItem('user', JSON.stringify(sampleUser));
    localStorage.setItem('selectedPatientProfileId', '673cf9010000000000000011');

    api.get.mockResolvedValue({
      data: {
        success: true,
        data: { user: sampleUser }
      }
    });
  });

  test('renders Danger Zone, opens/closes accessible dialog, validates password & exact DELETE confirmation', async () => {
    renderProfileFlow();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /Account Settings & Danger Zone/i })).toBeInTheDocument();
    });

    const deleteTrigger = screen.getByRole('button', { name: /^Delete Account$/i });
    fireEvent.click(deleteTrigger);

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog).toHaveAttribute('aria-labelledby', 'delete-account-dialog-title');
    expect(dialog).toHaveAttribute('aria-describedby', 'delete-account-dialog-desc');
    expect(screen.getByText(/all family patient profiles \(including archived profiles\)/i)).toBeInTheDocument();

    const passwordInput = screen.getByLabelText(/Current Password/i);
    const confirmationInput = screen.getByLabelText(/Type DELETE to confirm/i);
    const finalSubmitBtn = screen.getByRole('button', { name: /Permanently Delete Account/i });

    // Disabled initially
    expect(finalSubmitBtn).toBeDisabled();

    // Lowercase 'delete' keeps button disabled
    fireEvent.change(passwordInput, { target: { value: 'ValidPass123' } });
    fireEvent.change(confirmationInput, { target: { value: 'delete' } });
    expect(finalSubmitBtn).toBeDisabled();

    // Over 72 UTF-8 byte password shows error and disables button
    const over72 = `A1${'🔒'.repeat(18)}`;
    fireEvent.change(passwordInput, { target: { value: over72 } });
    fireEvent.change(confirmationInput, { target: { value: 'DELETE' } });
    expect(
      screen.getByText(/Password cannot exceed 72 bytes in UTF-8 encoding/i)
    ).toBeInTheDocument();
    expect(finalSubmitBtn).toBeDisabled();

    // Valid password + exact DELETE enables submit
    fireEvent.change(passwordInput, { target: { value: 'ValidPass123' } });
    expect(finalSubmitBtn).toBeEnabled();

    // Close via Escape key
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Re-open and close via Cancel button
    fireEvent.click(deleteTrigger);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  test('sends DELETE /api/auth/account with payload, prevents duplicate submission, clears session/localStorage, and redirects to /login', async () => {
    let resolveDelete;
    api.delete.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDelete = resolve;
        })
    );

    renderProfileFlow();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Delete Account$/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Delete Account$/i }));
    fireEvent.change(screen.getByLabelText(/Current Password/i), {
      target: { value: 'OwnerPassword123' }
    });
    fireEvent.change(screen.getByLabelText(/Type DELETE to confirm/i), {
      target: { value: 'DELETE' }
    });

    const submitBtn = screen.getByRole('button', { name: /Permanently Delete Account/i });
    fireEvent.click(submitBtn);
    fireEvent.click(submitBtn);

    expect(api.delete).toHaveBeenCalledTimes(1);
    expect(api.delete).toHaveBeenCalledWith('/auth/account', {
      data: {
        currentPassword: 'OwnerPassword123',
        confirmation: 'DELETE'
      }
    });
    expect(screen.getByRole('button', { name: /Deleting Account/i })).toBeDisabled();

    resolveDelete({
      data: {
        success: true,
        message: 'Account deleted permanently'
      }
    });

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Sign In/i })).toBeInTheDocument();
    });

    // Confirmation banner shown on /login
    expect(screen.getByRole('status')).toHaveTextContent(
      'Your account and all associated family profiles have been permanently deleted.'
    );

    // Token, user, and selectedPatientProfileId cleared from localStorage
    expect(localStorage.getItem('token')).toBeNull();
    expect(localStorage.getItem('user')).toBeNull();
    expect(localStorage.getItem('selectedPatientProfileId')).toBeNull();
  });

  test('keeps dialog open, preserves confirmation text, clears password, and displays safe error on API failure', async () => {
    api.delete.mockRejectedValueOnce({
      response: {
        status: 401,
        data: { message: 'Current password is incorrect' }
      }
    });

    renderProfileFlow();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /^Delete Account$/i })).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /^Delete Account$/i }));
    fireEvent.change(screen.getByLabelText(/Current Password/i), {
      target: { value: 'WrongPassword123' }
    });
    fireEvent.change(screen.getByLabelText(/Type DELETE to confirm/i), {
      target: { value: 'DELETE' }
    });

    fireEvent.click(screen.getByRole('button', { name: /Permanently Delete Account/i }));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent(
        'The current password you entered is incorrect. Please try again.'
      );
    });

    // Dialog remains open; DELETE confirmation preserved; password cleared safely
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText(/Type DELETE to confirm/i)).toHaveValue('DELETE');
    expect(screen.getByLabelText(/Current Password/i)).toHaveValue('');
    expect(localStorage.getItem('token')).toBe('valid-jwt-token');
    expect(authService.getCurrentUser()).not.toBeNull();
  });
});
