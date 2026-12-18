const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const UPLOADS_DIR = path.resolve(__dirname, '../uploads');
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_MIME_TYPES = {
  'application/pdf': '.pdf',
  'image/jpeg': '.jpg',
  'image/png': '.png'
};

const ALLOWED_EXTENSIONS = new Set(['.pdf', '.jpg', '.jpeg', '.png']);

const ensureUploadsDir = () => {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    try {
      ensureUploadsDir();
      cb(null, UPLOADS_DIR);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    const mappedExt = ALLOWED_MIME_TYPES[file.mimetype] || '.bin';
    const randomId = crypto.randomBytes(12).toString('hex');
    cb(null, `record-${Date.now()}-${randomId}${mappedExt}`);
  }
});

const fileFilter = (req, file, cb) => {
  const ext = path.extname(file.originalname || '').toLowerCase();
  if (!ALLOWED_MIME_TYPES[file.mimetype] || !ALLOWED_EXTENSIONS.has(ext)) {
    const err = new Error('Only PDF, JPG, and PNG files are allowed');
    err.statusCode = 400;
    return cb(err, false);
  }
  cb(null, true);
};

const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: MAX_FILE_SIZE_BYTES,
    files: 1
  }
});

/**
 * Verifies the uploaded file header magic bytes match its declared MIME type
 * to defend against spoofed extensions or Content-Type headers.
 */
const validateFileMagicBytes = async (filePath, mimeType) => {
  const handle = await fs.promises.open(filePath, 'r');
  try {
    const buffer = Buffer.alloc(8);
    const { bytesRead } = await handle.read(buffer, 0, 8, 0);
    if (bytesRead < 4) return false;

    if (mimeType === 'application/pdf') {
      return buffer.subarray(0, 4).toString('ascii') === '%PDF';
    }

    if (mimeType === 'image/jpeg') {
      return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
    }

    if (mimeType === 'image/png') {
      return (
        bytesRead >= 8 &&
        buffer[0] === 0x89 &&
        buffer[1] === 0x50 &&
        buffer[2] === 0x4e &&
        buffer[3] === 0x47 &&
        buffer[4] === 0x0d &&
        buffer[5] === 0x0a &&
        buffer[6] === 0x1a &&
        buffer[7] === 0x0a
      );
    }

    return false;
  } finally {
    await handle.close();
  }
};

/**
 * Safely deletes an uploaded file inside UPLOADS_DIR without allowing path traversal.
 * Returns a structured cleanup status for post-commit cascade tracking.
 */
const safeUnlinkUpload = async (storageKey) => {
  if (!storageKey || typeof storageKey !== 'string') {
    return { status: 'skipped' };
  }
  const basename = path.basename(storageKey);
  if (!basename || basename === '.' || basename === '..') {
    return { status: 'invalid' };
  }

  const targetPath = path.resolve(UPLOADS_DIR, basename);
  if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
    return { status: 'invalid' };
  }

  try {
    await fs.promises.unlink(targetPath);
    return { status: 'deleted' };
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { status: 'missing' };
    }
    const errorName = err?.name || 'Error';
    const errorCode = err?.code ? String(err.code) : '';
    console.error(`[Upload Cleanup Error] ${errorName}`);
    return { status: 'failed', errorName, errorCode };
  }
};

/**
 * Multer middleware wrapper returning structured 400 validation errors.
 */
const uploadRecordFile = (req, res, next) => {
  upload.single('file')(req, res, (err) => {
    if (!err) {
      return next();
    }

    if (err instanceof multer.MulterError) {
      if (err.code === 'LIMIT_FILE_SIZE') {
        return res.status(400).json({
          success: false,
          message: 'Uploaded file exceeds the 10 MB size limit'
        });
      }
      return res.status(400).json({
        success: false,
        message: 'Invalid file upload request'
      });
    }

    return res.status(err.statusCode || 400).json({
      success: false,
      message: err.message || 'Invalid file upload'
    });
  });
};

module.exports = {
  UPLOADS_DIR,
  MAX_FILE_SIZE_BYTES,
  uploadRecordFile,
  validateFileMagicBytes,
  safeUnlinkUpload
};
