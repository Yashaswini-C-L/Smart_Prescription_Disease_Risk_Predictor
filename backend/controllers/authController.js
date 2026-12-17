const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const { getJwtSecret, JWT_CONFIG } = require('../config/jwtConfig');
const {
  isTransactionUnsupportedError,
  runWithTransactionOrFallback,
  runRequiredTransaction
} = require('../utils/mongoTransaction');

// Extensible cascade cleanup registry for future owner/patient-scoped clinical models
// (e.g., MedicalRecord, RiskAssessment, patient-scoped interaction logs).
// Shared reference catalogs (Medicine, DrugInteraction) must never be registered here.
const ACCOUNT_CASCADE_CLEANUP_HANDLERS = [];

const nativeUserDeleteOne = User.deleteOne;
const nativeProfileFindOneAndUpdate = PatientProfile.findOneAndUpdate;

// Valid 60-character bcrypt hash (work factor 12) for constant-time dummy comparison to prevent user enumeration
const DUMMY_HASH = '$2a$12$tB7JwL1cwUmHm/8msLlWkOv3WQVj4w0uRHUZw/wD.jwEftQdNblMq';

const logSafeAuthError = (context, error) => {
  const errorName = error?.name || 'AuthError';
  const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
  console.error(`[Auth Error] ${context}: ${errorName}${errorCode}`);
};

/**
 * Signs a JWT strictly using the centralized HS256 configuration,
 * canonical subject claim (user ID), current tokenVersion, explicit issuer, and defined expiry.
 */
const generateToken = (userId, tokenVersion = 0) => {
  if (!userId) {
    throw new Error('User ID is required to generate authentication token');
  }

  const normalizedTokenVersion =
    typeof tokenVersion === 'number' && Number.isInteger(tokenVersion) && tokenVersion >= 0
      ? tokenVersion
      : 0;

  return jwt.sign(
    { tokenVersion: normalizedTokenVersion },
    getJwtSecret(),
    {
      algorithm: JWT_CONFIG.algorithm,
      issuer: JWT_CONFIG.issuer,
      subject: userId.toString(),
      expiresIn: JWT_CONFIG.expiresIn
    }
  );
};

/**
 * Atomically creates the User authentication owner and default active 'self' PatientProfile.
 * Uses a MongoDB transaction when supported, falling back to sequential creation with
 * compensating user cleanup if transactions are unavailable.
 */
const createAccountWithSelfProfile = async ({ name, email, hashedPassword }) => {
  const { result } = await runWithTransactionOrFallback(
    async (session) => {
      const createdUsers = await User.create(
        [
          {
            name,
            email,
            password: hashedPassword,
            activePatientCount: 1,
            isActive: true,
            tokenVersion: 0
          }
        ],
        { session }
      );
      const user = Array.isArray(createdUsers) ? createdUsers[0] : createdUsers;

      await PatientProfile.create(
        [
          {
            accountOwnerId: user._id,
            name: user.name,
            relationship: 'self',
            isActive: true
          }
        ],
        { session }
      );

      return user;
    },
    async () => {
      const user = await User.create({
        name,
        email,
        password: hashedPassword,
        activePatientCount: 1,
        isActive: true,
        tokenVersion: 0
      });

      try {
        await PatientProfile.create({
          accountOwnerId: user._id,
          name: user.name,
          relationship: 'self',
          isActive: true
        });
        return user;
      } catch (profileError) {
        if (mongoose.connection?.readyState === 1 || User.deleteOne !== nativeUserDeleteOne) {
          try {
            await User.deleteOne({ _id: user._id });
          } catch (cleanupError) {
            logSafeAuthError('Registration cleanup failure', cleanupError);
          }
        }
        throw profileError;
      }
    }
  );

  return result;
};

// @desc    Register a new patient
// @route   POST /api/auth/register
// @access  Public
const registerUser = async (req, res) => {
  try {
    const { name, email, password } = req.body;

    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email address already exists'
      });
    }

    // Hash password with bcrypt work factor of 12
    const salt = await bcrypt.genSalt(12);
    const hashedPassword = await bcrypt.hash(password, salt);

    const user = await createAccountWithSelfProfile({
      name,
      email,
      hashedPassword
    });

    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email
        },
        token: generateToken(user._id, user.tokenVersion ?? 0)
      }
    });
  } catch (error) {
    // Handle MongoDB unique index duplicate-key race condition safely without revealing internal DB details
    if (error?.code === 11000 && (!error.keyPattern || error.keyPattern.email)) {
      return res.status(400).json({
        success: false,
        message: 'An account with this email address already exists'
      });
    }

    logSafeAuthError('Registration failure', error);
    res.status(500).json({
      success: false,
      message: 'An error occurred during account registration'
    });
  }
};

