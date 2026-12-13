import React, { useState, useEffect, useRef } from 'react';
import { Archive, AlertCircle, Lock, X } from 'lucide-react';

const MAX_PASSWORD_UTF8_BYTES = 72;

const getUtf8ByteLength = (value) => {
  if (!value || typeof value !== 'string') return 0;
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).length;
  }
  return unescape(encodeURIComponent(value)).length;
};

export const getSafeArchiveErrorMessage = (err) => {
  const status = err?.response?.status;
  const serverMessage = err?.response?.data?.message;

  if (status === 401) {
    if (serverMessage === 'Current password is incorrect') {
      return 'The current password you entered is incorrect. Please try again.';
    }
    return 'Your session has expired. Please sign in again.';
  }
  if (status === 400) {
    return serverMessage || 'Please check your current password and try again.';
  }
  if (status === 429) {
    return serverMessage || 'Too many account archive attempts. Please wait 15 minutes and try again.';
  }
  if (status >= 500) {
    return 'A server error occurred while archiving your account. Please try again.';
  }
  if (!err?.response) {
    return 'Unable to connect to the server. Please check your connection and try again.';
  }
  return 'Unable to archive your account right now. Please try again.';
};

const ArchiveAccountDialog = ({ isOpen, onClose, onConfirmArchive }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [isConfirmed, setIsConfirmed] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [isArchiving, setIsArchiving] = useState(false);

  const isArchivingRef = useRef(false);
  const passwordInputRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      setCurrentPassword('');
      setIsConfirmed(false);
      setErrorMessage('');
      setIsArchiving(false);
      isArchivingRef.current = false;
      return undefined;
    }

    if (passwordInputRef.current) {
      passwordInputRef.current.focus();
    }

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isArchivingRef.current) {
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
  const isFormValid = currentPassword.length > 0 && !passwordTooLong && isConfirmed;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isArchivingRef.current || !isFormValid) {
      return;
    }

    isArchivingRef.current = true;
    setIsArchiving(true);
    setErrorMessage('');

    try {
      await onConfirmArchive({ currentPassword });
    } catch (err) {
      setErrorMessage(getSafeArchiveErrorMessage(err));
      setCurrentPassword('');
    } finally {
      isArchivingRef.current = false;
      setIsArchiving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-forest-dark/50"
      onClick={() => {
        if (!isArchiving) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="archive-account-dialog-title"
        aria-describedby="archive-account-dialog-desc"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-ivory-dark">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
              <Archive className="w-4 h-4" />
            </div>
            <div>
              <h3
                id="archive-account-dialog-title"
                className="text-base font-bold text-forest-dark"
              >
                Archive Account Temporarily
              </h3>
              <p className="text-xs text-gray-500">You can reactivate your account anytime.</p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isArchiving}
            aria-label="Close archive account dialog"
            className="p-1.5 rounded-lg text-gray-500 hover:text-forest-dark hover:bg-ivory transition-colors focus:outline-none focus:ring-2 focus:ring-forest disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scope explanation */}
        <div
          id="archive-account-dialog-desc"
          className="mt-4 p-3.5 rounded-lg bg-ivory-light border border-ivory-dark text-xs text-gray-700 leading-relaxed"
        >
          Archiving temporarily disables login access and signs out all active sessions.{' '}
          <strong className="text-forest-dark">
            All your family patient profiles and health data remain preserved
          </strong>{' '}
          and can be restored by reactivating your account on the login page.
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
              htmlFor="archive-account-password"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Current Password <span className="text-amber-700">*</span>
            </label>
            <div className="relative">
              <input
                ref={passwordInputRef}
                id="archive-account-password"
                type="password"
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value);
                  if (errorMessage) setErrorMessage('');
                }}
                disabled={isArchiving}
                placeholder="Enter your current password"
                autoComplete="current-password"
                aria-required="true"
                aria-invalid={passwordTooLong}
                aria-describedby={passwordTooLong ? 'archive-password-length-error' : undefined}
                className={`w-full px-3.5 py-2.5 pl-9 text-sm rounded-lg border focus:outline-none focus:ring-2 bg-white transition ${
                  passwordTooLong
                    ? 'border-red-400 focus:ring-red-500'
                    : 'border-gray-200 focus:ring-forest'
                }`}
              />
              <Lock className="w-4 h-4 text-gray-400 absolute left-3 top-3" />
            </div>
            {passwordTooLong && (
              <p id="archive-password-length-error" className="text-xs text-red-600 mt-1">
                Password cannot exceed 72 bytes in UTF-8 encoding.
              </p>
            )}
          </div>

          <label
            htmlFor="archive-account-confirm"
            className="flex items-start gap-2.5 p-3 rounded-lg bg-amber-50/70 border border-amber-200 cursor-pointer"
          >
            <input
              id="archive-account-confirm"
              type="checkbox"
              checked={isConfirmed}
              onChange={(e) => {
                setIsConfirmed(e.target.checked);
                if (errorMessage) setErrorMessage('');
              }}
              disabled={isArchiving}
              className="mt-0.5 h-4 w-4 rounded border-amber-400 text-amber-700 focus:ring-forest shrink-0"
            />
            <span className="text-xs text-amber-900 leading-relaxed">
              I confirm that I want to temporarily archive my account and end my active session.
            </span>
          </label>

          <div className="pt-2 flex flex-col-reverse sm:flex-row justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              disabled={isArchiving}
              className="w-full sm:w-auto px-4 py-2.5 rounded-lg border border-ivory-dark bg-ivory-light hover:bg-ivory text-forest-dark font-medium text-xs sm:text-sm transition-colors min-h-[44px] disabled:opacity-60"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!isFormValid || isArchiving}
              className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-medium text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed"
            >
              <Archive className="w-4 h-4" />
              <span>{isArchiving ? 'Archiving Account...' : 'Archive My Account'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ArchiveAccountDialog;
