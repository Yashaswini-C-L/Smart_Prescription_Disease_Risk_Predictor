# API Contracts: Smart Prescription & Disease Risk Predictor

This document outlines the standard REST API contracts across all four modules, including the **canonical Patient Context architecture** for owner-managed family health management.

> **Status Legend:** Endpoints marked **Implemented** reflect live backend behavior in this repository. Sections marked **Proposed (Member 2 / 3 / 4 / Phase B)** define required integration contracts for upcoming work and must not be treated as already implemented.

---

## 1. General Standards
- **Base URL**: `http://localhost:5000/api`
- **ML Service URL**: `http://localhost:8000`
- **Content-Type**: `application/json` (or `multipart/form-data` for file uploads)
- **Authentication**: JWT Bearer Token in `Authorization` header (`Bearer <token>`) for protected routes.

### Standard Response Envelope
```json
{
  "success": true,
  "message": "Operation successful description",
  "data": {}
}
```

### Standard Error Envelope
```json
{
  "success": false,
  "message": "Error description here"
}
```

---

## 2. Canonical Application-Wide Patient Context Contract

### 2.1 Core Ownership Model
- **`User` (`accountOwnerId`)**: Authentication credentials, account lifecycle (`isActive`, `tokenVersion`), profile limit counter (`activePatientCount`), and account-level settings. Derived **exclusively** from the verified JWT (`req.user._id`).
- **`PatientProfile` (`patientProfileId`)**: Individual clinical profile (`self`, `spouse`, `son`, `daughter`, `parent`, `sibling`, `other`) owned by a `User` (`accountOwnerId`).
- **Frontend Source of Truth**: `PatientContext` (`selectedPatientProfileId` persisted in `localStorage` and validated against `GET /api/patients`).

### 2.2 Transport Rules for `patientProfileId`
Do **not** introduce a custom patient-context HTTP header (such as `X-Patient-Profile-Id`). Communicate `patientProfileId` explicitly per endpoint contract:

| Endpoint Category | `patientProfileId` Transport | Example |
| :--- | :--- | :--- |
| **Account-level operations** (`/api/auth/*`) | **Omitted** (uses authenticated JWT `User`) | `PATCH /api/auth/archive-account`, `DELETE /api/auth/account` |
| **Shared reference lookups** (medicine catalog, general drug-interaction reference rules) | **Omitted** (non-patient reference data) | `GET /api/interactions/medicines/search?q=...` *(Implemented; mount pending)* |
| **Direct PatientProfile resource endpoints** (`/api/patients/:id*`) | `:id` **URL path parameter** | `PUT /api/patients/:id`, `PATCH /api/patients/:id/archive` |
| **Patient-specific `GET` endpoints & exports/PDF reports** | `?patientProfileId=<id>` **query parameter** | `GET /api/records?patientProfileId=<id>` *(Proposed)* |
| **Patient-specific `POST` create/check endpoints** | `patientProfileId` in **request body** (or multipart form field) | `POST /api/records`, `POST /api/risk-assessments` *(Proposed)* |
| **Patient-specific `PUT` / `PATCH` sub-resource endpoints** | `patientProfileId` in body where appropriate, or derived & ownership-verified from the persisted resource | `PUT /api/records/:id` *(Proposed)* |

### 2.3 Mandatory Backend Ownership Validation
Every patient-specific endpoint must enforce the following validation chain after `protect` middleware:
1. Extract `accountOwnerId` strictly from `req.user._id` (never trust `accountOwnerId` in request body/query).
2. Validate `patientProfileId` as a strict 24-character hexadecimal MongoDB ObjectId (`/^[a-fA-F0-9]{24}$/`).
3. Query `PatientProfile.findOne({ _id: patientProfileId, accountOwnerId, isActive: true })`.
   - Archived profiles (`isActive: false`) must be rejected on normal clinical reads, writes, predictions, and report generation.
4. Scope all downstream clinical database queries and writes to both `{ accountOwnerId, patientProfileId }`.
5. Never return data from `req.user` (`User`) as clinical patient data when a family member `PatientProfile` is targeted.

