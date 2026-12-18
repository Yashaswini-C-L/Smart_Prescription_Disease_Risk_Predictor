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
const { resolvePatientContext } = require('../middleware/patientContextMiddleware');
const { apiLimiter } = require('../middleware/rateLimiter');
const { noSqlSanitizer, sanitizeParams } = require('../middleware/securityMiddleware');
const { uploadRecordFile } = require('../middleware/uploadMiddleware');

// Protected Medical Record Management routes scoped strictly to active PatientProfile
router.post('/', apiLimiter, protect, uploadRecordFile, noSqlSanitizer, resolvePatientContext(), createRecord);
router.get('/', apiLimiter, protect, resolvePatientContext(), getRecords);
router.get('/:id/file', apiLimiter, protect, sanitizeParams, resolvePatientContext(), getRecordFile);
router.get('/:id', apiLimiter, protect, sanitizeParams, resolvePatientContext(), getRecordById);
router.delete('/:id', apiLimiter, protect, sanitizeParams, resolvePatientContext(), deleteRecord);

module.exports = router;
