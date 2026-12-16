const express = require('express');
const router = express.Router();
const {
  createPatientProfile,
  getPatientProfiles,
  getArchivedPatientProfiles,
  getPatientProfileById,
  updatePatientProfile,
  archivePatientProfile,
  restorePatientProfile
} = require('../controllers/patientController');
const { protect } = require('../middleware/authMiddleware');
const { apiLimiter } = require('../middleware/rateLimiter');
const { sanitizeParams } = require('../middleware/securityMiddleware');
const {
  validateCreatePatient,
  validateUpdatePatient,
  validatePatientIdParam
} = require('../middleware/validator');

router.post('/', apiLimiter, protect, validateCreatePatient, createPatientProfile);
router.get('/', apiLimiter, protect, getPatientProfiles);
router.get('/archived', apiLimiter, protect, getArchivedPatientProfiles);
router.get('/:id', apiLimiter, protect, sanitizeParams, validatePatientIdParam, getPatientProfileById);
router.put(
  '/:id',
  apiLimiter,
  protect,
  sanitizeParams,
  validatePatientIdParam,
  validateUpdatePatient,
  updatePatientProfile
);
router.patch(
  '/:id/archive',
  apiLimiter,
  protect,
  sanitizeParams,
  validatePatientIdParam,
  archivePatientProfile
);
router.patch(
  '/:id/restore',
  apiLimiter,
  protect,
  sanitizeParams,
  validatePatientIdParam,
  restorePatientProfile
);

module.exports = router;
