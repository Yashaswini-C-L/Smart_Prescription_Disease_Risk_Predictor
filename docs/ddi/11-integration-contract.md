# Saved prescriptions and dashboard integration contract

Status, 15 December 2026: **contract only; not implemented**. Inspected `backend/models`, routes/controllers, frontend pages/services and the local Member-1 checkout. Neither contains a MedicalRecord/Prescription model, record route/controller, medicine extraction service or medical timeline page. `docs/database-schema.md` contains a **proposed**, not executable, `medicalrecords` design. App.jsx has a timeline placeholder. There is consequently no saved-medicines button, stub, invented record or new collection.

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

The adapter will derive an array of name strings from `medicines[].name`; Member 2 need not add a redundant names array. Confirm handling of OCR-unreviewed text, discontinued/historical prescriptions, deleted/archived records, date ordering and pagination. The proposed model has no verified active-regimen field. **All historical prescriptions must not silently be described as current medicines.** Source names are retained for review; brands/unrecognized text remain unresolved. No file URL, document bytes, OCR body, notes, clinician details or unrelated patient fields are needed in the DDI projection.

Before implementation, Member 2 must provide its real model/export path, exact types/field names, eligible-record rule and a local test fixture workflow. Provide indexes beginning with `{ accountOwnerId, patientProfileId, recordType }`, with date ordering as needed. Do not send real patient documents to this repository.

## Authentication and isolation boundary

For the current requested **logged-in patient's own** scope, derive accountOwnerId exclusively from `req.user._id` populated by `protect`. Resolve the active `relationship: 'self'` PatientProfile server-side using this accountOwnerId; never assume User ID equals PatientProfile ID. Do not accept userId, accountOwnerId or patientProfileId from the request body as authority. Every record query must contain both verified accountOwnerId and self patientProfileId, plus prescription/eligibility filters. An absent/inactive self profile gives a generic unavailable/not-found result, not fallback to another profile.

Member 1's dashboard can select family profiles. This initial self-only DDI contract must not silently use self medicines on a family dashboard, or mix family regimens. For a non-self selected profile, return an explicit unavailable state until the team approves extending the scope. Any later family extension must accept only middleware-verified `req.patientProfile`, enforce ownership again, and gain cross-owner/cross-profile tests. It cannot trust a bare client-supplied ID.

## Future function signatures and response

These are design signatures, not callable exports or new HTTP endpoints:

```typescript
prepareSavedMedicines(context: { authenticatedUser: ProtectedUser }): Promise<SavedResolution>
checkSavedMedicines(context: { authenticatedUser: ProtectedUser }): Promise<SavedCheck>
getLatestInteractionSummary(context: {
  authenticatedUser: ProtectedUser;
  verifiedDashboardPatient: VerifiedPatientProfile;
}): Promise<DashboardInteractionSummary>
```

ProtectedUser/VerifiedPatientProfile mean trusted server objects obtained after Member 1's middleware, not JSON types accepted from clients. The service must verify their identity/ownership before querying.

`prepareSavedMedicines` will read eligible self prescriptions, resolve names using the existing resolveMany and retain one provenance entry per occurrence, including duplicates. The button will fill only exact-matched unique chips, show suggestions separately for explicit confirmation, and require the user to review selections and press Check. Fetching saved names does not automatically run a UI check.

`checkSavedMedicines` will use the same exact-only resolution and existing checkInteractionsByIds for at most 20 unique matched medicines. No fuzzy suggestion is ever checked. A future API adapter will preserve the current name-check envelope in 09-api.md, adding provenance and integration state:

```typescript
type Origin = {
  resolutionIndex: number; // index into resolution.items
  recordId: string;
  medicineIndex: number;   // original index in record.medicines
  recordDate: string;      // ISO date from the real record
  input: string;          // real source medicine name
  matchedMedicineId: string | null;
};
type SavedResolution = {
  resolution: Resolution | null;
  provenance: Origin[];
  availability: SavedCheck['data']['availability'];
  reason: SavedCheck['data']['reason'];
  message: string;
  disclaimer: string;
};
type SavedCheck = {
  success: true;
  message: string;
  data: {
    checked: boolean;
    complete: boolean;
    requiresConfirmation: boolean;
    resolution: Resolution | null; // existing 08/09 contract
    unresolved: ResolutionItem[];
    check: InteractionCheck | null; // existing 08/09 contract, unchanged
    provenance: Origin[];
    availability: 'available' | 'unavailable' | 'review_required';
    reason: null | 'records_module_unavailable' | 'self_profile_unavailable'
      | 'patient_scope_unsupported' | 'too_many_medicines' | 'eligibility_unconfirmed';
  };
  disclaimer: string; // existing fixed disclaimer
};
```

The types above document proposed metadata, not fabricated example patient data. Duplicate matches share one checked medicine ID but retain all their record origins. Unresolved entries keep matchedMedicineId null. Dataset source/version/citation stay inside check.metadata. Resolving zero or one distinct match gives `checked:false`, `complete:false`, `check:null` and “At least 2 distinct medicines are required to check interactions.” If any inputs are unresolved, preserve the existing more-specific confirmation message and `requiresConfirmation:true`.

More than 20 unique matches must give `review_required`, `checked:false`, `check:null` and an explicit review/subset-selection message. Never silently truncate to 20 or claim a complete check of all records. Retrieval needs a bounded, paginated record policy agreed with Member 2; an incomplete read must be explicit and must not yield a complete result. Invalid record fields must be reported as unavailable/invalid source data without echoing sensitive data into logs. Empty valid prescriptions and a failed database read are different states.

## Dashboard contract for Member 1

Today the dashboard may call the existing `checkInteractionsByIds` or `checkInteractionsByNames` only when it already has an explicitly supplied confirmed list; neither reads saved records. There is no saved “latest result” collection or API to query. Do not call an unimplemented alerts endpoint or interpret the dashboard's placeholder zero as a completed check.

Once Member 2 is available, `getLatestInteractionSummary` will call `checkSavedMedicines` for the authorized self profile and recompute on demand. “Latest” means computed from the eligible saved records at this request, **not** a persisted past result. Proposed return:

```typescript
type DashboardInteractionSummary = {
  available: boolean;
  computedAt: string | null; // request-time ISO timestamp only after a successful read
  result: SavedCheck | null;
  message: string;
};
```

While the record module is absent: `{ available:false, computedAt:null, result:null, message:'Saved-prescription interaction checks are not available yet.' }`. This is a documented integration state, not code added to the dashboard. Fewer than two medicines after a successful read: available true, result.data.checked false, check null, with the minimum-medicine message. Show “Not checked”, never zero alerts as evidence of safety. For partial matches, display the matched-subset summary and list exclusions; for an error display unavailable, not an empty successful check. No result is stored.

## Required future tests (not yet run)

Test two account owners, self and family profiles, archived/missing profiles, attempts to supply another owner's ID, and records with identical names across owners. Assert every query scopes both ownership fields and every returned origin belongs to that scope. Cover reviewed/unreviewed and historical records according to the agreed policy, duplicate provenance, invalid fields, no records, fewer than two matches, unresolved names, 20/21 medicines and database failure. Compare collection counts and monitored write commands before/after. Use local TEST_MONGODB_URI only. These cannot be claimed passed until the real model and integration exist.
