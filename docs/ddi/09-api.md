# DDI API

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

The full backend suite passed 159/159 tests in 19 suites with zero skips. The isolated HTTP suite recorded 132 requests, 132 audit entries, unchanged collection counts and zero write commands during requests. Test users were removed. Authenticated-user isolation was verified with injected sources. Real record ownership and current-status filtering still require integration tests.

The only outstanding **DDI data connection** is the body of `backend/services/ddi/prescriptionSource.js`:

```ts
getCurrentPrescriptions(userId: Types.ObjectId): Promise<Array<{
  id: string;
  date: string;
  medicines: Array<{ name: string; medicineId?: string }>;
}>>
```

The default router already injects this function. Its argument is the protected user's ObjectId. Return only owned, current prescriptions, one stable string ID and ISO date per record. Supply only confirmed DDInter IDs. Otherwise pass the original generic name. Throw `PrescriptionSourceNotConnectedError` while disconnected. Return [] only after a successful complete read with no eligible records. No new route, storage or client wiring is needed to replace the source.

See [analysis shapes](08-interaction-checking.md) and [record ownership](11-integration-contract.md).

## Mount instructions for Member 1

Required route mount, in server.js's routes area, before the global 404 handler:

```javascript
app.use('/api/interactions', require('./routes/interactionRoutes'));
```

**Additional error-adapter mount required with the current server's upstream JSON parser**, immediately after that line and before the global 404/error handlers:

```javascript
app.use('/api/interactions', require('./routes/interactionRoutes').handleError);
```

Express skips ordinary routers when earlier middleware reports an error. Therefore the first line alone cannot add the disclaimer to malformed JSON already rejected by the server's `express.json()`. The exported four-argument `handleError` adapter handles that case in the same scope. It returns the existing parse-error message and our disclaimer. Both mount arrangements are exercised in isolated test apps; the current server file was not edited.

The standalone router has its own 10 KB JSON parser, harmless when the host already parsed the body. Errors emitted directly by earlier application middleware (for example the global method filter) never enter this router; Member 1 owns their envelope/logging policy. If the team requires the DDI disclaimer even on those early global rejections, Member 1 must arrange that at application level. Existing authentication middleware can also emit its existing operational error logs; it was not edited.

<details>
<summary>Archived Task 6 manual API examples and results — unavailable on the default patient router</summary>

## Endpoints and validation

All requests require `Authorization: Bearer <token>`. POST requests require `Content-Type: application/json`.

| Method and path under /api/interactions | Input | Successful data |
| --- | --- | --- |
| GET /medicines/search | q required, trimmed length 2–100; limit integer 1–20, default 10 | { medicines: Medicine[] } |
| POST /resolve | { names: string[] } | Existing resolveMany result: { medicines, items } |
| POST /check | Exactly one of { medicineIds: string[] } or { names: string[] } | { checked, complete, requiresConfirmation, resolution, unresolved, check } |
| GET /meta | No body needed | { source, datasetVersion, citation, disclaimer } |

POST bodies must be JSON objects; the named fields must be real arrays of strings, not objects, nulls, numbers or stringified arrays. Extra body fields are rejected. Search accepts only single string `q` and `limit` parameters; repeated parameters and nested query objects are rejected.

The maximum is **20 supplied array items**, before trimming, dropping blanks or removing duplicates. Each name is at most **100 UTF-16 code units after trimming** (the JavaScript string-length measure). Names whose Unicode normalization exceeds the existing service's 256-unit bound are also rejected. The same normalized bound applies to search q. Inspection found zero catalog names above 100 units; the longest actual display name is 85 units.

Strings are trimmed, and empty strings are ignored. Resolution indices and `duplicateOf` refer to the resulting nonempty trimmed list, not the original list containing blanks. An empty list is valid: resolve returns empty arrays; check returns `checked:false`.

IDs are deduplicated before generating pairs. Twenty distinct IDs produce at most 190 pairs. API callers cannot submit 21 entries even if all are duplicates; this is intentionally stricter than the underlying service's limit on distinct IDs. An unknown syntactically valid ID returns 400, including when it is the only ID supplied.

