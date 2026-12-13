import React, { useState, useEffect } from 'react';
import {
  Users,
  UserCheck,
  UserPlus,
  Check,
  AlertCircle,
  RefreshCw,
  Droplets,
  Calendar,
  Pencil,
  Archive,
  RotateCcw
} from 'lucide-react';
import { usePatient } from '../services/PatientContext';
import AddFamilyMemberForm from '../components/AddFamilyMemberForm';
import EditFamilyMemberForm from '../components/EditFamilyMemberForm';
import ArchivePatientDialog from '../components/ArchivePatientDialog';
import RestorePatientDialog from '../components/RestorePatientDialog';

const formatRelationship = (relationship) => {
  if (!relationship || typeof relationship !== 'string') return 'Other';
  return relationship.charAt(0).toUpperCase() + relationship.slice(1).toLowerCase();
};

const formatGender = (gender) => {
  if (!gender || typeof gender !== 'string') return null;
  return gender.charAt(0).toUpperCase() + gender.slice(1).toLowerCase();
};

const formatDateOfBirth = (dateOfBirth) => {
  if (!dateOfBirth) return null;
  const parsed = new Date(dateOfBirth);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString();
};

const renderDemographicsBlock = (profile) => {
  const genderLabel = formatGender(profile.gender);
  const formattedDob = formatDateOfBirth(profile.dateOfBirth);
  const hasAge = profile.age !== undefined && profile.age !== null;
  const hasDemographics =
    hasAge || Boolean(formattedDob) || Boolean(genderLabel) || Boolean(profile.bloodGroup);

  if (!hasDemographics) {
    return (
      <div className="bg-ivory-light rounded-lg border border-ivory-dark/70 p-3 text-xs text-gray-500 mb-4">
        No age, gender, or blood group recorded yet.
      </div>
    );
  }

  return (
    <dl className="grid grid-cols-2 gap-2.5 bg-ivory-light rounded-lg border border-ivory-dark/70 p-3 text-xs mb-4">
      {(hasAge || formattedDob) && (
        <div>
          <dt className="text-[11px] text-gray-500 flex items-center gap-1">
            <Calendar className="w-3 h-3 text-forest/70" />
            <span>{hasAge ? 'Age' : 'Date of Birth'}</span>
          </dt>
          <dd className="font-semibold text-forest-dark mt-0.5">
            {hasAge ? `${profile.age} yrs` : formattedDob}
          </dd>
        </div>
      )}

      {genderLabel && (
        <div>
          <dt className="text-[11px] text-gray-500">Gender</dt>
          <dd className="font-semibold text-forest-dark mt-0.5">{genderLabel}</dd>
        </div>
      )}

      {profile.bloodGroup && (
        <div>
          <dt className="text-[11px] text-gray-500 flex items-center gap-1">
            <Droplets className="w-3 h-3 text-forest/70" />
            <span>Blood Group</span>
          </dt>
          <dd className="font-semibold text-forest-dark mt-0.5">{profile.bloodGroup}</dd>
        </div>
      )}
    </dl>
  );
};

