# API Contracts: Smart Prescription & Disease Risk Predictor

This document defines the current REST API behavior and the planned integration contracts for the four modules. It distinguishes implemented endpoints from proposed work. The family-health architecture is documented as the target model, but not every module has been migrated to patient-profile scoping.

> **Status legend**
>
> - **Implemented**: present in the current backend implementation.
> - **Proposed**: an agreed target contract that is not yet implemented.
> - **Implemented, not mounted**: route/controller code exists, but the Express application does not currently expose it.

---

## 1. General Standards

- **Backend base URL**: `http://localhost:5000/api`
- **ML service URL**: `http://localhost:8000`
- **Content type**: `application/json`, except file-upload endpoints, which use `multipart/form-data`.
- **Authentication**: protected endpoints require a JWT in `Authorization: Bearer <token>`.

### 1.1 Standard success envelope

```json
{
  "success": true,
  "message": "Operation successful",
  "data": {}
}
```

Some endpoints omit `message` or return additional top-level fields where their module contract requires them. Follow each endpoint's documented response.

### 1.2 Standard error envelope

```json
{
  "success": false,
  "message": "Error description"
}
```

The DDI reference API additionally returns its fixed clinical disclaimer at the top level on both success and error responses.

---

## 2. Application-Wide Patient Context Architecture

This section defines the intended family-health ownership model. It must not be interpreted as proof that every existing module already supports patient-profile scoping.

### 2.1 Ownership model

- **`User` / account owner**: owns authentication credentials, account lifecycle, account-level settings, and the family profiles. The authenticated account owner is derived from the verified JWT (`req.user._id`).
- **`PatientProfile`**: represents an individual whose health information is managed under an account. Supported relationships are `self`, `spouse`, `son`, `daughter`, `parent`, `sibling`, and `other`. Each profile is owned by a `User` through `accountOwnerId`.
- **Frontend patient context**: the frontend may retain the selected profile ID as `selectedPatientProfileId`, but it must validate that selection against the authenticated user's profiles returned by `GET /api/patients`.

### 2.2 Transport rules for `patientProfileId`

Do not introduce a custom patient-context HTTP header such as `X-Patient-Profile-Id`. For patient-scoped endpoints, use the transport appropriate to the endpoint:

| Endpoint category                        | Patient ID transport                                                               | Example                                                             |
| ---------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Account-level operations                 | Omit it; use the authenticated `User`                                              | `PATCH /api/auth/archive-account`                                   |
| Shared reference lookups                 | Omit it; reference data is not patient-specific                                    | `GET /api/interactions/meta`                      |
| Direct patient-profile resources         | URL path parameter                                                                 | `PUT /api/patients/:id`                                             |
| Patient-specific reads and exports       | Query parameter                                                                    | `GET /api/dashboard/summary?patientProfileId=<id>` (implemented); `GET /api/records?patientProfileId=<id>` (implemented); `GET /api/interactions/prescriptions?patientProfileId=<id>` (implemented) |
| Patient-specific create/check operations | Request body or multipart form field (or query parameter on `POST /api/records`)   | `POST /api/records` (implemented) |
| Patient-specific sub-resource reads/deletes | Query parameter alongside `:id` (and verify `{ accountOwnerId, patientProfileId }`) | `GET /api/records/:id?patientProfileId=<id>`, `DELETE /api/records/:id?patientProfileId=<id>` (implemented) |

Dashboard, medical records and saved-prescription interaction reads use `resolvePatientContext()`. Family profile management uses the authenticated owner and `/api/patients`. The interaction metadata endpoint requires authentication only.

### 2.3 Required validation for future patient-scoped endpoints

After authentication middleware:

1. Derive `accountOwnerId` only from `req.user._id`. Never trust an account owner ID supplied by the client.
2. Validate `patientProfileId` as a 24-character hexadecimal MongoDB ObjectId.
3. Find the profile using both its ID and authenticated owner, and require it to be active:
   `PatientProfile.findOne({ _id: patientProfileId, accountOwnerId, isActive: true })`.