Objects such as `{"$ne":""}` are rejected before reaching the services. ID queries are built from validated string arrays only. Search delegates to the existing service, which escapes regular-expression metacharacters. No request object is spread into a database filter.

## Exact response contract

Every response emitted by the router or its error adapter includes the fixed disclaimer:

> Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice.

Success: `{ success: true, message: string, data: object, disclaimer: string }`.

Error: `{ success: false, message: string, disclaimer: string }`.

For `POST /check`, data is exactly:

```typescript
{
  checked: boolean;
  complete: boolean;
  requiresConfirmation: boolean;
  resolution: Resolution | null;
  unresolved: ResolutionItem[];
  check: InteractionCheck | null;
}
```

`Resolution`, `ResolutionItem` and `InteractionCheck` retain the full shapes documented in [08-interaction-checking.md](08-interaction-checking.md). All fields above are always present. API `unresolved` corresponds to the service's `unresolvedItems`; no fuzzy candidate is auto-accepted.

| Input outcome | checked | complete | Other fields |
| --- | --- | --- | --- |
| Valid IDs, at least two distinct | true | true | resolution null, unresolved [], requiresConfirmation false |
| Names, at least two distinct matches and none unresolved | true | true | full resolution, unresolved [], requiresConfirmation false |
| Names, at least two distinct matches with unresolved inputs | true | false | full resolution, unresolved suggestions/not_found, requiresConfirmation true |
| Names, fewer than two distinct matches | false | false | check null, full resolution; requiresConfirmation reflects unresolved inputs |
| IDs, fewer than two distinct valid entries | false | false | check null, resolution null, unresolved [], requiresConfirmation false |

Fewer than two checkable medicines returns **HTTP 200**, with a clear message, not an error. A partial result applies only to matched medicines. It does not cover pairs involving an unresolved medicine. The ID path treats valid caller-supplied IDs as confirmed; confirmation remains a responsibility of the prior UI flow.

`check.interactions` sorts major, moderate, minor, unknown. Unknown is **recorded, severity not classified**, a separate category rather than minor or safe. No-record pairs say exactly **no interaction found in this database**. All recorded interactions have `descriptionAvailable:false` and `description:null`.

Salt, formulation and combination-like names are preserved by the existing resolver. There is no splitting, inferred synonym/brand mapping, description generation or new matching logic. Dose/form stripping remains visible in resolution results.

## Real request and response examples

These JSON examples were captured by invoking the controllers against the local DDInter reference database; the HTTP tests independently verified the envelopes and behavior. No token or user details are included. Names, IDs and severities are real catalog values.

### Search

`GET /api/interactions/medicines/search?q=ab&limit=1` → HTTP 200:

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

### Resolve

`POST /api/interactions/resolve`

```json
{
  "names": [
    "Abacavir",
    "Acamprosate"
  ]
}
```

HTTP 200:

```json
{
  "success": true,
  "message": "Medicine names resolved",
  "data": {
    "medicines": [
      {
        "id": "DDInter1",
        "genericName": "Abacavir"
      },
      {
        "id": "DDInter10",
        "genericName": "Acamprosate"
      }
    ],
    "items": [
      {
        "index": 0,
        "input": "Abacavir",
        "normalizedInput": "abacavir",
        "query": "abacavir",
        "stripped": [],
        "status": "matched",
        "medicine": {
          "id": "DDInter1",
          "genericName": "Abacavir"
        },
        "duplicateOf": null
      },
      {
        "index": 1,
        "input": "Acamprosate",
        "normalizedInput": "acamprosate",
        "query": "acamprosate",
        "stripped": [],
        "status": "matched",
        "medicine": {
          "id": "DDInter10",
          "genericName": "Acamprosate"
        },
        "duplicateOf": null
      }
    ]
  },
  "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
}
```

### Check confirmed IDs

`POST /api/interactions/check`

