import React, { useState, useEffect, useRef } from 'react';
import { AlertTriangle, AlertCircle, Lock, Trash2, X } from 'lucide-react';

const MAX_PASSWORD_UTF8_BYTES = 72;

const getUtf8ByteLength = (value) => {
  if (!value || typeof value !== 'string') return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return unescape(encodeURIComponent(value)).length;
};

export const getSafeDeleteErrorMessage = (err) => {
  const status = err?.response?.status;
  const serverMessage = err?.response?.data?.message;

  if (status === 401) {
    if (serverMessage === 'Current password is incorrect') {
      return 'The current password you entered is incorrect. Please try again.';
    }
    return 'Your session has expired. Please sign in again.';
  }
  if (status === 400) {
    return serverMessage || 'Please check your current password and confirmation text.';
  }
  if (status === 429) {
    return serverMessage || 'Too many account deletion attempts. Please wait 15 minutes and try again.';
  }
  if (status === 503) {
    return 'Account deletion is temporarily unavailable. Please try again shortly.';
  }
  if (status >= 500) {
    return 'A server error occurred while deleting your account. Please try again.';
  }
  if (!err?.response) {
    return 'Unable to connect to the server. Please check your connection and try again.';
  }
  return 'Unable to delete your account right now. Please try again.';
};

const DeleteAccountDialog = ({ isOpen, onClose, onConfirmDelete }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [isDeleting, setIsDeleting] = useState(false);

  const isDeletingRef = useRef(false);
  const passwordInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      setCurrentPassword('');
      setConfirmation('');
      setErrorMessage('');
      setIsDeleting(false);
      isDeletingRef.current = false;
      return undefined;
    }

    if (passwordInputRef.current) {
      passwordInputRef.current.focus();
    }

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isDeletingRef.current) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const passwordBytes = getUtf8ByteLength(currentPassword);
  const passwordTooLong = passwordBytes > MAX_PASSWORD_UTF8_BYTES;
  const isConfirmationValid = confirmation === 'DELETE';
  const isFormValid =
    currentPassword.length > 0 && !passwordTooLong && isConfirmationValid;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isDeletingRef.current || !isFormValid) {
      return;
    }

    isDeletingRef.current = true;
    setIsDeleting(true);
    setErrorMessage('');

    try {
      await onConfirmDelete({ currentPassword, confirmation });
    } catch (err) {
      setErrorMessage(getSafeDeleteErrorMessage(err));
      setCurrentPassword('');
    } finally {
      isDeletingRef.current = false;
      setIsDeleting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-forest-dark/50"
      onClick={() => {
        if (!isDeleting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-account-dialog-title"
        aria-describedby="delete-account-dialog-desc"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-ivory-dark">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-red-50 border border-red-200 flex items-center justify-center text-red-600 shrink-0">
              <AlertTriangle className="w-4 h-4" />
            </div>
            <div>
              <h3
                id="delete-account-dialog-title"
                className="text-base font-bold text-forest-dark"
              >
                Delete Account Permanently
              </h3>
              <p className="text-xs text-gray-500">This action cannot be reversed.</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isDeleting}
            aria-label="Close delete account dialog"
            className="p-1.5 rounded-lg text-gray-500 hover:text-forest-dark hover:bg-ivory transition-colors focus:outline-none focus:ring-2 focus:ring-forest disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scope explanation */}
        <div
          id="delete-account-dialog-desc"
          className="mt-4 p-3.5 rounded-lg bg-ivory-light border border-ivory-dark text-xs text-gray-700 leading-relaxed"
        >
          Deleting your account permanently removes your owner account,{' '}
          <strong className="text-forest-dark">
            all family patient profiles (including archived profiles)
          </strong>
          , and all associated account data. Once deleted, none of these records can be recovered.
        </div>

        {errorMessage && (
          <div
            role="alert"
            className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs flex items-start gap-2"
          >
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{errorMessage}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="mt-4 space-y-4">
          <div>
            <label
              htmlFor="delete-account-password"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Current Password <span className="text-red-600">*</span>
            </label>
            <div className="relative">
              <input
                ref={passwordInputRef}
                id="delete-account-password"
                type="password"
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                disabled={isDeleting}
                placeholder="Enter your current password"
                autoComplete="current-password"
                aria-required="true"
                aria-invalid={passwordTooLong}
                aria-describedby={passwordTooLong ? 'delete-password-length-error' : undefined}
                className={`w-full px-3.5 py-2.5 pl-9 text-sm rounded-lg border focus:outline-none focus:ring-2 bg-white transition ${
                  passwordTooLong
                    ? 'border-red-400 focus:ring-red-500'
                    : 'border-gray-200 focus:ring-forest'
                }`}
              />
              <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
            </div>
            {passwordTooLong && (
              <p id="delete-password-length-error" className="text-xs text-red-600 mt-1">
                Password cannot exceed 72 bytes in UTF-8 encoding.
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="delete-account-confirmation"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Type <span className="font-mono font-bold text-red-700">DELETE</span> to confirm{' '}
              <span className="text-red-600">*</span>
            </label>
            <input
              id="delete-account-confirmation"
              type="text"
              value={confirmation}
              onChange={(e) => {
                setConfirmation(e.target.value);
                if (errorMessage) setErrorMessage('');
              }}
              disabled={isDeleting}
              placeholder="DELETE"
              autoComplete="off"
              aria-required="true"
              className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest bg-white transition font-mono"
            />
          </div>

          {/* Final Warning */}
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
            <strong>Final warning:</strong> Your active session will end immediately and all
            account and family profile data will be permanently erased.
          </div>

          <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isDeleting}
              className="w-full sm:w-auto px-4 py-2.5 rounded-lg border border-ivory-dark bg-ivory-light hover:bg-ivory text-forest-dark font-medium text-xs sm:text-sm transition-colors min-h-[44px] disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!isFormValid || isDeleting}
              className="w-full sm:w-auto bg-red-600 hover:bg-red-700 text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg transition-colors shadow-sm disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2 min-h-[44px]"
            >
              <Trash2 className="w-4 h-4" />
              <span>{isDeleting ? 'Deleting Account...' : 'Permanently Delete Account'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default DeleteAccountDialog;
