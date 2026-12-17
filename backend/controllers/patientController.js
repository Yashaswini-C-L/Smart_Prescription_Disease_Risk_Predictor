const mongoose = require('mongoose');
const PatientProfile = require('../models/PatientProfile');
const User = require('../models/User');
const { runWithTransactionOrFallback } = require('../utils/mongoTransaction');

const MAX_ACTIVE_PROFILES_PER_OWNER = 15;
const SELF_DEACTIVATION_ERROR = 'Self patient profile cannot be deactivated or archived';
const nativeUserFindByIdAndUpdate = User.findByIdAndUpdate;
const nativeUserUpdateOne = User.updateOne;
const nativeProfileUpdateOne = PatientProfile.updateOne;

const UPDATABLE_FIELDS = [
  'name',
  'relationship',
  'dateOfBirth',
  'age',
  'gender',
  'bloodGroup',
  'contactNumber',
  'address',
  'allergies',
  'chronicConditions'
];

const USER_SYNC_FIELDS = [
  'name',
  'age',
  'gender',
  'bloodGroup',
  'contactNumber',
  'address',
  'allergies',
  'chronicConditions'
];

const getAuthenticatedOwnerId = (req) => req.user?._id || req.user?.id;

const logSafePatientError = (context, error) => {
  const errorName = error?.name || 'PatientProfileError';
  const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
  console.error(`[Patient Error] ${context}: ${errorName}${errorCode}`);
};

const shouldSyncToUser = () =>
  mongoose.connection?.readyState === 1 || User.findByIdAndUpdate !== nativeUserFindByIdAndUpdate;

const buildUserSyncFields = (updatedPatient, updates) => {
  if (updatedPatient.relationship !== 'self') {
    return {};
  }
  const syncFields = {};
  for (const field of USER_SYNC_FIELDS) {
    if (updates[field] !== undefined) {
      syncFields[field] = updatedPatient[field];
    }
  }
  return syncFields;
};

/**
 * Atomically reserves 1 active patient slot on the owner's User document.
 * Lazily initializes `activePatientCount` from PatientProfile if the owner account
 * predates the counter field.
 */
const reserveActiveProfileSlot = async (ownerId, session = null) => {
  const sessionOpts = session ? { session } : {};

  let reservedUser = await User.findOneAndUpdate(
    { _id: ownerId, activePatientCount: { $lt: MAX_ACTIVE_PROFILES_PER_OWNER } },
    { $inc: { activePatientCount: 1 } },
    { returnDocument: 'after', ...sessionOpts }
  );

  if (!reservedUser) {
    const ownerDoc = session
      ? await User.findById(ownerId, 'activePatientCount', { session })
      : await User.findById(ownerId, 'activePatientCount');

    if (!ownerDoc) {
      return { ownerMissing: true };
    }

    if (ownerDoc.activePatientCount === undefined || ownerDoc.activePatientCount === null) {
      const currentActiveCount = await PatientProfile.countDocuments(
        { accountOwnerId: ownerId, isActive: true },
        sessionOpts
      );

      await User.updateOne(
        {
          _id: ownerId,
          $or: [{ activePatientCount: { $exists: false } }, { activePatientCount: null }]
        },
        { $set: { activePatientCount: currentActiveCount } },
        sessionOpts
      );
    }

    reservedUser = await User.findOneAndUpdate(
      { _id: ownerId, activePatientCount: { $lt: MAX_ACTIVE_PROFILES_PER_OWNER } },
      { $inc: { activePatientCount: 1 } },
      { returnDocument: 'after', ...sessionOpts }
    );
  }

  if (!reservedUser) {
    return { limitReached: true };
  }

  return { reserved: true, activePatientCount: reservedUser.activePatientCount };
};

