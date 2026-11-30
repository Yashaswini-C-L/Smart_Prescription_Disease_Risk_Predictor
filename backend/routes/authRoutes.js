const express = require('express');
const router = express.Router();
const {
  registerUser,
  loginUser,
  getUserProfile,
  updateUserProfile
} = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const {
  validateRegistration,
  validateLogin,
  validateProfileUpdate
} = require('../middleware/validator');
const {
  loginLimiter,
  registerLimiter,
  apiLimiter
} = require('../middleware/rateLimiter');

// Public authentication routes with dedicated rate limiting and strict input validation
router.post('/register', registerLimiter, validateRegistration, registerUser);
router.post('/login', loginLimiter, validateLogin, loginUser);

// Protected patient profile routes
router.get('/profile', apiLimiter, protect, getUserProfile);
router.put('/profile', apiLimiter, protect, validateProfileUpdate, updateUserProfile);

module.exports = router;
