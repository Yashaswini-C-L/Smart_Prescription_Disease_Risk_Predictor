import React, { useState, useRef, useEffect } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Upload,
  FileText,
  FlaskConical,
  Plus,
  X,
  AlertCircle,
  ArrowLeft,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Users,
  RefreshCw
} from 'lucide-react';
import { usePatient } from '../services/PatientContext';
import { recordService } from '../services/recordService';

const formatRelationship = (relationship) => {
  if (!relationship || typeof relationship !== 'string') return 'Other';
  return relationship.charAt(0).toUpperCase() + relationship.slice(1).toLowerCase();
};

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024;
const ALLOWED_FILE_EXTENSIONS = ['.pdf', '.jpg', '.jpeg', '.png'];

const createEmptyMedicine = () => ({
  name: '',
  dosage: '',
  frequency: '',
  duration: ''
});

const getTodayDateString = () => {
  const now = new Date();
  const yyyy = now.getFullYear();
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

const parseIsoDateParts = (isoDate) => {
  if (typeof isoDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const [y, m, d] = isoDate.split('-').map(Number);
    return { year: y, month: m - 1, day: d };
  }
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth(), day: now.getDate() };
};

const formatYyyyMmDd = (year, monthIndex, day) => {
  const mm = String(monthIndex + 1).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return `${year}-${mm}-${dd}`;
};

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];
const WEEKDAY_LABELS = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'];

/**
 * Shared responsive upload and manual medical information form
 * used by both UploadPrescription and UploadLabReport pages.
 */