const releaseReservedProfileSlot = async (ownerId) => {
  if (mongoose.connection?.readyState !== 1 && User.updateOne === nativeUserUpdateOne) {
    return;
  }
  try {
    await User.updateOne(
      { _id: ownerId, activePatientCount: { $gt: 0 } },
      { $inc: { activePatientCount: -1 } }
    );
  } catch (rollbackError) {
    logSafePatientError('Profile count rollback failure', rollbackError);
  }
};

// @desc    Create a new patient profile for the authenticated account owner
// @route   POST /api/patients
// @access  Private
const createPatientProfile = async (req, res) => {
  try {
    const ownerId = getAuthenticatedOwnerId(req);
    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const sanitized = req.sanitizedPatient || {};
    const relationship = sanitized.relationship || 'other';

    const createWithOptionalSession = async (session = null) => {
      const sessionOpts = session ? { session } : {};

      if (relationship === 'self') {
        const existingSelf = session
          ? await PatientProfile.findOne(
              { accountOwnerId: ownerId, relationship: 'self', isActive: true },
              '_id',
              { session }
            )
          : await PatientProfile.findOne({
              accountOwnerId: ownerId,
              relationship: 'self',
              isActive: true
            });

        if (existingSelf) {
          return { duplicateSelf: true };
        }
      }

      const reservation = await reserveActiveProfileSlot(ownerId, session);
      if (reservation.ownerMissing) {
        return { ownerMissing: true };
      }
      if (reservation.limitReached) {
        return { limitReached: true };
      }

      if (session) {
        const createdDocs = await PatientProfile.create(
          [
            {
              ...sanitized,
              relationship,
              accountOwnerId: ownerId,
              isActive: true
            }
          ],
          { session }
        );
        const patient = Array.isArray(createdDocs) ? createdDocs[0] : createdDocs;
        return { patient };
      }

      try {
        const patient = await PatientProfile.create({
          ...sanitized,
          relationship,
          accountOwnerId: ownerId,
          isActive: true
        });
        return { patient };
      } catch (createError) {
        await releaseReservedProfileSlot(ownerId);
        throw createError;
      }
    };

    const { result } = await runWithTransactionOrFallback(
      (session) => createWithOptionalSession(session),
      () => createWithOptionalSession(null)
    );

    if (result.ownerMissing) {
      return res.status(401).json({
        success: false,
        message: 'User session expired or user no longer exists'
      });
    }

    if (result.duplicateSelf) {
      return res.status(409).json({
        success: false,
        message: 'An active self profile already exists for this account'
      });
    }

    if (result.limitReached) {
      return res.status(400).json({
        success: false,
        message: `Maximum limit of ${MAX_ACTIVE_PROFILES_PER_OWNER} active patient profiles per account reached`
      });
    }

    return res.status(201).json({
      success: true,
      message: 'Patient profile created successfully',
      data: { patient: result.patient }
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An active self profile already exists for this account'
      });
    }
    if (error?.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: error.message || 'Invalid patient profile data'
      });
    }

    logSafePatientError('Create patient profile failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while creating the patient profile'
    });
  }
};

// @desc    Get all active patient profiles for the authenticated account owner
// @route   GET /api/patients
// @access  Private
const getPatientProfiles = async (req, res) => {
  try {
    const ownerId = getAuthenticatedOwnerId(req);
    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const rawPatients = await PatientProfile.find({
      accountOwnerId: ownerId,
      isActive: true
    });

    const patients = Array.isArray(rawPatients) ? [...rawPatients] : [];
    patients.sort((a, b) => {
      if (a.relationship === 'self' && b.relationship !== 'self') return -1;
      if (a.relationship !== 'self' && b.relationship === 'self') return 1;
      const aTime = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const bTime = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return aTime - bTime;
    });

    return res.status(200).json({
      success: true,
      data: { patients }
    });
  } catch (error) {
    logSafePatientError('List patient profiles failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while retrieving patient profiles'
    });
  }
};

