const PatientProfile = require('../models/PatientProfile');
const { safeUnlinkUpload } = require('./uploadMiddleware');

// Strict 24-character hexadecimal regex for MongoDB ObjectId validation
const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;

const cleanupUploadedFileOnFailure = async (req) => {
  if (req?.file?.filename) {
    await safeUnlinkUpload(req.file.filename);
  }
};

/**
 * Resolves and validates the active PatientProfile for patient-scoped endpoints.
 * Must execute after `protect` middleware.
 *
 * Transport rules (no custom header):
 * - GET/HEAD: reads `req.query.patientProfileId`
 * - POST/PUT/PATCH/DELETE: reads `req.body.patientProfileId` (fallback `req.query.patientProfileId`)
 *
 * Security invariants:
 * - Derives `accountOwnerId` exclusively from verified JWT (`req.user._id || req.user.id`).
 * - Rejects malformed ObjectIds with 400 and unowned/archived/missing profiles with 404.
 *
 * Temporary compatibility flag (`allowDefaultSelfFallback`):
 * - Intended SOLELY for `GET /api/dashboard/summary` until Phase C frontend sends `?patientProfileId=`.
 * - Remove after Phase C completes.
 */
const resolvePatientContext =
  ({ allowDefaultSelfFallback = false } = {}) =>
  async (req, res, next) => {
    try {
      const accountOwnerId = req.user?._id || req.user?.id;
      if (!accountOwnerId) {
        await cleanupUploadedFileOnFailure(req);
        return res.status(401).json({
          success: false,
          message: 'Not authorized'
        });
      }

      const rawPatientProfileId =
        req.method === 'GET' || req.method === 'HEAD'
          ? req.query?.patientProfileId
          : req.body?.patientProfileId ?? req.query?.patientProfileId;

      let patientProfile = null;

      if (
        rawPatientProfileId === undefined ||
        rawPatientProfileId === null ||
        rawPatientProfileId === ''
      ) {
        if (!allowDefaultSelfFallback) {
          await cleanupUploadedFileOnFailure(req);
          return res.status(400).json({
            success: false,
            message: 'patientProfileId is required'
          });
        }

        // Temporary Phase B fallback for pre-Phase-C Dashboard calls omitting ?patientProfileId=
        patientProfile = await PatientProfile.findOne({
          accountOwnerId,
          relationship: 'self',
          isActive: true
        });
      } else {
        if (
          typeof rawPatientProfileId !== 'string' ||
          !OBJECT_ID_HEX_REGEX.test(rawPatientProfileId.trim())
        ) {
          await cleanupUploadedFileOnFailure(req);
          return res.status(400).json({
            success: false,
            message: 'Invalid patient profile ID'
          });
        }

        const normalizedPatientId = rawPatientProfileId.trim();
        patientProfile = await PatientProfile.findOne({
          _id: normalizedPatientId,
          accountOwnerId,
          isActive: true
        });
      }

      if (!patientProfile) {
        await cleanupUploadedFileOnFailure(req);
        return res.status(404).json({
          success: false,
          message: 'Patient profile not found'
        });
      }

      req.accountOwnerId = accountOwnerId;
      req.patientProfile = patientProfile;
      return next();
    } catch (error) {
      await cleanupUploadedFileOnFailure(req);
      const errorName = error?.name || 'PatientContextError';
      const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
      console.error(`[Patient Context Error] Resolution failure: ${errorName}${errorCode}`);
      return next(error);
    }
  };

module.exports = {
  resolvePatientContext
};
