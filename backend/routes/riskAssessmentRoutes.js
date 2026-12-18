const express = require('express');
const router = express.Router();
const {
  getTimelineContext,
  createRiskAssessment,
  getRiskAssessments,
  getRiskAssessmentById
} = require('../controllers/riskAssessmentController');
const { protect } = require('../middleware/authMiddleware');
const { resolvePatientContext } = require('../middleware/patientContextMiddleware');
const { apiLimiter } = require('../middleware/rateLimiter');
const { sanitizeParams } = require('../middleware/securityMiddleware');

// Protected patient-scoped ML disease risk assessment routes
router.get('/context', apiLimiter, protect, resolvePatientContext(), getTimelineContext);
router.post('/', apiLimiter, protect, resolvePatientContext(), createRiskAssessment);
router.get('/', apiLimiter, protect, resolvePatientContext(), getRiskAssessments);
router.get(
  '/:id',
  apiLimiter,
  protect,
  sanitizeParams,
  resolvePatientContext(),
  getRiskAssessmentById
);

module.exports = router;
