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

Do not introduce a custom patient-context HTTP header such as `X-Patient-Profile-Id`. For future patient-scoped endpoints, use the transport appropriate to the endpoint:

| Endpoint category                        | Patient ID transport                                                               | Example                                                             |
| ---------------------------------------- | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| Account-level operations                 | Omit it; use the authenticated `User`                                              | `PATCH /api/auth/archive-account`                                   |
| Shared reference lookups                 | Omit it; reference data is not patient-specific                                    | `GET /api/interactions/medicines/search?q=...`                      |
| Direct patient-profile resources         | URL path parameter                                                                 | `PUT /api/patients/:id`                                             |
| Patient-specific reads and exports       | Query parameter                                                                    | `GET /api/dashboard/summary?patientProfileId=<id>` (implemented); `GET /api/records?patientProfileId=<id>` (**proposed for records**) |
| Patient-specific create/check operations | Request body or multipart form field                                               | `POST /api/records` (**proposed for records**)                      |
| Patient-specific sub-resource updates    | Body where appropriate, or derive from the persisted resource and verify ownership | `PUT /api/records/:id` (**proposed**)                               |

**Current exception:** the implemented Member 2 medical-record endpoints are still scoped by `userId` and do not accept `patientProfileId`. See Section 4.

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
- **Status:** Implemented (patient-profile scoped; medical records integrated for `self` profile).

**Current behavior**

- Requires an explicit `patientProfileId` query parameter validated by `resolvePatientContext()` against the authenticated owner (`accountOwnerId: req.user._id`) and `isActive: true`.
  - Missing `patientProfileId`: `400 Bad Request` (`patientProfileId is required`).
  - Malformed ObjectId: `400 Bad Request` (`Invalid patient profile ID`).
  - Missing, unowned, or archived profile: `404 Not Found` (`Patient profile not found`).
- Returns `data.user` (`{ id, name, email }`) and `data.patient` (`{ _id, name, relationship, age, dateOfBirth, gender, bloodGroup, allergies, chronicConditions }`) sourced from the resolved `PatientProfile`.
- When `patientProfile.relationship === 'self'`, `data.stats` (`totalPrescriptions`, `totalLabReports`, `activeMedicationsCount`) and `data.recentRecords` (up to 5 most recent records) are aggregated from `MedicalRecord` (`userId: owner._id`). For non-`self` family profiles, record counts remain `0` and `recentRecords` remains `[]` until `MedicalRecord` supports `patientProfileId`.
- `drugInteractionsDetected` is `0`, `latestAssessment` is `null` (`assessmentStatus.available: false`), `riskTrend` is `[]`, and `healthRoadmapSummary` is `[]` (`roadmapStatus.available: false`).

---

## 4. Module 2: Medical Record Management

**Status:** Implemented baseline; family-profile integration is not implemented  
**Owner:** Member 2 (`member-2-medical-records`)

**Current ownership model:** Medical records are associated with the authenticated user through `userId`. The current `MedicalRecord` implementation does not contain `accountOwnerId` or `patientProfileId`.

**Integration dependencies**

- **Module 1 (Dashboard):** consumes prescription counts, lab-report counts, medication counts, and recent records for the `self` profile; non-`self` family profiles return `0` / `[]` until `MedicalRecord` supports `patientProfileId`.
- **Module 3 (Drug interactions):** can consume medicine names and dosage details from prescription records after an explicit integration is implemented.
- **Module 4 (Risk and roadmap):** may use longitudinal record fields such as `disease`, `recordDate`, and `description` after the ML integration is implemented.

### 4.1 Upload prescription or lab report

- **Method:** `POST`
- **Endpoint:** `/api/records`
- **Authentication:** Required.
- **Content type:** `multipart/form-data`
- **Status:** Implemented.

**Form fields**

| Field             | Requirement                       | Description                                                                     |
| ----------------- | --------------------------------- | ------------------------------------------------------------------------------- |
| `file`            | Optional/implementation-dependent | PDF, JPG, or PNG document; maximum 10 MB when supplied.                         |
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

**Important:** Do not send `patientProfileId` expecting it to select a family member. The current medical-record implementation does not support that field.

**Response:** `201 Created`

The response contains the created record and its implemented fields, such as `_id`, `userId`, `recordType`, `title`, `recordDate`, `doctorOrLabName`, `disease`, `description`, file metadata/URL when a file is supplied, `medicines`, `createdAt`, and `updatedAt`. It does not return `accountOwnerId` or `patientProfileId`.

Illustrative response shape (optional fields depend on the submitted record):

