const path = require('path');
const fs = require('fs');
const mongoose = require('mongoose');
const MedicalRecord = require('../models/MedicalRecord');
const {
  UPLOADS_DIR,
  validateFileMagicBytes,
  safeUnlinkUpload
} = require('../middleware/uploadMiddleware');
const {
  saveFileToGridFS,
  openGridFSFileStream,
  deleteFileFromGridFS
} = require('../services/fileStorageService');
const { registerAccountCascadeCleanupHandler } = require('./authController');
const { cleanupMedicalRecordsForAccount } = require('../services/recordCascadeCleanupService');

registerAccountCascadeCleanupHandler(cleanupMedicalRecordsForAccount);

const OBJECT_ID_HEX_REGEX = /^[a-fA-F0-9]{24}$/;
const ALLOWED_RECORD_TYPES = new Set(['prescription', 'lab_report']);
const ALLOWED_QUERY_TYPES = new Set(['all', 'prescription', 'lab_report']);

const isProductionRuntime = () =>
  process.env.NODE_ENV === 'production' ||
  String(process.env.RENDER || '').trim().toLowerCase() === 'true';

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const logSafeRecordError = (context, error) => {
  const errorName = error?.name || 'RecordError';
  const errorCode = error?.code !== undefined ? ` (code: ${error.code})` : '';
  console.error(`[MedicalRecord Error] ${context}: ${errorName}${errorCode}`);
};

const sanitizeRecordResponse = (recordDoc) => {
  if (!recordDoc) return null;
  const plain = typeof recordDoc.toObject === 'function' ? recordDoc.toObject() : { ...recordDoc };
  delete plain.storageKey;
  delete plain.gridFsFileId;
  delete plain.__v;
  return plain;
};

const getScopedPatientContext = (req) => ({
  accountOwnerId: req.accountOwnerId || req.user?._id || req.user?.id || null,
  patientProfileId: req.patientProfile?._id || null
});

/**
 * Parses and validates medicines payload from JSON string or array.
 */
const parseMedicinesField = (rawMedicines) => {
  if (rawMedicines === undefined || rawMedicines === null || rawMedicines === '') {
    return { valid: true, value: [] };
  }

  let parsed = rawMedicines;
  if (typeof rawMedicines === 'string') {
    const trimmed = rawMedicines.trim();
    if (!trimmed) {
      return { valid: true, value: [] };
    }
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        parsed = JSON.parse(trimmed);
      } catch {
        return { valid: false, message: 'Medicines must be a valid JSON array' };
      }
    } else {
      parsed = trimmed
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean);
    }
  }

  if (!Array.isArray(parsed)) {
    return { valid: false, message: 'Medicines must be provided as an array' };
  }

  if (parsed.length > 50) {
    return { valid: false, message: 'Medicines list cannot exceed 50 items' };
  }

  const normalized = [];
  for (const entry of parsed) {
    if (typeof entry === 'string') {
      const name = entry.trim();
      if (!name) continue;
      if (name.length > 100) {
        return { valid: false, message: 'Each medicine name must be under 100 characters' };
      }
      normalized.push({ name, dosage: '', frequency: '', duration: '' });
      continue;
    }

    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      return { valid: false, message: 'Each medicine entry must be a string or object' };
    }

    const name = typeof entry.name === 'string' ? entry.name.trim() : '';
    if (!name || name.length > 100) {
      return {
        valid: false,
        message: 'Each medicine object must include a name under 100 characters'
      };
    }

    const dosage = typeof entry.dosage === 'string' ? entry.dosage.trim().slice(0, 60) : '';
    const frequency = typeof entry.frequency === 'string' ? entry.frequency.trim().slice(0, 60) : '';
    const duration = typeof entry.duration === 'string' ? entry.duration.trim().slice(0, 60) : '';

    normalized.push({ name, dosage, frequency, duration });
  }

  return { valid: true, value: normalized };
};

/**
 * Validates create medical record fields cleanly.
 */