4. Reject missing, unowned, or archived profiles for normal clinical reads, writes, predictions, and report generation.
5. Scope downstream patient-specific reads and writes to the authenticated owner and validated patient profile.
6. Do not present account-level `User` fields as the clinical profile of a different family member.

These rules apply when a module is migrated to patient-profile scoping. They do not change the current behavior of endpoints documented as user-scoped.

### 2.4 Standard patient-context errors for scoped endpoints

| Condition                                            | HTTP status        | Response message                                  |
| ---------------------------------------------------- | ------------------ | ------------------------------------------------- |
| Required `patientProfileId` missing                  | `400 Bad Request`  | `patientProfileId is required`                    |
| Malformed profile ID                                 | `400 Bad Request`  | `Invalid patient profile ID`                      |
| Profile missing, unowned, or archived                | `404 Not Found`    | `Patient profile not found`                       |
| Missing, invalid, expired, or revoked authentication | `401 Unauthorized` | Authentication middleware's authorization message |

---

## 3. Module 1: Authentication, Account Lifecycle and Family Management

**Status:** Implemented  
**Owner:** Member 1 (`family-health-management`)

### 3.1 Register user

- **Method:** `POST`
- **Endpoint:** `/api/auth/register`
- **Scope:** Account-level.
- **Behavior:** Creates a `User` account and its default active `self` `PatientProfile` as part of the registration workflow. The account starts with `activePatientCount: 1`, `isActive: true`, and `tokenVersion: 0`.

**Request body**

```json
{
  "name": "John Doe",
  "email": "john@example.com",
  "password": "SecurePassword123"
}
```

**Response:** `201 Created`

```json
{
  "success": true,
  "message": "User registered successfully",
  "data": {
    "user": {
      "id": "673cf901...",
      "name": "John Doe",
      "email": "john@example.com"
    },
    "token": "jwt_token_string"
  }
}
```

### 3.2 Login user

- **Method:** `POST`
- **Endpoint:** `/api/auth/login`
- **Scope:** Account-level.

**Request body**

```json
{
  "email": "john@example.com",
  "password": "SecurePassword123"
}
```

**Response:** `200 OK`

The response contains `success`, `message`, `data.user`, and `data.token`. The user summary includes the account's available profile fields, such as `id`, `name`, `email`, `age`, `gender`, and `bloodGroup`.

An archived account with a valid password receives `403 Forbidden`:

```json
{
  "success": false,
  "message": "Account is archived. Please reactivate your account to continue."
}
```

### 3.3 Get and update owner profile

- **Methods and endpoints:** `GET /api/auth/profile`, `PUT /api/auth/profile`
- **Authentication:** Required.
- **Scope:** Authenticated account owner.

These endpoints retrieve or update the authenticated owner's `User` document. Editable health fields are synchronized to the owner's active `self` `PatientProfile`.

For non-`self` family profiles, use the patient-profile endpoints in Section 3.5.

### 3.4 Account archive, reactivation and permanent deletion

All operations in this section are account-level.

- **Archive:** `PATCH /api/auth/archive-account` (private). Requires `currentPassword`. Sets `User.isActive` to `false` and increments `tokenVersion`, invalidating existing tokens while preserving patient-profile documents.
- **Reactivate:** `POST /api/auth/reactivate-account` (public and rate-limited). Requires `email` and `password`. Reactivates the account without resetting `tokenVersion`, then returns a new token.
- **Permanently delete:** `DELETE /api/auth/account` (private). Requires `currentPassword` and `confirmation: "DELETE"`. Deletes all patient profiles owned by the account, including archived profiles, and then deletes the user. This operation requires MongoDB transaction support; the endpoint returns `503` when transactions are unavailable.

### 3.5 Family patient-profile management

All endpoints require `Authorization: Bearer <token>`. The owner ID is derived from the verified JWT.

