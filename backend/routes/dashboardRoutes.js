const express = require('express');
const router = express.Router();
const { getDashboardSummary } = require('../controllers/dashboardController');
const { protect } = require('../middleware/authMiddleware');
const { resolvePatientContext } = require('../middleware/patientContextMiddleware');
const { apiLimiter } = require('../middleware/rateLimiter');

// Protected dashboard routes requiring explicit active patientProfileId context.
router.get(
  '/summary',
  apiLimiter,
  protect,
  resolvePatientContext(),
  getDashboardSummary
);

module.exports = router;
