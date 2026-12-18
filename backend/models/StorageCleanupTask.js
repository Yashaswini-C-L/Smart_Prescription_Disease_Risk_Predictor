const mongoose = require('mongoose');

/**
 * Durable outbox task for post-commit binary file cleanup (GridFS or disk).
 * Intentionally stores ONLY opaque storage references without PHI or user PII.
 */
const storageCleanupTaskSchema = new mongoose.Schema(
  {
    storageType: {
      type: String,
      enum: ['gridfs', 'disk'],
      required: true
    },
    gridFsFileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null
    },
    storageKey: {
      type: String,
      trim: true,
      default: ''
    },
    status: {
      type: String,
      enum: ['pending', 'failed'],
      default: 'pending'
    },
    attempts: {
      type: Number,
      default: 0,
      min: 0
    },
    nextRetryAt: {
      type: Date,
      default: Date.now
    },
    leaseOwner: {
      type: String,
      trim: true,
      default: ''
    },
    leaseExpiresAt: {
      type: Date,
      default: null
    },
    lastErrorCode: {
      type: String,
      trim: true,
      default: ''
    }
  },
  {
    timestamps: true
  }
);

storageCleanupTaskSchema.index({ status: 1, nextRetryAt: 1, leaseExpiresAt: 1 });

module.exports = mongoose.model('StorageCleanupTask', storageCleanupTaskSchema);