```json
{
  "medicineIds": [
    "DDInter1951",
    "DDInter20"
  ]
}
```

HTTP 200:

```json
{
  "success": true,
  "message": "Interaction check completed.",
  "data": {
    "checked": true,
    "complete": true,
    "requiresConfirmation": false,
    "resolution": null,
    "unresolved": [],
    "check": {
      "checkedMedicines": [
        {
          "id": "DDInter1951",
          "genericName": "Warfarin"
        },
        {
          "id": "DDInter20",
          "genericName": "Acetylsalicylic acid"
        }
      ],
      "interactions": [
        {
          "medicineA": {
            "id": "DDInter1951",
            "genericName": "Warfarin"
          },
          "medicineB": {
            "id": "DDInter20",
            "genericName": "Acetylsalicylic acid"
          },
          "severity": "major",
          "descriptionAvailable": false,
          "description": null,
          "message": "interaction recorded in this database"
        }
      ],
      "summary": {
        "major": 1,
        "moderate": 0,
        "minor": 0,
        "unknown": 0
      },
      "totalPairsChecked": 1,
      "noRecordPairCount": 0,
      "pairsChecked": [
        {
          "medicineA": {
            "id": "DDInter1951",
            "genericName": "Warfarin"
          },
          "medicineB": {
            "id": "DDInter20",
            "genericName": "Acetylsalicylic acid"
          },
          "status": "recorded",
          "severity": "major",
          "message": "interaction recorded in this database"
        }
      ],
      "metadata": {
        "source": "DDInter",
        "datasetVersion": "be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a",
        "citation": "Tian Y, et al. DDInter 2.0: an enhanced drug interaction resource with expanded data coverage, new interaction types, and improved user interface. Nucleic Acids Research. 2025, 53(D1), D1356–D1362. https://doi.org/10.1093/nar/gkae726"
      },
      "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
    }
  },
  "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
}
```

### Check names with unresolved input

`POST /api/interactions/check`

```json
{
  "names": [
    "Abacavir",
    "Acamprosate",
    "Panadol"
  ]
}
```

HTTP 200. This is an **excerpt** of the response fields (the full `resolution`, `unresolved` items and `check` follow the exact types above):

```json
{
  "success": true,
  "message": "Some inputs need confirmation. Only matched medicines were checked.",
  "data": {
    "checked": true,
    "complete": false,
    "requiresConfirmation": true,
    "unresolved": [
      {
        "index": 2,
        "input": "Panadol",
        "normalizedInput": "panadol",
        "query": "panadol",
        "stripped": [],
        "status": "not_found",
        "message": "No matching generic medicine found. Enter the generic name; brand names are not supported.",
        "duplicateOf": null
      }
    ]
  },
  "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
}
```

The only checked pair is Abacavir–Acamprosate, for which the real snapshot has no record. Panadol is not found and is never translated to another medicine.

### Fewer than two checkable names

`POST /api/interactions/check`

```json
{
  "names": [
    "Abacavir",
    "Panadol"
  ]
}
```

HTTP 200:

```json
{
  "success": true,
  "message": "Some inputs need confirmation. At least 2 distinct matched medicines are required to check interactions.",
  "data": {
    "checked": false,
    "complete": false,
    "requiresConfirmation": true,
    "resolution": {
      "medicines": [
        {
          "id": "DDInter1",
          "genericName": "Abacavir"
        }
      ],
      "items": [
        {
          "index": 0,
          "input": "Abacavir",
          "normalizedInput": "abacavir",
          "query": "abacavir",
          "stripped": [],
          "status": "matched",
          "medicine": {
            "id": "DDInter1",
            "genericName": "Abacavir"
          },
          "duplicateOf": null
        },
        {
          "index": 1,
          "input": "Panadol",
          "normalizedInput": "panadol",
          "query": "panadol",
          "stripped": [],
          "status": "not_found",
          "message": "No matching generic medicine found. Enter the generic name; brand names are not supported.",
          "duplicateOf": null
        }
      ]
    },
    "unresolved": [
      {
        "index": 1,
        "input": "Panadol",
        "normalizedInput": "panadol",
        "query": "panadol",
        "stripped": [],
        "status": "not_found",
        "message": "No matching generic medicine found. Enter the generic name; brand names are not supported.",
        "duplicateOf": null
      }
    ],
    "check": null
  },
  "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
}
```