| Method  | Endpoint                    | Behavior                                                                                                                                               |
| ------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `POST`  | `/api/patients`             | Creates an active non-`self` profile. Maximum 15 active profiles per owner.                                                                            |
| `GET`   | `/api/patients`             | Lists the owner's active profiles, with `self` first.                                                                                                  |
| `GET`   | `/api/patients/archived`    | Lists the owner's archived profiles.                                                                                                                   |
| `GET`   | `/api/patients/:id`         | Gets one active profile belonging to the owner.                                                                                                        |
| `PUT`   | `/api/patients/:id`         | Updates an active owned profile. The `self` relationship cannot be changed or assigned to another profile; edits to `self` are synchronized to `User`. |
| `PATCH` | `/api/patients/:id/archive` | Soft-archives an active non-`self` profile and decrements `activePatientCount`. The `self` profile cannot be archived.                                 |
| `PATCH` | `/api/patients/:id/restore` | Restores an archived non-`self` profile if an active profile slot is available.                                                                        |

Successful responses use the standard success envelope. A missing or unowned profile returns `404 Patient profile not found`. Attempts to archive the `self` profile are rejected with `400`.

### 3.6 Dashboard summary

- **Method:** `GET`
- **Endpoint:** `/api/dashboard/summary?patientProfileId=<id>`
- **Authentication:** Required; JWT-protected and rate-limited.
- **Status:** Implemented for the selected active patient profile.

**Current behavior**

- Requires an explicit `patientProfileId` query parameter validated by `resolvePatientContext()` against the authenticated owner (`accountOwnerId: req.user._id`) and `isActive: true`.
  - Missing `patientProfileId`: `400 Bad Request` (`patientProfileId is required`).
  - Malformed ObjectId: `400 Bad Request` (`Invalid patient profile ID`).
  - Missing, unowned, or archived profile: `404 Not Found` (`Patient profile not found`).
- Returns `data.user` (`{ id, name, email }`) and `data.patient` (`{ _id, name, relationship, age, dateOfBirth, gender, bloodGroup, allergies, chronicConditions }`) sourced from the resolved `PatientProfile`.
- `data.stats` (`totalPrescriptions`, `totalLabReports`, `activeMedicationsCount`) and `data.recentRecords` (up to 5 most recent records) are aggregated from `MedicalRecord` strictly scoped by `{ accountOwnerId, patientProfileId }` for every active self or family profile.
- `drugInteractionsDetected` is currently a `0` placeholder, `latestAssessment` is `null` (`assessmentStatus.available: false`), `riskTrend` is `[]`, and `healthRoadmapSummary` is `[]` (`roadmapStatus.available: false`).

**Dashboard interaction card**

`InteractionSummaryCard` requests `GET /api/interactions/summary?patientProfileId=<id>` for the same profile. Ignore the legacy zero in `data.stats.drugInteractionsDetected`. The card uses only the interaction response and distinguishes missing reference data from an empty profile. See Section 5.2.

---

## 4. Module 2: Medical Record Management

**Status:** Implemented with patient-profile isolation through `resolvePatientContext()`.

**Owner:** Member 2 (`member-2-medical-records`, integrated in local `main`)

**Current ownership model:** Every medical record is immutably scoped by both `accountOwnerId` (authenticated `User`) and `patientProfileId` (verified active `PatientProfile` via `resolvePatientContext()`), with `userId` mirrored for migration compatibility. Client-supplied `userId` and `accountOwnerId` are ignored.

**Integration dependencies**

- **Module 1 (Dashboard):** consumes prescription counts, lab-report counts, medication counts, and recent records per `{ accountOwnerId, patientProfileId }` for all active self and family profiles.
- **Module 3 (Drug interactions):** reads `_id`, `recordDate` and `medicines.name` from saved prescriptions for the validated owner and profile.
- **Module 4 (Risk and roadmap):** may use longitudinal record fields such as `disease`, `recordDate`, and `description` after the ML integration is implemented.

