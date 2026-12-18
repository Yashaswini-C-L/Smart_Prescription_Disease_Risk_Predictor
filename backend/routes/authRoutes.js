const express = require('express');
const router = express.Router();
const {
  registerUser,
  loginUser,
  logoutUser,
  getUserProfile,
  updateUserProfile,
  deleteAccount,
  archiveAccount,
  reactivateAccount
} = require('../controllers/authController');
const { protect } = require('../middleware/authMiddleware');
const {
  validateRegistration,
  validateLogin,
  validateProfileUpdate,
  validateDeleteAccount,
  validateArchiveAccount,
  validateReactivateAccount
} = require('../middleware/validator');
const {
  loginLimiter,
  registerLimiter,
  apiLimiter,
  deleteAccountLimiter,
  archiveAccountLimiter,
  reactivateAccountLimiter
} = require('../middleware/rateLimiter');

// Public authentication routes with dedicated rate limiting and strict input validation
router.post('/register', registerLimiter, validateRegistration, registerUser);
router.post('/login', loginLimiter, validateLogin, loginUser);
router.post('/reactivate-account', reactivateAccountLimiter, validateReactivateAccount, reactivateAccount);

// Logout handles valid, expired, and invalid tokens idempotently (clears cookie; bumps tokenVersion only for verified tokens)
router.post('/logout', apiLimiter, logoutUser);

// Protected patient profile & account routes
router.get('/profile', apiLimiter, protect, getUserProfile);
router.put('/profile', apiLimiter, protect, validateProfileUpdate, updateUserProfile);
router.patch('/archive-account', archiveAccountLimiter, protect, validateArchiveAccount, archiveAccount);
router.delete('/account', deleteAccountLimiter, protect, validateDeleteAccount, deleteAccount);

module.exports = router;
