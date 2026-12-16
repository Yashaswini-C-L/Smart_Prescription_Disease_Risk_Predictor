# Saved prescriptions and dashboard integration contract

Status, 16 December 2026: **Contract reconciled on local `main` (`05c4371`; remote `origin/main` remains at `ee99461`). Member 1 (including the protected `/interactions` frontend route and mounted `/api/interactions` reference router) and Member 2's patient-scoped Medical Records (`085dcb2`) are present in local `main`. Member 3's prescription-analysis helpers (`backend/services/ddi/prescriptionAnalysis.js`, commit `2f644d1` on `origin/member-3-drug-interactions`) are pending integration. Proposed (not yet implemented) future work covers patient-scoped saved-prescription DDI HTTP endpoints, wiring the existing `DrugInteractions` page to `PatientContext` and saved-prescription analysis, and `dashboardController` `interactionSummary` integration.**

Implemented baseline in local `main` (`05c4371`):
- Member 1 implements `GET /api/dashboard/summary?patientProfileId=<id>` (`apiLimiter`, `protect`, `resolvePatientContext()`, `getDashboardSummary`, with `stats.drugInteractionsDetected: 0` still a placeholder), mounts `/api/interactions` + `.handleError` in `backend/server.js`, and already registers the protected `<Route path="interactions" element={<DrugInteractions />} />` frontend route inside `Layout` in `frontend/src/App.jsx`.
- Member 2 (`085dcb2`) implements `backend/models/MedicalRecord.js` (collection `medicalrecords`), `backend/controllers/recordController.js`, and `backend/routes/recordRoutes.js` with `protect` + `resolvePatientContext()`, storing `accountOwnerId`, `patientProfileId`, `recordType`, `recordDate`, and `medicines`.
- Member 3 (`ee99461`, PR #5) provides the DDInter reference models/importers/verifier, standardization/pair-checking services, four stateless `/api/interactions` reference endpoints, and the existing stateless `DrugInteractions` UI page (already accessible at the protected `/interactions` route in local `main`).

Pending integration / proposed work:
- Member 3's pure per-prescription analysis helpers (`analyzePrescription`, `analyzePrescriptions`, `summarizeAnalyses` in `backend/services/ddi/prescriptionAnalysis.js`, commit `2f644d1` on `origin/member-3-drug-interactions`) are **pending integration** and are not in local `main`.
- Patient-scoped saved-prescription endpoints (`GET /api/interactions/prescriptions`, `GET /api/interactions/summary`), `dashboardController` `interactionSummary` wiring, and future updates to make the existing `DrugInteractions` page consume `PatientContext` and patient-scoped saved-prescription analysis remain proposed and not implemented.

## Authoritative Member 2 record schema (implemented in local `main`)

| Field | Authoritative `MedicalRecord` field |
| --- | --- |
| `_id` | Stable `ObjectId` record identifier for provenance and tie-breaking pagination |
| `accountOwnerId` | Immutable `User` reference, derived exclusively from `req.accountOwnerId` / `req.user._id` |
| `patientProfileId` | Immutable active `PatientProfile` reference, derived exclusively from `resolvePatientContext()` (`req.patientProfile._id`) |
| `recordType` | `'prescription'` for eligible records; `'lab_report'` excluded |
| `recordDate` | Valid prescription `Date` preserved for provenance; not proof the medicines are currently taken |
| `medicines` | Array of objects (`<= 50` per record); `{ name, dosage, frequency, duration }` where `name` is trimmed, required, max `100` chars |
| `medicines[].medicineId` | *(Optional future enhancement)* Validated DDInter ID (`^DDInter[0-9]+$`); currently stripped by `parseMedicinesField` until approved |

- Compound index already exists on `medicalrecords`: `{ accountOwnerId: 1, patientProfileId: 1, recordType: 1, recordDate: -1 }` (recommended index extension when implementing keyset pagination: `{ accountOwnerId: 1, patientProfileId: 1, recordType: 1, recordDate: -1, _id: -1 }`).
- File URLs, GridFS/disk storage fields, OCR text, notes, and clinician details must not be passed into DDI analysis or logged.

## Authentication and multi-profile isolation boundary

Every saved-prescription DDI request MUST follow the existing multi-profile architecture:

1. Run middleware in order: `apiLimiter`, `protect`, `resolvePatientContext()`.
2. Derive ownership exclusively from `req.accountOwnerId` (`req.user._id`) and `req.patientProfile._id` (verified active `PatientProfile` owned by `req.accountOwnerId`).
3. Never accept `userId` or `accountOwnerId` from request query/body/params as authority, and never silently fall back to the owner's `self` profile when a family member profile is selected, missing, foreign, or archived.
4. Transport rule: `GET /api/interactions/prescriptions?patientProfileId=<id>` and `GET /api/interactions/summary?patientProfileId=<id>` take `patientProfileId` as a required query parameter (`400` if missing/malformed, `404` if missing/unowned/archived).
5. Every `MedicalRecord` query must scope strictly to `{ accountOwnerId: req.accountOwnerId, patientProfileId: req.patientProfile._id, recordType: 'prescription' }`.

## Prescription eligibility and historical-data semantics

Initial approved policy:

1. Analyze saved records with `recordType: 'prescription'` belonging to the verified active `patientProfileId` (`lab_report` excluded).
2. Analyze each prescription record **independently** (`{ id: _id, date: recordDate, medicines: [{ name, medicineId? }] }`).
3. **Never combine or pool medicines across different prescription records.** Interactions between medicines on two separate prescriptions are not computed by this workflow.
4. Preserve `recordDate` on every analyzed prescription result.
5. Present results strictly as **findings in saved prescription records** (`"Interactions found in saved prescriptions"`), **never** as `"Current drug interactions"` or proof of active medication use.
6. Do not invent active/discontinued status (`MedicalRecord` has no `isCurrent` or `discontinuedAt` field; any current-medication tracking is a separate future feature).
7. If the selected patient has zero saved prescriptions, return an explicit `empty` state (distinct from `unavailable` and from a checked zero-interaction result).
8. If the DDInter reference dataset is absent or fails snapshot validation (`DATASET_UNAVAILABLE` / `DATASET_MISMATCH`), return an explicit `unavailable` state rather than failing `GET /api/dashboard/summary` with HTTP `500` or fabricating `0` interactions.
9. Preserve `partial` results (with `notChecked` entries) and `review_required` results (`> 20` distinct matched medicines in a single prescription) without silently truncating.

## Explicit dataset health validation

Dataset readiness MUST NEVER be inferred from whether an individual medicine pair exists.

- **Existing baseline in codebase**: `backend/services/ddi/interactionChecking.js` pins `DATASET_VERSION` (`be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a`) and performs a `DrugInteraction.findOne()` sentinel check; `backend/scripts/ddi/verify.js` defines expected readiness criteria (`1,939` `Medicine` documents, `160,235` `DrugInteraction` documents, `source: 'DDInter'`, `sourceVersion: DATASET_VERSION`). **No `import_metadata` collection exists in MongoDB today**, and expected counts do not imply the dataset has been imported or verified in any environment.
- **Required runtime readiness check (`checkDatasetHealth()`, to be implemented)**: Before evaluating saved prescriptions, validate the reference collections (optionally short-TTL / process-cached on valid checks and bypassed/re-checked on failure) to distinguish all four states explicitly:
  1. **Missing `Medicine` catalog**: `Medicine.countDocuments() === 0` → `analysisStatus: 'unavailable'` (`datasetReason: 'medicine_catalog_missing'`).
  2. **Missing `DrugInteraction` catalog**: `DrugInteraction.countDocuments() === 0` → `analysisStatus: 'unavailable'` (`datasetReason: 'interaction_catalog_missing'`).
  3. **Incomplete or mismatched imported dataset**: `medicineCount !== 1939`, OR `interactionCount !== 160235`, OR `DrugInteraction.countDocuments({ source: 'DDInter', sourceVersion: DATASET_VERSION }) !== 160235` (or `standardization.instance()` loads `!== 1939` documents) → `analysisStatus: 'unavailable'` (`datasetReason: 'dataset_incomplete_or_mismatched'`).
  4. **Valid catalog (expected `1,939` medicines and `160,235` matching DDInter interactions verified present) with no matching interaction**: Dataset is healthy (`datasetReason: null`). When prescriptions exist, return `analysisStatus: 'available'` with `interactions: []` / `no_record` pair wording; when zero prescriptions exist, return `analysisStatus: 'empty'`.
- **Dashboard fault-isolation rule**: `GET /api/dashboard/summary` MUST continue returning HTTP `200` when dataset health reports `'unavailable'` (exposing `interactionSummary.analysisStatus: 'unavailable'`, `datasetReason`, `computedAt: null`, and `null` totals, never `0` interactions).

## Proposed saved-prescription HTTP endpoints

Neither route is mounted or implemented yet in local `main`:

### Deterministic keyset pagination (`recordDate DESC, _id DESC`)

`GET /api/interactions/prescriptions` uses keyset cursor pagination sorted strictly by `.sort({ recordDate: -1, _id: -1 })` so multiple prescriptions sharing the same `recordDate` are never duplicated or skipped across pages:

- **Cursor shape**: Opaque Base64URL-encoded JSON `{ "recordDate": "<ISO-8601>", "id": "<24-hex ObjectId>" }` (validated strictly; malformed cursor returns `400 Bad Request`).
- **First-page query**: `{ accountOwnerId, patientProfileId, recordType: 'prescription' }` with `.limit(limit + 1)`.
- **Next-page query** (from cursor `(cursorDate, cursorId)`):
  ```javascript
  {
    accountOwnerId,
    patientProfileId,
    recordType: 'prescription',
    $or: [
      { recordDate: { $lt: cursorDate } },
      { recordDate: cursorDate, _id: { $lt: cursorId } }
    ]
  }
  ```
- Fetching `limit + 1` rows determines `hasMore`: return at most `limit` items, set `nextCursor` from the last returned item's `(recordDate, _id)` when `hasMore === true` (else `null`).

### `GET /api/interactions/prescriptions?patientProfileId=<id>`

- **Middleware:** `apiLimiter`, `protect`, `resolvePatientContext()`
- **Query params:** `patientProfileId` (required 24-hex ObjectId), optional `limit` (`1..DDI_PRESCRIPTION_BATCH_LIMIT`, default `20`, max `50`), optional `cursor` (opaque keyset cursor encoding `{ recordDate, id }`).
- **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Saved prescription interaction check completed",
    "data": {
      "patientProfileId": "<ObjectId>",
      "analysisStatus": "available | empty | unavailable",
      "datasetReason": null,
      "label": "Interactions found in saved prescriptions",
      "prescriptions": [],
      "pagination": {
        "limit": 20,
        "returned": 0,
        "hasMore": false,
        "nextCursor": null
      },
      "batch": {
        "batchLimit": 20
      }
    },
    "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
  }
  ```
- Each item in `prescriptions` is planned to preserve the independent per-prescription `Analysis` shape (`id`, `date`, `medicinesInvolved`, `notChecked`, `interactions`, `status`: `'complete' | 'partial' | 'not_enough_medicines' | 'review_required'`, `message`, `notice`, `advice`, `disclaimer`, `explanation`, `recommendation`), matching the contract of Member 3's pending `prescriptionAnalysis.js` helpers.
- If `analysisStatus === 'empty'`, `prescriptions` is `[]`. If `analysisStatus === 'unavailable'`, return `prescriptions: []`, `datasetReason`, and `unavailable` status without synthetic safety claims. Failed `MedicalRecord` DB reads return `500` with the generic error envelope.

### `GET /api/interactions/summary?patientProfileId=<id>`

- **Middleware:** `apiLimiter`, `protect`, `resolvePatientContext()`
- **Query params:** `patientProfileId` (required 24-hex ObjectId)
- **Window behavior:** Evaluates a bounded recent-prescription window (`DDI_SUMMARY_WINDOW_LIMIT`, default `20`, sorted `recordDate DESC, _id DESC` using `.limit(windowLimit + 1)`) rather than an unbounded historical scan, reporting `boundedToLatest`, `truncated`, and `hasMorePrescriptions`.
- **Response (`200 OK`):**
  ```json
  {
    "success": true,
    "message": "Saved prescription interaction summary completed",
    "data": {
      "patientProfileId": "<ObjectId>",
      "analysisStatus": "available | empty | unavailable",
      "datasetReason": null,
      "label": "Interactions found in saved prescriptions",
      "computedAt": "2026-12-16T00:00:00.000Z",
      "prescriptionsAnalyzed": 0,
      "prescriptionsWithInteractions": 0,
      "prescriptionsNotChecked": 0,
      "severityTotals": { "major": 0, "moderate": 0, "minor": 0, "unknown": 0 },
      "highestSeverity": null,
      "boundedToLatest": 20,
      "truncated": false,
      "hasMorePrescriptions": false,
      "prescriptions": []
    },
    "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
  }
  ```

## Dashboard contract for Member 1 (`GET /api/dashboard/summary?patientProfileId=<id>`)

- Replace reliance on placeholder `stats.drugInteractionsDetected: 0` with an explicit `interactionSummary` object recomputed on demand from **only a bounded recent-prescription window** for `req.patientProfile._id` (no unbounded historical scan on every dashboard request, and no new saved-interactions database collection):
  ```typescript
  type DashboardInteractionSummary = {
    analysisStatus: 'available' | 'unavailable' | 'empty';
    datasetReason: null | 'medicine_catalog_missing' | 'interaction_catalog_missing' | 'dataset_incomplete_or_mismatched';
    label: 'Interactions found in saved prescriptions';
    computedAt: string | null; // ISO timestamp on successful available/empty check; null when unavailable
    prescriptionsAnalyzed: number | null;
    prescriptionsWithInteractions: number | null;
    prescriptionsNotChecked: number | null;
    severityTotals: { major: number; moderate: number; minor: number; unknown: number } | null;
    highestSeverity: 'major' | 'moderate' | 'minor' | 'unknown' | null;
    boundedToLatest: number; // configured recent-prescription window (e.g., 20)
    truncated: boolean;
    hasMorePrescriptions: boolean;
    message: string;
  };
  ```
- **State rules**:
  - `available`: `checkDatasetHealth()` succeeds and `>= 1` prescription is read in the recent window; numeric counts populated; `truncated` / `hasMorePrescriptions` is `true` if saved prescriptions exceed `boundedToLatest`. UI displays `label` (`"Interactions found in saved prescriptions"`), never `"Current drug interactions"`.
  - `empty`: `checkDatasetHealth()` succeeds and `MedicalRecord` query returns `0` prescriptions; `prescriptionsAnalyzed: 0`, `highestSeverity: null`, clear message (`"No saved prescriptions found for this patient profile."`), never presented as clinical clearance.
  - `unavailable`: `checkDatasetHealth()` fails (missing `Medicine`, missing `DrugInteraction`, or incomplete/mismatched dataset); `computedAt: null`, counts/totals `null` (never fabricated `0`), `datasetReason` populated, while `GET /api/dashboard/summary` still succeeds with HTTP `200` (demographics, prescription/lab counts, and `recentRecords` remain returned). Full historical inspection routes users to the paginated `GET /api/interactions/prescriptions` endpoint.

## Bounded batch processing & performance strategy

1. **Minimal projection + indexed keyset sort**: Query `MedicalRecord.find(filter).sort({ recordDate: -1, _id: -1 }).limit(batchSize + 1).select('_id recordDate medicines.name medicines.medicineId').lean()`.
2. **Configurable batch & window bounds**:
   - `DDI_PRESCRIPTION_BATCH_LIMIT` (default `20`, max `50`) bounds each page of `GET /api/interactions/prescriptions` and each analysis batch.
   - `DASHBOARD_DDI_WINDOW_LIMIT` (default `20`) bounds `GET /api/dashboard/summary` to only recent prescriptions; full history is served exclusively via paginated `/api/interactions/prescriptions`.
3. **Chunked batch reads without one unbounded `$or` query**:
   - Resolve medicine names once via the in-memory `Medicine` standardizer cache (`standardization.instance()`) and validate supplied `medicineId`s in one `Medicine.find({ _id: { $in: allSuppliedIds } })` read.
   - Keep each prescription's medicine set (`<= 20` matched medicines; `review_required` if exceeded) completely independent—never pooling medicines across records.
   - Collect unique canonical pairs across the bounded prescription batch and split `DrugInteraction.find({ $or: pairChunk })` into bounded query chunks (`MAX_PAIR_CLAUSES_PER_QUERY`, e.g., `250` canonical pairs per query, using `{ medicineA: 1, medicineB: 1 }` and `{ locale: 'simple' }` collation) instead of building one unbounded `$or` query.
   - Map matched `DrugInteraction` records back into each prescription's original `{ id, date, ... }` analysis result in input order.

## Required future tests (not yet implemented/run)

- Multi-owner and multi-profile isolation (John `self` vs Priya `parent` vs foreign/archived profiles) on `GET /api/interactions/prescriptions`, `GET /api/interactions/summary`, and `GET /api/dashboard/summary`.
- Independent prescription isolation: pair split across two prescriptions stays `not_enough_medicines` (`0` interactions).
- Duplicate IDs within one prescription, `review_required` at `> 20` distinct matches, `partial` checks with unresolved names, `empty` prescriptions, and `unavailable` DDI dataset graceful degradation on `dashboard/summary`.
- Bounded read flag (`hasMorePrescriptions`) when prescriptions exceed dashboard bound.
- Frontend `DrugInteractions.jsx` profile-switch state reset, request cancellation, disclaimer display, and `Dashboard.jsx` non-zero/unavailable rendering.