### 4.1 Upload prescription or lab report

- **Method:** `POST`
- **Endpoint:** `/api/records` (with `patientProfileId` in query or multipart form field)
- **Authentication:** Required (`protect` + `resolvePatientContext()`).
- **Content type:** `multipart/form-data`
- **Status:** Implemented.

**Form fields**

| Field              | Requirement                       | Description                                                                     |
| ------------------ | --------------------------------- | ------------------------------------------------------------------------------- |
| `patientProfileId` | Required                          | Active 24-hex ObjectId of a `PatientProfile` owned by the authenticated user.   |
| `file`             | Optional/implementation-dependent | PDF, JPG, or PNG document; maximum 10 MB when supplied.                         |
| `recordType`      | Required                          | `prescription` or `lab_report`.                                                 |
| `recordDate`      | Required                          | Date in `YYYY-MM-DD` format.                                                    |
| `title`           | Required                          | Record title, 2–150 characters.                                                 |
| `doctorOrLabName` | Optional                          | Doctor or laboratory name.                                                      |
| `disease`         | Optional                          | Associated disease or condition.                                                |
| `medicines`       | Optional                          | JSON string containing medicine objects.                                        |
| `description`     | Optional                          | Clinical notes or description; `notes` is accepted as an alias where supported. |

Example `medicines` value:

```json
[
  {
    "name": "Metformin",
    "dosage": "500mg",
    "frequency": "Twice daily",
    "duration": "30 days"
  }
]
```

**Patient-context validation:** Missing or malformed `patientProfileId` returns `400`, and an unowned, missing, or archived `patientProfileId` returns `404` (`Patient profile not found`), with any temporary multipart file cleaned up automatically.

**Response:** `201 Created`

The response contains the created record and its implemented fields, including `_id`, `accountOwnerId`, `patientProfileId`, `userId`, `recordType`, `title`, `recordDate`, `doctorOrLabName`, `disease`, `description`, file metadata/URL when a file is supplied, `medicines`, `createdAt`, and `updatedAt`.

Illustrative response shape (optional fields depend on the submitted record):

```json
{
  "success": true,
  "message": "Medical record uploaded successfully",
  "data": {
    "_id": "673d0a...",
    "accountOwnerId": "673cf901...",
    "patientProfileId": "673cfa01...",
    "userId": "673cf901...",
    "recordType": "prescription",
    "title": "Dr. Smith Consultation",
    "recordDate": "2026-11-20T00:00:00.000Z",
    "doctorOrLabName": "City Health Clinic",
    "disease": "Type 2 Diabetes",
    "description": "Follow-up after blood sugar test",
    "fileName": "prescription.pdf",
    "fileUrl": "/api/records/673d0a.../file",
    "fileMimeType": "application/pdf",
    "fileSizeBytes": 42180,
    "medicines": [
      {
        "name": "Metformin",
        "dosage": "500mg",
        "frequency": "Twice daily",
        "duration": "30 days"
      }
    ],
    "createdAt": "2026-11-20T10:00:00.000Z",
    "updatedAt": "2026-11-20T10:00:00.000Z"
  }
}
```

### 4.2 Get medical-record timeline

- **Method:** `GET`
- **Endpoint:** `/api/records?patientProfileId=<id>`
- **Authentication:** Required (`protect` + `resolvePatientContext()`).
- **Status:** Implemented.

**Query parameters**

| Parameter          | Values                              | Behavior                                                     |
| ------------------ | ----------------------------------- | ------------------------------------------------------------ |
| `patientProfileId` | Required 24-hex ObjectId            | Scopes records strictly to the verified active profile.      |
| `type`             | `all`, `prescription`, `lab_report` | Filters by record type; defaults to `all`.                   |
| `sort`             | `desc`, `asc`                       | Sorts by `recordDate`; defaults to `desc`.                   |
| `search`           | Text                                | Optional search across supported record text fields.         |

