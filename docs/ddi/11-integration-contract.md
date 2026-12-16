# Current prescription source and ownership

The only outstanding **DDI data connection** is the body of `backend/services/ddi/prescriptionSource.js`:

```ts
getCurrentPrescriptions(userId: Types.ObjectId): Promise<Array<{
  id: string;
  date: string;
  medicines: Array<{ name: string; medicineId?: string }>;
}>>
```

The default router already injects this function. Its argument is the protected user's ObjectId. Return only owned, current prescriptions, one stable string ID and ISO date per record. Supply only confirmed DDInter IDs. Otherwise pass the original generic name. Throw `PrescriptionSourceNotConnectedError` while disconnected. Return [] only after a successful complete read with no eligible records. No new route, storage or client wiring is needed to replace the source.

## Observed Member 2 schema, pending integration

Only member-2-medical-records at cedbe72 contains backend/models/MedicalRecord.js. MedicalRecord uses medicalrecords, userId, _id, recordType, recordDate and medicines containing name, dosage, frequency and duration. This branch has no patientProfileId, medicineId, active flag or reliable end date. Its userId links to User. A record date and optional free-text duration cannot establish whether treatment is current.

Before connecting, confirm an authoritative current-status rule and whether userId records reliably represent the self profile. If family records share an account, require verified per-profile ownership as well. Exclude lab reports, inactive, archived and unconfirmed historical prescriptions. Do not infer activity or silently treat an incomplete query as empty. Use a bounded read that detects a 21st result, so the controller can reject the request. Omit document contents, URLs, personal notes and unrelated fields. Confirm access with real cross-owner, cross-profile, current, expired and empty fixtures on the isolated test database.

## Authentication and isolation boundary

For the current requested **logged-in patient's own** scope, derive accountOwnerId exclusively from `req.user._id` populated by `protect`. Resolve the active `relationship: 'self'` PatientProfile server-side using this accountOwnerId; never assume User ID equals PatientProfile ID. Do not accept userId, accountOwnerId or patientProfileId from the request body as authority. For a profile-aware model every record query must contain both verified accountOwnerId and self patientProfileId, plus prescription/eligibility filters. An absent/inactive self profile gives a generic unavailable/not-found result, not fallback to another profile.

Member 1's dashboard can select family profiles. This initial self-only DDI contract must not silently use self medicines on a family dashboard, or mix family regimens. For a non-self selected profile, return an explicit unavailable state until the team approves extending the scope. Any later family extension must accept only middleware-verified `req.patientProfile`, enforce ownership again, and gain cross-owner/cross-profile tests. It cannot trust a bare client-supplied ID.


## Service boundary

After authorization and eligibility filtering, call analyzePrescriptions(list) once, retaining the prescription ID and date on each result. For dashboard statistics pass those results to summarizeAnalyses(results). Recompute on demand without storing checks. See [service details](08-interaction-checking.md). Do not deduplicate IDs across records or combine medicines across pages. Complete any paginated read before publishing totals.

Future integration tests must cover cross-owner and cross-profile isolation, archived records, unreviewed OCR, incomplete reads and database failures. The pure analysis functions cannot authorize a record read.

## Current patient API — Task 10B

Built in the interaction router on `member-3-drug-interactions`. Member 1 still needs to mount the router and error adapter. Both prescription endpoints operate in contract mode until the real source is connected.

All three GETs require a Bearer token via `protect`. Responses have `Cache-Control: no-store` and a top-level disclaimer. Success is `{ success: true, message, data, disclaimer }`. Errors are `{ success: false, message, disclaimer }`. The prescription endpoints take no body or query parameters. Only `req.user._id` reaches the source.

| Path | Success data |
| --- | --- |
| `/api/interactions/prescriptions` | `{ prescriptions: Analysis[] }` |
| `/api/interactions/summary` | `{ prescriptionsAnalyzed, prescriptionsWithInteractions, prescriptionsNotChecked, severityTotals: { major, moderate, minor, unknown }, highestSeverity, prescriptions: Analysis[] }` |
| `/api/interactions/meta` | `{ source, datasetVersion, citation, disclaimer }` |

Each current prescription is checked independently. Interactions across different prescriptions are not detected. The same pair appearing twice in separate prescriptions counts twice. Partial checks count as analyzed. Fewer than two distinct matches yields `not_enough_medicines` and “Not enough medicines to compare.” Over 20 matches within one prescription yields `review_required`. Neither contributes interaction counts. Highest severity is null without hits and unknown when only unclassified records exist.

A connected source returning [] produces 200 with “No current prescriptions.”, an empty list and, for summary, zero counts and null highestSeverity. The default disconnected source throws and produces 503 with “Prescription records are not connected yet.” No result is stored.

- 400 for selectors or bodies on prescription reads, 401 for missing or invalid authentication, 404 for unavailable paths.
- 422 for more than 20 current prescriptions. The whole request is rejected before analysis. The cap bounds pair comparisons at 20 × 190 = 3,800 per request. Never truncate to the first 20.
- Unexpected failures produce generic 500 responses. No medicine names, query strings or source errors enter DDI request logs.

The default patient router omits search, resolve and manual check. Those handlers are retained for isolated regression tests. No catalog browsing is exposed.