### Metadata

`GET /api/interactions/meta` → HTTP 200:

```json
{
  "success": true,
  "message": "DDInter reference metadata",
  "data": {
    "source": "DDInter",
    "datasetVersion": "be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a",
    "citation": "Tian Y, et al. DDInter 2.0: an enhanced drug interaction resource with expanded data coverage, new interaction types, and improved user interface. Nucleic Acids Research. 2025, 53(D1), D1356–D1362. https://doi.org/10.1093/nar/gkae726",
    "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
  },
  "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
}
```

The version is the imported snapshot hash. The citation comes from [02-license-notes.md](02-license-notes.md); it is the suggested academic citation, not a claim that the terms mandate that exact sentence. Attribution and license obligations in that document still apply. Metadata declares the configured reference snapshot; it is not a full dataset-health verification.

### Rejected injection object

`POST /api/interactions/check`

```json
{
  "names": {
    "$ne": ""
  }
}
```

HTTP 400:

```json
{
  "success": false,
  "message": "names must be an array of strings.",
  "disclaimer": "Database coverage is limited. This is not medical advice. Consult a doctor or pharmacist. Never stop a medicine without professional advice."
}
```

## Errors and status codes

| Status | Conditions / messages |
| --- | --- |
| 400 | Missing/wrong body or field types; unsupported fields; both/neither names and medicineIds; over 20 supplied items; names over 100; invalid or nonexistent DDInter IDs; invalid q/limit; malformed or oversized JSON |
| 401 | Member 1 protect failures; missing token: Not authorized, no token provided; bad token: Not authorized, invalid token |
| 404 | Unknown path within this router: API route not found |
| 500 | Unexpected service/database/configuration failures: Internal server error |

Representative exact validation messages are `names must be an array of strings.`, `medicineIds must contain at most 20 items.`, `Provide exactly one of names or medicineIds, never both.`, `Each name must be at most 100 characters after trimming.`, `limit must be an integer from 1 to 20.`, `Invalid JSON payload received`, and `JSON body exceeds the 10 KB limit.`.

No driver message, stack trace, raw error object or missing-ID list is included in error responses. The service's missing/mismatched dataset errors become generic 500 responses, never false no-record results.

## Privacy and read-only proof

The router writes one audit entry per completed response with exactly `method`, fixed `path`, `status`, and `timingMs`. Query strings, request bodies, names, IDs, tokens, headers, user IDs, raw errors and arbitrary path segments are not logged by the new code. Unknown subpaths use the fixed `/api/interactions/*` label. All responses set `Cache-Control: no-store`.

No endpoint writes a result, session or medicine list. The API test creates one synthetic authentication user during setup, signs an expiring token from the test environment secret using Member 1's JWT configuration, then takes the baseline. It uses the real `protect` middleware rather than mocking authentication. After all requests it checks every collection count and MongoDB command monitoring. The fixture is deleted afterward; a users collection created only by the fixture is removed only if it is empty. That setup/cleanup is the sole intentional database write in the new test.

Actual full-suite proof:

```text
API_READ_ONLY_PROOF {"before":{"druginteractions":160235,"medicines":1939,"users":1},"after":{"druginteractions":160235,"medicines":1939,"users":1},"writeCommands":0,"requests":108,"auditEntries":108}
API_TEST_FIXTURE_CLEANUP PASS
```

The existing interaction-service test excludes the transient users fixture from its collection-name comparison, so default parallel test execution is stable. The HTTP suite checks all collections and write commands during endpoint execution. Automatic Mongoose collection/index creation stays disabled in the DDI test connection.

## Tests and reproduction

