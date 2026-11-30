const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { getJwtSecret, JWT_CONFIG } = require('../config/jwtConfig');

// Valid 60-character bcrypt hash (work factor 12) for constant-time dummy comparison to prevent user enumeration
const DUMMY_HASH = '$2a$12$tB7JwL1cwUmHm/8msLlWkOv3WQVj4w0uRHUZw/wD.jwEftQdNblMq';

const logSafeAuthError = (context, error) => {
  const errorName = error?.name || 'AuthError';
  const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
  console.error(`[Auth Error] ${context}: ${errorName}${errorCode}`);
};

/**
 * Signs a JWT strictly using the centralized HS256 configuration,
 * canonical subject claim (user ID), explicit issuer, and defined expiry.
 * Avoids redundant or conflicting identity claims.
 */
const generateToken = (userId) => {
  if (!userId) {
    throw new Error('User ID is required to generate authentication token');
  }

  return jwt.sign(
    {},
    getJwtSecret(),
    {
      algorithm: JWT_CONFIG.algorithm,
      issuer: JWT_CONFIG.issuer,
      subject: userId.toString(),
      expiresIn: JWT_CONFIG.expiresIn
    }
  );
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

    const user = await User.create({
      name,
      email,
      password: hashedPassword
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
        token: generateToken(user._id)
      }
    });
  } catch (error) {
    // Handle MongoDB unique index duplicate-key race condition safely without revealing internal DB details
    if (error?.code === 11000) {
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
        token: generateToken(user._id)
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

    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    // Apply only validated and sanitized fields
    if (updates.name !== undefined) user.name = updates.name;
    if (updates.age !== undefined) user.age = updates.age;
    if (updates.gender !== undefined) user.gender = updates.gender;
    if (updates.bloodGroup !== undefined) user.bloodGroup = updates.bloodGroup;
    if (updates.contactNumber !== undefined) user.contactNumber = updates.contactNumber;
    if (updates.address !== undefined) user.address = updates.address;
    if (updates.allergies !== undefined) user.allergies = updates.allergies;
    if (updates.chronicConditions !== undefined) user.chronicConditions = updates.chronicConditions;

    const updatedUser = await user.save();

    res.status(200).json({
      success: true,
      message: 'Profile updated successfully',
      data: { user: updatedUser }
    });
  } catch (error) {
    logSafeAuthError('Update profile failure', error);
    res.status(500).json({
      success: false,
      message: 'An error occurred while updating your profile'
    });
  }
};

module.exports = {
  DUMMY_HASH,
  generateToken,
  registerUser,
  loginUser,
  getUserProfile,
  updateUserProfile
};
