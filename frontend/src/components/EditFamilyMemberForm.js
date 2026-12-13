import React, { useState, useEffect, useRef } from 'react';
import { Pencil, HeartPulse, Shield, AlertCircle, X, Save } from 'lucide-react';
import {
  FAMILY_RELATIONSHIPS,
  ALLOWED_GENDERS,
  ALLOWED_BLOOD_GROUPS,
  parseCommaSeparatedList,
  validatePatientFormFields
} from './AddFamilyMemberForm';

export const mapPatientToEditFormData = (patient) => {
  let formattedDob = '';
  if (patient?.dateOfBirth) {
    const parsed = new Date(patient.dateOfBirth);
    if (!Number.isNaN(parsed.getTime())) {
      formattedDob = parsed.toISOString().split('T')[0];
    }
  }

  return {
    name: patient?.name || '',
    relationship: patient?.relationship || 'other',
    dateOfBirth: formattedDob,
    age:
      patient?.age !== undefined && patient?.age !== null ? String(patient.age) : '',
    gender: patient?.gender || '',
    bloodGroup: patient?.bloodGroup || '',
    contactNumber: patient?.contactNumber || '',
    address: patient?.address || '',
    allergies: Array.isArray(patient?.allergies) ? patient.allergies.join(', ') : '',
    chronicConditions: Array.isArray(patient?.chronicConditions)
      ? patient.chronicConditions.join(', ')
      : ''
  };
};

export const validateEditFamilyMemberForm = (formData, { isSelf = false } = {}) =>
  validatePatientFormFields(formData, {
    requireRelationship: !isSelf,
    allowSelfRelationship: isSelf
  });

export const buildUpdatePatientPayload = (formData, existingPatient) => {
  const isSelf = existingPatient?.relationship === 'self';
  const payload = {
    name: formData.name.trim(),
    contactNumber: (formData.contactNumber || '').trim(),
    address: (formData.address || '').trim(),
    allergies: parseCommaSeparatedList(formData.allergies),
    chronicConditions: parseCommaSeparatedList(formData.chronicConditions),
    dateOfBirth: formData.dateOfBirth ? formData.dateOfBirth : null
  };

  if (!isSelf && formData.relationship) {
    payload.relationship = formData.relationship;
  }
  if (formData.age !== '' && formData.age !== null && formData.age !== undefined) {
    payload.age = Number(formData.age);
  }
  if (formData.gender) {
    payload.gender = formData.gender;
  }
  if (formData.bloodGroup) {
    payload.bloodGroup = formData.bloodGroup;
  }

  return payload;
};

export const getSafeUpdateErrorMessage = (err) => {
  const status = err?.response?.status;
  const serverMessage = err?.response?.data?.message;

  if (status === 401) {
    return 'Your session has expired. Please sign in again.';
  }
  if (status === 404) {
    return 'This patient profile could not be found or has already been archived.';
  }
  if (status === 400 || status === 409) {
    return serverMessage || 'Please review the entered details and try again.';
  }
  if (status >= 500) {
    return 'A server error occurred while updating this profile. Please try again.';
  }
  if (!err?.response) {
    return 'Unable to connect to the server. Please check your connection and try again.';
  }
  return 'Unable to update patient profile. Please try again.';
};