### 2.4 Standard Patient Context Errors
| Condition | HTTP Status | Standard Response |
| :--- | :--- | :--- |
| Missing `patientProfileId` (on endpoints requiring it) | `400 Bad Request` | `{ "success": false, "message": "patientProfileId is required" }` |
| Malformed `patientProfileId` (not 24-char hex ObjectId) | `400 Bad Request` | `{ "success": false, "message": "Invalid patient profile ID" }` |
| Missing, unowned (cross-owner), or archived `PatientProfile` (`isActive: false`) | `404 Not Found` | `{ "success": false, "message": "Patient profile not found" }` |
| Unauthenticated, expired, version-mismatched JWT, or archived `User` account | `401 Unauthorized` | `{ "success": false, "message": "Not authorized..." }` |

---

## 3. Module 1: Authentication, Account Lifecycle & Family Management (Member 1 — Implemented)
- Owner: **Member 1** (`family-health-management`)

### 3.1 Register User (`Implemented`, Account-Level)
- **Method**: `POST`
- **Endpoint**: `/api/auth/register`
- **Behavior**: Creates a `User` (`activePatientCount: 1`, `isActive: true`, `tokenVersion: 0`) and one active default `self` `PatientProfile` atomically.
- **Request Body**:
  ```json
  {
    "name": "John Doe",
    "email": "john@example.com",
    "password": "SecurePassword123"
  }
  ```
- **Response** (`201 Created`):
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

### 3.2 Login User (`Implemented`, Account-Level)
- **Method**: `POST`
- **Endpoint**: `/api/auth/login`
- **Request Body**: `{ "email": "john@example.com", "password": "SecurePassword123" }`
- **Response** (`200 OK`): `{ "success": true, "message": "Login successful", "data": { "user": { "id": "673cf901...", "name": "John Doe", "email": "john@example.com", "age": null, "gender": "other", "bloodGroup": null }, "token": "jwt_token_string" } }`
- **Archived Account** (`403 Forbidden`, only after valid password): `{ "success": false, "message": "Account is archived. Please reactivate your account to continue." }`

### 3.3 Get / Update Owner Profile (`Implemented`, Account-Level + Self Sync)
- **Methods & Endpoints**: `GET /api/auth/profile`, `PUT /api/auth/profile`
- **Headers**: `Authorization: Bearer <token>`
- **Behavior**: Retrieves or updates the authenticated owner's `User` document and synchronizes editable health fields to the owner's active `self` `PatientProfile`.
- **Note**: For editing non-`self` family profiles (and PatientContext-scoped editing), use `/api/patients/:id`.

### 3.4 Account Archive, Self-Reactivation & Permanent Deletion (`Implemented`, Account-Level)
- `PATCH /api/auth/archive-account` (`Private`): Body `{ "currentPassword": "..." }`. Sets `User.isActive = false`, increments `tokenVersion`, immediately rejects active JWTs, and preserves all `PatientProfile` records.
- `POST /api/auth/reactivate-account` (`Public`, strictly rate-limited): Body `{ "email": "...", "password": "..." }`. Restores `User.isActive = true` without resetting `tokenVersion` and returns `{ "success": true, "message": "Account reactivated successfully", "data": { "user": { ... }, "token": "..." } }`.
- `DELETE /api/auth/account` (`Private`, requires active MongoDB transaction): Body `{ "currentPassword": "...", "confirmation": "DELETE" }`. Permanently deletes all owned `PatientProfile` documents (active and archived) and the `User` document. Returns `503` if transactions are unavailable.

### 3.5 Family PatientProfile Management (`Implemented`, Patient-Scoped)
All endpoints require `Authorization: Bearer <token>` and derive `accountOwnerId` exclusively from JWT:
- `POST /api/patients` (`201 Created`): Creates an active non-`self` `PatientProfile` (max `15` active profiles per owner). Returns `{ "success": true, "message": "Patient profile created successfully", "data": { "patient": { ... } } }`.
- `GET /api/patients` (`200 OK`): Returns owner's active profiles (`isActive: true`, `self` first): `{ "success": true, "data": { "patients": [ ... ] } }`.
- `GET /api/patients/archived` (`200 OK`): Returns owner's archived profiles (`isActive: false`): `{ "success": true, "data": { "patients": [ ... ] } }`.
- `GET /api/patients/:id` (`200 OK`): Returns a single active owned profile, or `404` `'Patient profile not found'`.
- `PUT /api/patients/:id` (`200 OK`): Updates an active owned profile (cannot change `self` relationship or assign `self`; syncs `self` edits to `User`).
- `PATCH /api/patients/:id/archive` (`200 OK`): Soft-archives a non-`self` active profile (`isActive: false`) and decrements `activePatientCount`. Rejects `self` with `400`.
- `PATCH /api/patients/:id/restore` (`200 OK`): Atomically reserves an active slot (`< 15`) and restores an archived non-`self` profile (`isActive: true`).

