const mongoose = require('mongoose');

const medicineItemSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Medicine name is required'],
      trim: true,
      maxlength: [100, 'Medicine name cannot exceed 100 characters']
    },
    dosage: {
      type: String,
      trim: true,
      default: '',
      maxlength: [60, 'Dosage cannot exceed 60 characters']
    },
    frequency: {
      type: String,
      trim: true,
      default: '',
      maxlength: [60, 'Frequency cannot exceed 60 characters']
    },
    duration: {
      type: String,
      trim: true,
      default: '',
      maxlength: [60, 'Duration cannot exceed 60 characters']
    }
  },
  { _id: false }
);

const medicalRecordSchema = new mongoose.Schema(
  {
    accountOwnerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: [true, 'Account owner ID is required'],
      immutable: true,
      index: true
    },
    patientProfileId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'PatientProfile',
      required: [true, 'Patient profile ID is required'],
      immutable: true,
      index: true
    },
    // Legacy compatibility reference; new records mirror accountOwnerId here.
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      index: true
    },
    recordType: {
      type: String,
      enum: {
        values: ['prescription', 'lab_report'],
        message: '{VALUE} is not a supported record type'
      },
      required: [true, 'Record type is required']
    },
    title: {
      type: String,
      required: [true, 'Record title is required'],
      trim: true,
      minlength: [2, 'Title must be at least 2 characters long'],
      maxlength: [150, 'Title cannot exceed 150 characters']
    },
    recordDate: {
      type: Date,
      required: [true, 'Record date is required']
    },
    doctorOrLabName: {
      type: String,
      trim: true,
      default: '',
      maxlength: [120, 'Doctor or laboratory name cannot exceed 120 characters']
    },
    disease: {
      type: String,
      trim: true,
      default: '',
      maxlength: [200, 'Disease information cannot exceed 200 characters']
    },
    description: {
      type: String,
      trim: true,
      default: '',
      maxlength: [2000, 'Report description cannot exceed 2000 characters']
    },
    fileName: {
      type: String,
      trim: true,
      default: '',
      maxlength: [255, 'Original filename cannot exceed 255 characters']
    },
    fileUrl: {
      type: String,
      trim: true,
      default: ''
    },
    storageKey: {
      type: String,
      trim: true,
      default: '',
      select: false
    },
    gridFsFileId: {
      type: mongoose.Schema.Types.ObjectId,
      default: null,
      select: false
    },
    fileMimeType: {
      type: String,
      enum: {
        values: ['', 'application/pdf', 'image/jpeg', 'image/png'],
        message: '{VALUE} is not a supported document MIME type'
      },
      default: ''
    },
    fileSizeBytes: {
      type: Number,
      min: [0, 'File size cannot be negative'],
      max: [10 * 1024 * 1024, 'File size cannot exceed 10 MB'],
      default: 0
    },
    medicines: {
      type: [medicineItemSchema],
      default: []
    }
  },
  {
    timestamps: true
  }
);

medicalRecordSchema.pre('validate', function () {
  if (!this.userId && this.accountOwnerId) {
    this.userId = this.accountOwnerId;
  }
});

medicalRecordSchema.index({ accountOwnerId: 1, patientProfileId: 1, recordDate: -1, createdAt: -1 });
medicalRecordSchema.index({ accountOwnerId: 1, patientProfileId: 1, recordType: 1, recordDate: -1 });
medicalRecordSchema.index({ userId: 1, recordDate: -1, createdAt: -1 });

module.exports = mongoose.model('MedicalRecord', medicalRecordSchema);
