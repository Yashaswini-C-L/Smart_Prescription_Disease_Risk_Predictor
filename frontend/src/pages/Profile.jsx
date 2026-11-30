import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../services/AuthContext';
import { authService } from '../services/authService';
import { User, HeartPulse, Shield, Check, AlertCircle, RefreshCw } from 'lucide-react';

const INITIAL_FORM_DATA = {
  name: '',
  email: '',
  age: '',
  gender: 'other',
  bloodGroup: 'O+',
  contactNumber: '',
  address: '',
  allergies: '',
  chronicConditions: ''
};

const mapUserToFormData = (profileUser) => ({
  name: profileUser?.name || '',
  email: profileUser?.email || '',
  age: profileUser?.age !== undefined && profileUser?.age !== null ? String(profileUser.age) : '',
  gender: profileUser?.gender || 'other',
  bloodGroup: profileUser?.bloodGroup || 'O+',
  contactNumber: profileUser?.contactNumber || '',
  address: profileUser?.address || '',
  allergies: Array.isArray(profileUser?.allergies) ? profileUser.allergies.join(', ') : '',
  chronicConditions: Array.isArray(profileUser?.chronicConditions)
    ? profileUser.chronicConditions.join(', ')
    : ''
});

const Profile = () => {
  const { updateProfile } = useAuth();

  const [formData, setFormData] = useState(INITIAL_FORM_DATA);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });
  const [isSaving, setIsSaving] = useState(false);

  const loadProfile = useCallback(async (isMountedRef = { current: true }) => {
    setIsLoading(true);
    setLoadError('');

    try {
      const response = await authService.getProfile();
      if (!isMountedRef.current) return;

      if (response?.success && response?.data?.user) {
        setFormData(mapUserToFormData(response.data.user));
      } else {
        setLoadError('Unable to load your profile data. Please try again.');
      }
    } catch (err) {
      if (!isMountedRef.current) return;
      setLoadError(
        err.response?.data?.message || 'Unable to load your profile. Please try again.'
      );
    } finally {
      if (isMountedRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const isMountedRef = { current: true };
    loadProfile(isMountedRef);
    return () => {
      isMountedRef.current = false;
    };
  }, [loadProfile]);

  const handleChange = (e) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    setStatusMessage({ type: '', text: '' });

    try {
      const payload = {
        name: formData.name,
        age: formData.age !== '' ? Number(formData.age) : undefined,
        gender: formData.gender,
        bloodGroup: formData.bloodGroup,
        contactNumber: formData.contactNumber,
        address: formData.address,
        allergies: formData.allergies
          ? formData.allergies.split(',').map((s) => s.trim()).filter(Boolean)
          : [],
        chronicConditions: formData.chronicConditions
          ? formData.chronicConditions.split(',').map((s) => s.trim()).filter(Boolean)
          : []
      };

      const updatedRes = await updateProfile(payload);
      if (updatedRes?.data?.user) {
        setFormData(mapUserToFormData(updatedRes.data.user));
      }
      setStatusMessage({ type: 'success', text: 'Profile updated successfully' });
    } catch (err) {
      setStatusMessage({
        type: 'error',
        text: err.response?.data?.message || 'Failed to update profile'
      });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6 max-w-5xl mx-auto">
      {/* Header */}
      <div>
        <h1 className="text-lg sm:text-xl font-bold text-forest-dark">Patient Profile</h1>
        <p className="text-xs text-gray-500 mt-0.5">
          Manage your personal medical parameters and contact information
        </p>
      </div>

      {isLoading ? (
        <div
          className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center"
          role="status"
          aria-live="polite"
        >
          <p className="text-sm font-medium text-forest-dark">Loading patient profile...</p>
          <p className="text-xs text-gray-500 mt-1">
            Retrieving your latest personal and clinical parameters.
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
                <h2 className="text-sm font-semibold text-red-800">Failed to Load Profile</h2>
                <p className="text-xs text-red-700 mt-1">{loadError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => loadProfile()}
              className="w-full sm:w-auto bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[44px] shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          {statusMessage.text && (
            <div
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

          {/* Main Profile Form */}
          <form onSubmit={handleSubmit} className="bg-white rounded-xl shadow-card border border-ivory-dark p-4 sm:p-6 md:p-8">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
              {/* Section: Basic Info */}
              <div className="md:col-span-2 pb-2.5 border-b border-gray-100 flex items-center gap-2">
                <User className="w-4 h-4 text-forest" />
                <h2 className="text-sm font-semibold text-forest-dark">Basic Identification</h2>
              </div>

              <div>
                <label htmlFor="profile-name" className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Full Name
                </label>
                <input
                  id="profile-name"
                  type="text"
                  name="name"
                  value={formData.name}
                  onChange={handleChange}
                  required
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest bg-white transition"
                />
              </div>

              <div>
                <label htmlFor="profile-email" className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Email Address
                </label>
                <input
                  id="profile-email"
                  type="email"
                  value={formData.email}
                  disabled
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 bg-gray-50 text-gray-500 cursor-not-allowed"
                />
                <p className="text-[11px] text-gray-400 mt-1">Email address cannot be changed.</p>
              </div>

              {/* Section: Medical Info */}
              <div className="md:col-span-2 pt-3 sm:pt-4 pb-2 border-b border-gray-100 flex items-center gap-2">
                <HeartPulse className="w-4 h-4 text-forest" />
                <h2 className="text-sm font-semibold text-forest-dark">Clinical & Physical Demographics</h2>
              </div>

              <div>
                <label htmlFor="profile-age" className="block text-xs font-semibold text-gray-700 mb-1.5">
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
                  placeholder="e.g. 45"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest bg-white transition"
                />
              </div>

              <div>
                <label htmlFor="profile-gender" className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Biological Gender
                </label>
                <select
                  id="profile-gender"
                  name="gender"
                  value={formData.gender}
                  onChange={handleChange}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest bg-white transition"
                >
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other / Prefer not to say</option>
                </select>
              </div>

              <div>
                <label htmlFor="profile-bloodGroup" className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Blood Group
                </label>
                <select
                  id="profile-bloodGroup"
                  name="bloodGroup"
                  value={formData.bloodGroup}
                  onChange={handleChange}
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest bg-white transition"
                >
                  {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
                    <option key={bg} value={bg}>{bg}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="profile-contactNumber" className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Contact Phone
                </label>
                <input
                  id="profile-contactNumber"
                  type="text"
                  name="contactNumber"
                  value={formData.contactNumber}
                  onChange={handleChange}
                  placeholder="+91 98765 43210"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest bg-white transition"
                />
              </div>

              <div className="md:col-span-2">
                <label htmlFor="profile-address" className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Address / Location
                </label>
                <input
                  id="profile-address"
                  type="text"
                  name="address"
                  value={formData.address}
                  onChange={handleChange}
                  placeholder="Street address, city"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest bg-white transition"
                />
              </div>

              {/* Clinical Alerts */}
              <div className="md:col-span-2 pt-3 sm:pt-4 pb-2 border-b border-gray-100 flex items-center gap-2">
                <Shield className="w-4 h-4 text-forest" />
                <h2 className="text-sm font-semibold text-forest-dark">Health Background & Sensitivities</h2>
              </div>

              <div>
                <label htmlFor="profile-allergies" className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Known Drug / Food Allergies
                </label>
                <input
                  id="profile-allergies"
                  type="text"
                  name="allergies"
                  value={formData.allergies}
                  onChange={handleChange}
                  placeholder="e.g. Penicillin, Sulfa drugs (comma separated)"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest bg-white transition"
                />
                <p className="text-[11px] text-gray-400 mt-1">Separate multiple items with commas</p>
              </div>

              <div>
                <label htmlFor="profile-chronicConditions" className="block text-xs font-semibold text-gray-700 mb-1.5">
                  Existing Chronic Conditions
                </label>
                <input
                  id="profile-chronicConditions"
                  type="text"
                  name="chronicConditions"
                  value={formData.chronicConditions}
                  onChange={handleChange}
                  placeholder="e.g. Hypertension, Type 2 Diabetes (comma separated)"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-gray-200 focus:outline-none focus:ring-2 focus:ring-forest bg-white transition"
                />
                <p className="text-[11px] text-gray-400 mt-1">Separate multiple items with commas</p>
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
      )}
    </div>
  );
};

export default Profile;