const validateRecordInput = (body = {}) => {
  const {
    recordType,
    title,
    recordDate,
    doctorOrLabName,
    disease,
    description,
    notes,
    medicines
  } = body;

  if (typeof recordType !== 'string' || !ALLOWED_RECORD_TYPES.has(recordType.trim())) {
    return {
      valid: false,
      message: "recordType is required and must be 'prescription' or 'lab_report'"
    };
  }

  if (typeof title !== 'string' || title.trim().length < 2 || title.trim().length > 150) {
    return {
      valid: false,
      message: 'title is required and must be between 2 and 150 characters'
    };
  }

  if (!recordDate || typeof recordDate !== 'string') {
    return {
      valid: false,
      message: 'recordDate is required in YYYY-MM-DD or ISO date format'
    };
  }

  const parsedDate = new Date(recordDate);
  if (Number.isNaN(parsedDate.getTime())) {
    return {
      valid: false,
      message: 'recordDate must be a valid date'
    };
  }

  if (doctorOrLabName !== undefined && typeof doctorOrLabName !== 'string') {
    return { valid: false, message: 'doctorOrLabName must be a text string' };
  }
  const cleanDoctorOrLab = typeof doctorOrLabName === 'string' ? doctorOrLabName.trim() : '';
  if (cleanDoctorOrLab.length > 120) {
    return { valid: false, message: 'doctorOrLabName cannot exceed 120 characters' };
  }

  if (disease !== undefined && typeof disease !== 'string') {
    return { valid: false, message: 'disease must be a text string' };
  }
  const cleanDisease = typeof disease === 'string' ? disease.trim() : '';
  if (cleanDisease.length > 200) {
    return { valid: false, message: 'disease cannot exceed 200 characters' };
  }

  const rawDescription = description !== undefined ? description : notes;
  if (rawDescription !== undefined && typeof rawDescription !== 'string') {
    return { valid: false, message: 'description must be a text string' };
  }
  const cleanDescription = typeof rawDescription === 'string' ? rawDescription.trim() : '';
  if (cleanDescription.length > 2000) {
    return { valid: false, message: 'description cannot exceed 2000 characters' };
  }

  const medicinesResult = parseMedicinesField(medicines);
  if (!medicinesResult.valid) {
    return { valid: false, message: medicinesResult.message };
  }

  return {
    valid: true,
    data: {
      recordType: recordType.trim(),
      title: title.trim(),
      recordDate: parsedDate,
      doctorOrLabName: cleanDoctorOrLab,
      disease: cleanDisease,
      description: cleanDescription,
      medicines: medicinesResult.value
    }
  };
};