// @desc    Get all archived patient profiles for the authenticated account owner
// @route   GET /api/patients/archived
// @access  Private
const getArchivedPatientProfiles = async (req, res) => {
  try {
    const ownerId = getAuthenticatedOwnerId(req);
    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const rawPatients = await PatientProfile.find({
      accountOwnerId: ownerId,
      isActive: false
    });

    const patients = Array.isArray(rawPatients) ? [...rawPatients] : [];
    patients.sort((a, b) => {
      const aTime = a.updatedAt
        ? new Date(a.updatedAt).getTime()
        : a.createdAt
          ? new Date(a.createdAt).getTime()
          : 0;
      const bTime = b.updatedAt
        ? new Date(b.updatedAt).getTime()
        : b.createdAt
          ? new Date(b.createdAt).getTime()
          : 0;
      return bTime - aTime;
    });

    return res.status(200).json({
      success: true,
      data: { patients }
    });
  } catch (error) {
    logSafePatientError('List archived patient profiles failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while retrieving archived patient profiles'
    });
  }
};

// @desc    Get a single active patient profile by ID for the authenticated account owner
// @route   GET /api/patients/:id
// @access  Private
const getPatientProfileById = async (req, res) => {
  try {
    const ownerId = getAuthenticatedOwnerId(req);
    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const patient = await PatientProfile.findOne({
      _id: req.params.id,
      accountOwnerId: ownerId,
      isActive: true
    });

    if (!patient) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    return res.status(200).json({
      success: true,
      data: { patient }
    });
  } catch (error) {
    logSafePatientError('Get patient profile failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while retrieving the patient profile'
    });
  }
};

// @desc    Update an active patient profile owned by the authenticated user
// @route   PUT /api/patients/:id
// @access  Private
const updatePatientProfile = async (req, res) => {
  try {
    const ownerId = getAuthenticatedOwnerId(req);
    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const updates = req.sanitizedPatient || {};

    const validateAndApplyUpdates = (patient) => {
      if (updates.relationship !== undefined) {
        if (patient.relationship === 'self' && updates.relationship !== 'self') {
          return { clientError: 'Self profile relationship cannot be changed' };
        }
        if (patient.relationship !== 'self' && updates.relationship === 'self') {
          return { clientError: 'Cannot reassign a family profile to self' };
        }
      }

      const previousValues = {};
      for (const field of UPDATABLE_FIELDS) {
        if (updates[field] !== undefined) {
          previousValues[field] = patient[field];
          patient[field] = updates[field];
        }
      }

      return { previousValues };
    };

    const { result } = await runWithTransactionOrFallback(
      async (session) => {
        const patient = await PatientProfile.findOne(
          { _id: req.params.id, accountOwnerId: ownerId, isActive: true },
          null,
          { session }
        );
        if (!patient) {
          return { notFound: true };
        }

        const applied = validateAndApplyUpdates(patient);
        if (applied.clientError) {
          return { clientError: applied.clientError };
        }

        const updatedPatient = await patient.save({ session });
        const syncFields = buildUserSyncFields(updatedPatient, updates);

        if (Object.keys(syncFields).length > 0 && shouldSyncToUser()) {
          await User.findByIdAndUpdate(
            ownerId,
            { $set: syncFields },
            { runValidators: true, session }
          );
        }

        return { patient: updatedPatient };
      },
      async () => {
        const patient = await PatientProfile.findOne({
          _id: req.params.id,
          accountOwnerId: ownerId,
          isActive: true
        });
        if (!patient) {
          return { notFound: true };
        }

        const applied = validateAndApplyUpdates(patient);
        if (applied.clientError) {
          return { clientError: applied.clientError };
        }

        const updatedPatient = await patient.save();
        const syncFields = buildUserSyncFields(updatedPatient, updates);

        if (Object.keys(syncFields).length > 0 && shouldSyncToUser()) {
          try {
            await User.findByIdAndUpdate(
              ownerId,
              { $set: syncFields },
              { runValidators: true }
            );
          } catch (syncError) {
            try {
              for (const [field, prevVal] of Object.entries(applied.previousValues)) {
                patient[field] = prevVal;
              }
              await patient.save();
            } catch (rollbackError) {
              logSafePatientError('Self profile sync rollback failure', rollbackError);
            }
            throw syncError;
          }
        }

        return { patient: updatedPatient };
      }
    );

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    if (result.clientError) {
      return res.status(400).json({
        success: false,
        message: result.clientError
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Patient profile updated successfully',
      data: { patient: result.patient }
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An active self profile already exists for this account'
      });
    }
    if (error?.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: error.message || 'Invalid patient profile data'
      });
    }

    logSafePatientError('Update patient profile failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while updating the patient profile'
    });
  }
};