// @desc    Authenticate user & get token
// @route   POST /api/auth/login
// @access  Public
const loginUser = async (req, res) => {
  try {
    const { email, password } = req.body;

    const user = await User.findOne({ email }).select('+password');

    if (!user) {
      // Execute dummy compare to prevent timing-based user account enumeration
      await bcrypt.compare(password, DUMMY_HASH);
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    if (user.isActive === false) {
      return res.status(403).json({
        success: false,
        message: 'Account is archived. Please reactivate your account to continue.'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Login successful',
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          age: user.age,
          gender: user.gender,
          bloodGroup: user.bloodGroup
        },
        token: generateToken(user._id, user.tokenVersion ?? 0)
      }
    });
  } catch (error) {
    logSafeAuthError('Login failure', error);
    res.status(500).json({
      success: false,
      message: 'An error occurred during authentication'
    });
  }
};

// @desc    Get current user profile
// @route   GET /api/auth/profile
// @access  Private
const getUserProfile = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    res.status(200).json({
      success: true,
      data: { user }
    });
  } catch (error) {
    logSafeAuthError('Get profile failure', error);
    res.status(500).json({
      success: false,
      message: 'An error occurred while retrieving your profile'
    });
  }
};

// @desc    Update user profile
// @route   PUT /api/auth/profile
// @access  Private
const updateUserProfile = async (req, res) => {
  try {
    const updates = req.sanitizedProfile || {};
    const userId = req.user?._id || req.user?.id;

    const editableFields = [
      'name',
      'age',
      'gender',
      'bloodGroup',
      'contactNumber',
      'address',
      'allergies',
      'chronicConditions'
    ];

    const applyUpdatesAndBuildSyncFields = (userDoc) => {
      const previousValues = {};
      const syncFields = {};

      for (const field of editableFields) {
        if (updates[field] !== undefined) {
          previousValues[field] = userDoc[field];
          userDoc[field] = updates[field];
          syncFields[field] = userDoc[field];
        }
      }

      return { previousValues, syncFields };
    };

    const shouldSyncProfile = () =>
      mongoose.connection?.readyState === 1 ||
      PatientProfile.findOneAndUpdate !== nativeProfileFindOneAndUpdate;

    const { result } = await runWithTransactionOrFallback(
      async (session) => {
        const user = await User.findById(userId, null, { session });
        if (!user) {
          return { notFound: true };
        }

        const { syncFields } = applyUpdatesAndBuildSyncFields(user);
        const updatedUser = await user.save({ session });

        if (Object.keys(syncFields).length > 0 && shouldSyncProfile()) {
          await PatientProfile.findOneAndUpdate(
            { accountOwnerId: userId, relationship: 'self', isActive: true },
            { $set: syncFields },
            { runValidators: true, session }
          );
        }

        return { updatedUser };
      },
      async () => {
        const user = await User.findById(userId);
        if (!user) {
          return { notFound: true };
        }

        const { previousValues, syncFields } = applyUpdatesAndBuildSyncFields(user);
        const updatedUser = await user.save();

        if (Object.keys(syncFields).length > 0 && shouldSyncProfile()) {
          try {
            await PatientProfile.findOneAndUpdate(
              { accountOwnerId: userId, relationship: 'self', isActive: true },
              { $set: syncFields },
              { runValidators: true }
            );
          } catch (syncError) {
            try {
              for (const [field, prevVal] of Object.entries(previousValues)) {
                user[field] = prevVal;
              }
              await user.save();
            } catch (rollbackError) {
              logSafeAuthError('Profile sync rollback failure', rollbackError);
            }
            throw syncError;
          }
        }

        return { updatedUser };
      }
    );

    if (result.notFound) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      data: { user: result.updatedUser }
    });
  } catch (error) {
    logSafeAuthError('Update profile failure', error);
    res.status(500).json({
      success: false,
      message: 'An error occurred while updating your profile'
    });
  }
};

// @desc    Permanently delete authenticated owner account and all owned patient profiles
// @route   DELETE /api/auth/account
// @access  Private
const deleteAccount = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const { currentPassword, confirmation } = req.sanitizedDeleteAccount || req.body || {};

    if (
      typeof currentPassword !== 'string' ||
      !currentPassword ||
      Buffer.byteLength(currentPassword, 'utf8') > 72 ||
      confirmation !== 'DELETE'
    ) {
      return res.status(400).json({
        success: false,
        message: 'Valid current password and exact DELETE confirmation are required'
      });
    }

    const user = await User.findById(userId).select('+password');
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User session expired or user no longer exists'
      });
    }

    if (user.isActive === false) {
      return res.status(401).json({
        success: false,
        message: 'Account is archived. Please reactivate your account to continue.'
      });
    }

    const isPasswordValid = await bcrypt.compare(currentPassword, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: 'Current password is incorrect'
      });
    }

    await runRequiredTransaction(async (session) => {
      const ownedProfiles = await PatientProfile.find(
        { accountOwnerId: userId },
        '_id',
        { session }
      );
      const ownedProfileIds = Array.isArray(ownedProfiles)
        ? ownedProfiles.map((profile) => profile._id)
        : [];

      for (const cleanupHandler of ACCOUNT_CASCADE_CLEANUP_HANDLERS) {
        await cleanupHandler({ userId, ownedProfileIds, session });
      }

      await PatientProfile.deleteMany({ accountOwnerId: userId }, { session });

      const userDeleteResult = await User.deleteOne(
        { _id: userId, isActive: { $ne: false } },
        { session }
      );
      if (!userDeleteResult || userDeleteResult.deletedCount === 0) {
        const notFoundErr = new Error('Account no longer exists');
        notFoundErr.codeName = 'AccountNotFound';
        throw notFoundErr;
      }
    });

    return res.status(200).json({
      success: true,
      message: 'Account and all associated profiles have been permanently deleted'
    });
  } catch (error) {
    if (error?.codeName === 'AccountNotFound') {
      return res.status(401).json({
        success: false,
        message: 'User session expired or user no longer exists'
      });
    }

    if (error?.codeName === 'TransactionRequired' || isTransactionUnsupportedError(error)) {
      logSafeAuthError('Delete account transaction unavailable', error);
      return res.status(503).json({
        success: false,
        message: 'Account deletion is temporarily unavailable because database transactions are required'
      });
    }

    logSafeAuthError('Delete account failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while deleting your account'
    });
  }
};

