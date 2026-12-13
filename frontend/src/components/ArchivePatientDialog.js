import React, { useState, useEffect, useRef } from 'react';
import { Archive, AlertCircle, X } from 'lucide-react';

export const getSafeArchivePatientErrorMessage = (err) => {
  const status = err?.response?.status;
  const serverMessage = err?.response?.data?.message;

  if (status === 401) {
    return 'Your session has expired. Please sign in again.';
  }
  if (status === 404) {
    return 'This family profile could not be found or has already been archived.';
  }
  if (status === 400) {
    return serverMessage || 'This profile cannot be archived.';
  }
  if (status >= 500) {
    return 'A server error occurred while archiving this family profile. Please try again.';
  }
  if (!err?.response) {
    return 'Unable to connect to the server. Please check your connection and try again.';
  }
  return 'Unable to archive family profile right now. Please try again.';
};

const ArchivePatientDialog = ({ isOpen, patient, onClose, onConfirmArchive }) => {
  const [errorMessage, setErrorMessage] = useState('');
  const [isArchiving, setIsArchiving] = useState(false);

  const isArchivingRef = useRef(false);
  const cancelBtnRef = useRef(null);

  useEffect(() => {
    if (!isOpen) {
      setErrorMessage('');
      setIsArchiving(false);
      isArchivingRef.current = false;
      return undefined;
    }

    if (cancelBtnRef.current) {
      cancelBtnRef.current.focus();
    }

    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && !isArchivingRef.current) {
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
    if (isArchivingRef.current || patient.relationship === 'self') {
      return;
    }

    isArchivingRef.current = true;
    setIsArchiving(true);
    setErrorMessage('');

    try {
      await onConfirmArchive(patient);
    } catch (err) {
      setErrorMessage(getSafeArchivePatientErrorMessage(err));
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
        aria-labelledby="archive-patient-dialog-title"
        aria-describedby="archive-patient-dialog-desc"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6"
      >
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-ivory-dark">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
              <Archive className="w-4 h-4" />
            </div>
            <div>
              <h3
                id="archive-patient-dialog-title"
                className="text-base font-bold text-forest-dark"
              >
                Archive Family Member
              </h3>
              <p className="text-xs text-gray-500">
                Profile: <strong className="text-forest-dark">{patient.name}</strong>
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isArchiving}
            aria-label="Close archive family member dialog"
            className="p-1.5 rounded-lg text-gray-500 hover:text-forest-dark hover:bg-ivory transition-colors focus:outline-none focus:ring-2 focus:ring-forest disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          id="archive-patient-dialog-desc"
          className="mt-4 p-3.5 rounded-lg bg-ivory-light border border-ivory-dark text-xs text-gray-700 leading-relaxed"
        >
          Archiving <strong className="text-forest-dark">{patient.name}</strong> hides this
          profile from active family management and selection.{' '}
          <strong className="text-forest-dark">
            All associated health records and medical history are preserved
          </strong>{' '}
          and are never permanently deleted.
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
            disabled={isArchiving}
            className="w-full sm:w-auto px-4 py-2.5 rounded-lg border border-ivory-dark bg-ivory-light hover:bg-ivory text-forest-dark font-medium text-xs sm:text-sm transition-colors min-h-[44px] disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={isArchiving}
            className="w-full sm:w-auto px-5 py-2.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white font-medium text-xs sm:text-sm transition-colors flex items-center justify-center gap-2 min-h-[44px] disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Archive className="w-4 h-4" />
            <span>{isArchiving ? 'Archiving Profile...' : 'Confirm Archive'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};

export default ArchivePatientDialog;