// @desc    Upload prescription or laboratory report
// @route   POST /api/records
// @access  Private
const createRecord = async (req, res) => {
  const uploadedFile = req.file || null;
  let storedGridFsId = null;

  try {
    const { accountOwnerId, patientProfileId } = getScopedPatientContext(req);
    if (!accountOwnerId) {
      if (uploadedFile) await safeUnlinkUpload(uploadedFile.filename);
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!patientProfileId) {
      if (uploadedFile) await safeUnlinkUpload(uploadedFile.filename);
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    const validation = validateRecordInput(req.body);
    if (!validation.valid) {
      if (uploadedFile) await safeUnlinkUpload(uploadedFile.filename);
      return res.status(400).json({
        success: false,
        message: validation.message
      });
    }

    const recordId = new mongoose.Types.ObjectId();
    let fileUrl = '';
    let fileName = '';
    let storageKey = '';
    let fileMimeType = '';
    let fileSizeBytes = 0;

    if (uploadedFile) {
      const isAuthenticFile = await validateFileMagicBytes(uploadedFile.path, uploadedFile.mimetype);
      if (!isAuthenticFile) {
        await safeUnlinkUpload(uploadedFile.filename);
        return res.status(400).json({
          success: false,
          message: 'Uploaded file content does not match its declared file format'
        });
      }

      fileName = path.basename(uploadedFile.originalname || uploadedFile.filename).slice(0, 255);
      fileMimeType = uploadedFile.mimetype;
      fileSizeBytes = Number(uploadedFile.size) || 0;
      fileUrl = `/api/records/${recordId.toString()}/file`;

      // Persist file in MongoDB GridFS when DB is connected; fallback to local disk otherwise
      storedGridFsId = await saveFileToGridFS(uploadedFile.path, {
        filename: fileName,
        contentType: fileMimeType,
        metadata: {
          recordId: recordId.toString(),
          userId: accountOwnerId.toString(),
          accountOwnerId: accountOwnerId.toString(),
          patientProfileId: patientProfileId.toString()
        }
      });

      if (storedGridFsId) {
        await safeUnlinkUpload(uploadedFile.filename);
      } else if (isProductionRuntime()) {
        await safeUnlinkUpload(uploadedFile.filename);
        return res.status(503).json({
          success: false,
          message: 'Document storage service is temporarily unavailable'
        });
      } else {
        storageKey = uploadedFile.filename;
      }
    }

    const record = await MedicalRecord.create({
      _id: recordId,
      accountOwnerId,
      patientProfileId,
      userId: accountOwnerId,
      recordType: validation.data.recordType,
      title: validation.data.title,
      recordDate: validation.data.recordDate,
      doctorOrLabName: validation.data.doctorOrLabName,
      disease: validation.data.disease,
      description: validation.data.description,
      fileName,
      fileUrl,
      storageKey,
      gridFsFileId: storedGridFsId,
      fileMimeType,
      fileSizeBytes,
      medicines: validation.data.medicines
    });

    res.status(201).json({
      success: true,
      message: 'Medical record uploaded successfully',
      data: sanitizeRecordResponse(record)
    });
  } catch (error) {
    if (uploadedFile) {
      await safeUnlinkUpload(uploadedFile.filename);
    }
    if (storedGridFsId) {
      await deleteFileFromGridFS(storedGridFsId);
    }
    logSafeRecordError('Create record failure', error);
    res.status(500).json({
      success: false,
      message: 'Server error uploading medical record'
    });
  }
};

// @desc    Get combined chronological medical history timeline
// @route   GET /api/records?patientProfileId=&type=all&sort=desc&search=
// @access  Private
const getRecords = async (req, res) => {
  try {
    const { accountOwnerId, patientProfileId } = getScopedPatientContext(req);
    if (!accountOwnerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!patientProfileId) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    const rawType = typeof req.query.type === 'string' ? req.query.type.trim() : 'all';
    if (!ALLOWED_QUERY_TYPES.has(rawType)) {
      return res.status(400).json({
        success: false,
        message: "Invalid filter type. Allowed values: 'all', 'prescription', 'lab_report'"
      });
    }

    const rawSort = typeof req.query.sort === 'string' ? req.query.sort.trim().toLowerCase() : 'desc';
    if (rawSort !== 'desc' && rawSort !== 'asc') {
      return res.status(400).json({
        success: false,
        message: "Invalid sort order. Allowed values: 'desc', 'asc'"
      });
    }

    const query = { accountOwnerId, patientProfileId };
    if (rawType !== 'all') {
      query.recordType = rawType;
    }

    const rawSearch = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 100) : '';
    if (rawSearch) {
      const regex = new RegExp(escapeRegex(rawSearch), 'i');
      query.$or = [
        { title: regex },
        { disease: regex },
        { doctorOrLabName: regex },
        { description: regex },
        { 'medicines.name': regex }
      ];
    }

    const sortDir = rawSort === 'asc' ? 1 : -1;
    const records = await MedicalRecord.find(query)
      .sort({ recordDate: sortDir, createdAt: sortDir })
      .lean();

    res.status(200).json({
      success: true,
      data: records.map(sanitizeRecordResponse)
    });
  } catch (error) {
    logSafeRecordError('Fetch records failure', error);
    res.status(500).json({
      success: false,
      message: 'Server error retrieving medical records'
    });
  }
};

// @desc    Get single medical record by ID for active patient profile
// @route   GET /api/records/:id?patientProfileId=
// @access  Private
const getRecordById = async (req, res) => {
  try {
    const { accountOwnerId, patientProfileId } = getScopedPatientContext(req);
    if (!accountOwnerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!patientProfileId) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    const { id } = req.params;
    if (!id || !OBJECT_ID_HEX_REGEX.test(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid medical record ID'
      });
    }

    const record = await MedicalRecord.findOne({
      _id: id,
      accountOwnerId,
      patientProfileId
    }).lean();
    if (!record) {
      return res.status(404).json({
        success: false,
        message: 'Medical record not found'
      });
    }

    res.status(200).json({
      success: true,
      data: sanitizeRecordResponse(record)
    });
  } catch (error) {
    logSafeRecordError('Get record failure', error);
    res.status(500).json({
      success: false,
      message: 'Server error retrieving medical record'
    });
  }
};