All live database access used the isolated loopback database `smart_risk_ddi_dev` via `TEST_MONGODB_URI`. No shared or production database was contacted. No credential file was read for these tests.

Run from `team-repo/backend`. The following exact Windows commands were used; the random JWT secret exists only in the child-process environment and is never printed or saved.

API-only:

```powershell
$env:TEST_MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
node -e 'process.env.JWT_SECRET=require("node:crypto").randomBytes(48).toString("hex"); const r=require("node:child_process").spawnSync(process.execPath,["--test","tests/ddi/interactionApi.test.js"],{stdio:"inherit",env:process.env});process.exit(r.status??1);'
```

Full backend suite using the unchanged npm test script:

```powershell
$env:TEST_MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
node -e 'process.env.JWT_SECRET=require("node:crypto").randomBytes(48).toString("hex"); const r=require("node:child_process").spawnSync("npm.cmd",["test"],{stdio:"inherit",env:process.env,shell:true});process.exit(r.status??1);'
```

The API suite passed **15 tests, 108 HTTP requests, 108 audit entries, zero endpoint write commands** in **1580.2249 ms**. It exercised all four endpoints, authentication failures, all four actual severities, canonical ordering, duplicates, 190 pairs for 20 medicines, partial/uncheckable names, blanks, all validation boundaries, injection objects, generic 500s, privacy-safe paths and upstream parse-error handling.

The final normal parallel `npm test` passed **148 tests in 19 suites**, zero failures, in **5926.9902 ms**. This comprises 114 existing Member 1 tests, 19 prior DDI tests and 15 new API tests. An earlier serial full run also passed all 148 in 18109.7341 ms. Existing Member 1 tests intentionally exercise configuration/database errors through mocks; their diagnostic output is not evidence of a shared connection.

The first API run exposed the upstream-parser boundary and failed that test. Exporting and mounting the scoped error adapter in the integration test corrected it. No final failures or data mismatches remain.

### Actual API-only output

```text
DDI test database: smart_risk_ddi_dev
✔ all four endpoints reject missing and bad tokens with Member 1 errors and disclaimer (367.9487ms)
✔ search uses real catalog medicines, default limit, explicit limits and trimmed q (57.0336ms)
✔ resolve returns matched, suggestions and not_found; blanks ignored and duplicate status retained (36.1697ms)
API_SEVERITY_CHECKS {"major":1,"moderate":1,"minor":1,"unknown":1}
✔ check IDs returns real records for every severity, including unclassified unknown (66.1525ms)
✔ reversed IDs, duplicates and trimmed IDs produce identical responses (34.4854ms)
✔ 20 real IDs produce 190 pairs; absent records use the exact wording (17.9373ms)
✔ names path returns complete or partial and never checks suggestion IDs (26.9225ms)
✔ fewer than two checkable names or IDs returns 200 checked:false including duplicates and blanks (27.1824ms)
✔ metadata includes pinned source, version, citation and fixed disclaimer (5.1852ms)
✔ POST validation rejects invalid objects, types, injection, long names and over 20 supplied items (160.1099ms)
✔ search rejects missing, short, long, repeated or object parameters and invalid limits (73.3224ms)
✔ invalid JSON, wrong content type, missing and oversized bodies have generic 400 responses (26.1233ms)
✔ documented error adapter handles upstream JSON parser errors with the disclaimer (5.8036ms)
✔ unexpected service failures return generic 500 without internals (13.5952ms)
✔ unknown paths do not echo or log arbitrary medicine-like path segments (3.2549ms)
API_READ_ONLY_PROOF {"before":{"druginteractions":160235,"medicines":1939,"users":1},"after":{"druginteractions":160235,"medicines":1939,"users":1},"writeCommands":0,"requests":108,"auditEntries":108}
API_TEST_FIXTURE_CLEANUP PASS
ℹ tests 15
ℹ suites 0
ℹ pass 15
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 1580.2249
```

### Actual final full-suite totals

```text
ℹ tests 148
ℹ suites 19
ℹ pass 148
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 5926.9902
```

</details>
