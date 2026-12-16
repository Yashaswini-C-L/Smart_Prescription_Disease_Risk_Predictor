# Database Schema Specification (MongoDB)

This document describes the MongoDB collections used in the Smart Prescription & Disease Risk Predictor application. It distinguishes account-level collections, patient-profile collections, shared clinical reference catalogs, and proposed future patient-scoped collections.

**Status Legend:**

- **Implemented** — reflects the current Mongoose models and implementation.
- **Proposed** — describes a future ownership or implementation contract and must not be treated as an existing implementation.

---

## 1. Account-Level Collection: `users` (Implemented)

Managed by: **Member 1** (`backend/models/User.js`)

Represents the single authenticated account owner. It does not represent non-`self` family patients.

```json
{
  "_id": "ObjectId",
  "name": "String (Required, 2-70 chars)",
  "email": "String (Required, Unique, Lowercase, max 254 chars)",
  "password": "String (Required, Hashed with bcrypt, select: false)",
  "age": "Number (0-125, legacy/self sync compatibility)",
  "gender": "String (Enum: ['male', 'female', 'other'], legacy/self sync compatibility)",
  "bloodGroup": "String (Enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])",
  "contactNumber": "String (max 25 chars)",
  "address": "String (max 200 chars)",
  "allergies": ["String"],
  "chronicConditions": ["String"],
  "activePatientCount": "Number (Min: 0, select: false — atomic limit counter for active PatientProfiles)",
  "isActive": "Boolean (Default: true — account archive/reactivation flag)",
  "tokenVersion": "Number (Default: 0, Non-negative integer — invalidated on account archive)",
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```

---

## 2. Patient Profile Collection: `patientprofiles` (Implemented)

Managed by: **Member 1** (`backend/models/PatientProfile.js`)

Represents each individual patient managed by an account owner (`self` plus up to 14 additional active family profiles; 15 active maximum per owner).

```json
{
  "_id": "ObjectId",
  "accountOwnerId": "ObjectId (Ref: 'User', Required, Immutable)",
  "name": "String (Required, 2-70 chars)",
  "relationship": "String (Enum: ['self', 'spouse', 'son', 'daughter', 'parent', 'sibling', 'other'], Default: 'other')",
  "dateOfBirth": "Date (Optional, past date within 125 years)",
  "age": "Number (Optional, 0-125)",
  "gender": "String (Enum: ['male', 'female', 'other'], Default: 'other')",
  "bloodGroup": "String (Enum: ['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'])",
  "contactNumber": "String (Optional, max 25 chars)",
  "address": "String (Optional, max 200 chars)",
  "allergies": ["String (Max 30 items, <= 60 chars each)"],
  "chronicConditions": ["String (Max 30 items, <= 60 chars each)"],
  "isActive": "Boolean (Default: true; 'self' profile cannot be set to false)",
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```

### Indexes & Invariants (`patientprofiles`)

- `{ accountOwnerId: 1, isActive: 1 }` — Fast lookup for an owner's active versus archived family profiles.
- `{ accountOwnerId: 1, relationship: 1 }` with `unique: true` and `partialFilterExpression: { relationship: 'self', isActive: true }` — Guarantees at most one active `self` profile per owner.

---

## 3. Shared Reference Catalogs: `medicines` & `druginteractions` (Implemented)

Managed by: **Member 3** (Shared Clinical Knowledge Base — **Not patient-scoped**).

These collections contain global pharmacological reference data. They must never carry `accountOwnerId` or `patientProfileId` fields and must never be modified or deleted during patient archival or permanent account deletion.

The authoritative implemented fields are:

| Collection/model                       | Fields and indexes                                                                                                                                                                                                                                                                                         |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `medicines` / `Medicine`               | `_id`: required DDInter string matching `^DDInter[0-9]+$`; `genericName`: required source display string with trim/whitespace normalization; `searchName`: required shared-normalizer output. Default unique `_id` index; nonunique `{ searchName: 1 }` index.                                             |
| `druginteractions` / `DrugInteraction` | Generated ObjectId `_id`; required string references `medicineA` and `medicineB` to Medicine; required severity enum `major`, `moderate`, `minor`, `unknown`; required source enum `DDInter`; required `sourceVersion` 64-character lowercase SHA-256 hash. Unique `{ medicineA: 1, medicineB: 1 }` index. |

### Medicine details

- Mongoose model `Medicine` resolves to the `medicines` collection.
- `_id` is the DDInter ID.
- `genericName` preserves the source display name.
- `searchName` holds the normalized lowercase lookup form.
- The collection has the default unique `_id` index and a nonunique `searchName` index for name lookup and prefix autocomplete.
- The DDInter CSV files supply no brand names or synonyms.

### Drug interaction details