const RecordUploadForm = ({ recordType }) => {
  const navigate = useNavigate();
  const {
    selectedPatientId,
    selectedPatient,
    loading: patientLoading,
    error: patientError,
    refreshPatients
  } = usePatient() || {};
  const isPrescription = recordType === 'prescription';

  const [title, setTitle] = useState('');
  const [recordDate, setRecordDate] = useState(getTodayDateString());
  const [doctorOrLabName, setDoctorOrLabName] = useState('');
  const [disease, setDisease] = useState('');
  const [description, setDescription] = useState('');
  const [file, setFile] = useState(null);
  const [medicines, setMedicines] = useState([createEmptyMedicine()]);

  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isCalendarOpen, setIsCalendarOpen] = useState(false);
  const [calendarMonth, setCalendarMonth] = useState(() => {
    const parts = parseIsoDateParts(getTodayDateString());
    return { year: parts.year, month: parts.month };
  });
  const calendarContainerRef = useRef(null);

  useEffect(() => {
    setFormError('');
  }, [selectedPatientId]);

  useEffect(() => {
    if (!isCalendarOpen) return undefined;
    const handleOutsideClick = (event) => {
      if (calendarContainerRef.current && !calendarContainerRef.current.contains(event.target)) {
        setIsCalendarOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, [isCalendarOpen]);

  const toggleCalendar = () => {
    if (!isCalendarOpen) {
      const parts = parseIsoDateParts(recordDate);
      setCalendarMonth({ year: parts.year, month: parts.month });
    }
    setIsCalendarOpen((prev) => !prev);
  };

  const shiftCalendarMonth = (delta) => {
    setCalendarMonth((prev) => {
      const shifted = new Date(prev.year, prev.month + delta, 1);
      return { year: shifted.getFullYear(), month: shifted.getMonth() };
    });
  };

  const selectCalendarDay = (day) => {
    setRecordDate(formatYyyyMmDd(calendarMonth.year, calendarMonth.month, day));
    setIsCalendarOpen(false);
  };

  const handleFileChange = (e) => {
    const selected = e.target.files?.[0] || null;
    if (!selected) {
      setFile(null);
      return;
    }

    const lowerName = selected.name.toLowerCase();
    const hasAllowedExt = ALLOWED_FILE_EXTENSIONS.some((ext) => lowerName.endsWith(ext));
    if (!hasAllowedExt) {
      setFormError('Only PDF, JPG, and PNG files are allowed.');
      e.target.value = '';
      setFile(null);
      return;
    }

    if (selected.size > MAX_FILE_SIZE_BYTES) {
      setFormError('Selected file exceeds the 10 MB size limit.');
      e.target.value = '';
      setFile(null);
      return;
    }

    setFormError('');
    setFile(selected);
  };

  const handleMedicineChange = (index, field, value) => {
    setMedicines((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], [field]: value };
      return next;
    });
  };

  const addMedicineRow = () => {
    setMedicines((prev) => [...prev, createEmptyMedicine()]);
  };

  const removeMedicineRow = (index) => {
    setMedicines((prev) => {
      const remaining = prev.filter((_, idx) => idx !== index);
      return remaining.length > 0 ? remaining : [createEmptyMedicine()];
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setFormError('');

    if (!selectedPatientId) {
      setFormError('Please select an active patient profile before uploading a medical record.');
      return;
    }

    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 2) {
      setFormError('Please enter a record title (at least 2 characters).');
      return;
    }

    if (!recordDate) {
      setFormError('Please select the medical record date.');
      return;
    }

    const payload = new FormData();
    payload.append('patientProfileId', selectedPatientId);
    payload.append('recordType', recordType);
    payload.append('title', trimmedTitle);
    payload.append('recordDate', recordDate);

    if (doctorOrLabName.trim()) {
      payload.append('doctorOrLabName', doctorOrLabName.trim());
    }
    if (disease.trim()) {
      payload.append('disease', disease.trim());
    }
    if (description.trim()) {
      payload.append('description', description.trim());
    }

    if (isPrescription) {
      const cleanedMedicines = medicines
        .map((m) => ({
          name: m.name.trim(),
          dosage: m.dosage.trim(),
          frequency: m.frequency.trim(),
          duration: m.duration.trim()
        }))
        .filter((m) => m.name.length > 0);

      if (cleanedMedicines.length > 0) {
        payload.append('medicines', JSON.stringify(cleanedMedicines));
      }
    }

    if (file) {
      payload.append('file', file);
    }

    setIsSubmitting(true);
    try {
      const res = await recordService.uploadRecord(payload, selectedPatientId);
      if (res?.success) {
        navigate('/timeline', {
          state: {
            statusMessage:
              res.message ||
              `${isPrescription ? 'Prescription' : 'Laboratory report'} saved successfully.`
          }
        });
      } else {
        setFormError(res?.message || 'Failed to save medical record.');
      }
    } catch (err) {
      setFormError(err.response?.data?.message || 'Failed to save medical record.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (patientLoading) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center max-w-4xl mx-auto"
        role="status"
        aria-live="polite"
      >
        <p className="text-sm font-medium text-forest-dark">Loading patient profile...</p>
      </div>
    );
  }

  if (patientError && !selectedPatientId) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8 max-w-4xl mx-auto"
        role="alert"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h1 className="text-sm font-semibold text-red-800">Unable to Upload Record</h1>
              <p className="text-xs text-red-700 mt-1">{patientError}</p>
            </div>
          </div>
          {typeof refreshPatients === 'function' && (
            <button
              type="button"
              onClick={() => refreshPatients()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-forest text-white text-xs font-medium"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!selectedPatientId) {
    return (
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center max-w-4xl mx-auto">
        <Users className="w-8 h-8 text-forest mx-auto mb-2" />
        <h1 className="text-base font-semibold text-forest-dark">No Active Patient Profile Selected</h1>
        <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
          Please select an active family profile in Family Management before uploading a prescription or lab report.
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
    <div className="space-y-4 sm:space-y-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-ivory flex items-center justify-center text-forest shrink-0">
            {isPrescription ? <FileText className="w-5 h-5" /> : <FlaskConical className="w-5 h-5" />}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-sage uppercase tracking-wider">
                Medical Record Management
              </span>
              <span
                data-testid="upload-active-patient"
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-sage-light/30 border border-sage/60 text-forest-dark"
              >
                <Users className="w-3 h-3 text-forest" />
                <span>
                  Uploading for: {activePatientName} ({activePatientRelationship})
                </span>
              </span>
            </div>
            <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
              {isPrescription ? 'Upload Prescription' : 'Upload Laboratory Report'}
            </h1>
            <p className="text-xs text-gray-500 mt-1 leading-relaxed">
              {isPrescription
                ? `Upload a prescription document (PDF, JPG, PNG) and record disease and medication details for ${activePatientName}.`
                : `Upload a diagnostic laboratory report (PDF, JPG, PNG) with the report date and clinical description for ${activePatientName}.`}
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
          <Link
            to="/family"
            className="inline-flex items-center justify-center px-3.5 py-2.5 rounded-lg bg-ivory-light hover:bg-ivory text-forest text-xs font-semibold border border-ivory-dark min-h-[44px]"
          >
            Switch Patient
          </Link>
          <Link
            to="/timeline"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-ivory hover:bg-ivory-dark text-forest-dark text-xs font-semibold border border-ivory-dark min-h-[44px]"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to Timeline</span>
          </Link>
        </div>
      </div>

      {/* Form Card */}
      <form
        onSubmit={handleSubmit}
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 space-y-5"
      >
        {formError && (
          <div
            role="alert"
            className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-700 text-xs sm:text-sm flex items-center gap-2"
          >
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{formError}</span>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="recordTitle" className="block text-xs font-semibold text-forest-dark mb-1.5">
              {isPrescription ? 'Prescription Title *' : 'Laboratory Report Title *'}
            </label>
            <input
              id="recordTitle"
              type="text"
              required
              placeholder={isPrescription ? 'e.g. Dr. Smith Cardiology Rx' : 'e.g. Complete Blood Count (CBC)'}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-ivory-light border border-ivory-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-forest/30 focus:border-forest"
            />
          </div>

          <div className="relative" ref={calendarContainerRef}>
            <label htmlFor="recordDate" className="block text-xs font-semibold text-forest-dark mb-1.5">
              {isPrescription ? 'Prescription Date *' : 'Report Date *'}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="recordDate"
                type="date"
                required
                value={recordDate}
                onChange={(e) => setRecordDate(e.target.value)}
                className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-ivory-light border border-ivory-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-forest/30 focus:border-forest"
              />
              <button
                type="button"
                onClick={toggleCalendar}
                aria-label="Select date from calendar"
                aria-expanded={isCalendarOpen}
                className="px-3 py-2.5 rounded-lg bg-ivory hover:bg-ivory-dark text-forest-dark border border-ivory-dark transition-colors flex items-center justify-center shrink-0"
                title="Open calendar"
              >
                <Calendar className="w-4 h-4 text-forest" />
              </button>
            </div>

            {isCalendarOpen && (
              <div
                role="dialog"
                aria-label="Calendar date picker"
                className="absolute right-0 mt-2 z-30 w-72 bg-white rounded-xl shadow-xl border border-ivory-dark p-3.5"
              >
                <div className="flex items-center justify-between mb-2.5">
                  <button
                    type="button"
                    onClick={() => shiftCalendarMonth(-1)}
                    aria-label="Previous month"
                    className="p-1.5 rounded-lg hover:bg-ivory text-forest-dark"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-xs font-bold text-forest-dark">
                    {MONTH_NAMES[calendarMonth.month]} {calendarMonth.year}
                  </span>
                  <button
                    type="button"
                    onClick={() => shiftCalendarMonth(1)}
                    aria-label="Next month"
                    className="p-1.5 rounded-lg hover:bg-ivory text-forest-dark"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-7 gap-1 text-center mb-1">
                  {WEEKDAY_LABELS.map((wd) => (
                    <span key={wd} className="text-[10px] font-semibold text-gray-400 py-1">
                      {wd}
                    </span>
                  ))}
                </div>

                <div className="grid grid-cols-7 gap-1 text-center">
                  {Array.from({
                    length: new Date(calendarMonth.year, calendarMonth.month, 1).getDay()
                  }).map((_, emptyIdx) => (
                    <span key={`empty-${emptyIdx}`} />
                  ))}
                  {Array.from({
                    length: new Date(calendarMonth.year, calendarMonth.month + 1, 0).getDate()
                  }).map((_, dayIdx) => {
                    const dayNum = dayIdx + 1;
                    const isoStr = formatYyyyMmDd(calendarMonth.year, calendarMonth.month, dayNum);
                    const isSelected = isoStr === recordDate;
                    return (
                      <button
                        key={dayNum}
                        type="button"
                        onClick={() => selectCalendarDay(dayNum)}
                        className={`py-1.5 rounded-lg text-xs font-medium transition-colors ${
                          isSelected
                            ? 'bg-forest text-white font-semibold'
                            : 'text-forest-dark hover:bg-ivory'
                        }`}
                      >
                        {dayNum}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2.5 pt-2 border-t border-gray-100 flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => {
                      const today = getTodayDateString();
                      setRecordDate(today);
                      const parts = parseIsoDateParts(today);
                      setCalendarMonth({ year: parts.year, month: parts.month });
                      setIsCalendarOpen(false);
                    }}
                    className="text-[11px] font-semibold text-forest hover:underline"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsCalendarOpen(false)}
                    className="text-[11px] font-medium text-gray-500 hover:text-forest-dark"
                  >
                    Close
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="doctorOrLabName" className="block text-xs font-semibold text-forest-dark mb-1.5">
              {isPrescription ? 'Doctor / Clinic Name' : 'Laboratory / Diagnostic Center'}
            </label>
            <input
              id="doctorOrLabName"
              type="text"
              placeholder={isPrescription ? 'e.g. City Health Clinic' : 'e.g. Metro Diagnostics'}
              value={doctorOrLabName}
              onChange={(e) => setDoctorOrLabName(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-ivory-light border border-ivory-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-forest/30 focus:border-forest"
            />
          </div>

          <div>
            <label htmlFor="disease" className="block text-xs font-semibold text-forest-dark mb-1.5">
              Disease / Condition Information
            </label>
            <input
              id="disease"
              type="text"
              placeholder="e.g. Type 2 Diabetes, Hypertension"
              value={disease}
              onChange={(e) => setDisease(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-ivory-light border border-ivory-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-forest/30 focus:border-forest"
            />
          </div>
        </div>

        {/* File Upload */}
        <div className="rounded-xl border border-dashed border-sage/70 bg-ivory-light/50 p-4">
          <label htmlFor="recordFile" className="block text-xs font-semibold text-forest-dark mb-1.5">
            Upload Document (PDF, JPG, PNG — Max 10 MB)
          </label>
          <input
            id="recordFile"
            type="file"
            accept=".pdf,.jpg,.jpeg,.png"
            onChange={handleFileChange}
            className="block w-full text-xs text-gray-600 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-xs file:font-semibold file:bg-forest file:text-white hover:file:bg-forest-dark cursor-pointer"
          />
          {file && (
            <p className="text-xs text-forest font-medium mt-2">
              Selected file: {file.name} ({Math.max(1, Math.round(file.size / 1024))} KB)
            </p>
          )}
        </div>

        {/* Manual Medicine Details Form (for prescriptions) */}
        {isPrescription && (
          <div className="space-y-3 pt-1">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-xs sm:text-sm font-semibold text-forest-dark">
                  Medicine Details
                </h2>
                <p className="text-[11px] text-gray-500">
                  Manually add prescribed medications, dosages, frequency, and duration.
                </p>
              </div>
              <button
                type="button"
                onClick={addMedicineRow}
                className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-ivory hover:bg-ivory-dark text-forest-dark text-xs font-semibold border border-ivory-dark"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Medicine</span>
              </button>
            </div>

            <div className="space-y-2.5">
              {medicines.map((med, idx) => (
                <div
                  key={idx}
                  className="grid grid-cols-1 sm:grid-cols-12 gap-2 p-3 rounded-lg bg-ivory-light border border-ivory-dark"
                >
                  <input
                    type="text"
                    placeholder="Medicine name"
                    aria-label={`Medicine ${idx + 1} name`}
                    value={med.name}
                    onChange={(e) => handleMedicineChange(idx, 'name', e.target.value)}
                    className="sm:col-span-4 px-3 py-2 text-xs bg-white border border-ivory-dark rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="Dosage (e.g. 500mg)"
                    aria-label={`Medicine ${idx + 1} dosage`}
                    value={med.dosage}
                    onChange={(e) => handleMedicineChange(idx, 'dosage', e.target.value)}
                    className="sm:col-span-3 px-3 py-2 text-xs bg-white border border-ivory-dark rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="Frequency (e.g. Twice daily)"
                    aria-label={`Medicine ${idx + 1} frequency`}
                    value={med.frequency}
                    onChange={(e) => handleMedicineChange(idx, 'frequency', e.target.value)}
                    className="sm:col-span-2 px-3 py-2 text-xs bg-white border border-ivory-dark rounded-lg"
                  />
                  <input
                    type="text"
                    placeholder="Duration (e.g. 30 days)"
                    aria-label={`Medicine ${idx + 1} duration`}
                    value={med.duration}
                    onChange={(e) => handleMedicineChange(idx, 'duration', e.target.value)}
                    className="sm:col-span-2 px-3 py-2 text-xs bg-white border border-ivory-dark rounded-lg"
                  />
                  <button
                    type="button"
                    onClick={() => removeMedicineRow(idx)}
                    aria-label={`Remove medicine ${idx + 1}`}
                    className="sm:col-span-1 flex items-center justify-center p-2 text-gray-500 hover:text-red-600 rounded-lg hover:bg-red-50"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Report Description */}
        <div>
          <label htmlFor="description" className="block text-xs font-semibold text-forest-dark mb-1.5">
            {isPrescription ? 'Clinical Description / Instructions' : 'Laboratory Report Description'}
          </label>
          <textarea
            id="description"
            rows={4}
            placeholder={
              isPrescription
                ? 'Enter physician notes, instructions, or follow-up details...'
                : 'Enter laboratory findings, test summary, or reference observations...'
            }
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-ivory-light border border-ivory-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-forest/30 focus:border-forest"
          />
        </div>

        {/* Actions */}
        <div className="pt-4 border-t border-gray-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-3">
          <Link
            to="/timeline"
            className="px-4 py-2.5 rounded-lg text-center text-xs sm:text-sm font-medium text-gray-600 hover:bg-gray-100 min-h-[44px] flex items-center justify-center"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={isSubmitting}
            className="px-6 py-2.5 rounded-lg bg-forest hover:bg-forest-dark text-white text-xs sm:text-sm font-medium shadow-sm transition-colors disabled:opacity-60 flex items-center justify-center gap-2 min-h-[44px]"
          >
            <Upload className="w-4 h-4" />
            <span>
              {isSubmitting
                ? 'Saving Record...'
                : isPrescription
                  ? 'Save Prescription'
                  : 'Save Laboratory Report'}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
};

export default RecordUploadForm;