```json
{
  "success": true,
  "message": "Medical record uploaded successfully",
  "data": {
    "_id": "673d0a...",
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
- **Endpoint:** `/api/records`
- **Authentication:** Required.
- **Status:** Implemented.

**Query parameters**

| Parameter | Values                              | Behavior                                             |
| --------- | ----------------------------------- | ---------------------------------------------------- |
| `type`    | `all`, `prescription`, `lab_report` | Filters by record type; defaults to `all`.           |
| `sort`    | `desc`, `asc`                       | Sorts by `recordDate`; defaults to `desc`.           |
| `search`  | Text                                | Optional search across supported record text fields. |

Records are currently filtered by the authenticated user's `userId`. `patientProfileId` is not currently supported.

**Response:** `200 OK`

```json
{
  "success": true,
  "data": [
    {
      "_id": "673d0a...",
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
- **Endpoint:** `/api/records/:id`
- **Authentication:** Required.
- **Status:** Implemented.

Returns a record belonging to the authenticated user. A record that does not exist or belongs to another user is not disclosed and returns `404`.

### 4.4 Retrieve an uploaded document

- **Method:** `GET`
- **Endpoint:** `/api/records/:id/file`
- **Authentication:** Required.
- **Status:** Implemented.

Streams the stored PDF/JPG/PNG document after verifying that the record belongs to the authenticated user.

### 4.5 Delete a medical record

- **Method:** `DELETE`
- **Endpoint:** `/api/records/:id`
- **Authentication:** Required.
- **Status:** Implemented.

The backend must verify that the record belongs to the authenticated user before deleting it.

**Response:** `200 OK`

```json
{
  "success": true,
  "message": "Record deleted successfully"
}
```

### 4.6 Future family-profile integration

The following changes are **proposed and not implemented**:

- Add a validated `patientProfileId` to record creation.
- Associate each record with both the authenticated account owner and the selected patient profile.
- Add `patientProfileId` filtering to timeline and export endpoints.
- Verify profile ownership and active status before creating, reading, updating, or deleting patient-scoped records.
- Update dashboard and downstream modules to use the same patient-profile scope.

Until this integration is completed, clients must treat the current records API as account-user scoped.

---

## 5. Module 3: Drug-Drug Interaction Detection

**Status:** Interaction service and reference routes implemented; Express application mount pending  
**Branch:** `member3-drug-interaction`

The DDI module currently provides stateless reference-data operations. It does not persist patient interaction alerts, read saved prescriptions, perform allergy assessment, or expose an alerts-history endpoint.

The current medicine search path is `/api/interactions/medicines/search`, not `/api/medicines`. DDInter medicine IDs are strings. Supported severity values are `major`, `moderate`, `minor`, and `unknown`. The downloaded reference data does not provide clinical descriptions or recommendations.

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

### 5.2 DDI reference HTTP API

The router is implemented in `backend/routes/interactionRoutes.js` and the controller in `backend/controllers/interactionController.js`. **The router is not currently mounted in the Express application**, so these paths are not callable until the application mount is added and verified.

All four endpoints use the existing `protect` authentication middleware. Responses use the standard success/error envelope and include the fixed disclaimer as a top-level field.

| Method and path                          | Request                                                                                                | Response data                                                                |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `GET /api/interactions/medicines/search` | Query: `q`, optional `limit`                                                                           | `{ medicines: [{ id, genericName }] }`                                       |
| `POST /api/interactions/resolve`         | `{ "names": ["Abacavir", "Acamprosate"] }`                                                             | `{ medicines, items }`                                                       |
| `POST /api/interactions/check`           | Either `{ "medicineIds": ["DDInter1951", "DDInter20"] }` or `{ "names": ["Abacavir", "Acamprosate"] }` | `{ checked, complete, requiresConfirmation, resolution, unresolved, check }` |
| `GET /api/interactions/meta`             | No body                                                                                                | `{ source, datasetVersion, citation, disclaimer }`                           |

**Validation rules**

- POST arrays accept at most 20 supplied items; each item must be a string.
- Names are trimmed and limited to 100 UTF-16 code units. Blank strings are ignored.
- Search `q` is required, trimmed, and must contain 2–100 characters. `limit` must be an integer from 1 to 20 and defaults to 10.
- Extra fields, invalid types, nested query operators, both/neither `medicineIds` and `names`, and unknown medicine IDs are rejected with `400`.
- The check endpoint returns HTTP `200` with `checked: false`, `complete: false`, and `check: null` when fewer than two medicines can be checked.
- When name resolution is partial, only exact matches are checked. Suggestions are never automatically checked.
- Valid ID input is deduplicated, and pair-check results are deterministic regardless of input order.

**Example successful medicine-search response**

```json
{
  "success": true,
  "message": "Medicine search completed",
  "data": {
    "medicines": [
      {
        "id": "DDInter1",
        "genericName": "Abacavir"
      }
    ]
  },
  "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
}
```

**Example validation-error response**

```json
{
  "success": false,
  "message": "names must be an array of strings.",
  "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
}
```

Missing or invalid credentials return `401`. Unexpected failures return `500` with `Internal server error`. The DDI router's response handling includes the fixed disclaimer.

### 5.3 Application integration requirement

The route mount is pending. When Member 1 integrates the DDI router, the intended mount is:

```javascript
app.use("/api/interactions", require("./routes/interactionRoutes"));
```

The DDI module also provides a scoped error handler for parser errors affecting this route. If adopting the documented DDI error-envelope behavior, mount it after the JSON parser and before the global 404/error handling:

```javascript
app.use("/api/interactions", require("./routes/interactionRoutes").handleError);
```

These are integration instructions, not a statement that the current `server.js` already contains the mounts. Do not add the mounts without coordinating and testing the application integration.

### 5.4 Verification recorded by the DDI module

The DDI task documentation reports:

- 19 service tests passed, including 20 real CSV cross-checks with zero mismatches.
- The 190-pair query used the compound pair index rather than a collection scan.
- 15 API tests covered 108 HTTP requests.
- The recorded full backend test run passed 148 tests across 19 suites.

These are results recorded by the DDI module documentation; rerun the test suite on the merged branch before treating them as current merge verification.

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

1. The authenticated account owner always comes from the verified JWT, never from a client-supplied `accountOwnerId`.
2. The family-profile module is implemented, but the current medical-record module remains `userId`-scoped.
3. The DDI service and reference router are implemented, but the router is not mounted in the current Express application.
4. The DDI reference endpoints are stateless. They do not accept `patientProfileId`, save alerts, or retrieve medicines from medical records.
5. The ML Node.js gateway, persisted assessments, patient-specific roadmap, and PDF exports remain proposed work.
6. A documented future contract must not be described as an implemented endpoint until its route, controller, validation, persistence behavior (where applicable), and tests are present.
7. Re-run tests and integration checks on the merge result. Test results recorded in an individual module's handoff document are not a substitute for verification of the merged branch.
