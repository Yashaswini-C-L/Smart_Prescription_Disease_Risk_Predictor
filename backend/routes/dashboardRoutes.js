const express = require('express');
const router = express.Router();
const { getDashboardSummary } = require('../controllers/dashboardController');
const { protect } = require('../middleware/authMiddleware');
const { apiLimiter } = require('../middleware/rateLimiter');

// Protected dashboard routes
router.get('/summary', apiLimiter, protect, getDashboardSummary);

module.exports = router;
