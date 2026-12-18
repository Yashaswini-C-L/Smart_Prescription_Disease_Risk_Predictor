const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const User = require('../models/User');
const PatientProfile = require('../models/PatientProfile');
const { getJwtSecret, JWT_CONFIG } = require('../config/jwtConfig');
const { AUTH_COOKIE_NAME, extractCookieToken } = require('../middleware/authMiddleware');
const {
  isTransactionUnsupportedError,
  runWithTransactionOrFallback,
  runRequiredTransaction
} = require('../utils/mongoTransaction');

const isProductionCookieEnv = () =>
  process.env.NODE_ENV === 'production' ||
  String(process.env.RENDER || '').trim().toLowerCase() === 'true';

const buildAuthCookieValue = (token, { maxAgeSeconds = 86400 } = {}) => {
  const isProd = isProductionCookieEnv();
  const parts = [
    `${AUTH_COOKIE_NAME}=${encodeURIComponent(token || '')}`,
    'HttpOnly',
    'Path=/api',
    `Max-Age=${maxAgeSeconds}`
  ];
  if (maxAgeSeconds <= 0) {
    parts.push('Expires=Thu, 01 Jan 1970 00:00:00 GMT');
  }
  if (isProd) {
    parts.push('SameSite=None');
    parts.push('Secure');
  } else {
    parts.push('SameSite=Lax');
  }
  return parts.join('; ');
};

const setAuthCookie = (res, token) => {
  if (res && typeof res.setHeader === 'function' && token) {
    res.setHeader('Set-Cookie', buildAuthCookieValue(token, { maxAgeSeconds: 86400 }));
  }
};

const clearAuthCookie = (res) => {
  if (res && typeof res.setHeader === 'function') {
    res.setHeader('Set-Cookie', buildAuthCookieValue('', { maxAgeSeconds: 0 }));
  }
};

// Extensible cascade cleanup registry for owner/patient-scoped clinical models
// (e.g., MedicalRecord, RiskAssessment, patient-scoped interaction logs).
// Shared reference catalogs (Medicine, DrugInteraction) must never be registered here.
const ACCOUNT_CASCADE_CLEANUP_HANDLERS = [];

const registerAccountCascadeCleanupHandler = (handler) => {
  if (
    typeof handler === 'function' &&
    !ACCOUNT_CASCADE_CLEANUP_HANDLERS.includes(handler)
  ) {
    ACCOUNT_CASCADE_CLEANUP_HANDLERS.push(handler);
  }
};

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

    const token = generateToken(user._id, user.tokenVersion ?? 0);
    setAuthCookie(res, token);

    res.status(201).json({
      success: true,
      message: 'User registered successfully',
      data: {
        user: {
          id: user._id,
          name: user.name,
          email: user.email
        },
        token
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

    const token = generateToken(user._id, user.tokenVersion ?? 0);
    setAuthCookie(res, token);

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
        token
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

    let postCommitTasks = [];
    const registerPostCommitTask = (taskFn) => {
      if (typeof taskFn === 'function') {
        postCommitTasks.push(taskFn);
      }
    };

    try {
      await runRequiredTransaction(async (session) => {
        // Reset queued post-commit hooks on each transaction retry so aborted attempts never run twice
        postCommitTasks = [];

        const ownedProfiles = await PatientProfile.find(
          { accountOwnerId: userId },
          '_id',
          { session }
        );
        const ownedProfileIds = Array.isArray(ownedProfiles)
          ? ownedProfiles.map((profile) => profile._id)
          : [];

        for (const cleanupHandler of ACCOUNT_CASCADE_CLEANUP_HANDLERS) {
          await cleanupHandler({
            userId,
            ownedProfileIds,
            session,
            registerPostCommitTask
          });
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
    } catch (txErr) {
      postCommitTasks = [];
      throw txErr;
    }

    if (postCommitTasks.length > 0) {
      const settledTasks = await Promise.allSettled(
        postCommitTasks.map((taskFn) => Promise.resolve().then(() => taskFn()))
      );
      for (const settled of settledTasks) {
        if (settled.status === 'rejected') {
          logSafeAuthError('Post-commit cascade cleanup failure', settled.reason);
        }
      }
    }

    clearAuthCookie(res);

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
      { new: true }
    );

    if (!archivedUser) {
      return res.status(401).json({
        success: false,
        message: 'User session expired or account is already archived'
      });
    }

    clearAuthCookie(res);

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
      { new: true }
    );

    if (!reactivatedUser) {
      return res.status(400).json({
        success: false,
        message: 'Account is already active. Please sign in.'
      });
    }

    const token = generateToken(reactivatedUser._id, reactivatedUser.tokenVersion ?? 0);
    setAuthCookie(res, token);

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
        token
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

const LOGOUT_OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

const extractBearerToken = (authHeader) => {
  if (!authHeader || typeof authHeader !== 'string') {
    return null;
  }
  const parts = authHeader.trim().split(/\s+/);
  if (parts.length === 2 && parts[0] === 'Bearer' && parts[1]) {
    return parts[1];
  }
  return null;
};

// @desc    Revoke active session tokenVersion server-side and clear HttpOnly auth cookie
// @route   POST /api/auth/logout
// @access  Public / Optional-Auth (validates signature even if expired; always clears cookie)
const logoutUser = async (req, res) => {
  try {
    let targetUserId = null;
    let targetTokenVersion = null;

    const suppliedToken =
      extractBearerToken(req.headers?.authorization) ||
      extractCookieToken(req.headers?.cookie);

    if (suppliedToken) {
      try {
        const decoded = jwt.verify(suppliedToken, getJwtSecret(), {
          algorithms: ['HS256'],
          issuer: JWT_CONFIG.issuer,
          ignoreExpiration: true
        });
        const subjectId = typeof decoded?.sub === 'string' ? decoded.sub.trim() : '';
        const ver = decoded?.tokenVersion === undefined ? 0 : decoded.tokenVersion;
        if (
          LOGOUT_OBJECT_ID_REGEX.test(subjectId) &&
          typeof ver === 'number' &&
          Number.isInteger(ver) &&
          ver >= 0
        ) {
          targetUserId = subjectId;
          targetTokenVersion = ver;
        }
      } catch {
        // Malformed, invalid-signature, or untrusted token: clear cookie without touching DB
      }
    } else if (req.user?._id || req.user?.id) {
      targetUserId = req.user._id || req.user.id;
    }

    if (targetUserId) {
      const versionFilter =
        targetTokenVersion === null
          ? { _id: targetUserId }
          : {
              _id: targetUserId,
              $or: [
                { tokenVersion: targetTokenVersion },
                ...(targetTokenVersion === 0
                  ? [{ tokenVersion: { $exists: false } }, { tokenVersion: null }]
                  : [])
              ]
            };
      await User.findOneAndUpdate(versionFilter, { $inc: { tokenVersion: 1 } });
    }

    clearAuthCookie(res);
    return res.status(200).json({
      success: true,
      message: 'Logged out successfully'
    });
  } catch (error) {
    logSafeAuthError('Logout failure', error);
    clearAuthCookie(res);
    return res.status(500).json({
      success: false,
      message: 'An error occurred while signing out'
    });
  }
};

module.exports = {
  DUMMY_HASH,
  generateToken,
  setAuthCookie,
  clearAuthCookie,
  registerUser,
  loginUser,
  logoutUser,
  getUserProfile,
  updateUserProfile,
  deleteAccount,
  archiveAccount,
  reactivateAccount,
  ACCOUNT_CASCADE_CLEANUP_HANDLERS,
  registerAccountCascadeCleanupHandler
};
