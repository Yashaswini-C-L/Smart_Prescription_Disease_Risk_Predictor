import React, { useState, useEffect, useRef } from 'react';
import { Link, useNavigate, useInRouterContext } from 'react-router-dom';
import { useAuth } from '../services/AuthContext';
import { usePatient } from '../services/PatientContext';
import DeleteAccountDialog from '../components/DeleteAccountDialog';
import ArchiveAccountDialog from '../components/ArchiveAccountDialog';
import {
  FAMILY_RELATIONSHIPS,
  ALLOWED_GENDERS,
  ALLOWED_BLOOD_GROUPS
} from '../components/AddFamilyMemberForm';
import {
  mapPatientToEditFormData,
  validateEditFamilyMemberForm,
  buildUpdatePatientPayload,
  getSafeUpdateErrorMessage
} from '../components/EditFamilyMemberForm';
import {
  User,
  HeartPulse,
  Shield,
  Check,
  AlertCircle,
  RefreshCw,
  AlertTriangle,
  Trash2,
  Archive,
  Users,
  Mail
} from 'lucide-react';

const RouterNavigatorBridge = ({ onReady }) => {
  const navigate = useNavigate();
  useEffect(() => {
    onReady(navigate);
  }, [navigate, onReady]);
  return null;
};

const formatRelationship = (relationship) => {
  if (!relationship || typeof relationship !== 'string') return 'Other';
  return relationship.charAt(0).toUpperCase() + relationship.slice(1).toLowerCase();
};