### 3.6 Get Dashboard Summary (`Implemented Baseline` + `Phase B Target`)
- **Method**: `GET`
- **Current Implemented Endpoint**: `/api/dashboard/summary`
- **Headers**: `Authorization: Bearer <token>` (Rate-limited & JWT-protected)
- **Current Implemented Behavior**:
  - Reads `req.user` (`User`) only (no `patientProfileId` parameter yet).
  - `stats` fields (`totalPrescriptions`, `totalLabReports`, `activeMedicationsCount`, `drugInteractionsDetected`) default to `0` and `recentRecords` is `[]` until Members 2 and 3 integrate their modules.
  - `latestAssessment` is `null`, `riskTrend` is `[]`, and `assessmentStatus.available` is `false` until Member 4's ML prediction module generates a validated assessment.
  - `healthRoadmapSummary` is `[]` and `roadmapStatus.available` is `false` until a personalized monitoring roadmap is generated.
- **Current Implemented Response** (`200 OK`):
  ```json
  {
    "success": true,
    "data": {
      "user": {
        "id": "673cf901...",
        "name": "John Doe",
        "email": "john@example.com",
        "age": null,
        "gender": "other",
        "bloodGroup": "O+",
        "allergies": [],
        "chronicConditions": []
      },
      "stats": {
        "totalPrescriptions": 0,
        "totalLabReports": 0,
        "activeMedicationsCount": 0,
        "drugInteractionsDetected": 0
      },
      "latestAssessment": null,
      "assessmentStatus": {
        "available": false,
        "message": "No disease risk assessment has been generated yet."
      },
      "riskTrend": [],
      "recentRecords": [],
      "healthRoadmapSummary": [],
      "roadmapStatus": {
        "available": false,
        "message": "No personalized health roadmap has been generated yet."
      }
    }
  }
  ```
- **Proposed Update (Phase B — Not Yet Implemented)**:
  - Update endpoint to accept `GET /api/dashboard/summary?patientProfileId=<id>` (defaulting to the owner's active `self` profile when omitted for backward compatibility).
  - Validate `patientProfileId` against JWT `accountOwnerId` and `isActive: true` (`400` invalid ID, `404` archived/unowned/missing).
  - Return the selected `PatientProfile` details (`patient` summary + aligned demographics, allergies, chronic conditions) and scope future KPI stats, `recentRecords`, `latestAssessment`, `riskTrend`, and `healthRoadmapSummary` exclusively to `{ accountOwnerId, patientProfileId }`.

---

## 4. Module 2: Medical Records, Prescriptions & History (Member 2 — Proposed)
- Status: **Not yet implemented** (Target Branch: `member-2-records`)
- **Required Scoping**: Every medical record, prescription, uploaded document, and timeline entry must belong to both `accountOwnerId` (from JWT) and a validated active `patientProfileId`.

### 4.1 Upload Prescription / Lab Report (`Proposed`)
- **Method**: `POST`
- **Endpoint**: `/api/records`
- **Headers**: `Authorization: Bearer <token>`, `Content-Type: multipart/form-data`
- **Form Data**:
  - `patientProfileId` (**Required**): Active `PatientProfile` ID owned by authenticated user
  - `file`: (binary document: PDF, JPG, PNG)
  - `recordType`: `"prescription"` | `"lab_report"`
  - `recordDate`: `"YYYY-MM-DD"`
  - `title`: `"Dr. Smith Consultation"`
  - `doctorOrLabName`: `"City Health Clinic"`
  - `medicines`: JSON string of medicines `[{"name": "Metformin", "dosage": "500mg"}]`
  - `notes`: `"Follow-up after blood sugar test"`
- **Response** (`201 Created`):
  ```json
  {
    "success": true,
    "message": "Medical record uploaded successfully",
    "data": {
      "_id": "673d0a...",
      "accountOwnerId": "673cf901...",
      "patientProfileId": "673cf902...",
      "recordType": "prescription",
      "recordDate": "2026-11-20T00:00:00.000Z",
      "fileUrl": "/uploads/prescription-123.pdf"
    }
  }
  ```

### 4.2 Get Medical Records Timeline (`Proposed`)
- **Method**: `GET`
- **Endpoint**: `/api/records?patientProfileId=<id>&type=all&sort=desc`
- **Headers**: `Authorization: Bearer <token>`
- **Requirements**: `patientProfileId` query parameter is required and verified against JWT `accountOwnerId` + `isActive: true`. Returns records filtered strictly by `{ accountOwnerId, patientProfileId }`.
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "data": [
      {
        "_id": "673d0a...",
        "accountOwnerId": "673cf901...",
        "patientProfileId": "673cf902...",
        "recordType": "prescription",
        "recordDate": "2026-11-20T00:00:00.000Z",
        "title": "Cardiology Visit",
        "medicines": ["Aspirin", "Atorvastatin"],
        "fileUrl": "/uploads/sample.pdf"
      }
    ]
  }
  ```

### 4.3 Update / Delete Medical Record (`Proposed`)
- **Methods & Endpoints**: `PUT /api/records/:id`, `DELETE /api/records/:id`
- **Headers**: `Authorization: Bearer <token>`
- **Requirements**: Must verify the record exists under `accountOwnerId === req.user._id`, validate its `patientProfileId` ownership (and reject/check if optional `patientProfileId` in body mismatches the record's patient), and prevent cross-owner or cross-patient modification.
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "message": "Record deleted successfully"
  }
  ```