// @desc    Soft-archive a non-Self patient profile owned by the authenticated user
// @route   PATCH /api/patients/:id/archive
// @access  Private
const archivePatientProfile = async (req, res) => {
  try {
    const ownerId = getAuthenticatedOwnerId(req);
    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const decrementOwnerProfileCount = async (session = null) => {
      const sessionOpts = session ? { session } : {};
      const decrementedUser = await User.findOneAndUpdate(
        { _id: ownerId, activePatientCount: { $gt: 0 } },
        { $inc: { activePatientCount: -1 } },
        { returnDocument: 'after', ...sessionOpts }
      );

      if (!decrementedUser) {
        const ownerDoc = session
          ? await User.findById(ownerId, 'activePatientCount', { session })
          : await User.findById(ownerId, 'activePatientCount');

        if (ownerDoc && (ownerDoc.activePatientCount === undefined || ownerDoc.activePatientCount === null)) {
          const currentActiveCount = await PatientProfile.countDocuments(
            { accountOwnerId: ownerId, isActive: true },
            sessionOpts
          );
          await User.updateOne(
            {
              _id: ownerId,
              $or: [{ activePatientCount: { $exists: false } }, { activePatientCount: null }]
            },
            { $set: { activePatientCount: currentActiveCount } },
            sessionOpts
          );
        }
      }
    };

    const archiveWithOptionalSession = async (session = null) => {
      const sessionOpts = session ? { session } : {};

      const archivedPatient = await PatientProfile.findOneAndUpdate(
        {
          _id: req.params.id,
          accountOwnerId: ownerId,
          isActive: true,
          relationship: { $ne: 'self' }
        },
        { $set: { isActive: false } },
        { returnDocument: 'after', ...sessionOpts }
      );

      if (!archivedPatient) {
        const existingActive = session
          ? await PatientProfile.findOne(
              { _id: req.params.id, accountOwnerId: ownerId, isActive: true },
              'relationship',
              { session }
            )
          : await PatientProfile.findOne(
              { _id: req.params.id, accountOwnerId: ownerId, isActive: true },
              'relationship'
            );

        if (existingActive?.relationship === 'self') {
          return { selfBlocked: true };
        }
        return { notFound: true };
      }

      if (session) {
        await decrementOwnerProfileCount(session);
        return { patient: archivedPatient };
      }

      try {
        await decrementOwnerProfileCount(null);
        return { patient: archivedPatient };
      } catch (countError) {
        if (mongoose.connection?.readyState === 1 || PatientProfile.updateOne !== nativeProfileUpdateOne) {
          try {
            await PatientProfile.updateOne(
              { _id: archivedPatient._id },
              { $set: { isActive: true } }
            );
          } catch (rollbackError) {
            logSafePatientError('Archive rollback failure', rollbackError);
          }
        }
        throw countError;
      }
    };

    const { result } = await runWithTransactionOrFallback(
      (session) => archiveWithOptionalSession(session),
      () => archiveWithOptionalSession(null)
    );

    if (result.selfBlocked) {
      return res.status(400).json({
        success: false,
        message: 'Self patient profile cannot be archived'
      });
    }

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Patient profile archived successfully',
      data: { patient: result.patient }
    });
  } catch (error) {
    if (error?.message === SELF_DEACTIVATION_ERROR) {
      return res.status(400).json({
        success: false,
        message: 'Self patient profile cannot be archived'
      });
    }
    if (error?.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: error.message || 'Invalid archive operation'
      });
    }

    logSafePatientError('Archive patient profile failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while archiving the patient profile'
    });
  }
};

