# Database schema

## Medicines

Mongoose model `Medicine` resolves to the `medicines` collection. `_id` is the DDInter ID. `genericName` preserves the source display name and `searchName` holds its normalized lowercase lookup form. The collection has the default unique `_id` index and a nonunique `searchName` index for name lookup and prefix autocomplete. The DDInter CSVs supply no brand names or synonyms. The full design and normalization rules are in [the DDI schema](ddi/04-schema.md) and [name standardization notes](ddi/06-name-standardization.md).

## DrugInteractions

Mongoose model `DrugInteraction` resolves to the `druginteractions` collection. `medicineA` and `medicineB` refer to medicine IDs and are stored in ascending canonical order. `severity` is one of `major`, `moderate`, `minor`, or `unknown`. `source` is `DDInter` and `sourceVersion` identifies the inspected CSV snapshot. A unique compound index on `(medicineA, medicineB)` prevents duplicate pairs. The CSVs contain no interaction descriptions. See [the DDI schema](ddi/04-schema.md) and [import report](ddi/05-import-report.md) for counts and provenance.


## Member 1 schema reference

The following specification accompanies the imported Member 1 backend. The DDI sections have been reconciled with the implemented models; Member 1's User/PatientProfile definitions and other members' proposed ownership contracts are retained. Member 3 stores no patient-specific interaction results.

# Database Schema Specification (MongoDB)

This document describes the schema designs for MongoDB collections used in the application, distinguishing **account-level** collections, **shared reference** catalogs, and **patient-scoped** clinical collections.

> **Status Legend:** `users` and `patientprofiles` reflect implemented Mongoose schemas in `backend/models/`. Collections marked **Proposed** define mandatory `accountOwnerId` and `patientProfileId` foreign-key and index contracts for upcoming modules.

---

## 1. Account-Level Collection: `users` (`Implemented`)
Managed by: **Member 1** (`backend/models/User.js`)

Represents the single authenticated account owner. Never represents non-`self` family patients.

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

## 2. Patient Profile Collection: `patientprofiles` (`Implemented`)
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
- `{ accountOwnerId: 1, isActive: 1 }` — Fast lookup for an owner's active vs. archived family profiles.
- `{ accountOwnerId: 1, relationship: 1 }` with `unique: true` and `partialFilterExpression: { relationship: 'self', isActive: true }` — Guarantees at most one active `self` profile per owner.

---

## 3. Shared Reference Catalogs: `medicines` & `druginteractions` (`Implemented`)
Managed by: **Member 3** (Shared Clinical Knowledge Base — **Not patient-scoped**)

These collections contain global pharmacological reference rules and must **never** carry `accountOwnerId` or `patientProfileId` fields, and must **never** be modified or deleted during patient archival or permanent account deletion.

The authoritative implemented fields are:

| Collection/model | Fields and indexes |
| --- | --- |
| medicines / Medicine | `_id`: required DDInter string matching `^DDInter[0-9]+$`; `genericName`: required source display string with trim/whitespace normalization; `searchName`: required shared-normalizer output. Default unique `_id` index; nonunique `{ searchName: 1 }`. |
| druginteractions / DrugInteraction | Generated ObjectId `_id`; required string references `medicineA`, `medicineB` to Medicine; required severity enum `major`, `moderate`, `minor`, `unknown`; required source enum `DDInter`; required sourceVersion 64-character lowercase SHA-256 hash. Unique `{ medicineA: 1, medicineB: 1 }` index. |

Canonical order is ascending binary lexicographic **string** order, not numeric DDInter suffix order. Self pairs are rejected. Model validation and importer use the same canonicalPair helper; direct bulk updates must preserve this invariant. Both models disable the version key and define no timestamps. Neither contains brand/synonym, patient, description or recommendation fields. API description null/descriptionAvailable false are response fields, not stored data. Medicine source identity is its DDInter ID; source/version provenance is stored on interactions.

Pinned snapshot: `be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a`. Verified counts: 1939 medicines; 160235 pairs; major 26914, moderate 96675, minor 6833, unknown 29813. See [final quality evidence](ddi/13-quality-report.md).

---

## 4. Patient-Scoped Clinical Collections (`Proposed` — Ownership Standard)

All patient-specific clinical collections implemented by Members 2, 3, and 4 **must** include both ownership fields:
- `accountOwnerId`: `ObjectId` (`ref: 'User'`, `required: true`, `immutable: true`) — derived from authenticated JWT.
- `patientProfileId`: `ObjectId` (`ref: 'PatientProfile'`, `required: true`, `immutable: true`) — validated to belong to `accountOwnerId` and have `isActive: true` at creation time.

All database reads and mutations must filter by both `accountOwnerId` and `patientProfileId`. Future modules must register cascade cleanup hooks with `ACCOUNT_CASCADE_CLEANUP_HANDLERS` (`backend/controllers/authController.js`) so permanent account deletion (`DELETE /api/auth/account`) removes all patient-owned clinical records atomically within the deletion transaction.

### 4.1 `medicalrecords` Collection (Member 2 — `Proposed`)
```json
{
  "_id": "ObjectId",
  "accountOwnerId": "ObjectId (Ref: 'User', Required, Immutable)",
  "patientProfileId": "ObjectId (Ref: 'PatientProfile', Required, Immutable)",
  "recordType": "String (Enum: ['prescription', 'lab_report'], Required)",
  "title": "String (Required)",
  "recordDate": "Date (Required)",
  "doctorOrLabName": "String",
  "fileUrl": "String (Path or URL to uploaded PDF/image)",
  "fileName": "String",
  "medicines": [
    {
      "name": "String",
      "dosage": "String",
      "frequency": "String",
      "duration": "String"
    }
  ],
  "extractedText": "String (OCR extracted text if applicable)",
  "notes": "String",
  "createdAt": "Date (Default: now)",
  "updatedAt": "Date (Default: now)"
}
```
- **Required Indexes**:
  - `{ accountOwnerId: 1, patientProfileId: 1, recordDate: -1 }`
  - `{ accountOwnerId: 1, patientProfileId: 1, recordType: 1, recordDate: -1 }`

### 4.2 Member 3 checks — stateless; no patientinteractionlogs collection

The earlier proposed persistence schema is superseded by the approved stateless DDI implementation. No patientinteractionlogs model, collection, saved check or alert-history endpoint exists. Do not create one during integration. Current endpoints read only the shared reference catalogs after authentication.

The medicalrecords model in section 4.1 is still absent. Future saved-prescription DDI reads must follow [11-integration-contract.md](ddi/11-integration-contract.md), including verified ownership, self-only scope, provenance and explicit unavailable states. That contract creates no new collection. Dashboard results will be recomputed on demand rather than loaded from persisted interaction logs.

### 4.3 `riskassessments` Collection (Member 4 — `Proposed`)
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
- **Required Indexes**:
  - `{ accountOwnerId: 1, patientProfileId: 1, assessmentDate: -1 }`
