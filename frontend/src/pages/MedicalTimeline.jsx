import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  FileText,
  FlaskConical,
  Upload,
  Search,
  ArrowUpDown,
  Trash2,
  Eye,
  Download,
  Calendar,
  Building2,
  Pill,
  Stethoscope,
  AlertCircle,
  Check,
  RefreshCw,
  X,
  ExternalLink,
  Users
} from 'lucide-react';
import { usePatient } from '../services/PatientContext';
import { recordService, parseBlobErrorMessage } from '../services/recordService';

const formatRelationship = (relationship) => {
  if (!relationship || typeof relationship !== 'string') return 'Other';
  return relationship.charAt(0).toUpperCase() + relationship.slice(1).toLowerCase();
};

const isCanceledRequestError = (err) =>
  err?.name === 'AbortError' || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED';

const EXTENSION_MIME_MAP = {
  '.pdf': 'application/pdf',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png'
};

const inferMimeFromFileName = (fileName = '') => {
  const lower = String(fileName).toLowerCase();
  const match = Object.keys(EXTENSION_MIME_MAP).find((ext) => lower.endsWith(ext));
  return match ? EXTENSION_MIME_MAP[match] : '';
};

const formatRecordDate = (dateValue) => {
  if (!dateValue) return 'Date unavailable';
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return 'Date unavailable';
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
};