- Mongoose model `DrugInteraction` resolves to the `druginteractions` collection.
- `medicineA` and `medicineB` refer to medicine IDs and are stored in ascending canonical order.
- `severity` is one of `major`, `moderate`, `minor`, or `unknown`.
- `source` is `DDInter`.
- `sourceVersion` identifies the inspected CSV snapshot.
- A unique compound index on `(medicineA, medicineB)` prevents duplicate pairs.
- The CSV files contain no interaction descriptions.

### DDI implementation invariants

Canonical order is ascending binary lexicographic **string** order, not numeric DDInter suffix order.

Self-pairs are rejected. Model validation and the importer use the same `canonicalPair` helper. Direct bulk updates must preserve this invariant.

Both models disable the version key and define no timestamps. Neither contains brand/synonym, patient, description, or recommendation fields.

API description `null` and `descriptionAvailable: false` are response fields, not stored data.

Medicine source identity is its DDInter ID; source/version provenance is stored on interactions.

**Pinned snapshot:** `be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a`

**Verified counts:**

- Medicines: 1,939
- Drug interaction pairs: 160,235
- Major: 26,914
- Moderate: 96,675
- Minor: 6,833
- Unknown: 29,813

See [DDI schema](ddi/04-schema.md), [name standardization notes](ddi/06-name-standardization.md), [import report](ddi/05-import-report.md), and [final quality evidence](ddi/13-quality-report.md).

---

## 4. Medical Records Collection: `medicalrecords` (Current Member 2 Implementation)

Managed by: **Member 2**

The current MedicalRecord implementation uses `userId` to associate records with the authenticated account owner. It does not yet use `accountOwnerId` or `patientProfileId` for patient-profile-level ownership.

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

### Indexes & Validation Notes

- Compound timeline index: `{ userId: 1, recordDate: -1, createdAt: -1 }`
- Filtered timeline index: `{ userId: 1, recordType: 1, recordDate: -1 }`
- Files are validated by extension, MIME type, and file header magic bytes (`PDF`, `JPG`, `PNG`).
- Files are stored with randomized keys (`storageKey`) and are never directly exposed without JWT ownership verification.

**Family-profile integration note:** The current MedicalRecord implementation is account-user-scoped. Future patient-profile-level integration must introduce and validate both `accountOwnerId` and `patientProfileId` before records are treated as belonging to individual family profiles.

---

## 5. Patient-Scoped Clinical Collections — Proposed Ownership Standard

This section defines the proposed ownership contract for future patient-specific clinical collections.

When a collection is migrated to patient-profile-level ownership, it must include both fields:

- `accountOwnerId`: `ObjectId` (`ref: 'User'`, `required: true`, `immutable: true`) — derived from the authenticated JWT.
- `patientProfileId`: `ObjectId` (`ref: 'PatientProfile'`, `required: true`, `immutable: true`) — validated to belong to `accountOwnerId` and have `isActive: true` at creation time.

All database reads and mutations must filter by both `accountOwnerId` and `patientProfileId`.

Future modules must register cascade cleanup hooks with `ACCOUNT_CASCADE_CLEANUP_HANDLERS` (`backend/controllers/authController.js`) so permanent account deletion (`DELETE /api/auth/account`) removes all patient-owned clinical records atomically within the deletion transaction.

The ownership standard in this section is a future integration contract. It must not be used to describe the current MedicalRecord implementation until that implementation has been migrated.

### 5.1 Risk Assessments: `riskassessments` (Proposed)

Managed by: **Member 4**

```json
{
  "_id": "ObjectId",
  "accountOwnerId": "ObjectId (Ref: 'User', Required, Immutable)",
  "patientProfileId": "ObjectId (Ref: 'PatientProfile', Required, Immutable)",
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
  },
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```

**Required indexes:**

- `{ accountOwnerId: 1, patientProfileId: 1, assessmentDate: -1 }`

---

## 6. Drug Interaction Checks — Stateless Implementation (Implemented)

Member 3's approved DDI implementation is stateless. It does not persist patient-specific interaction results.

- No `patientinteractionlogs` model or collection exists.
- No saved interaction checks or alert-history endpoint exists.
- Do not create a patient interaction log collection during integration.
- Current endpoints read only the shared reference catalogs after authentication.
- Dashboard interaction results are recomputed on demand rather than loaded from persisted interaction logs.

The earlier proposed persistence schema is superseded by the approved stateless DDI implementation.

The current MedicalRecord implementation must be migrated to patient-profile ownership before saved-prescription DDI reads can reliably operate on individual family profiles.

Future saved-prescription DDI reads must follow [11-integration-contract.md](ddi/11-integration-contract.md), including verified ownership, self-only scope, provenance, and explicit unavailable states. That contract creates no new collection.

---
