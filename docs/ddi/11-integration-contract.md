# Saved prescriptions and dashboard integration contract

Task 10A implements analysis of supplied prescriptions. Saved-record access, dashboard integration and HTTP handlers remain pending.

Member 1 already implements `backend/routes/dashboardRoutes.js` GET `/summary`, with `apiLimiter`, `protect`, `resolvePatientContext()` and `getDashboardSummary`. The dashboard controller returns `{ success: true, data: summaryData }`; failures are `{ success: false, message }`. Its prescription/medication/interaction statistics are currently zeros and recentRecords is empty. The frontend Dashboard and patient context exist. No dashboard code was changed.

## What Member 2 must supply

Use the proposed medicalrecords ownership convention or agree an explicit adapter before integration. The following are **requested fields**, not claims about stored data:

| Field | Required contract |
| --- | --- |
| `_id` | Stable record identifier for provenance |
| `accountOwnerId` | Immutable User reference, set from authenticated user context |
| `patientProfileId` | Immutable PatientProfile reference verified as active and owned by accountOwnerId |
| `recordType` | `prescription` for eligible records; lab reports excluded |
| `recordDate` | Valid prescription date, available for provenance; not proof the medicines are still being taken |
| `medicines` | Array of objects; each `name` is a nonempty generic-name string, at most 100 UTF-16 code units after trimming |
| `medicines[].name` | Exact extraction field; dosage/frequency/duration may remain separate optional fields and are not used for clinical inference |

Map each eligible record separately to { id: _id, date: recordDate, medicines: [{ name, medicineId? }] }. Only supply a confirmed DDInter ID. Never flatten records into one medicine list. Confirm handling of OCR-unreviewed text, discontinued/historical prescriptions, deleted/archived records, date ordering and pagination. The proposed model has no verified active-regimen field. **All historical prescriptions must not silently be described as current medicines.** Source names are retained for review; brands/unrecognized text remain unresolved. No file URL, document bytes, OCR body, notes, clinician details or unrelated patient fields are needed in the DDI projection.

Before connecting saved records, Member 2 must provide its real model/export path, exact types/field names, eligible-record rule and a local test fixture workflow. Provide indexes beginning with `{ accountOwnerId, patientProfileId, recordType }`, with date ordering as needed. Do not send real patient documents to this repository.

## Authentication and isolation boundary

For the current requested **logged-in patient's own** scope, derive accountOwnerId exclusively from `req.user._id` populated by `protect`. Resolve the active `relationship: 'self'` PatientProfile server-side using this accountOwnerId; never assume User ID equals PatientProfile ID. Do not accept userId, accountOwnerId or patientProfileId from the request body as authority. Every record query must contain both verified accountOwnerId and self patientProfileId, plus prescription/eligibility filters. An absent/inactive self profile gives a generic unavailable/not-found result, not fallback to another profile.

Member 1's dashboard can select family profiles. This initial self-only DDI contract must not silently use self medicines on a family dashboard, or mix family regimens. For a non-self selected profile, return an explicit unavailable state until the team approves extending the scope. Any later family extension must accept only middleware-verified `req.patientProfile`, enforce ownership again, and gain cross-owner/cross-profile tests. It cannot trust a bare client-supplied ID.


## Service boundary

After authorization and eligibility filtering, call analyzePrescriptions(list) once, retaining the prescription ID and date on each result. For dashboard statistics pass those results to summarizeAnalyses(results). Recompute on demand without storing checks. See [service details](08-interaction-checking.md). Do not deduplicate IDs across records or combine medicines across pages. Complete any paginated read before publishing totals.

Future integration tests must cover cross-owner and cross-profile isolation, archived records, unreviewed OCR, incomplete reads and database failures. The pure analysis functions cannot authorize a record read.

## Planned prescription endpoints (Task 10A)

Neither route is mounted or implemented. Under /api/interactions, both GET requests will use protect and server-verified self ownership. They accept no body or patient selector. Only eligible current prescriptions enter analysis. Interactions across different prescriptions are not detected.

- GET /prescriptions will return { success: true, data: { prescriptions: Analysis[] }, disclaimer }.
- GET /summary will return { success: true, data: Summary, disclaimer }. Summary contains prescriptionsAnalyzed, prescriptionsWithInteractions, prescriptionsNotChecked, severityTotals, highestSeverity and prescriptions (the same analysis list). A pair present in two prescriptions counts twice.
- Failed or incomplete record retrieval must report unavailable through the existing error envelope. An empty eligible list yields an empty list, zero counts and null highestSeverity. A single checkable medicine yields not_enough_medicines for that prescription.
