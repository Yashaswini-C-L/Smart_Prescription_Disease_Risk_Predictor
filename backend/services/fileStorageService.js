const fs = require('fs');
const mongoose = require('mongoose');

const BUCKET_NAME = 'medicalRecords';

const getGridFSBucket = () => {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    return null;
  }
  return new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
    bucketName: BUCKET_NAME
  });
};

/**
 * Streams a validated local file into MongoDB GridFS so documents remain accessible
 * across backend restarts and shared MongoDB Atlas instances.
 */
const saveFileToGridFS = (filePath, { filename, contentType, metadata = {} } = {}) =>
  new Promise((resolve, reject) => {
    const bucket = getGridFSBucket();
    if (!bucket) {
      return resolve(null);
    }

    const uploadStream = bucket.openUploadStream(filename || 'document', {
      contentType: contentType || 'application/octet-stream',
      metadata
    });

    const readStream = fs.createReadStream(filePath);

    readStream.on('error', (err) => {
      uploadStream.destroy(err);
      reject(err);
    });

    uploadStream.on('error', reject);
    uploadStream.on('finish', () => resolve(uploadStream.id));

    readStream.pipe(uploadStream);
  });

/**
 * Opens a GridFS download stream after verifying file existence in the bucket.
 */
const openGridFSFileStream = async (fileId) => {
  const bucket = getGridFSBucket();
  if (!bucket || !fileId) {
    return null;
  }

  const objectId =
    fileId instanceof mongoose.Types.ObjectId
      ? fileId
      : new mongoose.Types.ObjectId(String(fileId));

  const files = await bucket.find({ _id: objectId }).limit(1).toArray();
  if (!files || files.length === 0) {
    return null;
  }

  return bucket.openDownloadStream(objectId);
};

/**
 * Deletes a stored file from GridFS safely without throwing on already-removed entries.
 * Returns a structured cleanup status for post-commit cascade tracking.
 */
const deleteFileFromGridFS = async (fileId) => {
  const bucket = getGridFSBucket();
  if (!bucket || !fileId) {
    return { status: 'skipped' };
  }

  let objectId;
  try {
    objectId =
      fileId instanceof mongoose.Types.ObjectId
        ? fileId
        : new mongoose.Types.ObjectId(String(fileId));
  } catch {
    return { status: 'missing' };
  }

  try {
    await bucket.delete(objectId);
    return { status: 'deleted' };
  } catch (err) {
    if (/FileNotFound/i.test(err?.message || '')) {
      return { status: 'missing' };
    }
    const errorName = err?.name || 'Error';
    const errorCode = err?.code !== undefined ? String(err.code) : '';
    console.error(
      `[GridFS Cleanup Error] ${errorName}${errorCode ? ` (code: ${errorCode})` : ''}`
    );
    return { status: 'failed', errorName, errorCode };
  }
};

module.exports = {
  BUCKET_NAME,
  getGridFSBucket,
  saveFileToGridFS,
  openGridFSFileStream,
  deleteFileFromGridFS
};
