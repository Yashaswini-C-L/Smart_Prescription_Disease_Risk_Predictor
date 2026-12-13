const express = require('express');
const router = express.Router();
const {
  createRecord,
  getRecords,
  getRecordById,
  getRecordFile,
  deleteRecord
} = require('../controllers/recordController');
const { protect } = require('../middleware/authMiddleware');
const { apiLimiter } = require('../middleware/rateLimiter');
const { sanitizeParams } = require('../middleware/securityMiddleware');
const { uploadRecordFile } = require('../middleware/uploadMiddleware');

// Protected Medical Record Management routes (Member 2)
router.post('/', apiLimiter, protect, uploadRecordFile, createRecord);
router.get('/', apiLimiter, protect, getRecords);
router.get('/:id/file', apiLimiter, protect, sanitizeParams, getRecordFile);
router.get('/:id', apiLimiter, protect, sanitizeParams, getRecordById);
router.delete('/:id', apiLimiter, protect, sanitizeParams, deleteRecord);

module.exports = router;