// @desc    Retrieve attached document file securely for owning patient profile
// @route   GET /api/records/:id/file?patientProfileId=
// @access  Private
const getRecordFile = async (req, res) => {
  try {
    const { accountOwnerId, patientProfileId } = getScopedPatientContext(req);
    if (!accountOwnerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!patientProfileId) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    const { id } = req.params;
    if (!id || !OBJECT_ID_HEX_REGEX.test(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid medical record ID'
      });
    }

    const record = await MedicalRecord.findOne({
      _id: id,
      accountOwnerId,
      patientProfileId
    })
      .select('+storageKey +gridFsFileId')
      .lean();

    if (!record || (!record.gridFsFileId && !record.storageKey)) {
      return res.status(404).json({
        success: false,
        message: 'Medical record file not found'
      });
    }

    const safeDownloadName = (record.fileName || 'medical-document').replace(/["\r\n]/g, '_');
    const setDocumentHeaders = () => {
      if (record.fileMimeType) {
        res.setHeader('Content-Type', record.fileMimeType);
      }
      res.setHeader('Content-Disposition', `inline; filename="${safeDownloadName}"`);
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    };

    // 1. Prefer GridFS stream when file was stored in MongoDB
    if (record.gridFsFileId) {
      const gridStream = await openGridFSFileStream(record.gridFsFileId);
      if (gridStream) {
        setDocumentHeaders();
        gridStream.on('error', (streamErr) => {
          logSafeRecordError('GridFS stream failure', streamErr);
          if (!res.headersSent) {
            res.status(500).json({
              success: false,
              message: 'Server error streaming medical record file'
            });
          } else {
            res.end();
          }
        });
        return gridStream.pipe(res);
      }
    }

    // 2. Fallback to local uploads directory for local-disk records
    if (record.storageKey) {
      const storedName = path.basename(record.storageKey);
      const resolvedPath = path.resolve(UPLOADS_DIR, storedName);
      if (resolvedPath.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(resolvedPath)) {
        setDocumentHeaders();
        return res.sendFile(resolvedPath);
      }
    }

    return res.status(404).json({
      success: false,
      message: 'Uploaded file is no longer available on this server. Please re-upload the document.'
    });
  } catch (error) {
    logSafeRecordError('Get record file failure', error);
    res.status(500).json({
      success: false,
      message: 'Server error retrieving medical record file'
    });
  }
};

// @desc    Delete a medical record owned by active patient profile
// @route   DELETE /api/records/:id?patientProfileId=
// @access  Private
const deleteRecord = async (req, res) => {
  try {
    const { accountOwnerId, patientProfileId } = getScopedPatientContext(req);
    if (!accountOwnerId) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized'
      });
    }

    if (!patientProfileId) {
      return res.status(404).json({
        success: false,
        message: 'Patient profile not found'
      });
    }

    const { id } = req.params;
    if (!id || !OBJECT_ID_HEX_REGEX.test(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid medical record ID'
      });
    }

    const deleted = await MedicalRecord.findOneAndDelete({
      _id: id,
      accountOwnerId,
      patientProfileId
    }).select('+storageKey +gridFsFileId');

    if (!deleted) {
      return res.status(404).json({
        success: false,
        message: 'Medical record not found'
      });
    }

    if (deleted.gridFsFileId) {
      await deleteFileFromGridFS(deleted.gridFsFileId);
    }
    if (deleted.storageKey) {
      await safeUnlinkUpload(deleted.storageKey);
    }

    res.status(200).json({
      success: true,
      message: 'Record deleted successfully'
    });
  } catch (error) {
    logSafeRecordError('Delete record failure', error);
    res.status(500).json({
      success: false,
      message: 'Server error deleting medical record'
    });
  }
};

module.exports = {
  createRecord,
  getRecords,
  getRecordById,
  getRecordFile,
  deleteRecord,
  parseMedicinesField,
  validateRecordInput,
  sanitizeRecordResponse
};