Records are strictly filtered by `{ accountOwnerId, patientProfileId }`.

**Response:** `200 OK`

```json
{
  "success": true,
  "data": [
    {
      "_id": "673d0a...",
      "accountOwnerId": "673cf901...",
      "patientProfileId": "673cfa01...",
      "userId": "673cf901...",
      "recordType": "prescription",
      "recordDate": "2026-11-20T00:00:00.000Z",
      "title": "Cardiology Visit",
      "disease": "Hypertension",
      "medicines": [
        {
          "name": "Aspirin",
          "dosage": "75mg",
          "frequency": "Once daily",
          "duration": "30 days"
        }
      ],
      "fileName": "sample.pdf",
      "fileUrl": "/api/records/673d0a.../file"
    }
  ]
}
```

### 4.3 Get an individual medical record

- **Method:** `GET`
- **Endpoint:** `/api/records/:id?patientProfileId=<id>`
- **Authentication:** Required (`protect` + `resolvePatientContext()`).
- **Status:** Implemented.

Returns a record scoped to `{ _id, accountOwnerId, patientProfileId }`. A record that does not exist or belongs to another owner or another patient profile returns `404`.

### 4.4 Retrieve an uploaded document

- **Method:** `GET`
- **Endpoint:** `/api/records/:id/file?patientProfileId=<id>`
- **Authentication:** Required (`protect` + `resolvePatientContext()`).
- **Status:** Implemented.

Streams the stored PDF/JPG/PNG document after verifying `{ _id, accountOwnerId, patientProfileId }`. Cross-profile or cross-owner file access returns `404`.

### 4.5 Delete a medical record

- **Method:** `DELETE`
- **Endpoint:** `/api/records/:id?patientProfileId=<id>`
- **Authentication:** Required (`protect` + `resolvePatientContext()`).
- **Status:** Implemented.

The backend verifies `{ _id, accountOwnerId, patientProfileId }` before deleting the record and any GridFS/disk file. Cross-profile or cross-owner deletion returns `404`.

**Response:** `200 OK`

```json
{
  "success": true,
  "message": "Record deleted successfully"
}
```

### 4.6 Legacy migration & pending follow-up work