const FamilyManagement = () => {
  const {
    patients,
    archivedPatients,
    selectedPatientId,
    selectedPatient,
    loading,
    archivedLoading,
    error,
    archivedError,
    selectPatient,
    refreshPatients,
    refreshArchivedPatients,
    createPatient,
    updatePatient,
    archivePatient,
    restorePatient
  } = usePatient();

  const [showAddForm, setShowAddForm] = useState(false);
  const [editingPatient, setEditingPatient] = useState(null);
  const [archivingPatient, setArchivingPatient] = useState(null);
  const [restoringPatient, setRestoringPatient] = useState(null);
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    const isMountedRef = { current: true };
    refreshArchivedPatients(isMountedRef);
    return () => {
      isMountedRef.current = false;
    };
  }, [refreshArchivedPatients]);

  const handleOpenAddForm = () => {
    setSuccessMessage('');
    setEditingPatient(null);
    setShowAddForm(true);
  };

  const handleOpenEditForm = (profile) => {
    setSuccessMessage('');
    setShowAddForm(false);
    setEditingPatient(profile);
  };

  const handleOpenArchiveDialog = (profile) => {
    if (!profile || profile.relationship === 'self') {
      return;
    }
    setSuccessMessage('');
    setArchivingPatient(profile);
  };

  const handleAddFamilyMember = async (payload) => {
    const response = await createPatient(payload);
    if (!response?.success || !response?.data?.patient) {
      throw new Error('Unexpected response while adding family member');
    }

    const created = response.data.patient;
    setShowAddForm(false);
    setSuccessMessage(
      `Added ${created.name} (${formatRelationship(created.relationship)}) to your family profiles.`
    );
  };

  const handleUpdateFamilyMember = async (patientId, payload) => {
    const response = await updatePatient(patientId, payload);
    if (!response?.success || !response?.data?.patient) {
      throw new Error('Unexpected response while updating family member');
    }

    const updated = response.data.patient;
    setEditingPatient(null);
    setSuccessMessage(
      `Updated ${updated.name} (${formatRelationship(updated.relationship)}) profile details.`
    );
  };

  const handleConfirmArchivePatient = async (targetProfile) => {
    if (!targetProfile || targetProfile.relationship === 'self') {
      return;
    }
    const response = await archivePatient(targetProfile._id);
    if (!response?.success) {
      throw new Error('Unexpected response while archiving family member');
    }

    setArchivingPatient(null);
    if (editingPatient?._id === targetProfile._id) {
      setEditingPatient(null);
    }
    setSuccessMessage(
      `Archived ${targetProfile.name} (${formatRelationship(targetProfile.relationship)}). Their health records remain preserved.`
    );
  };

  const handleOpenRestoreDialog = (profile) => {
    if (!profile || profile.relationship === 'self') {
      return;
    }
    setSuccessMessage('');
    setRestoringPatient(profile);
  };

  const handleConfirmRestorePatient = async (targetProfile) => {
    if (!targetProfile || targetProfile.relationship === 'self') {
      return;
    }
    const response = await restorePatient(targetProfile._id);
    if (!response?.success || !response?.data?.patient) {
      throw new Error('Unexpected response while restoring family member');
    }

    const restored = response.data.patient;
    setRestoringPatient(null);
    setSuccessMessage(
      `Restored ${restored.name} (${formatRelationship(restored.relationship)}) to your active family profiles.`
    );
  };

  if (loading) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center max-w-5xl mx-auto"
        role="status"
        aria-live="polite"
      >
        <p className="text-sm font-medium text-forest-dark">Loading family profiles...</p>
        <p className="text-xs text-gray-500 mt-1">
          Retrieving active patient profiles associated with your account.
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div
        className="bg-white rounded-xl shadow-card border border-red-200 p-6 sm:p-8 max-w-5xl mx-auto"
        role="alert"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
            <div>
              <h2 className="text-sm font-semibold text-red-800">
                Failed to Load Family Profiles
              </h2>
              <p className="text-xs text-red-700 mt-1">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => refreshPatients()}
            className="w-full sm:w-auto bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2.5 px-5 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[44px] shrink-0"
          >
            <RefreshCw className="w-4 h-4" />
            <span>Retry</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 sm:space-y-6 max-w-6xl mx-auto">
      {/* Header & Active Profile Selection Summary */}
      <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-lg sm:text-xl font-bold text-forest-dark">
              Family Health Profiles
            </h1>
            <p className="text-xs text-gray-500 mt-0.5">
              Select an active patient profile to set your current health management context.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-ivory border border-ivory-dark text-xs font-medium text-forest-dark">
              <Users className="w-3.5 h-3.5 text-forest" />
              <span>
                {patients.length} Active {patients.length === 1 ? 'Profile' : 'Profiles'}
              </span>
            </span>

            {selectedPatient && (
              <div
                className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-sage-light/30 border border-sage text-xs font-medium text-forest-dark"
                data-testid="active-selection-summary"
              >
                <UserCheck className="w-3.5 h-3.5 text-forest shrink-0" />
                <span>
                  Active Context: <strong>{selectedPatient.name}</strong> (
                  {formatRelationship(selectedPatient.relationship)})
                </span>
              </div>
            )}

            {!showAddForm && (
              <button
                type="button"
                onClick={handleOpenAddForm}
                className="bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm py-2 px-4 rounded-lg transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[40px]"
              >
                <UserPlus className="w-4 h-4" />
                <span>Add Family Member</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Creation Success Message */}
      {successMessage && (
        <div
          role="status"
          className="p-3.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm flex items-center gap-2.5"
        >
          <Check className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{successMessage}</span>
        </div>
      )}

      {/* Add Family Member Form */}
      {showAddForm && (
        <AddFamilyMemberForm
          onSubmitMember={handleAddFamilyMember}
          onCancel={() => setShowAddForm(false)}
        />
      )}

      {/* Edit Family Member Form */}
      {editingPatient && (
        <EditFamilyMemberForm
          patient={editingPatient}
          onSubmitMember={handleUpdateFamilyMember}
          onCancel={() => setEditingPatient(null)}
        />
      )}

      <ArchivePatientDialog
        isOpen={Boolean(archivingPatient)}
        patient={archivingPatient}
        onClose={() => setArchivingPatient(null)}
        onConfirmArchive={handleConfirmArchivePatient}
      />

      <RestorePatientDialog
        isOpen={Boolean(restoringPatient)}
        patient={restoringPatient}
        onClose={() => setRestoringPatient(null)}
        onConfirmRestore={handleConfirmRestorePatient}
      />

      {/* Empty State or Patient Profiles Grid */}
      {!Array.isArray(patients) || patients.length === 0 ? (
        <div className="bg-white rounded-xl shadow-card border border-ivory-dark p-6 sm:p-8 text-center">
          <div className="w-12 h-12 rounded-full bg-ivory border border-ivory-dark flex items-center justify-center mx-auto mb-3 text-forest">
            <Users className="w-5 h-5" />
          </div>
          <h2 className="text-base sm:text-lg font-semibold text-forest-dark">
            No Active Family Profiles Found
          </h2>
          <p className="text-xs text-gray-500 mt-1 max-w-md mx-auto">
            There are currently no active patient profiles associated with this account.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
          {patients.map((profile) => {
            const isSelf = profile.relationship === 'self';
            const isSelected = profile._id === selectedPatientId;
            const relationshipLabel = formatRelationship(profile.relationship);

            return (
              <article
                key={profile._id}
                data-testid={`patient-card-${profile._id}`}
                className={`bg-white rounded-xl shadow-card p-5 flex flex-col justify-between transition-colors ${
                  isSelected
                    ? 'border-2 border-forest bg-ivory-light/40'
                    : 'border border-ivory-dark hover:border-sage-dark'
                }`}
              >
                <div>
                  {/* Card Top Badges */}
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <span
                      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${
                        isSelf
                          ? 'bg-forest text-ivory'
                          : 'bg-sage-light/40 text-forest-dark border border-sage/60'
                      }`}
                    >
                      {isSelf ? 'Self · Account Owner' : relationshipLabel}
                    </span>

                    {isSelected && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-sage-light/40 border border-sage text-forest text-[11px] font-semibold">
                        <Check className="w-3 h-3" />
                        <span>Selected</span>
                      </span>
                    )}
                  </div>

                  {/* Patient Name */}
                  <div className="flex items-center gap-3 mb-4">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center font-semibold text-sm shrink-0 ${
                        isSelf
                          ? 'bg-forest text-ivory'
                          : 'bg-ivory border border-ivory-dark text-forest-dark'
                      }`}
                      aria-hidden="true"
                    >
                      {profile.name ? profile.name.charAt(0).toUpperCase() : 'P'}
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-sm sm:text-base font-bold text-forest-dark truncate">
                        {profile.name}
                      </h2>
                      <p className="text-xs text-gray-500">
                        Relationship: {relationshipLabel}
                      </p>
                    </div>
                  </div>

                  {/* Available Demographics */}
                  {renderDemographicsBlock(profile)}
                </div>

                {/* Card Actions */}
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => selectPatient(profile._id)}
                    disabled={isSelected}
                    aria-pressed={isSelected}
                    className={`w-full py-2.5 px-4 rounded-lg text-xs sm:text-sm font-medium transition-colors flex items-center justify-center gap-2 min-h-[44px] ${
                      isSelected
                        ? 'bg-sage-light/40 text-forest-dark border border-sage cursor-default'
                        : 'bg-forest hover:bg-forest-dark text-white shadow-sm'
                    }`}
                  >
                    {isSelected ? (
                      <>
                        <Check className="w-4 h-4" />
                        <span>Selected Profile</span>
                      </>
                    ) : (
                      <span>Select Profile</span>
                    )}
                  </button>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleOpenEditForm(profile)}
                      aria-label={`Edit ${profile.name}`}
                      className="flex-1 py-2 px-3 rounded-lg border border-ivory-dark bg-ivory-light hover:bg-ivory text-forest-dark font-medium text-xs transition-colors flex items-center justify-center gap-1.5 min-h-[38px]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>

                    {!isSelf && (
                      <button
                        type="button"
                        onClick={() => handleOpenArchiveDialog(profile)}
                        aria-label={`Archive ${profile.name}`}
                        className="flex-1 py-2 px-3 rounded-lg border border-amber-200 bg-amber-50/70 hover:bg-amber-100 text-amber-900 font-medium text-xs transition-colors flex items-center justify-center gap-1.5 min-h-[38px]"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span>Archive</span>
                      </button>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Archived Family Members Section */}
      <section
        aria-labelledby="archived-members-heading"
        className="bg-white rounded-xl shadow-card border border-ivory-dark p-5 sm:p-6 space-y-4"
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-ivory-dark">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700 shrink-0">
              <Archive className="w-4 h-4" />
            </div>
            <div>
              <h2
                id="archived-members-heading"
                className="text-base sm:text-lg font-bold text-forest-dark"
              >
                Archived Members
              </h2>
              <p className="text-xs text-gray-500">
                Hidden from active selection while their health records remain safely preserved.
              </p>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-ivory-light border border-ivory-dark text-xs font-medium text-gray-700 self-start sm:self-auto">
            <span>
              {archivedPatients.length} Archived{' '}
              {archivedPatients.length === 1 ? 'Profile' : 'Profiles'}
            </span>
          </span>
        </div>

        {archivedLoading ? (
          <div
            className="p-5 rounded-lg bg-ivory-light border border-ivory-dark text-center"
            role="status"
            aria-live="polite"
          >
            <p className="text-xs sm:text-sm font-medium text-forest-dark">
              Loading archived family profiles...
            </p>
          </div>
        ) : archivedError ? (
          <div
            className="p-4 rounded-lg bg-red-50 border border-red-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            role="alert"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-xs sm:text-sm font-semibold text-red-800">
                  Failed to Load Archived Profiles
                </h3>
                <p className="text-xs text-red-700 mt-0.5">{archivedError}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => refreshArchivedPatients()}
              className="w-full sm:w-auto bg-forest hover:bg-forest-dark text-white font-medium text-xs py-2 px-4 rounded-lg transition-colors flex items-center justify-center gap-1.5 min-h-[38px] shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        ) : !Array.isArray(archivedPatients) || archivedPatients.length === 0 ? (
          <div className="p-5 rounded-lg bg-ivory-light border border-ivory-dark text-center">
            <p className="text-xs sm:text-sm font-medium text-forest-dark">
              No Archived Family Members
            </p>
            <p className="text-xs text-gray-500 mt-1">
              Archived profiles will appear here so you can restore them anytime.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {archivedPatients.map((profile) => {
              const relationshipLabel = formatRelationship(profile.relationship);

              return (
                <article
                  key={profile._id}
                  data-testid={`archived-patient-card-${profile._id}`}
                  className="bg-ivory-light/60 rounded-xl border border-ivory-dark p-5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-3">
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-white text-forest-dark border border-ivory-dark">
                        {relationshipLabel}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
                        <Archive className="w-3 h-3" />
                        <span>Archived</span>
                      </span>
                    </div>

                    <div className="flex items-center gap-3 mb-4">
                      <div
                        className="w-10 h-10 rounded-full bg-white border border-ivory-dark text-gray-600 flex items-center justify-center font-semibold text-sm shrink-0"
                        aria-hidden="true"
                      >
                        {profile.name ? profile.name.charAt(0).toUpperCase() : 'P'}
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm sm:text-base font-bold text-forest-dark truncate">
                          {profile.name}
                        </h3>
                        <p className="text-xs text-gray-500">
                          Relationship: {relationshipLabel}
                        </p>
                      </div>
                    </div>

                    {renderDemographicsBlock(profile)}
                  </div>

                  <button
                    type="button"
                    onClick={() => handleOpenRestoreDialog(profile)}
                    aria-label={`Restore ${profile.name}`}
                    className="w-full py-2.5 px-4 rounded-lg bg-forest hover:bg-forest-dark text-white font-medium text-xs sm:text-sm transition-colors shadow-sm flex items-center justify-center gap-2 min-h-[42px]"
                  >
                    <RotateCcw className="w-4 h-4" />
                    <span>Restore</span>
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};

export default FamilyManagement;