const MedicalTimeline = () => {
  const location = useLocation();
  const {
    selectedPatientId,
    selectedPatient,
    loading: patientLoading,
    error: patientError,
    refreshPatients
  } = usePatient() || {};

  const [records, setRecords] = useState([]);
  const [filterType, setFilterType] = useState('all');
  const [sortOrder, setSortOrder] = useState('desc');
  const [searchTerm, setSearchTerm] = useState('');

  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionStatus, setActionStatus] = useState(() => ({
    type: location.state?.statusMessage ? 'success' : '',
    text: location.state?.statusMessage || ''
  }));

  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [viewingFileId, setViewingFileId] = useState(null);
  const [downloadingFileId, setDownloadingFileId] = useState(null);
  const [expandedFileIds, setExpandedFileIds] = useState({});
  const [filePreviews, setFilePreviews] = useState({});
  const previewUrlsRef = useRef({});
  const isMountedRef = useRef(true);
  const activePatientIdRef = useRef(selectedPatientId || null);
  const prevPatientIdRef = useRef(selectedPatientId || null);
  const activeRequestRef = useRef({ requestId: 0, patientId: null, controller: null });

  const revokeAllPreviewUrls = useCallback(() => {
    Object.values(previewUrlsRef.current).forEach((url) => {
      if (url && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(url);
      }
    });
    previewUrlsRef.current = {};
  }, []);

  const clearPatientTimelineState = useCallback(() => {
    revokeAllPreviewUrls();
    setRecords([]);
    setFilePreviews({});
    setExpandedFileIds({});
    setConfirmDeleteId(null);
    setDeletingId(null);
    setViewingFileId(null);
    setDownloadingFileId(null);
    setLoadError('');
  }, [revokeAllPreviewUrls]);

  useEffect(() => {
    document.title = 'Medical Timeline & Records | Prescription AI';
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    const requestTracker = activeRequestRef.current;
    return () => {
      isMountedRef.current = false;
      requestTracker.controller?.abort();
      revokeAllPreviewUrls();
    };
  }, [revokeAllPreviewUrls]);

  const fetchRecords = useCallback(
    async (targetPatientId = selectedPatientId) => {
      if (!targetPatientId) {
        return;
      }

      if (activeRequestRef.current.controller) {
        activeRequestRef.current.controller.abort();
      }

      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const requestId = activeRequestRef.current.requestId + 1;
      activeRequestRef.current = {
        requestId,
        patientId: targetPatientId,
        controller
      };

      setIsLoading(true);
      setLoadError('');

      try {
        const response = await recordService.getRecords(
          {
            patientProfileId: targetPatientId,
            type: filterType,
            sort: sortOrder,
            search: searchTerm
          },
          controller ? { signal: controller.signal } : {}
        );

        const isStale =
          !isMountedRef.current ||
          controller?.signal?.aborted ||
          activeRequestRef.current.requestId !== requestId ||
          activeRequestRef.current.patientId !== targetPatientId ||
          activePatientIdRef.current !== targetPatientId;

        if (isStale) {
          return;
        }

        if (response?.success && Array.isArray(response?.data)) {
          const scopedRecords = response.data.filter(
            (rec) => !rec?.patientProfileId || String(rec.patientProfileId) === String(targetPatientId)
          );
          setRecords(scopedRecords);
        } else {
          setRecords([]);
          setLoadError('Unable to load medical records. Please try again.');
        }
      } catch (err) {
        const isCanceledOrStale =
          !isMountedRef.current ||
          isCanceledRequestError(err) ||
          controller?.signal?.aborted ||
          activeRequestRef.current.requestId !== requestId ||
          activeRequestRef.current.patientId !== targetPatientId ||
          activePatientIdRef.current !== targetPatientId;

        if (isCanceledOrStale) {
          return;
        }

        if (err?.response?.status === 404 && typeof refreshPatients === 'function') {
          refreshPatients();
          return;
        }

        setLoadError(
          err.response?.data?.message || 'Unable to load medical records. Please try again.'
        );
      } finally {
        if (
          isMountedRef.current &&
          !controller?.signal?.aborted &&
          activeRequestRef.current.requestId === requestId &&
          activeRequestRef.current.patientId === targetPatientId
        ) {
          setIsLoading(false);
        }
      }
    },
    [selectedPatientId, filterType, sortOrder, searchTerm, refreshPatients]
  );

  useEffect(() => {
    const previousId = prevPatientIdRef.current;
    activePatientIdRef.current = selectedPatientId || null;

    if (previousId !== (selectedPatientId || null)) {
      if (activeRequestRef.current.controller) {
        activeRequestRef.current.controller.abort();
      }
      clearPatientTimelineState();
      if (previousId) {
        setActionStatus({ type: '', text: '' });
      }
      prevPatientIdRef.current = selectedPatientId || null;
    }

    if (patientLoading) {
      setIsLoading(true);
      return;
    }

    if (!selectedPatientId) {
      if (activeRequestRef.current.controller) {
        activeRequestRef.current.controller.abort();
      }
      activeRequestRef.current = {
        requestId: activeRequestRef.current.requestId + 1,
        patientId: null,
        controller: null
      };
      clearPatientTimelineState();
      setIsLoading(false);
      return;
    }

    fetchRecords(selectedPatientId);
  }, [patientLoading, selectedPatientId, fetchRecords, clearPatientTimelineState]);

  const counts = useMemo(() => {
    let prescriptions = 0;
    let labReports = 0;
    for (const rec of records) {
      if (rec.recordType === 'prescription') prescriptions += 1;
      else if (rec.recordType === 'lab_report') labReports += 1;
    }
    return { total: records.length, prescriptions, labReports };
  }, [records]);

  const handleDeleteRecord = async (recordId) => {
    const targetPatientId = selectedPatientId;
    if (!targetPatientId) return;

    setDeletingId(recordId);
    setActionStatus({ type: '', text: '' });

    try {
      const res = await recordService.deleteRecord(recordId, targetPatientId);
      if (!isMountedRef.current || activePatientIdRef.current !== targetPatientId) {
        return;
      }

      if (res?.success) {
        if (previewUrlsRef.current[recordId]) {
          if (typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(previewUrlsRef.current[recordId]);
          }
          delete previewUrlsRef.current[recordId];
        }
        setFilePreviews((prev) => {
          const next = { ...prev };
          delete next[recordId];
          return next;
        });
        setExpandedFileIds((prev) => {
          const next = { ...prev };
          delete next[recordId];
          return next;
        });
        setRecords((prev) => prev.filter((item) => item._id !== recordId));
        setConfirmDeleteId(null);
        setActionStatus({
          type: 'success',
          text: res.message || 'Record deleted successfully'
        });
      }
    } catch (err) {
      if (!isMountedRef.current || activePatientIdRef.current !== targetPatientId) {
        return;
      }
      setActionStatus({
        type: 'error',
        text: err.response?.data?.message || 'Failed to delete medical record'
      });
    } finally {
      if (isMountedRef.current && activePatientIdRef.current === targetPatientId) {
        setDeletingId(null);
      }
    }
  };

  const loadFilePreview = async (record, targetPatientId = selectedPatientId) => {
    if (!targetPatientId) {
      throw new Error('Selected patient profile ID is required');
    }
    if (filePreviews[record._id]?.url) {
      return filePreviews[record._id];
    }

    const blob = await recordService.fetchRecordFileBlob(record._id, targetPatientId);
    const fileName = record.fileName || 'medical-document';
    const inferredMime = inferMimeFromFileName(fileName);
    const resolvedMime = (blob?.type || record.fileMimeType || inferredMime || '').toLowerCase();
    const typedBlob =
      blob instanceof Blob && blob.type
        ? blob
        : new Blob([blob], { type: resolvedMime || 'application/octet-stream' });

    const blobUrl = URL.createObjectURL(typedBlob);
    if (!isMountedRef.current || activePatientIdRef.current !== targetPatientId) {
      if (typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(blobUrl);
      }
      const staleErr = new Error('Patient changed while loading file');
      staleErr.name = 'AbortError';
      throw staleErr;
    }

    previewUrlsRef.current[record._id] = blobUrl;

    const isImage =
      resolvedMime.startsWith('image/') || /\.(jpe?g|png|gif|webp|bmp)$/i.test(fileName);
    const isPdf = resolvedMime.includes('pdf') || /\.pdf$/i.test(fileName);

    const previewData = {
      url: blobUrl,
      fileName,
      mimeType: resolvedMime,
      isImage,
      isPdf
    };

    setFilePreviews((prev) => ({
      ...prev,
      [record._id]: previewData
    }));

    return previewData;
  };

  const handleViewFile = async (record) => {
    const targetPatientId = selectedPatientId;
    if (!targetPatientId) return;

    if (expandedFileIds[record._id]) {
      setExpandedFileIds((prev) => ({ ...prev, [record._id]: false }));
      return;
    }

    setViewingFileId(record._id);
    setActionStatus({ type: '', text: '' });

    try {
      await loadFilePreview(record, targetPatientId);
      if (isMountedRef.current && activePatientIdRef.current === targetPatientId) {
        setExpandedFileIds((prev) => ({ ...prev, [record._id]: true }));
      }
    } catch (err) {
      if (isCanceledRequestError(err) || activePatientIdRef.current !== targetPatientId) {
        return;
      }
      const message = await parseBlobErrorMessage(err, 'Unable to open attached document');
      if (isMountedRef.current && activePatientIdRef.current === targetPatientId) {
        setActionStatus({
          type: 'error',
          text: message
        });
      }
    } finally {
      if (isMountedRef.current && activePatientIdRef.current === targetPatientId) {
        setViewingFileId(null);
      }
    }
  };

  const handleDownloadFile = async (record) => {
    const targetPatientId = selectedPatientId;
    if (!targetPatientId) return;

    setDownloadingFileId(record._id);
    setActionStatus({ type: '', text: '' });

    try {
      const preview = await loadFilePreview(record, targetPatientId);
      if (!isMountedRef.current || activePatientIdRef.current !== targetPatientId) {
        return;
      }
      const anchor = document.createElement('a');
      anchor.href = preview.url;
      anchor.download = preview.fileName || 'medical-document';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch (err) {
      if (isCanceledRequestError(err) || activePatientIdRef.current !== targetPatientId) {
        return;
      }
      const message = await parseBlobErrorMessage(err, 'Unable to download attached document');
      if (isMountedRef.current && activePatientIdRef.current === targetPatientId) {
        setActionStatus({
          type: 'error',
          text: message
        });
      }
    } finally {
      if (isMountedRef.current && activePatientIdRef.current === targetPatientId) {
        setDownloadingFileId(null);
      }
    }
  };

  if (patientLoading) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center"
        role="status"
        aria-live="polite"
      >
        <p className="text-sm font-medium text-forest-dark">Loading medical timeline...</p>
        <p className="text-xs text-gray-500 mt-1">
          Retrieving active patient profile and medical records.
        </p>
      </div>
    );
  }

  if (patientError && !selectedPatientId) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8"
        role="alert"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-red-800">Failed to Load Records</h2>
              <p className="text-xs text-red-700 mt-1">{patientError}</p>
            </div>
          </div>
          {typeof refreshPatients === 'function' && (
            <button
              type="button"
              onClick={() => refreshPatients()}
              className="w-full sm:w-auto bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[44px] shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!selectedPatientId) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center">
        <Users className="w-8 h-8 text-forest mx-auto mb-2" />
        <h2 className="text-base font-semibold text-forest-dark">No Active Patient Profile Selected</h2>
        <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
          Please select or restore an active family profile in Family Management to view or upload medical records.
        </p>
        <Link
          to="/family"
          className="inline-flex items-center gap-2 mt-4 bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2 px-4 rounded-lg transition-colors"
        >
          <span>Go to Family Management</span>
        </Link>
      </div>
    );
  }

  const activePatientName = selectedPatient?.name || 'Patient';
  const activePatientRelationship = formatRelationship(selectedPatient?.relationship);

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Header Banner */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-semibold text-sage uppercase tracking-wider">
              Digital Health Vault
            </span>
            <span
              data-testid="timeline-active-patient"
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sage-light/30 border border-sage/60 text-forest-dark"
            >
              <Users className="w-3 h-3 text-forest" />
              <span>
                {activePatientName} ({activePatientRelationship})
              </span>
            </span>
          </div>
          <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
            Medical History Timeline
          </h1>
          <p className="text-xs text-gray-500 mt-1 max-w-2xl leading-relaxed">
            Viewing prescriptions and diagnostic laboratory reports for <strong>{activePatientName}</strong> chronologically by medical record date.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 shrink-0">
          <Link
            to="/family"
            className="bg-ivory-light hover:bg-ivory text-forest font-semibold text-xs sm:text-sm py-2.5 px-4 rounded-lg border border-ivory-dark transition-colors flex items-center justify-center min-h-[44px]"
          >
            Switch Patient
          </Link>
          <Link
            to="/timeline/upload-prescription"
            className="bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-4 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[44px]"
          >
            <Upload className="w-4 h-4" />
            <span>Upload Prescription</span>
          </Link>

          <Link
            to="/timeline/upload-lab-report"
            className="bg-ivory hover:bg-ivory-dark text-forest-dark font-semibold text-xs sm:text-sm py-2.5 px-4 rounded-lg border border-ivory-dark transition-colors flex items-center justify-center gap-2 min-h-[44px]"
          >
            <FlaskConical className="w-4 h-4" />
            <span>Upload Lab Report</span>
          </Link>
        </div>
      </div>

      {/* Record Counts */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-gray-600">Visible Records</p>
            <p className="text-xl font-bold text-forest-dark mt-1">{counts.total}</p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-ivory flex items-center justify-center text-forest">
            <Calendar className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-gray-600">Prescriptions</p>
            <p className="text-xl font-bold text-forest-dark mt-1">{counts.prescriptions}</p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-ivory flex items-center justify-center text-forest">
            <FileText className="w-4 h-4" />
          </div>
        </div>

        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-semibold text-gray-600">Laboratory Reports</p>
            <p className="text-xl font-bold text-forest-dark mt-1">{counts.labReports}</p>
          </div>
          <div className="w-9 h-9 rounded-lg bg-ivory flex items-center justify-center text-forest">
            <FlaskConical className="w-4 h-4" />
          </div>
        </div>
      </div>

      {/* Status Banner */}
      {actionStatus.text && (
        <div
          role={actionStatus.type === 'error' ? 'alert' : 'status'}
          className={`rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3 ${
            actionStatus.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {actionStatus.type === 'error' ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <Check className="w-4 h-4 shrink-0" />
            )}
            <span>{actionStatus.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionStatus({ type: '', text: '' })}
            aria-label="Dismiss notification"
            className="p-1 rounded hover:bg-black/5"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Filter, Search & Sort Controls */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter record type">
          {[
            { value: 'all', label: 'All Records' },
            { value: 'prescription', label: 'Prescriptions' },
            { value: 'lab_report', label: 'Lab Reports' }
          ].map((tab) => (
            <button
              key={tab.value}
              type="button"
              onClick={() => setFilterType(tab.value)}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors min-h-[38px] ${
                filterType === tab.value
                  ? 'bg-forest text-white shadow-sm'
                  : 'bg-ivory text-forest-dark hover:bg-ivory-dark'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
          <div className="relative flex-1 sm:w-64">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search title, disease, medicine..."
              aria-label="Search medical records"
              className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm bg-ivory-light border border-ivory-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-forest/30 focus:border-forest"
            />
          </div>

          <button
            type="button"
            onClick={() => setSortOrder((prev) => (prev === 'desc' ? 'asc' : 'desc'))}
            className="px-3.5 py-2 rounded-lg bg-ivory hover:bg-ivory-dark text-forest-dark text-xs font-semibold border border-ivory-dark flex items-center justify-center gap-1.5 min-h-[38px] shrink-0"
          >
            <ArrowUpDown className="w-3.5 h-3.5" />
            <span>{sortOrder === 'desc' ? 'Newest First' : 'Oldest First'}</span>
          </button>
        </div>
      </div>

      {/* Timeline Content */}
      {isLoading ? (
        <div
          className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center"
          role="status"
          aria-live="polite"
        >
          <p className="text-sm font-medium text-forest-dark">Loading medical timeline...</p>
          <p className="text-xs text-gray-500 mt-1">
            Retrieving your prescriptions and laboratory reports.
          </p>
        </div>
      ) : loadError ? (
        <div
          className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8"
          role="alert"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-red-800">Failed to Load Records</h2>
                <p className="text-xs text-red-700 mt-1">{loadError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => fetchRecords()}
              className="w-full sm:w-auto bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[44px] shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      ) : records.length === 0 ? (
        <div className="bg-white rounded-xl shadow-card border border-dashed border-ivory-dark p-8 sm:p-12 text-center">
          <div className="w-12 h-12 rounded-full bg-ivory flex items-center justify-center mx-auto mb-3 text-forest">
            <FileText className="w-6 h-6" />
          </div>
          <h2 className="text-sm sm:text-base font-semibold text-forest-dark">
            No Medical Records Found
          </h2>
          <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto leading-relaxed">
            {searchTerm || filterType !== 'all'
              ? 'No records matched your current filter or search query.'
              : 'Upload your first prescription or laboratory report to build your chronological medical history.'}
          </p>
          <div className="mt-4 flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <Link
              to="/timeline/upload-prescription"
              className="inline-flex items-center gap-2 bg-forest hover:bg-forest-dark text-white text-xs sm:text-sm font-medium px-4 py-2.5 rounded-lg transition-colors shadow-sm min-h-[44px]"
            >
              <Upload className="w-4 h-4" />
              <span>Upload Prescription</span>
            </Link>
            <Link
              to="/timeline/upload-lab-report"
              className="inline-flex items-center gap-2 bg-ivory hover:bg-ivory-dark text-forest-dark text-xs sm:text-sm font-semibold px-4 py-2.5 rounded-lg border border-ivory-dark transition-colors min-h-[44px]"
            >
              <FlaskConical className="w-4 h-4" />
              <span>Upload Lab Report</span>
            </Link>
          </div>
        </div>
      ) : (
        <div className="relative pl-4 sm:pl-6 space-y-4 before:content-[''] before:absolute before:left-1.5 sm:before:left-2.5 before:top-2 before:bottom-2 before:w-0.5 before:bg-ivory-dark">
          {records.map((record) => {
            const isPrescription = record.recordType === 'prescription';
            const medicinesList = Array.isArray(record.medicines) ? record.medicines : [];
            const summaryText = record.description || record.notes || '';
            const hasDocument = Boolean(record.fileUrl || record.fileName);
            const isFileExpanded = Boolean(expandedFileIds[record._id]);
            const filePreview = filePreviews[record._id];

            return (
              <article
                key={record._id}
                className="relative bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 transition-shadow hover:shadow-md"
              >
                <span
                  aria-hidden="true"
                  className={`absolute -left-[18px] sm:-left-[22px] top-6 w-3 h-3 rounded-full ring-4 ring-ivory ${
                    isPrescription ? 'bg-forest' : 'bg-sage-dark'
                  }`}
                />

                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                          isPrescription
                            ? 'bg-forest/10 text-forest border border-forest/20'
                            : 'bg-sage-light/40 text-forest-dark border border-sage/50'
                        }`}
                      >
                        {isPrescription ? (
                          <FileText className="w-3 h-3" />
                        ) : (
                          <FlaskConical className="w-3 h-3" />
                        )}
                        <span>{isPrescription ? 'Prescription' : 'Lab Report'}</span>
                      </span>

                      <span className="inline-flex items-center gap-1 text-xs font-medium text-gray-500">
                        <Calendar className="w-3.5 h-3.5 text-sage-dark" />
                        {formatRecordDate(record.recordDate)}
                      </span>

                      {record.doctorOrLabName && (
                        <span className="inline-flex items-center gap-1 text-xs text-gray-500">
                          <Building2 className="w-3.5 h-3.5 text-sage-dark" />
                          {record.doctorOrLabName}
                        </span>
                      )}

                      {record.disease && (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-forest bg-ivory px-2 py-0.5 rounded">
                          <Stethoscope className="w-3 h-3" />
                          {record.disease}
                        </span>
                      )}
                    </div>

                    <h2 className="text-sm sm:text-base font-bold text-forest-dark break-words">
                      <Link to={`/timeline/${record._id}`} className="hover:underline">
                        {record.title}
                      </Link>
                    </h2>
                  </div>

                  {/* Card Actions */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <Link
                      to={`/timeline/${record._id}`}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-forest/10 hover:bg-forest/15 text-forest text-xs font-semibold transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      <span>Open Record</span>
                    </Link>

                    {hasDocument && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleViewFile(record)}
                          disabled={viewingFileId === record._id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-ivory hover:bg-ivory-dark text-forest-dark text-xs font-semibold border border-ivory-dark transition-colors disabled:opacity-60"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>
                            {viewingFileId === record._id
                              ? 'Loading...'
                              : isFileExpanded
                                ? 'Hide File'
                                : 'View File'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDownloadFile(record)}
                          disabled={downloadingFileId === record._id}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-ivory hover:bg-ivory-dark text-forest-dark text-xs font-semibold border border-ivory-dark transition-colors disabled:opacity-60"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>
                            {downloadingFileId === record._id ? 'Downloading...' : 'Download Document'}
                          </span>
                        </button>
                      </>
                    )}

                    {confirmDeleteId === record._id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleDeleteRecord(record._id)}
                          disabled={deletingId === record._id}
                          className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold transition-colors disabled:opacity-60"
                        >
                          {deletingId === record._id ? 'Deleting...' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-medium"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(record._id)}
                        aria-label={`Delete ${record.title}`}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-red-700 hover:bg-red-50 border border-red-200 text-xs font-semibold transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Medicine Details */}
                {medicinesList.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-gray-100">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-2 flex items-center gap-1.5">
                      <Pill className="w-3.5 h-3.5 text-forest" />
                      <span>Medicines</span>
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {medicinesList.map((med, idx) => {
                        const medName = typeof med === 'string' ? med : med?.name;
                        const medMeta =
                          typeof med === 'string'
                            ? ''
                            : [med?.dosage, med?.frequency, med?.duration]
                                .filter(Boolean)
                                .join(' · ');

                        return (
                          <span
                            key={idx}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-ivory-light border border-ivory-dark text-xs text-forest-dark"
                          >
                            <span className="font-semibold">{medName}</span>
                            {medMeta && <span className="text-gray-500">({medMeta})</span>}
                          </span>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Description */}
                {summaryText && (
                  <p className="mt-3 text-xs text-gray-600 leading-relaxed bg-ivory-light/60 rounded-lg px-3 py-2 border border-ivory-dark/60">
                    {summaryText}
                  </p>
                )}

                {/* Inline Document Viewer inside this record card (view-only, stays on timeline) */}
                {hasDocument && isFileExpanded && filePreview && (
                  <div
                    className="mt-3 pt-3 border-t border-gray-100"
                    data-testid={`inline-file-preview-${record._id}`}
                  >
                    <div className="rounded-xl border border-ivory-dark bg-ivory-light p-3 sm:p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-[11px] font-semibold uppercase tracking-wider text-sage-dark">
                            Document View
                          </p>
                          <p className="text-xs font-semibold text-forest-dark truncate">
                            {filePreview.fileName}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedFileIds((prev) => ({ ...prev, [record._id]: false }))
                          }
                          aria-label={`Close view for ${record.title}`}
                          className="p-1.5 rounded-lg text-gray-500 hover:bg-white hover:text-forest-dark border border-transparent hover:border-ivory-dark"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      {filePreview.isImage ? (
                        <div className="bg-white rounded-lg border border-ivory-dark p-2 flex justify-center">
                          <img
                            src={filePreview.url}
                            alt={filePreview.fileName}
                            className="max-h-[480px] w-auto object-contain rounded"
                          />
                        </div>
                      ) : (
                        <iframe
                          src={filePreview.url}
                          title={filePreview.fileName}
                          className="w-full h-[480px] rounded-lg border border-ivory-dark bg-white"
                        />
                      )}
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default MedicalTimeline;