- **Legacy migration:** `backend/scripts/migrateMedicalRecordsToSelfProfiles.js` (dry-run by default; `--apply` assigns legacy records lacking `patientProfileId` only to the owner's active `self` profile).
- **Pending follow-ups:** Account-deletion cascade cleanup (`ACCOUNT_CASCADE_CLEANUP_HANDLERS` specification in `docs/account-deletion-cascade-cleanup.md`) and optional DDInter `medicineId` metadata alignment with Module 3.

---

## 5. Module 3: Drug-Drug Interaction Detection

**Status:** Mounted at `/api/interactions` with the DDI error adapter before the global handlers.

**Owner:** Member 3 (`member-3-drug-interactions`)

The protected page at `/interactions` and the dashboard use the same read-only analysis. There is no stored alerts history.

DDInter IDs are strings. Severity is `major`, `moderate`, `minor` or `unknown`. The data has no clinical descriptions.

### 5.1 Interaction-checking service

Implemented as CommonJS exports in `backend/services/ddi/interactionChecking.js`. This service module itself does not add an HTTP endpoint.

- `checkInteractionsByIds(medicineIds)` accepts 2–20 distinct confirmed DDInter IDs, deduplicates them, and checks canonical medicine pairs.
- It returns checked medicines, severity-sorted interactions, a four-category summary, pair counts, source/version/citation metadata, and a disclaimer.
- `checkInteractionsByNames(inputs)` uses the existing name resolver and checks only exact matched items.
- Name resolution can return `complete`, `partial`, or `not_checked` status. Suggestions are not automatically included in an interaction check.
- Unknown severity means an interaction is recorded but its severity is not classified.
- A missing pair means only that no interaction was found in this database; it does not establish that the combination is safe.
- The service is read-only and does not store patient data or create collections.

**Fixed disclaimer**

> Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice.

### 5.2 Saved-prescription HTTP API

The mounted router uses `protect`, `apiLimiter` and `resolvePatientContext()` for both prescription GETs. Pass the selected profile as the required query parameter `patientProfileId` (24 hex characters). No request body or account selector is accepted. The middleware checks ownership and active status before either query. Success responses include `{ success: true, message, data, disclaimer }`. Failures include `{ success: false, message, disclaimer }`. Cache policy is no-store. No results are persisted.

- `GET /api/interactions/prescriptions?patientProfileId=<id>&page=1&limit=20` reads newest first by recordDate descending then _id descending. Page starts at 1. Limit defaults to 20 and accepts 1–20. For keyset navigation, replace page with the preceding nextCursor. The opaque base64url cursor contains the last recordDate and id. Ownership is always reapplied. Numbered pages use offsets and may shift when records change.
- History data contains patientProfileId, label, note, analysisStatus, datasetReason, totalPrescriptions, prescriptions, batch.batchLimit, and pagination with page (null for cursor reads), limit, total, totalPages, returned, hasMore and nextCursor. A page beyond the end has an empty list. Check total before declaring an empty profile.
- `GET /api/interactions/summary?patientProfileId=<id>` uses SUMMARY_WINDOW = 20 in interactionController.js. No page parameters. Returns the same common fields and recent prescriptions, plus computedAt, boundedToLatest, truncated, hasMorePrescriptions, prescriptionsAnalyzed, prescriptionsNotChecked, prescriptionsWithInteractions, severityTotals and highestSeverity. No pagination object. The total counts all saved prescriptions. The analyzed count includes complete and partial checks in the recent window only. Singletons and records above 20 unique matches are skipped, counted separately and never silently shortened. Each occurrence of a pair on separate prescriptions contributes independently.
- `GET /api/interactions/meta` requires authentication and returns reference attribution without a patient selector. Catalog search and manual checking remain disabled on the patient router.

The label is “Interactions found in saved prescriptions”. The note is “Based on saved prescriptions. This does not confirm that you are currently taking these medicines.”

HTTP 200 states are available, empty (no saved prescriptions), or unavailable (reference data missing or inconsistent). Unavailable returns a datasetReason, no findings, and null summary counts and computedAt. Health checks compare 1,939 medicines, 160,235 pairs and matching DDInter source/version counts. They do not replace the import verifier. Invalid parameters return 400, missing/expired authentication 401, missing/foreign/archived profiles 404, rate limiting 429 and unexpected source errors generic 500. An unsuccessful read never implies no interactions.

Each saved prescription is analyzed independently for the selected active patient profile. Interactions across different prescriptions are not detected. No medicines are pooled across people. Saved is not the same as currently taken. Only generic names are supported. Brand names are not matched. There is no brand-to-generic mapping. Unrecognized and ambiguous names are shown as “not checked”. Only exact standardized matches enter pair checks. DDInter provides severity only, with no descriptions.

The single inclusion rule is `prescriptionFilter(accountOwnerId, patientProfileId)` in `backend/services/ddi/prescriptionSource.js`. Both history and summary use this filter for counts and reads. Keep both ownership predicates mandatory. If a reliable active-status field is agreed later, add the eligibility predicate there. Never infer activity from the record date or free-text duration.

See [source contract](ddi/11-integration-contract.md) and [dashboard integration](../handoff.md#dashboard-integration).

---

## 6. Module 4: Disease Risk and Health Roadmap

**Status:** Proposed Node.js integration; FastAPI heuristic stub only  
**Owner:** Member 4 (`member-4-ml-roadmap`)

The Node.js `/api/risk-assessments` endpoints and persistence layer are not yet implemented.

### 6.1 FastAPI prediction stub

- **Method:** `POST`
- **Service endpoint:** `http://localhost:8000/predict`
- **Status:** Heuristic stub; not a validated clinical prediction model.
- **Design boundary:** The FastAPI service should remain a stateless inference service. The Node.js gateway should validate the authenticated patient context and send sanitized feature values. The ML service should not query MongoDB directly or trust client-supplied owner IDs.

**Illustrative request body**

```json
{
  "age": 52,
  "gender": "male",
  "bmi": 28.4,
  "systolicBp": 138,
  "diastolicBp": 88,
  "fastingBloodSugar": 126,
  "cholesterol": 210,
  "smoking": false,
  "familyHistory": true
}
```

This is an interface example, not a claim that the model is clinically validated or that its output is suitable for diagnosis.

### 6.2 Node.js gateway: run and save risk assessment

- **Method:** `POST`
- **Endpoint:** `/api/risk-assessments`
- **Status:** Proposed; not implemented.
- **Authentication:** Required.

**Proposed request body**

```json
{
  "patientProfileId": "673cf902...",
  "inputMetrics": {
    "bmi": 28.4,
    "systolicBp": 138,
    "diastolicBp": 88,
    "fastingBloodSugar": 126,
    "cholesterol": 210,
    "smoking": false,
    "familyHistory": true
  }
}
```

**Proposed behavior**

1. Validate `patientProfileId` against the authenticated account owner and require an active profile.
2. Source authoritative age, gender, and profile context from the validated patient profile.
3. Validate and sanitize submitted measurements.
4. Call the FastAPI `/predict` endpoint.
5. Persist the result with both account-owner and patient-profile references.
6. Clearly identify the result as an estimate and avoid presenting an unvalidated heuristic as a clinical diagnosis.

**Illustrative response:** `201 Created`

```json
{
  "success": true,
  "message": "Risk assessment saved successfully",
  "data": {
    "_id": "673d...",
    "accountOwnerId": "673cf901...",
    "patientProfileId": "673cf902...",
    "createdAt": "2026-11-24T10:00:00.000Z"
  }
}
```

### 6.3 Risk-assessment and roadmap history

- **Method:** `GET`
- **Endpoint:** `/api/risk-assessments?patientProfileId=<id>`
- **Status:** Proposed; not implemented.
- **Authentication:** Required.

The future endpoint must validate the active patient profile and return only assessments and roadmap milestones belonging to the authenticated owner and that patient profile.

---

## 7. Clinical Reports and PDF Exports

**Status:** Proposed; not implemented

**Proposed endpoint patterns**

- `GET /api/reports/summary/pdf?patientProfileId=<id>`
- Alternatively, `POST /api/reports/export` with `{ "patientProfileId": "<id>" }`.

**Requirements**

- Require authentication and validate the active patient profile against the authenticated account owner.
- Populate report demographics and clinical profile details from the validated `PatientProfile`, not from `req.user` when a family member is selected.
- Aggregate records, DDI information, and risk assessments only after those modules support patient-profile ownership.
- Do not export another owner's data or archived-profile data through normal clinical report endpoints.

---

## 8. Integration Notes and Source-of-Truth Rules

1. The authenticated account owner always comes from the verified JWT (`req.accountOwnerId`), never from a client-supplied `accountOwnerId` or `userId`.
2. The dashboard, records and interaction reads validate the active profile and its owner with `resolvePatientContext()`.
3. Use the dedicated DDI summary for the dashboard and the paginated endpoint for older prescriptions.
4. The patient router exposes no manual medicine search, resolution or check endpoint.
5. The ML Node.js gateway, persisted assessments, patient-specific roadmap, and PDF exports remain proposed work.
6. A documented future contract must not be described as an implemented endpoint until its route, controller, validation, persistence behavior (where applicable), and tests are present.
7. Re-run tests and integration checks on the merge result. Test results recorded in an individual module's handoff document are not a substitute for verification of the merged branch.
