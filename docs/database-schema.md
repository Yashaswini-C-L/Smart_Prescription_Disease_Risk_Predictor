# Database Schema Specification (MongoDB)

This document describes the schema designs for MongoDB collections used in the application.

## 1. `users` Collection
Managed by: **Member 1**

```json
{
  "_id": "ObjectId",
  "name": "String (Required)",
  "email": "String (Required, Unique, Lowercase)",
  "password": "String (Required, Hashed with bcrypt)",
  "age": "Number (Optional)",
  "gender": "String (Enum: ['male', 'female', 'other'])",
  "bloodGroup": "String (Enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])",
  "contactNumber": "String (Optional)",
  "address": "String (Optional)",
  "allergies": ["String"],
  "chronicConditions": ["String"],
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```

## 2. `medicalrecords` Collection
Managed by: **Member 2**

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId (Ref: 'User', Required, Indexed)",
  "recordType": "String (Enum: ['prescription', 'lab_report'], Required)",
  "title": "String (Required, 2-150 chars)",
  "recordDate": "Date (Required, Indexed)",
  "doctorOrLabName": "String (Optional, max 120 chars)",
  "disease": "String (Optional, Disease / diagnosis info, max 200 chars)",
  "description": "String (Optional, Report description or clinical notes, max 2000 chars)",
  "fileName": "String (Original document filename, max 255 chars)",
  "fileUrl": "String (Secure document storage reference, e.g. /api/records/:id/file)",
  "storageKey": "String (Internal local fallback filename when GridFS is unavailable)",
  "gridFsFileId": "ObjectId (Internal MongoDB GridFS file reference in medicalRecords bucket)",
  "fileMimeType": "String (Enum: ['application/pdf', 'image/jpeg', 'image/png'])",
  "fileSizeBytes": "Number (Max 10485760 bytes / 10 MB)",
  "medicines": [
    {
      "name": "String (Required when medicine entry provided, max 100 chars)",
      "dosage": "String (Optional, max 60 chars)",
      "frequency": "String (Optional, max 60 chars)",
      "duration": "String (Optional, max 60 chars)"
    }
  ],
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```

**Indexes & Validation Notes**:
- Compound timeline index: `{ userId: 1, recordDate: -1, createdAt: -1 }`
- Filtered timeline index: `{ userId: 1, recordType: 1, recordDate: -1 }`
- Files are validated by extension, MIME type, and file header magic bytes (`PDF`, `JPG`, `PNG`) and stored with randomized keys (`storageKey`) never directly exposed without JWT ownership verification.

## 3. `medicines` & `druginteractions` Collection
Managed by: **Member 3**

```json
// druginteractions
{
  "_id": "ObjectId",
  "drugA": "String (Required, Index)",
  "drugB": "String (Required, Index)",
  "severity": "String (Enum: ['Low', 'Moderate', 'High', 'Critical'])",
  "description": "String",
  "recommendation": "String"
}
```

## 4. `riskassessments` Collection
Managed by: **Member 4**

```json
{
  "_id": "ObjectId",
  "userId": "ObjectId (Ref: 'User', Required)",
  "assessmentDate": "Date (Default: now)",
  "inputMetrics": {
    "age": "Number",
    "bmi": "Number",
    "systolicBp": "Number",
    "diastolicBp": "Number",
    "fastingBloodSugar": "Number",
    "cholesterol": "Number"
  },
  "predictedDisease": "String",
  "riskScore": "Number (0 - 100)",
  "riskCategory": "String (Enum: ['Low', 'Moderate', 'High'])",
  "suggestedLabTests": [
    {
      "testName": "String",
      "purpose": "String"
    }
  ],
  "roadmap": {
    "threeMonth": "String",
    "sixMonth": "String",
    "oneYear": "String"
  }
}
```
