import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Calendar,
  Building2,
  Stethoscope,
  FileText,
  FlaskConical,
  Pill,
  Eye,
  Trash2,
  AlertCircle,
  RefreshCw
} from 'lucide-react';
import { recordService, parseBlobErrorMessage } from '../services/recordService';

const formatRecordDate = (dateValue) => {
  if (!dateValue) return 'Date unavailable';
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return 'Date unavailable';
  return parsed.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'long',
    day: 'numeric'
  });
};

const RecordDetail = () => {
  const { id } = useParams();
  const navigate = useNavigate();

  const [record, setRecord] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [fileError, setFileError] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [isOpeningFile, setIsOpeningFile] = useState(false);

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  useEffect(() => {
    document.title = 'Medical Record Details | Prescription AI';
  }, []);

  const loadRecord = useCallback(
    async (isMountedRef = { current: true }) => {
      setIsLoading(true);
      setError('');

      try {
        const res = await recordService.getRecordById(id);
        if (!isMountedRef.current) return;

        if (res?.success && res?.data) {
          setRecord(res.data);
        } else {
          setError('Unable to load medical record details.');
        }
      } catch (err) {
        if (!isMountedRef.current) return;
        setError(err.response?.data?.message || 'Medical record not found.');
      } finally {
        if (isMountedRef.current) {
          setIsLoading(false);
        }
      }
    },
    [id]
  );

  useEffect(() => {
    const isMountedRef = { current: true };
    loadRecord(isMountedRef);
    return () => {
      isMountedRef.current = false;
    };
  }, [loadRecord]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const handleOpenDocument = async () => {
    if (!record) return;
    setIsOpeningFile(true);
    setFileError('');

    try {
      const blob = await recordService.fetchRecordFileBlob(record._id);
      const url = URL.createObjectURL(blob);
      setPreviewUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      const message = await parseBlobErrorMessage(err, 'Unable to retrieve attached document.');
      setFileError(message);
    } finally {
      setIsOpeningFile(false);
    }
  };

  const handleDelete = async () => {
    if (!record) return;
    setIsDeleting(true);
    setError('');

    try {
      const res = await recordService.deleteRecord(record._id);
      if (res?.success) {
        navigate('/timeline', {
          state: { statusMessage: res.message || 'Record deleted successfully' }
        });
      }
    } catch (err) {
      setError(err.response?.data?.message || 'Failed to delete medical record.');
      setIsDeleting(false);
    }
  };

  if (isLoading) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center max-w-4xl mx-auto"
        role="status"
        aria-live="polite"
      >
        <p className="text-sm font-medium text-forest-dark">Loading medical record...</p>
      </div>
    );
  }

  if (error || !record) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8 max-w-4xl mx-auto"
        role="alert"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h1 className="text-sm font-semibold text-red-800">Record Unavailable</h1>
              <p className="text-xs text-red-700 mt-1">{error || 'Record not found.'}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/timeline"
              className="px-4 py-2 rounded-lg bg-ivory text-forest-dark text-xs font-semibold border border-ivory-dark"
            >
              Back to Timeline
            </Link>
            <button
              type="button"
              onClick={() => loadRecord()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-forest text-white text-xs font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  const isPrescription = record.recordType === 'prescription';
  const medicinesList = Array.isArray(record.medicines) ? record.medicines : [];
  const descriptionText = record.description || record.notes || '';
  const isImage = record.fileMimeType === 'image/jpeg' || record.fileMimeType === 'image/png';

  return (
    <div className="space-y-4 sm:space-y-6 max-w-4xl mx-auto">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <Link
          to="/timeline"
          className="self-start inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white hover:bg-ivory-dark text-forest-dark text-xs font-semibold border border-ivory-dark shadow-subtle min-h-[40px]"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Medical Timeline</span>
        </Link>

        <div className="flex flex-wrap items-center gap-2">
          {record.fileUrl && (
            <button
              type="button"
              onClick={handleOpenDocument}
              disabled={isOpeningFile}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-forest hover:bg-forest-dark text-white text-xs font-medium shadow-sm min-h-[40px] disabled:opacity-60"
            >
              <Eye className="w-4 h-4" />
              <span>{isOpeningFile ? 'Opening Document...' : 'View / Download Document'}</span>
            </button>
          )}

          {confirmDelete ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDelete}
                disabled={isDeleting}
                className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold min-h-[40px] disabled:opacity-60"
              >
                {isDeleting ? 'Deleting...' : 'Confirm Delete'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(false)}
                className="px-3 py-2 rounded-lg bg-white border border-gray-200 text-gray-700 text-xs font-medium min-h-[40px]"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-white hover:bg-red-50 text-red-700 border border-red-200 text-xs font-semibold min-h-[40px]"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete Record</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Details Card */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 space-y-5">
        <div className="border-b border-gray-100 pb-4 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold ${
                isPrescription
                  ? 'bg-forest/10 text-forest border border-forest/20'
                  : 'bg-sage-light/40 text-forest-dark border border-sage/50'
              }`}
            >
              {isPrescription ? <FileText className="w-3.5 h-3.5" /> : <FlaskConical className="w-3.5 h-3.5" />}
              <span>{isPrescription ? 'Prescription' : 'Laboratory Report'}</span>
            </span>

            <span className="inline-flex items-center gap-1.5 text-xs text-gray-500">
              <Calendar className="w-3.5 h-3.5 text-sage-dark" />
              {formatRecordDate(record.recordDate)}
            </span>
          </div>

          <h1 className="text-lg sm:text-xl font-bold text-forest-dark">{record.title}</h1>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="p-3.5 rounded-lg bg-ivory-light border border-ivory-dark">
            <p className="text-[11px] font-medium text-gray-500 flex items-center gap-1">
              <Building2 className="w-3.5 h-3.5 text-forest" />
              <span>{isPrescription ? 'Doctor / Clinic' : 'Laboratory'}</span>
            </p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-1">
              {record.doctorOrLabName || 'Not specified'}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-ivory-light border border-ivory-dark">
            <p className="text-[11px] font-medium text-gray-500 flex items-center gap-1">
              <Stethoscope className="w-3.5 h-3.5 text-forest" />
              <span>Disease / Condition</span>
            </p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-1">
              {record.disease || 'Not specified'}
            </p>
          </div>

          <div className="p-3.5 rounded-lg bg-ivory-light border border-ivory-dark">
            <p className="text-[11px] font-medium text-gray-500 flex items-center gap-1">
              <FileText className="w-3.5 h-3.5 text-forest" />
              <span>Attached File</span>
            </p>
            <p className="text-xs sm:text-sm font-semibold text-forest-dark mt-1 truncate">
              {record.fileName || 'Manual entry (no file)'}
            </p>
          </div>
        </div>

        {/* Medicines Section */}
        {medicinesList.length > 0 && (
          <div>
            <h2 className="text-xs sm:text-sm font-semibold text-forest-dark mb-2.5 flex items-center gap-1.5">
              <Pill className="w-4 h-4 text-forest" />
              <span>Medicine Details</span>
            </h2>
            <div className="overflow-x-auto rounded-lg border border-ivory-dark">
              <table className="w-full text-left text-xs">
                <thead className="bg-ivory text-forest-dark font-semibold">
                  <tr>
                    <th className="px-3.5 py-2.5">Medicine</th>
                    <th className="px-3.5 py-2.5">Dosage</th>
                    <th className="px-3.5 py-2.5">Frequency</th>
                    <th className="px-3.5 py-2.5">Duration</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {medicinesList.map((med, idx) => (
                    <tr key={idx} className="bg-white">
                      <td className="px-3.5 py-2.5 font-medium text-forest-dark">
                        {typeof med === 'string' ? med : med.name}
                      </td>
                      <td className="px-3.5 py-2.5 text-gray-600">{med?.dosage || '—'}</td>
                      <td className="px-3.5 py-2.5 text-gray-600">{med?.frequency || '—'}</td>
                      <td className="px-3.5 py-2.5 text-gray-600">{med?.duration || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Description */}
        <div>
          <h2 className="text-xs sm:text-sm font-semibold text-forest-dark mb-1.5">
            {isPrescription ? 'Clinical Description / Notes' : 'Laboratory Report Description'}
          </h2>
          <p className="text-xs sm:text-sm text-gray-600 leading-relaxed bg-ivory-light rounded-lg p-3.5 border border-ivory-dark">
            {descriptionText || 'No description provided.'}
          </p>
        </div>

        {fileError && (
          <div role="alert" className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">
            {fileError}
          </div>
        )}

        {previewUrl && (
          <div className="pt-2 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xs font-semibold text-forest-dark">Document Preview</h2>
              <a
                href={previewUrl}
                download={record.fileName || 'medical-document'}
                className="text-xs font-semibold text-forest hover:underline"
              >
                Download {record.fileName || 'File'}
              </a>
            </div>
            {isImage ? (
              <img
                src={previewUrl}
                alt={record.title}
                className="max-h-96 rounded-lg border border-ivory-dark object-contain bg-ivory-light"
              />
            ) : (
              <iframe
                src={previewUrl}
                title={record.title}
                className="w-full h-96 rounded-lg border border-ivory-dark bg-ivory-light"
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export default RecordDetail;