const EditFamilyMemberForm = ({ patient, onSubmitMember, onCancel }) => {
  const isSelf = patient?.relationship === 'self';
  const [formData, setFormData] = useState(() => mapPatientToEditFormData(patient));
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);

  useEffect(() => {
    setFormData(mapPatientToEditFormData(patient));
    setFieldErrors({});
    setSubmitError('');
  }, [patient]);

  if (!patient) {
    return null;
  }

  const todayMaxDate = new Date().toISOString().split('T')[0];

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
    if (fieldErrors[name]) {
      setFieldErrors((prev) => ({ ...prev, [name]: '' }));
    }
    if (submitError) {
      setSubmitError('');
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (isSubmittingRef.current) {
      return;
    }

    const validationErrors = validateEditFamilyMemberForm(formData, { isSelf });
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      setSubmitError('Please fix the highlighted fields before saving.');
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError('');
    setFieldErrors({});

    try {
      const payload = buildUpdatePatientPayload(formData, patient);
      await onSubmitMember(patient._id, payload);
    } catch (err) {
      setSubmitError(getSafeUpdateErrorMessage(err));
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const inputClass = (hasError) =>
    `w-full px-3.5 py-2.5 text-sm rounded-lg border focus:outline-none focus:ring-2 focus:ring-forest bg-white transition ${
      hasError ? 'border-red-400 focus:ring-red-500' : 'border-gray-200'
    }`;

  return (
    <section
      aria-labelledby="edit-family-member-heading"
      className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6 md:p-8"
    >
      <div className="flex items-start justify-between gap-4 pb-4 mb-5 border-b border-ivory-dark">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-sage-light/30 border border-sage/50 flex items-center justify-center text-forest shrink-0">
            <Pencil className="w-4 h-4" />
          </div>
          <div>
            <h2
              id="edit-family-member-heading"
              className="text-base sm:text-lg font-bold text-forest-dark"
            >
              Edit Profile: {patient.name}
            </h2>
            <p className="text-xs text-gray-500">
              Update health profile details. Fields marked with{' '}
              <span className="text-red-600 font-semibold">*</span> are required.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onCancel}
          disabled={isSubmitting}
          aria-label="Close edit family member form"
          className="p-2 rounded-lg text-gray-500 hover:text-forest-dark hover:bg-ivory transition-colors focus:outline-none focus:ring-2 focus:ring-forest disabled:opacity-50"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {submitError && (
        <div
          role="alert"
          className="mb-5 p-3.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs sm:text-sm flex items-start gap-2.5"
        >
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{submitError}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
          {/* Basic Identification */}
          <div>
            <label
              htmlFor="edit-member-name"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Full Name <span className="text-red-600">*</span>
            </label>
            <input
              id="edit-member-name"
              name="name"
              type="text"
              value={formData.name}
              onChange={handleChange}
              maxLength={70}
              aria-required="true"
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? 'edit-member-name-error' : undefined}
              className={inputClass(Boolean(fieldErrors.name))}
            />
            {fieldErrors.name && (
              <p id="edit-member-name-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.name}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="edit-member-relationship"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Relationship {!isSelf && <span className="text-red-600">*</span>}
            </label>
            {isSelf ? (
              <input
                id="edit-member-relationship"
                type="text"
                value="Self (Account Owner)"
                disabled
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 bg-gray-50 text-gray-500 cursor-not-allowed"
              />
            ) : (
              <select
                id="edit-member-relationship"
                name="relationship"
                value={formData.relationship}
                onChange={handleChange}
                aria-required="true"
                aria-invalid={Boolean(fieldErrors.relationship)}
                aria-describedby={
                  fieldErrors.relationship ? 'edit-member-relationship-error' : undefined
                }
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
            {fieldErrors.relationship && (
              <p id="edit-member-relationship-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.relationship}
              </p>
            )}
          </div>

          {/* Demographics & Contact */}
          <div className="md:col-span-2 pt-2 pb-1.5 border-b border-gray-100 flex items-center gap-2">
            <HeartPulse className="w-4 h-4 text-forest" />
            <h3 className="text-sm font-semibold text-forest-dark">
              Demographics &amp; Contact{' '}
              <span className="text-xs font-normal text-gray-500">(Optional)</span>
            </h3>
          </div>

          <div>
            <label
              htmlFor="edit-member-dob"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Date of Birth <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="edit-member-dob"
              name="dateOfBirth"
              type="date"
              value={formData.dateOfBirth}
              onChange={handleChange}
              max={todayMaxDate}
              aria-invalid={Boolean(fieldErrors.dateOfBirth)}
              aria-describedby={fieldErrors.dateOfBirth ? 'edit-member-dob-error' : undefined}
              className={inputClass(Boolean(fieldErrors.dateOfBirth))}
            />
            {fieldErrors.dateOfBirth && (
              <p id="edit-member-dob-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.dateOfBirth}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="edit-member-age"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Age (Years) <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="edit-member-age"
              name="age"
              type="number"
              min="0"
              max="125"
              step="1"
              value={formData.age}
              onChange={handleChange}
              placeholder="e.g. 34"
              aria-invalid={Boolean(fieldErrors.age)}
              aria-describedby={fieldErrors.age ? 'edit-member-age-error' : undefined}
              className={inputClass(Boolean(fieldErrors.age))}
            />
            {fieldErrors.age && (
              <p id="edit-member-age-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.age}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="edit-member-gender"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Gender <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <select
              id="edit-member-gender"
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
              htmlFor="edit-member-bloodGroup"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Blood Group <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <select
              id="edit-member-bloodGroup"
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
              htmlFor="edit-member-contactNumber"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Contact Number <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="edit-member-contactNumber"
              name="contactNumber"
              type="text"
              value={formData.contactNumber}
              onChange={handleChange}
              maxLength={25}
              placeholder="e.g. +91 98765 43210"
              aria-invalid={Boolean(fieldErrors.contactNumber)}
              aria-describedby={fieldErrors.contactNumber ? 'edit-member-contact-error' : undefined}
              className={inputClass(Boolean(fieldErrors.contactNumber))}
            />
            {fieldErrors.contactNumber && (
              <p id="edit-member-contact-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.contactNumber}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="edit-member-address"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Address <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="edit-member-address"
              name="address"
              type="text"
              value={formData.address}
              onChange={handleChange}
              maxLength={200}
              placeholder="Street address, city"
              aria-invalid={Boolean(fieldErrors.address)}
              aria-describedby={fieldErrors.address ? 'edit-member-address-error' : undefined}
              className={inputClass(Boolean(fieldErrors.address))}
            />
            {fieldErrors.address && (
              <p id="edit-member-address-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.address}
              </p>
            )}
          </div>

          {/* Health Background */}
          <div className="md:col-span-2 pt-2 pb-1.5 border-b border-gray-100 flex items-center gap-2">
            <Shield className="w-4 h-4 text-forest" />
            <h3 className="text-sm font-semibold text-forest-dark">
              Health Background <span className="text-xs font-normal text-gray-500">(Optional)</span>
            </h3>
          </div>

          <div>
            <label
              htmlFor="edit-member-allergies"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Allergies <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="edit-member-allergies"
              name="allergies"
              type="text"
              value={formData.allergies}
              onChange={handleChange}
              placeholder="e.g. Penicillin, Peanuts (comma separated)"
              aria-invalid={Boolean(fieldErrors.allergies)}
              aria-describedby={fieldErrors.allergies ? 'edit-member-allergies-error' : undefined}
              className={inputClass(Boolean(fieldErrors.allergies))}
            />
            {fieldErrors.allergies ? (
              <p id="edit-member-allergies-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.allergies}
              </p>
            ) : (
              <p className="text-[11px] text-gray-400 mt-1">
                Comma separated (max 30 items, under 60 characters each)
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="edit-member-chronicConditions"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Chronic Conditions <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="edit-member-chronicConditions"
              name="chronicConditions"
              type="text"
              value={formData.chronicConditions}
              onChange={handleChange}
              placeholder="e.g. Asthma, Hypertension (comma separated)"
              aria-invalid={Boolean(fieldErrors.chronicConditions)}
              aria-describedby={
                fieldErrors.chronicConditions ? 'edit-member-conditions-error' : undefined
              }
              className={inputClass(Boolean(fieldErrors.chronicConditions))}
            />
            {fieldErrors.chronicConditions ? (
              <p id="edit-member-conditions-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.chronicConditions}
              </p>
            ) : (
              <p className="text-[11px] text-gray-400 mt-1">
                Comma separated (max 30 items, under 60 characters each)
              </p>
            )}
          </div>
        </div>

        <div className="pt-4 border-t border-gray-100 flex flex-col-reverse sm:flex-row justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={isSubmitting}
            className="w-full sm:w-auto px-5 py-2.5 rounded-lg border border-ivory-dark bg-ivory-light hover:bg-ivory text-forest-dark font-medium text-xs sm:text-sm transition-colors min-h-[44px] disabled:opacity-60"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full sm:w-auto bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-6 rounded-lg transition-colors shadow-sm disabled:opacity-60 flex items-center justify-center gap-2 min-h-[44px]"
          >
            <Save className="w-4 h-4" />
            <span>{isSubmitting ? 'Saving Changes...' : 'Save Changes'}</span>
          </button>
        </div>
      </form>
    </section>
  );
};

export default EditFamilyMemberForm;