const SelectedPatientHealthForm = ({ selectedPatient, patientLoading, updatePatient }) => {
  const [formData, setFormData] = useState(() => mapPatientToEditFormData(selectedPatient));
  const [fieldErrors, setFieldErrors] = useState({});
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });
  const [isSaving, setIsSaving] = useState(false);

  const isSavingRef = useRef(false);
  const todayMaxDate = new Date().toISOString().split('T')[0];

  useEffect(() => {
    setFormData(mapPatientToEditFormData(selectedPatient));
    setFieldErrors({});
  }, [selectedPatient]);

  const isSelf = selectedPatient.relationship === 'self';

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (fieldErrors[name]) {
      setFieldErrors((prev) => ({ ...prev, [name]: '' }));
    }
    if (statusMessage.text) {
      setStatusMessage({ type: '', text: '' });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSavingRef.current || patientLoading || !selectedPatient?._id) {
      return;
    }

    const validationErrors = validateEditFamilyMemberForm(formData, { isSelf });
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      setStatusMessage({
        type: 'error',
        text: 'Please fix the highlighted fields before saving.'
      });
      return;
    }

    const targetPatientId = selectedPatient._id;
    const payload = buildUpdatePatientPayload(formData, selectedPatient);

    isSavingRef.current = true;
    setIsSaving(true);
    setFieldErrors({});
    setStatusMessage({ type: '', text: '' });

    try {
      const updatedRes = await updatePatient(targetPatientId, payload);
      if (updatedRes?.data?.patient) {
        setFormData(mapPatientToEditFormData(updatedRes.data.patient));
      }
      setStatusMessage({
        type: 'success',
        text: `${updatedRes?.data?.patient?.name || formData.name.trim()} health profile updated successfully`
      });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: getSafeUpdateErrorMessage(err)
      });
    } finally {
      isSavingRef.current = false;
      setIsSaving(false);
    }
  };

  const inputClass = (hasError) =>
    `w-full px-3.5 py-2.5 text-sm rounded-lg border focus:outline-none focus:ring-2 focus:ring-forest bg-white transition ${
      hasError ? 'border-red-400 focus:ring-red-500' : 'border-gray-200'
    }`;

  return (
    <>
      {/* Active Patient Identity Banner */}
      <div
        data-testid="editing-patient-banner"
        className="bg-sage-light/25 border border-sage/60 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
      >
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-wider text-forest">
            Selected Patient Health Profile
          </p>
          <h2
            id="patient-health-profile-heading"
            className="text-sm sm:text-base font-bold text-forest-dark mt-0.5"
          >
            Editing Health Profile: {selectedPatient.name} (
            {formatRelationship(selectedPatient.relationship)})
          </h2>
        </div>
        <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-white border border-sage text-forest-dark self-start sm:self-auto">
          {isSelf ? 'Self · Primary Profile' : `${formatRelationship(selectedPatient.relationship)} Profile`}
        </span>
      </div>

      {statusMessage.text && (
        <div
          role={statusMessage.type === 'success' ? 'status' : 'alert'}
          className={`p-3.5 rounded-lg text-xs sm:text-sm flex items-center gap-2.5 ${
            statusMessage.type === 'success'
              ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
              : 'bg-red-50 border border-red-200 text-red-800'
          }`}
        >
          {statusMessage.type === 'success' ? (
            <Check className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
          )}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Main Patient Health Form */}
      <form
        onSubmit={handleSubmit}
        noValidate
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 md:p-8"
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
          {/* Section: Basic Identification */}
          <div className="md:col-span-2 pb-2.5 border-b border-gray-100 flex items-center gap-2">
            <User className="w-4 h-4 text-forest" />
            <h3 className="text-sm font-semibold text-forest-dark">
              Patient Identification
            </h3>
          </div>

          <div>
            <label
              htmlFor="profile-name"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Full Name <span className="text-red-600">*</span>
            </label>
            <input
              id="profile-name"
              type="text"
              name="name"
              value={formData.name}
              onChange={handleChange}
              maxLength={70}
              required
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? 'profile-name-error' : undefined}
              className={inputClass(Boolean(fieldErrors.name))}
            />
            {fieldErrors.name && (
              <p id="profile-name-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.name}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="profile-relationship"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Relationship {!isSelf && <span className="text-red-600">*</span>}
            </label>
            {isSelf ? (
              <input
                id="profile-relationship"
                type="text"
                value="Self (Account Owner)"
                disabled
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 bg-gray-50 text-gray-500 cursor-not-allowed"
              />
            ) : (
              <select
                id="profile-relationship"
                name="relationship"
                value={formData.relationship}
                onChange={handleChange}
                aria-invalid={Boolean(fieldErrors.relationship)}
                className={inputClass(Boolean(fieldErrors.relationship))}
              >
                <option value="">Select relationship</option>
                {FAMILY_RELATIONSHIPS.map((rel) => (
                  <option key={rel.value} value={rel.value}>
                    {rel.label}
                  </option>
                ))}
              </select>
            )}
            {isSelf && (
              <p className="text-[11px] text-gray-400 mt-1">
                The primary Self relationship cannot be changed.
              </p>
            )}
            {fieldErrors.relationship && (
              <p className="text-xs text-red-600 mt-1">{fieldErrors.relationship}</p>
            )}
          </div>

          {/* Section: Clinical Demographics */}
          <div className="md:col-span-2 pt-3 sm:pt-4 pb-2 border-b border-gray-100 flex items-center gap-2">
            <HeartPulse className="w-4 h-4 text-forest" />
            <h3 className="text-sm font-semibold text-forest-dark">
              Clinical &amp; Physical Demographics
            </h3>
          </div>

          <div>
            <label
              htmlFor="profile-dob"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Date of Birth
            </label>
            <input
              id="profile-dob"
              type="date"
              name="dateOfBirth"
              value={formData.dateOfBirth}
              onChange={handleChange}
              max={todayMaxDate}
              aria-invalid={Boolean(fieldErrors.dateOfBirth)}
              className={inputClass(Boolean(fieldErrors.dateOfBirth))}
            />
            {fieldErrors.dateOfBirth && (
              <p className="text-xs text-red-600 mt-1">{fieldErrors.dateOfBirth}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="profile-age"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Age (Years)
            </label>
            <input
              id="profile-age"
              type="number"
              name="age"
              value={formData.age}
              onChange={handleChange}
              min="0"
              max="125"
              step="1"
              placeholder="e.g. 45"
              aria-invalid={Boolean(fieldErrors.age)}
              className={inputClass(Boolean(fieldErrors.age))}
            />
            {fieldErrors.age && (
              <p className="text-xs text-red-600 mt-1">{fieldErrors.age}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="profile-gender"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Biological Gender
            </label>
            <select
              id="profile-gender"
              name="gender"
              value={formData.gender}
              onChange={handleChange}
              aria-invalid={Boolean(fieldErrors.gender)}
              className={inputClass(Boolean(fieldErrors.gender))}
            >
              <option value="">Not specified</option>
              {ALLOWED_GENDERS.map((g) => (
                <option key={g.value} value={g.value}>
                  {g.label}
                </option>
              ))}
            </select>
            {fieldErrors.gender && (
              <p className="text-xs text-red-600 mt-1">{fieldErrors.gender}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="profile-bloodGroup"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Blood Group
            </label>
            <select
              id="profile-bloodGroup"
              name="bloodGroup"
              value={formData.bloodGroup}
              onChange={handleChange}
              aria-invalid={Boolean(fieldErrors.bloodGroup)}
              className={inputClass(Boolean(fieldErrors.bloodGroup))}
            >
              <option value="">Not specified</option>
              {ALLOWED_BLOOD_GROUPS.map((bg) => (
                <option key={bg} value={bg}>
                  {bg}
                </option>
              ))}
            </select>
            {fieldErrors.bloodGroup && (
              <p className="text-xs text-red-600 mt-1">{fieldErrors.bloodGroup}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="profile-contactNumber"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Contact Phone
            </label>
            <input
              id="profile-contactNumber"
              type="text"
              name="contactNumber"
              value={formData.contactNumber}
              onChange={handleChange}
              maxLength={25}
              placeholder="+91 98765 43210"
              aria-invalid={Boolean(fieldErrors.contactNumber)}
              className={inputClass(Boolean(fieldErrors.contactNumber))}
            />
            {fieldErrors.contactNumber && (
              <p className="text-xs text-red-600 mt-1">{fieldErrors.contactNumber}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="profile-address"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Address / Location
            </label>
            <input
              id="profile-address"
              type="text"
              name="address"
              value={formData.address}
              onChange={handleChange}
              maxLength={200}
              placeholder="Street address, city"
              aria-invalid={Boolean(fieldErrors.address)}
              className={inputClass(Boolean(fieldErrors.address))}
            />
            {fieldErrors.address && (
              <p className="text-xs text-red-600 mt-1">{fieldErrors.address}</p>
            )}
          </div>

          {/* Clinical Alerts */}
          <div className="md:col-span-2 pt-3 sm:pt-4 pb-2 border-b border-gray-100 flex items-center gap-2">
            <Shield className="w-4 h-4 text-forest" />
            <h3 className="text-sm font-semibold text-forest-dark">
              Health Background &amp; Sensitivities
            </h3>
          </div>

          <div>
            <label
              htmlFor="profile-allergies"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Known Drug / Food Allergies
            </label>
            <input
              id="profile-allergies"
              type="text"
              name="allergies"
              value={formData.allergies}
              onChange={handleChange}
              placeholder="e.g. Penicillin, Sulfa drugs (comma separated)"
              aria-invalid={Boolean(fieldErrors.allergies)}
              className={inputClass(Boolean(fieldErrors.allergies))}
            />
            {fieldErrors.allergies ? (
              <p className="text-xs text-red-600 mt-1">{fieldErrors.allergies}</p>
            ) : (
              <p className="text-[11px] text-gray-400 mt-1">
                Separate multiple items with commas
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="profile-chronicConditions"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Existing Chronic Conditions
            </label>
            <input
              id="profile-chronicConditions"
              type="text"
              name="chronicConditions"
              value={formData.chronicConditions}
              onChange={handleChange}
              placeholder="e.g. Hypertension, Type 2 Diabetes (comma separated)"
              aria-invalid={Boolean(fieldErrors.chronicConditions)}
              className={inputClass(Boolean(fieldErrors.chronicConditions))}
            />
            {fieldErrors.chronicConditions ? (
              <p className="text-xs text-red-600 mt-1">{fieldErrors.chronicConditions}</p>
            ) : (
              <p className="text-[11px] text-gray-400 mt-1">
                Separate multiple items with commas
              </p>
            )}
          </div>
        </div>

        <div className="mt-6 sm:mt-8 pt-4 sm:pt-6 border-t border-gray-100 flex flex-col sm:flex-row justify-end">
          <button
            type="submit"
            disabled={isSaving}
            className="w-full sm:w-auto bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-6 rounded-lg transition-colors shadow-sm disabled:opacity-60 flex items-center justify-center gap-2 min-h-[44px]"
          >
            {isSaving ? 'Saving Updates...' : 'Save Profile Changes'}
          </button>
        </div>
      </form>
    </>
  );
};

const Profile = () => {
  const { user: ownerUser, deleteAccount, archiveAccount } = useAuth() || {};
  const {
    selectedPatient,
    loading: patientLoading,
    error: patientError,
    refreshPatients,
    updatePatient
  } = usePatient() || {};

  const inRouter = useInRouterContext();
  const navigateRef = useRef(null);

  const [isArchiveDialogOpen, setIsArchiveDialogOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);

  const redirectToLoginAfterSessionEnd = (successMessage) => {
    localStorage.removeItem('selectedPatientProfileId');

    const navOptions = {
      replace: true,
      state: { successMessage }
    };

    if (navigateRef.current) {
      navigateRef.current('/login', navOptions);
    } else if (typeof window !== 'undefined') {
      window.history.replaceState({}, '', '/login');
    }
  };

  const handleConfirmArchiveAccount = async ({ currentPassword }) => {
    await archiveAccount({ currentPassword });
    setIsArchiveDialogOpen(false);
    redirectToLoginAfterSessionEnd(
      'Your account has been archived. Your family profiles and health records are preserved, and you can reactivate anytime.'
    );
  };

  const handleConfirmDeleteAccount = async ({ currentPassword, confirmation }) => {
    await deleteAccount({ currentPassword, confirmation });
    setIsDeleteDialogOpen(false);
    redirectToLoginAfterSessionEnd(
      'Your account and all associated family profiles have been permanently deleted.'
    );
  };

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      {inRouter && (
        <RouterNavigatorBridge
          onReady={(navFn) => {
            navigateRef.current = navFn;
          }}
        />
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-bold text-forest-dark">Patient Profile</h1>
          <p className="text-xs text-gray-500 mt-0.5">
            View and update health details for the currently selected patient, separately from owner account settings.
          </p>
        </div>

        {inRouter && (
          <Link
            to="/family"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-white border border-ivory-dark hover:border-sage-dark text-xs font-semibold text-forest transition-colors self-start sm:self-auto"
          >
            <Users className="w-3.5 h-3.5" />
            <span>Switch Patient in Family Management</span>
          </Link>
        )}
      </div>

      {/* SECTION 1: Selected Patient Health Profile */}
      <section aria-labelledby="patient-health-profile-heading" className="space-y-4">
        {patientLoading ? (
          <div
            className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center"
            role="status"
            aria-live="polite"
          >
            <p className="text-sm font-medium text-forest-dark">Loading patient profile...</p>
            <p className="text-xs text-gray-500 mt-1">
              Retrieving the currently selected family member profile.
            </p>
          </div>
        ) : patientError && !selectedPatient ? (
          <div
            className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8"
            role="alert"
          >
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-red-800">Failed to Load Profile</h2>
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
        ) : !selectedPatient ? (
          <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center">
            <Users className="w-8 h-8 text-forest mx-auto mb-2" />
            <h2
              id="patient-health-profile-heading"
              className="text-base font-semibold text-forest-dark"
            >
              No Active Patient Profile Selected
            </h2>
            <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
              Select an active patient profile in Family Management to edit their personal health parameters.
            </p>
          </div>
        ) : (
          <SelectedPatientHealthForm
            key={selectedPatient._id}
            selectedPatient={selectedPatient}
            patientLoading={patientLoading}
            updatePatient={updatePatient}
          />
        )}
      </section>

      {/* SECTION 2: Authenticated Owner Account Settings (Independent of selected patient) */}
      <section aria-labelledby="owner-account-section-heading" className="space-y-4 pt-2 border-t border-ivory-dark">
        <div>
          <h2
            id="owner-account-section-heading"
            className="text-base sm:text-lg font-bold text-forest-dark"
          >
            Owner Account Settings
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            These settings apply to your login account and affect all family profiles under this account, regardless of which patient is selected above.
          </p>
        </div>

        {/* Account Owner Email */}
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-ivory border border-ivory-dark flex items-center justify-center text-forest shrink-0 mt-0.5">
              <Mail className="w-4 h-4" />
            </div>
            <div className="flex-1 max-w-md">
              <label
                htmlFor="owner-account-email"
                className="block text-xs font-semibold text-gray-700 mb-1.5"
              >
                Account Owner Email
              </label>
              <input
                id="owner-account-email"
                type="email"
                value={ownerUser?.email || ''}
                disabled
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 bg-gray-50 text-gray-600 cursor-not-allowed"
              />
              <p className="text-[11px] text-gray-400 mt-1">
                Used to sign in to the owner account and manage all family profiles. Email address cannot be changed.
              </p>
            </div>
          </div>
        </div>

        {/* Temporary Archive Account */}
        <section
          aria-labelledby="archive-account-heading"
          className="bg-white rounded-xl shadow-card border border-amber-200 p-4 sm:p-6 md:p-8"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0 mt-0.5">
                <Archive className="w-4 h-4" />
              </div>
              <div>
                <h3 id="archive-account-heading" className="text-sm sm:text-base font-bold text-forest-dark">
                  Archive Account
                </h3>
                <p className="text-xs text-gray-600 mt-1 max-w-2xl leading-relaxed">
                  Temporarily disable the entire owner account and end active sessions across all devices. This affects all family profiles under your account (not just the selected patient), while safely preserving all profiles and health data for later reactivation.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsArchiveDialogOpen(true)}
              className="w-full sm:w-auto bg-amber-700 hover:bg-amber-800 text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[44px] shrink-0"
            >
              <Archive className="w-4 h-4" />
              <span>Archive Account</span>
            </button>
          </div>
        </section>

        {/* Permanent Delete Account */}
        <section
          aria-labelledby="danger-zone-heading"
          className="bg-white rounded-xl shadow-card border border-red-200 p-4 sm:p-6 md:p-8"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-red-50 border border-red-200 flex items-center justify-center text-red-600 shrink-0 mt-0.5">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 id="danger-zone-heading" className="text-sm sm:text-base font-bold text-forest-dark">
                  Account Settings &amp; Danger Zone
                </h3>
                <p className="text-xs text-gray-600 mt-1 max-w-2xl leading-relaxed">
                  Permanently delete the entire owner account, including your Self profile, all family patient profiles (active and archived), and associated data—not just the currently selected patient. This cannot be undone.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setIsDeleteDialogOpen(true)}
              className="w-full sm:w-auto bg-red-600 hover:bg-red-700 text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[44px] shrink-0"
            >
              <Trash2 className="w-4 h-4" />
              <span>Delete Account</span>
            </button>
          </div>
        </section>
      </section>

      <ArchiveAccountDialog
        isOpen={isArchiveDialogOpen}
        onClose={() => setIsArchiveDialogOpen(false)}
        onConfirmArchive={handleConfirmArchiveAccount}
      />

      <DeleteAccountDialog
        isOpen={isDeleteDialogOpen}
        onClose={() => setIsDeleteDialogOpen(false)}
        onConfirmDelete={handleConfirmDeleteAccount}
      />
    </div>
  );
};

export default Profile;
