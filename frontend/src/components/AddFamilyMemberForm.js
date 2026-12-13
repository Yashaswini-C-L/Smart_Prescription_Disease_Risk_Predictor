import React, { useState, useRef } from 'react';
import { UserPlus, HeartPulse, Shield, AlertCircle, X } from 'lucide-react';

export const FAMILY_RELATIONSHIPS = [
  { value: 'spouse', label: 'Spouse' },
  { value: 'son', label: 'Son' },
  { value: 'daughter', label: 'Daughter' },
  { value: 'parent', label: 'Parent' },
  { value: 'sibling', label: 'Sibling' },
  { value: 'other', label: 'Other' }
];

export const ALLOWED_GENDERS = [
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'other', label: 'Other' }
];

export const ALLOWED_BLOOD_GROUPS = ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'];

const MAX_HEALTH_ARRAY_ITEMS = 30;
const MAX_HEALTH_ITEM_LENGTH = 60;

const INITIAL_FORM_DATA = {
  name: '',
  relationship: '',
  dateOfBirth: '',
  age: '',
  gender: '',
  bloodGroup: '',
  contactNumber: '',
  address: '',
  allergies: '',
  chronicConditions: ''
};

export const parseCommaSeparatedList = (raw) => {
  if (!raw || typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
};

export const validatePatientFormFields = (
  formData,
  { requireRelationship = true, allowSelfRelationship = false } = {}
) => {
  const errors = {};

  const trimmedName = (formData.name || '').trim();
  if (!trimmedName) {
    errors.name = 'Full name is required.';
  } else if (trimmedName.length < 2 || trimmedName.length > 70) {
    errors.name = 'Full name must be between 2 and 70 characters.';
  }

  const validRelationshipValues = new Set(FAMILY_RELATIONSHIPS.map((r) => r.value));
  if (allowSelfRelationship) {
    validRelationshipValues.add('self');
  }
  if (requireRelationship && (!formData.relationship || !validRelationshipValues.has(formData.relationship))) {
    errors.relationship = 'Please select a family relationship.';
  } else if (
    !requireRelationship &&
    formData.relationship &&
    !validRelationshipValues.has(formData.relationship)
  ) {
    errors.relationship = 'Please select a family relationship.';
  }

  if (formData.dateOfBirth) {
    const parsedDate = new Date(formData.dateOfBirth);
    const now = new Date();
    const oldestAllowed = new Date(now);
    oldestAllowed.setFullYear(oldestAllowed.getFullYear() - 125);

    if (Number.isNaN(parsedDate.getTime()) || parsedDate > now || parsedDate < oldestAllowed) {
      errors.dateOfBirth = 'Date of birth must be a valid past date within the last 125 years.';
    }
  }

  if (formData.age !== '' && formData.age !== null && formData.age !== undefined) {
    const numAge = Number(formData.age);
    if (!Number.isInteger(numAge) || numAge < 0 || numAge > 125) {
      errors.age = 'Age must be a whole number between 0 and 125.';
    }
  }

  if (formData.gender && !ALLOWED_GENDERS.some((g) => g.value === formData.gender)) {
    errors.gender = 'Please choose a valid gender option.';
  }

  if (formData.bloodGroup && !ALLOWED_BLOOD_GROUPS.includes(formData.bloodGroup)) {
    errors.bloodGroup = 'Please choose a valid blood group.';
  }

  if (formData.contactNumber && formData.contactNumber.trim().length > 25) {
    errors.contactNumber = 'Contact number cannot exceed 25 characters.';
  }

  if (formData.address && formData.address.trim().length > 200) {
    errors.address = 'Address cannot exceed 200 characters.';
  }

  const allergiesList = parseCommaSeparatedList(formData.allergies);
  if (allergiesList.length > MAX_HEALTH_ARRAY_ITEMS) {
    errors.allergies = `Allergies list cannot exceed ${MAX_HEALTH_ARRAY_ITEMS} items.`;
  } else if (allergiesList.some((item) => item.length > MAX_HEALTH_ITEM_LENGTH)) {
    errors.allergies = `Each allergy item must be under ${MAX_HEALTH_ITEM_LENGTH} characters.`;
  }

  const conditionsList = parseCommaSeparatedList(formData.chronicConditions);
  if (conditionsList.length > MAX_HEALTH_ARRAY_ITEMS) {
    errors.chronicConditions = `Chronic conditions list cannot exceed ${MAX_HEALTH_ARRAY_ITEMS} items.`;
  } else if (conditionsList.some((item) => item.length > MAX_HEALTH_ITEM_LENGTH)) {
    errors.chronicConditions = `Each chronic condition item must be under ${MAX_HEALTH_ITEM_LENGTH} characters.`;
  }

  return errors;
};

export const validateAddFamilyMemberForm = (formData) =>
  validatePatientFormFields(formData, {
    requireRelationship: true,
    allowSelfRelationship: false
  });

export const buildCreatePatientPayload = (formData) => {
  const payload = {
    name: formData.name.trim(),
    relationship: formData.relationship
  };

  if (formData.dateOfBirth) {
    payload.dateOfBirth = formData.dateOfBirth;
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
  if (formData.contactNumber && formData.contactNumber.trim()) {
    payload.contactNumber = formData.contactNumber.trim();
  }
  if (formData.address && formData.address.trim()) {
    payload.address = formData.address.trim();
  }

  const allergiesList = parseCommaSeparatedList(formData.allergies);
  if (allergiesList.length > 0) {
    payload.allergies = allergiesList;
  }

  const conditionsList = parseCommaSeparatedList(formData.chronicConditions);
  if (conditionsList.length > 0) {
    payload.chronicConditions = conditionsList;
  }

  return payload;
};

export const getSafeCreateErrorMessage = (err) => {
  const status = err?.response?.status;
  const serverMessage = err?.response?.data?.message;

  if (status === 401) {
    return 'Your session has expired. Please sign in again.';
  }
  if (status === 409) {
    return serverMessage || 'An active self profile already exists for this account.';
  }
  if (status === 400) {
    return serverMessage || 'Please review the entered family member details and try again.';
  }
  if (status >= 500) {
    return 'A server error occurred while adding the family member. Please try again.';
  }
  if (!err?.response) {
    return 'Unable to connect to the server. Please check your connection and try again.';
  }
  return 'Unable to add family member. Please try again.';
};

const AddFamilyMemberForm = ({ onSubmitMember, onCancel }) => {
  const [formData, setFormData] = useState(INITIAL_FORM_DATA);
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitError, setSubmitError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);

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

    const validationErrors = validateAddFamilyMemberForm(formData);
    if (Object.keys(validationErrors).length > 0) {
      setFieldErrors(validationErrors);
      setSubmitError('Please fix the highlighted fields before submitting.');
      return;
    }

    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setSubmitError('');
    setFieldErrors({});

    try {
      const payload = buildCreatePatientPayload(formData);
      await onSubmitMember(payload);
    } catch (err) {
      setSubmitError(getSafeCreateErrorMessage(err));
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
      aria-labelledby="add-family-member-heading"
      className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6 md:p-8"
    >
      <div className="flex items-start justify-between gap-4 pb-4 mb-5 border-b border-ivory-dark">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-sage-light/30 border border-sage/50 flex items-center justify-center text-forest shrink-0">
            <UserPlus className="w-4 h-4" />
          </div>
          <div>
            <h2
              id="add-family-member-heading"
              className="text-base sm:text-lg font-bold text-forest-dark"
            >
              Add Family Member
            </h2>
            <p className="text-xs text-gray-500">
              Fields marked with <span className="text-red-600 font-semibold">*</span> are required.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onCancel}
          disabled={isSubmitting}
          aria-label="Close add family member form"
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
              htmlFor="family-member-name"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Full Name <span className="text-red-600">*</span>
            </label>
            <input
              id="family-member-name"
              name="name"
              type="text"
              value={formData.name}
              onChange={handleChange}
              placeholder="e.g. Priya Sharma"
              maxLength={70}
              aria-required="true"
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? 'family-member-name-error' : undefined}
              className={inputClass(Boolean(fieldErrors.name))}
            />
            {fieldErrors.name && (
              <p id="family-member-name-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.name}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="family-member-relationship"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Relationship <span className="text-red-600">*</span>
            </label>
            <select
              id="family-member-relationship"
              name="relationship"
              value={formData.relationship}
              onChange={handleChange}
              aria-required="true"
              aria-invalid={Boolean(fieldErrors.relationship)}
              aria-describedby={
                fieldErrors.relationship ? 'family-member-relationship-error' : undefined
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
            {fieldErrors.relationship && (
              <p id="family-member-relationship-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.relationship}
              </p>
            )}
          </div>

          {/* Demographics & Contact */}
          <div className="md:col-span-2 pt-2 pb-1.5 border-b border-gray-100 flex items-center gap-2">
            <HeartPulse className="w-4 h-4 text-forest" />
            <h3 className="text-sm font-semibold text-forest-dark">
              Demographics & Contact <span className="text-xs font-normal text-gray-500">(Optional)</span>
            </h3>
          </div>

          <div>
            <label
              htmlFor="family-member-dob"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Date of Birth <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="family-member-dob"
              name="dateOfBirth"
              type="date"
              value={formData.dateOfBirth}
              onChange={handleChange}
              max={todayMaxDate}
              aria-invalid={Boolean(fieldErrors.dateOfBirth)}
              aria-describedby={fieldErrors.dateOfBirth ? 'family-member-dob-error' : undefined}
              className={inputClass(Boolean(fieldErrors.dateOfBirth))}
            />
            {fieldErrors.dateOfBirth && (
              <p id="family-member-dob-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.dateOfBirth}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="family-member-age"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Age (Years) <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="family-member-age"
              name="age"
              type="number"
              min="0"
              max="125"
              step="1"
              value={formData.age}
              onChange={handleChange}
              placeholder="e.g. 34"
              aria-invalid={Boolean(fieldErrors.age)}
              aria-describedby={fieldErrors.age ? 'family-member-age-error' : undefined}
              className={inputClass(Boolean(fieldErrors.age))}
            />
            {fieldErrors.age && (
              <p id="family-member-age-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.age}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="family-member-gender"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Gender <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <select
              id="family-member-gender"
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
              htmlFor="family-member-bloodGroup"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Blood Group <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <select
              id="family-member-bloodGroup"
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
              htmlFor="family-member-contactNumber"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Contact Number <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="family-member-contactNumber"
              name="contactNumber"
              type="text"
              value={formData.contactNumber}
              onChange={handleChange}
              maxLength={25}
              placeholder="e.g. +91 98765 43210"
              aria-invalid={Boolean(fieldErrors.contactNumber)}
              aria-describedby={
                fieldErrors.contactNumber ? 'family-member-contact-error' : undefined
              }
              className={inputClass(Boolean(fieldErrors.contactNumber))}
            />
            {fieldErrors.contactNumber && (
              <p id="family-member-contact-error" className="text-xs text-red-600 mt-1">
                {fieldErrors.contactNumber}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="family-member-address"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Address <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="family-member-address"
              name="address"
              type="text"
              value={formData.address}
              onChange={handleChange}
              maxLength={200}
              placeholder="Street address, city"
              aria-invalid={Boolean(fieldErrors.address)}
              aria-describedby={fieldErrors.address ? 'family-member-address-error' : undefined}
              className={inputClass(Boolean(fieldErrors.address))}
            />
            {fieldErrors.address && (
              <p id="family-member-address-error" className="text-xs text-red-600 mt-1">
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
              htmlFor="family-member-allergies"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Allergies <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="family-member-allergies"
              name="allergies"
              type="text"
              value={formData.allergies}
              onChange={handleChange}
              placeholder="e.g. Penicillin, Peanuts (comma separated)"
              aria-invalid={Boolean(fieldErrors.allergies)}
              aria-describedby={
                fieldErrors.allergies ? 'family-member-allergies-error' : undefined
              }
              className={inputClass(Boolean(fieldErrors.allergies))}
            />
            {fieldErrors.allergies ? (
              <p id="family-member-allergies-error" className="text-xs text-red-600 mt-1">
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
              htmlFor="family-member-chronicConditions"
              className="block text-xs font-semibold text-gray-700 mb-1.5"
            >
              Chronic Conditions <span className="font-normal text-gray-400">(Optional)</span>
            </label>
            <input
              id="family-member-chronicConditions"
              name="chronicConditions"
              type="text"
              value={formData.chronicConditions}
              onChange={handleChange}
              placeholder="e.g. Asthma, Hypertension (comma separated)"
              aria-invalid={Boolean(fieldErrors.chronicConditions)}
              aria-describedby={
                fieldErrors.chronicConditions ? 'family-member-conditions-error' : undefined
              }
              className={inputClass(Boolean(fieldErrors.chronicConditions))}
            />
            {fieldErrors.chronicConditions ? (
              <p id="family-member-conditions-error" className="text-xs text-red-600 mt-1">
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
            <UserPlus className="w-4 h-4" />
            <span>{isSubmitting ? 'Adding Family Member...' : 'Save Family Member'}</span>
          </button>
        </div>
      </form>
    </section>
  );
};

export default AddFamilyMemberForm;