// @desc    Temporarily archive authenticated owner account while preserving all family profiles and health records
// @route   PATCH /api/auth/archive-account
// @access  Private
const archiveAccount = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    if (!userId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    const { currentPassword } = req.sanitizedArchiveAccount || req.body || {};

    if (
      typeof currentPassword !== 'string' ||
      !currentPassword ||
      Buffer.byteLength(currentPassword, 'utf8') > 72
    ) {
      return res.status(400).json({
        success: false,
        message: 'Current password is required to archive your account'
      });
    }

    const user = await User.findById(userId).select('+password');
    if (!user) {
      return res.status(401).json({
        success: false,
        message: 'User session expired or user no longer exists'
      });
    }

    if (user.isActive === false) {
      return res.status(401).json({
        success: false,
        message: 'Account is archived. Please reactivate your account to continue.'
      });
    }

    const isPasswordValid = await bcrypt.compare(currentPassword, user.password);
    if (!isPasswordValid) {
      return res.status(401).json({
        success: false,
        message: 'Current password is incorrect'
      });
    }

    const archivedUser = await User.findOneAndUpdate(
      { _id: userId, isActive: { $ne: false } },
      { $set: { isActive: false }, $inc: { tokenVersion: 1 } },
      { returnDocument: 'after' }
    );

    if (!archivedUser) {
      return res.status(401).json({
        success: false,
        message: 'User session expired or account is already archived'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Account has been archived. Your health records and family profiles are preserved.'
    });
  } catch (error) {
    logSafeAuthError('Archive account failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while archiving your account'
    });
  }
};

// @desc    Self-reactivate an archived owner account with registered credentials and issue a fresh JWT
// @route   POST /api/auth/reactivate-account
// @access  Public
const reactivateAccount = async (req, res) => {
  try {
    const { email, password } = req.sanitizedReactivateAccount || req.body || {};

    if (
      typeof email !== 'string' ||
      typeof password !== 'string' ||
      !email.trim() ||
      !password ||
      Buffer.byteLength(password, 'utf8') > 72
    ) {
      return res.status(400).json({
        success: false,
        message: 'Please provide valid email and password'
      });
    }

    const normalizedEmail = email.trim().toLowerCase();
    const user = await User.findOne({ email: normalizedEmail }).select('+password');

    if (!user) {
      // Constant-time dummy comparison prevents email/archive enumeration
      await bcrypt.compare(password, DUMMY_HASH);
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    const isMatch = await bcrypt.compare(password, user.password);
    if (!isMatch) {
      return res.status(401).json({
        success: false,
        message: 'Invalid email or password'
      });
    }

    if (user.isActive !== false) {
      return res.status(400).json({
        success: false,
        message: 'Account is already active. Please sign in.'
      });
    }

    const reactivatedUser = await User.findOneAndUpdate(
      { _id: user._id, isActive: false },
      { $set: { isActive: true } },
      { returnDocument: 'after' }
    );

    if (!reactivatedUser) {
      return res.status(400).json({
        success: false,
        message: 'Account is already active. Please sign in.'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Account reactivated successfully',
      data: {
        user: {
          id: reactivatedUser._id,
          name: reactivatedUser.name,
          email: reactivatedUser.email,
          age: reactivatedUser.age,
          gender: reactivatedUser.gender,
          bloodGroup: reactivatedUser.bloodGroup
        },
        token: generateToken(reactivatedUser._id, reactivatedUser.tokenVersion ?? 0)
      }
    });
  } catch (error) {
    logSafeAuthError('Reactivate account failure', error);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while reactivating your account'
    });
  }
};

module.exports = {
  DUMMY_HASH,
  generateToken,
  registerUser,
  loginUser,
  getUserProfile,
  updateUserProfile,
  deleteAccount,
  archiveAccount,
  reactivateAccount,
  ACCOUNT_CASCADE_CLEANUP_HANDLERS
};
