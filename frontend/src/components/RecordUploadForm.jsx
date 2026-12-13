import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Upload,
  FileText,
  FlaskConical,
  Plus,
  X,
  AlertCircle,
  ArrowLeft
} from 'lucide-react';
import { recordService } from '../services/recordService';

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

/**
 * Shared responsive upload and manual medical information form
 * used by both UploadPrescription and UploadLabReport pages.
 */
const RecordUploadForm = ({ recordType }) => {
  const navigate = useNavigate();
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
      const res = await recordService.uploadRecord(payload);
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

  return (
    <div className="space-y-4 sm:space-y-6 max-w-4xl mx-auto">
      {/* Header */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-lg bg-ivory flex items-center justify-center text-forest shrink-0">
            {isPrescription ? <FileText className="w-5 h-5" /> : <FlaskConical className="w-5 h-5" />}
          </div>
          <div>
            <span className="text-[11px] font-semibold text-sage uppercase tracking-wider">
              Medical Record Management
            </span>
            <h1 className="text-lg sm:text-xl font-bold text-forest-dark mt-0.5">
              {isPrescription ? 'Upload Prescription' : 'Upload Laboratory Report'}
            </h1>
            <p className="text-xs text-gray-500 mt-1 leading-relaxed">
              {isPrescription
                ? 'Upload a prescription document (PDF, JPG, PNG) and record disease and medication details.'
                : 'Upload a diagnostic laboratory report (PDF, JPG, PNG) with the report date and clinical description.'}
            </p>
          </div>
        </div>

        <Link
          to="/timeline"
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-ivory hover:bg-ivory-dark text-forest-dark text-xs font-semibold border border-ivory-dark min-h-[44px] shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Timeline</span>
        </Link>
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

          <div>
            <label htmlFor="recordDate" className="block text-xs font-semibold text-forest-dark mb-1.5">
              {isPrescription ? 'Prescription Date *' : 'Report Date *'}
            </label>
            <input
              id="recordDate"
              type="date"
              required
              value={recordDate}
              onChange={(e) => setRecordDate(e.target.value)}
              className="w-full px-3.5 py-2.5 text-xs sm:text-sm bg-ivory-light border border-ivory-dark rounded-lg focus:outline-none focus:ring-2 focus:ring-forest/30 focus:border-forest"
            />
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