---

## 5. Module 3: Drug-Drug Interaction Detection (implemented; mounts pending)

Branch: `member3-drug-interaction`. The four authenticated stateless reference endpoints are documented in the **DDI reference API — Task 6** section below and [09-api.md](ddi/09-api.md). Current medicine search is `/api/interactions/medicines/search`, not `/api/medicines`. `/check` accepts either `medicineIds` or `names`, never `medicines` or `patientProfileId`. DDInter IDs are strings, and severity is major/moderate/minor/unknown. No descriptions or clinical recommendations are present in the reference data.

The earlier proposed patient-specific check example and alerts-history endpoint are superseded. There is no `/api/interactions/alerts`, result persistence, allergy assessment or saved-prescription lookup in the current code. Member 2's record model is absent. [11-integration-contract.md](ddi/11-integration-contract.md) specifies the future self-owned records/provenance and recomputed-dashboard contract; the analysis functions accept supplied records, while retrieval and routes remain pending. No new endpoint or saved-medicines button was added in Task 8.

---

## 6. Module 4: Disease Risk & Health Roadmap (Member 4 / ML Service — Proposed)
- Status: **FastAPI heuristic stub only** ([ml-service/main.py](file:///d:/Projects/Personal/Smart_Prescription_Disease_Risk_Predictor/ml-service/main.py)); Node.js `/api/risk-assessments` **not yet implemented** (Target Branch: `member-4-ml-roadmap`).

### 6.1 FastAPI ML Endpoint: Predict Disease Risk (`Microservice Stub`)
- **Method**: `POST`
- **Service**: FastAPI (`http://localhost:8000/predict`)
- **Design Boundary**: Remains a stateless ML inference service operating on sanitized clinical feature vectors provided by the Node.js gateway from the verified `PatientProfile` (never querying MongoDB directly or trusting client `userId`).
- **Request Body**:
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

### 6.2 Node.js Gateway: Run / Save Risk Assessment (`Proposed`)
- **Method**: `POST`
- **Endpoint**: `/api/risk-assessments`
- **Headers**: `Authorization: Bearer <token>`
- **Request Body**:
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
- **Requirements**: Validate `patientProfileId` (`accountOwnerId` + `isActive: true`), source authoritative patient `age`/`gender`/clinical context from `req.patientProfile`, call FastAPI `/predict`, and persist the assessment tagged with `{ accountOwnerId, patientProfileId }`.
- **Response** (`201 Created`):
  ```json
  {
    "success": true,
    "message": "Risk assessment saved successfully",
    "data": {
      "_id": "673d...",
      "accountOwnerId": "673cf901...",
      "patientProfileId": "673cf902...",
      "createdAt": "2026-11-24T..."
    }
  }
  ```

### 6.3 Node.js Gateway: Get Risk Assessment & Roadmap History (`Proposed`)
- **Method**: `GET`
- **Endpoint**: `/api/risk-assessments?patientProfileId=<id>`
- **Headers**: `Authorization: Bearer <token>`
- **Requirements**: Return assessments and roadmap milestones filtered strictly by `{ accountOwnerId, patientProfileId }`.

---

## 7. Clinical Reports & PDF Exports (`Proposed`)
- Status: **Not yet implemented**
- **Endpoint Pattern**:
  - `GET /api/reports/summary/pdf?patientProfileId=<id>` (or `POST /api/reports/export` with `{ "patientProfileId": "<id>" }`)
- **Requirements**:
  - Require `Authorization: Bearer <token>` and validated active `patientProfileId` (`?patientProfileId=<id>` on `GET`, body on `POST`).
  - Populate report header demographics (name, relationship, age/DOB, gender, blood group, allergies, chronic conditions) exclusively from `req.patientProfile`, **not** from `req.user`.
  - Aggregate medical records, drug interaction alerts, and disease risk assessments strictly by `{ accountOwnerId, patientProfileId }`.
  - Never allow exporting another owner's or archived profile's data (`404 Patient profile not found`), unless a future audit endpoint explicitly opts into read-only archived export.

## DDI integration checkpoint — 15 December 2026

The combined CommonJS backend uses one backend/package.json, config/db.js and middleware/authMiddleware.js. The DDI name service and reference data are available through the existing service and script modules. The HTTP reference router is implemented (Task 6 section below) and awaits Member 1's application mount.

For Member 3, the approved DDInter source provides severity values major, moderate, minor and unknown. Description and recommendation fields are unavailable in the downloaded reference data. The obsolete proposed DDI examples have been removed. Full name-service response contracts are in [DDI name standardization](ddi/06-name-standardization.md).

Current reference checks use protect without patient-profile context. Future saved-record reads must derive ownership from trusted middleware and the self-only scope in 11-integration-contract.md. Do not retrofit a client-supplied patientProfileId into the existing reference API.

## DDI interaction service — Task 5, 15 December 2026

Implemented as CommonJS exports in `backend/services/ddi/interactionChecking.js`; no HTTP endpoint was added. The complete request/response and error contracts, query-plan evidence and test results are in [DDI interaction checking](ddi/08-interaction-checking.md).

- `checkInteractionsByIds(medicineIds)` accepts 2–20 distinct confirmed DDInter IDs, deduplicates them and checks every canonical pair (maximum 190). It returns `checkedMedicines`, severity-sorted `interactions`, four-category `summary`, `totalPairsChecked`, `noRecordPairCount`, `pairsChecked`, DDInter source/version/citation `metadata`, and `disclaimer`.
- `checkInteractionsByNames(inputs)` uses the existing resolver and checks only exact matched items. It returns `status` (`complete`, `partial`, or `not_checked`), `requiresConfirmation`, `message`, full `resolution`, `unresolvedItems`, `check` (the ID response, or null), and `disclaimer`. Suggestions never enter the check. Partial results apply only to the matched subset.
- Every recorded interaction includes both medicine IDs/names, `severity`, `descriptionAvailable: false`, `description: null`, and a database-status message. Unknown means **recorded, severity not classified**. Missing pairs say **no interaction found in this database** and never imply safety.
- Fixed disclaimer: **Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice.**
- The service is read-only, stores no patient data and creates no collections. Future HTTP integration must still apply the existing authentication/patient-context requirements above; that work is not implemented here.

Local verification through `TEST_MONGODB_URI` passed 19 DDI tests, including 20 real CSV cross-checks with zero mismatches. The 190-pair query used `medicineA_1_medicineB_1` without a collection scan.

## DDI reference API — Task 6, 15 December 2026

Implemented in `backend/routes/interactionRoutes.js` and `backend/controllers/interactionController.js`, **not yet mounted** in the application. These authenticated stateless reference routes implement the contract below; earlier proposed persisted DDI routes are superseded by the stateless design. No patient-profile identifier is accepted or looked up here.

All four endpoints use Member 1's `protect` middleware. Success follows `{ success: true, message, data }` and errors follow `{ success: false, message }`, with the task-required top-level `disclaimer` added to both. No new HTTP envelope or role model was introduced.

| Method /api/interactions/... | Request example | Response data |
| --- | --- | --- |
| GET /medicines/search | `?q=ab&limit=1` | `{ medicines: [{ id, genericName }] }` |
| POST /resolve | `{ "names": ["Abacavir", "Acamprosate"] }` | `{ medicines, items }`, each item matched/suggestions/not_found |
| POST /check | `{ "medicineIds": ["DDInter1951", "DDInter20"] }` **or** `{ "names": ["Abacavir", "Acamprosate", "Panadol"] }` | `{ checked, complete, requiresConfirmation, resolution, unresolved, check }` |
| GET /meta | No body | `{ source, datasetVersion, citation, disclaimer }` |

The user approved existing **DDInter string IDs** instead of medicine ObjectIds. JWT user IDs still use Member 1's ObjectIds. POST arrays allow at most 20 supplied items; every item must be a string. Names are trimmed and limited to 100 UTF-16 code units; blank strings are ignored. Search q is required, trimmed length 2–100; limit is an integer 1–20, default 10. Extra body/search fields, wrong types, nested operators, both/neither check fields and unknown medicine IDs return 400. The existing normalized-name length bound also applies.

Check returns HTTP 200 with `checked:false, complete:false, check:null` when fewer than two medicines are checkable. Names retain resolution details; unmatched inputs appear in `unresolved`. With at least two matches, only those matches are checked and `complete:false` if anything is unresolved. Suggestions are never automatically checked. Valid ID input is deduplicated; the pair check is deterministic under reversed order.

Real search response for `q=ab&limit=1`:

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

Real HTTP-400 response for the rejected input `{ "names": { "$ne": "" } }`:

```json
{
  "success": false,
  "message": "names must be an array of strings.",
  "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
}
```

Missing/bad credentials return 401 using Member 1's messages; unexpected failures return 500 with `Internal server error`. Every response emitted by the router or its scoped error adapter includes the fixed disclaimer above. Unknown severity remains **recorded, severity not classified**. No-record pairs say **no interaction found in this database**. Descriptions remain null with `descriptionAvailable:false`.

Full response examples (including complete, partial and uncheckable results), exact field types, error cases, metadata/citation and tests are in [DDI API documentation](ddi/09-api.md). The `InteractionCheck` nested object retains the [Task 5 contract](ddi/08-interaction-checking.md). Import the [Postman collection](ddi/postman/DDI.postman_collection.json) and privately fill the blank `baseUrl` and `token` variables.

Member 1's route mount instruction, in the routes area before the global 404 handler:

```javascript
app.use('/api/interactions', require('./routes/interactionRoutes'));
```

Because the current server parses JSON before routes, Member 1 must also add this scoped error adapter immediately afterward to preserve the envelope/disclaimer for upstream parser errors:

```javascript
app.use('/api/interactions', require('./routes/interactionRoutes').handleError);
```

No server/auth changes were made here. Earlier middleware that sends a response directly remains outside the router; Member 1 owns any application-wide disclaimer policy for those responses. No rate limiter or package was added.

Validation passed 15 API tests spanning 108 HTTP requests, with zero endpoint write commands and unchanged collection counts. The normal full backend `npm test` passed **148 tests in 19 suites, zero failures**. All live test reads used `TEST_MONGODB_URI` against the isolated local development database. The temporary authentication fixture was cleaned up.

## Planned prescription endpoints (Task 10A)

Neither route is mounted or implemented. Under /api/interactions, both GET requests will use protect and server-verified self ownership. They accept no body or patient selector. Only eligible current prescriptions enter analysis. Interactions across different prescriptions are not detected.

- GET /prescriptions will return { success: true, data: { prescriptions: Analysis[] }, disclaimer }.
- GET /summary will return { success: true, data: Summary, disclaimer }. Summary contains prescriptionsAnalyzed, prescriptionsWithInteractions, prescriptionsNotChecked, severityTotals, highestSeverity and prescriptions (the same analysis list). A pair present in two prescriptions counts twice.
- Failed or incomplete record retrieval must report unavailable through the existing error envelope. An empty eligible list yields an empty list, zero counts and null highestSeverity. A single checkable medicine yields not_enough_medicines for that prescription.

See [analysis shapes](ddi/08-interaction-checking.md) and [ownership contract](ddi/11-integration-contract.md).