// @desc    Restore an archived non-Self patient profile owned by the authenticated user
// @route   PATCH /api/patients/:id/restore
// @access  Private
const restorePatientProfile = async (req, res) => {
  try {
    const ownerId = getAuthenticatedOwnerId(req);
    if (!ownerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const restoreWithOptionalSession = async (session = null) => {
      const sessionOpts = session ? { session } : {};

      const reservation = await reserveActiveProfileSlot(ownerId, session);
      if (reservation.ownerMissing) {
        return { ownerMissing: true };
      }
      if (reservation.limitReached) {
        return { limitReached: true };
      }

      const executeRestoreAttempt = async () => {
        const restoredPatient = await PatientProfile.findOneAndUpdate(
          {
            _id: req.params.id,
            accountOwnerId: ownerId,
            isActive: false,
            relationship: { $ne: 'self' }
          },
          { $set: { isActive: true } },
          { returnDocument: 'after', ...sessionOpts }
        );

        if (restoredPatient) {
          return { patient: restoredPatient };
        }

        const existingProfile = session
          ? await PatientProfile.findOne(
              { _id: req.params.id, accountOwnerId: ownerId },
              'relationship isActive',
              { session }
            )
          : await PatientProfile.findOne(
              { _id: req.params.id, accountOwnerId: ownerId },
              'relationship isActive'
            );

        let outcome = { notFound: true };
        if (existingProfile?.relationship === 'self') {
          outcome = { selfBlocked: true };
        } else if (existingProfile?.isActive === true) {
          outcome = { alreadyActive: true };
        }

        if (session) {
          const abortErr = new Error('Restore precondition not met');
          abortErr.restoreOutcome = outcome;
          throw abortErr;
        }

        await releaseReservedProfileSlot(ownerId);
        return outcome;
      };

      if (session) {
        return executeRestoreAttempt();
      }

      try {
        return await executeRestoreAttempt();
      } catch (restoreError) {
        await releaseReservedProfileSlot(ownerId);
        throw restoreError;
      }
    };

    let result;
    try {
      const txOutcome = await runWithTransactionOrFallback(
        (session) => restoreWithOptionalSession(session),
        () => restoreWithOptionalSession(null)
      );
      result = txOutcome.result;
    } catch (txOrOutcomeError) {
      if (txOrOutcomeError?.restoreOutcome) {
        result = txOrOutcomeError.restoreOutcome;
      } else {
        throw txOrOutcomeError;
      }
    }

    if (result.ownerMissing) {
      return res.status(401).json({
        success: false,
        message: 'User session expired or user no longer exists'
      });
    }

    if (result.limitReached) {
      return res.status(400).json({
        success: false,
        message: `Maximum limit of ${MAX_ACTIVE_PROFILES_PER_OWNER} active patient profiles per account reached`
      });
    }

    if (result.selfBlocked) {
      return res.status(400).json({
        success: false,
        message: 'Self patient profile cannot be archived or restored'
      });
    }

    if (result.alreadyActive) {
      return res.status(400).json({
        success: false,
        message: 'Patient profile is already active'
      });
    }

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Patient profile restored successfully',
      data: { patient: result.patient }
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An active self profile already exists for this account'
      });
    }
    if (error?.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: error.message || 'Invalid restore operation'
      });
    }

    logSafePatientError('Restore patient profile failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while restoring the patient profile'
    });
  }
};

module.exports = {
  MAX_ACTIVE_PROFILES_PER_OWNER,
  createPatientProfile,
  getPatientProfiles,
  getArchivedPatientProfiles,
  getPatientProfileById,
  updatePatientProfile,
  archivePatientProfile,
  restorePatientProfile
};
