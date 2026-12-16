import React, { useState, useEffect, useRef } from 'react';
import { RotateCcw, AlertCircle, X } from 'lucide-react';

export const getSafeRestorePatientErrorMessage = (err) => {
  const status = err?.response?.status;
  const serverMessage = err?.response?.data?.message;

  if (status === 401) {
    return 'Your session has expired. Please sign in again.';
  }
  if (status === 404) {
    return 'This archived profile could not be found or has already been removed.';
  }
  if (status === 400) {
    if (serverMessage && /maximum limit|15/i.test(serverMessage)) {
      return 'Maximum limit of 15 active family profiles reached. Please archive another profile before restoring this member.';
    }
    return serverMessage || 'This family profile cannot be restored right now.';
  }
  if (status >= 500) {
    return 'A server error occurred while restoring this family profile. Please try again.';
  }
  if (!err?.response) {
    return 'Unable to connect to the server. Please check your connection and try again.';
  }
  return 'Unable to restore family profile right now. Please try again.';
};

const RestorePatientDialog = ({ isOpen, patient, onClose, onConfirmRestore }) => {
  const [errorMessage, setErrorMessage] = useState('');
  const [isRestoring, setIsRestoring] = useState(false);

  const isRestoringRef = useRef(false);
  const cancelBtnRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      setErrorMessage('');
      setIsRestoring(false);
      isRestoringRef.current = false;
      return undefined;
    }

    if (cancelBtnRef.current) {
      cancelBtnRef.current.focus();
    }

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isRestoringRef.current) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !patient || patient.relationship === 'self') {
    return null;
  }

  const handleConfirm = async () => {
    if (isRestoringRef.current || patient.relationship === 'self') {
      return;
    }

    isRestoringRef.current = true;
    setIsRestoring(true);
    setErrorMessage('');

    try {
      await onConfirmRestore(patient);
    } catch (err) {
      setErrorMessage(getSafeRestorePatientErrorMessage(err));
    } finally {
      isRestoringRef.current = false;
      setIsRestoring(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-forest-dark/50"
      onClick={() => {
        if (!isRestoring) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="restore-patient-dialog-title"
        aria-describedby="restore-patient-dialog-desc"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6"
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-ivory-dark">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-sage-light/30 border border-sage/60 flex items-center justify-center text-forest shrink-0">
              <RotateCcw className="w-4 h-4" />
            </div>
            <div>
              <h3
                id="restore-patient-dialog-title"
                className="text-base font-bold text-forest-dark"
              >
                Restore Family Member
              </h3>
              <p className="text-xs text-gray-500">
                Profile: <strong className="text-forest-dark">{patient.name}</strong>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isRestoring}
            aria-label="Close restore family member dialog"
            className="p-1.5 rounded-lg text-gray-500 hover:text-forest-dark hover:bg-ivory transition-colors focus:outline-none focus:ring-2 focus:ring-forest disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          id="restore-patient-dialog-desc"
          className="mt-4 p-3.5 rounded-lg bg-ivory-light border border-ivory-dark text-xs text-gray-700 leading-relaxed"
        >
          Restoring <strong className="text-forest-dark">{patient.name}</strong> makes this
          profile active again and makes it available for selection and health-record management.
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

        <div className="mt-5 flex flex-col-reverse sm:flex-row justify-end gap-2.5">
          <button
            ref={cancelBtnRef}
            type="button"
            onClick={onClose}
            disabled={isRestoring}
            className="w-full sm:w-auto px-4 py-2.5 rounded-lg border border-ivory-dark bg-ivory-light hover:bg-ivory text-forest-dark font-medium text-xs sm:text-sm transition-colors min-h-[44px] disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isRestoring}
            className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <RotateCcw className="w-4 h-4" />
            <span>{isRestoring ? 'Restoring Profile...' : 'Confirm Restore'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default RestorePatientDialog;
