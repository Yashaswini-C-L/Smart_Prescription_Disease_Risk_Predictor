# Member 3 integration handoff — Task 10B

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

The only outstanding **DDI data connection** is the body of `backend/services/ddi/prescriptionSource.js`:

```ts
getCurrentPrescriptions(userId: Types.ObjectId): Promise<Array<{
  id: string;
  date: string;
  medicines: Array<{ name: string; medicineId?: string }>;
}>>
```

The default router already injects this function. Its argument is the protected user's ObjectId. Return only owned, current prescriptions, one stable string ID and ISO date per record. Supply only confirmed DDInter IDs. Otherwise pass the original generic name. Throw `PrescriptionSourceNotConnectedError` while disconnected. Return [] only after a successful complete read with no eligible records. No new route, storage or client wiring is needed to replace the source.

The full backend suite passed 159/159 tests in 19 suites with zero skips. The isolated HTTP suite recorded 132 requests, 132 audit entries, unchanged collection counts and zero write commands during requests. Test users were removed. Authenticated-user isolation was verified with injected sources. Real record ownership and current-status filtering still require integration tests.

Member 1 can import InteractionSummaryCard from ../components/ddi/InteractionSummaryCard in Dashboard.jsx and render `<InteractionSummaryCard />` within the existing providers. The dashboard was left unchanged. Confirm self-profile ownership before enabling real reads. The summary is computed on request. Do not use placeholder zeros for unavailable records.

The full frontend suite passed 90/90 tests. Production and preview builds succeeded. [Browser evidence and labeled demo setup](10-frontend.md) cover Chromium and Firefox at 360, 768 and 1280 px. DDI_DEMO=1 selects the demo only in the loopback harness. Leave it unset for the disconnected state.

## Exact lines Member 1 must integrate

In backend/server.js, alongside existing app routes and before the generic 404 handler:

```javascript
app.use('/api/interactions', require('./routes/interactionRoutes'));
app.use('/api/interactions', require('./routes/interactionRoutes').handleError);
```

The second line is a four-argument Express error handler exported on the router. It must precede the global error handler so upstream JSON parse/size errors use the DDI generic shape and disclaimer. Existing global CORS/method/sanitizer responses can terminate before the router; they retain Member 1's shapes. Do not claim the scoped adapter overrides those direct responses. Run an integrated smoke test after mounting. All three DDI routes already use `protect`; do not replace it or add a second authentication implementation. Reference lookups do not take patientProfileId. Record integration will need the separate ownership contract.

In frontend/src/App.jsx:

```jsx
import DrugInteractions from './pages/DrugInteractions';
```

Replace the existing interactions placeholder inside the existing protected Layout routes with:

```jsx
<Route path="interactions" element={<DrugInteractions />} />
```

The existing frontend/src/components/Sidebar.jsx already imports AlertTriangle and contains this entry; retain it exactly once:

```jsx
{ name: 'Drug Interaction', path: '/interactions', icon: AlertTriangle }
```

No extra dashboard, login, layout or auth-provider wrapper is required in the integrated application. Member 1 should run the full frontend suite after replacing the placeholder because existing route tests may need team-owned expectation updates.

## Environment and setup

Run `npm ci` separately in backend/ and frontend/ using their committed lockfiles. There is one package.json per application. The backend is CommonJS. Frontend uses the existing React/Tailwind/Inter stack. Vite is the only Task 7 added direct dependency; Jest/Testing Library were already in the baseline.

| Variable | Purpose |
| --- | --- |
| MONGODB_URI | Explicit team database URI for normal backend/import/verify; no built-in fallback |
| JWT_SECRET | Existing Member 1 auth; privately supplied random secret, at least 32 characters, not a known placeholder |
| JWT_EXPIRES_IN | Existing token expiry; default 7d; use short duration only for local expiry tests |
| PORT | Existing backend port, default 5000 |
| CLIENT_URL | Existing permitted frontend CORS origin, default http://localhost:3000; configure deployment origin |
| NODE_ENV | Existing runtime mode; local harness rejects production |
| REACT_APP_API_URL | Existing frontend API base including /api; never include credentials in this public build setting |
| TEST_MONGODB_URI | Tests only: loopback populated _dev/_test database, no query options |
| DDI_LOCAL_MONGODB_URI | Isolated preview only; same local restrictions, no fallback to shared URI |
| DDI_DEV_PASSWORD | Optional private password for the dedicated local preview fixture account |
| DDI_DEV_PORT | Optional harness port; default 5001; update only preview proxy if overriding |

Use deployment environment/secrets management; do not commit populated .env files. Import/verify do not load dotenv themselves, so provide MONGODB_URI in the process environment. See backend/dev/README.md and [10-frontend.md](10-frontend.md) for local preview startup; the observed Windows port workaround is `npm run dev:ddi -- --port 55173`.

## Shared database import — operator procedure, not performed here

Obtain the eight approved, unchanged CSVs through DDInter's official download route per 02-license-notes.md. Place them in repository-root `data/raw/ddinter/`: `ddinter_downloads_code_A.csv`, B, D, H, L, P, R and V with the same filename pattern. Raw files and import logs are gitignored. The importer pins the inspected SHA-256 snapshot; different source files must be inspected and approved, not forced through by editing the hash/counts.

Before touching the shared database, the team database owner must approve the target and import window. Privately set MONGODB_URI to the intended database, ensure backups/restore arrangements for any existing reference collections, and stop on conflicts rather than deleting data. No shared database has been connected to or imported during this handoff.

From backend/:

```powershell
npm run ddi:import -- --dry-run
if ($LASTEXITCODE -ne 0) { throw 'Dry run failed; stop before connecting.' }
```

This parses all eight files, writes the local gitignored normalization/duplicate audit log, reports counts and makes **no database connection**. Inspect the output and log. Expected 1939 unique medicines, 160235 unique canonical pairs; severity counts below.

Next, use a read-only connection to report the actual database name (URI/credentials are never printed). Disable model auto-creation for this preflight:

```powershell
node -e 'const m=require("mongoose");(async()=>{if(!process.env.MONGODB_URI)throw Error();await m.connect(process.env.MONGODB_URI,{autoCreate:false,autoIndex:false});console.log("Database name:",m.connection.name);await m.disconnect()})().catch(()=>{console.error("Database preflight failed");process.exitCode=1})'
if ($LASTEXITCODE -ne 0) { throw 'Database preflight failed.' }
```

Compare the printed name and the privately configured host with the team-approved target. **The importer itself has no interactive database-name confirmation or local-only guard.** The operator must perform that check before the next write command, in the same shell without changing MONGODB_URI. For an explicit manual gate:

```powershell
$ddiApprovedDatabase = Read-Host 'Enter the team-approved database name just verified'
$ddiConfirmedDatabase = Read-Host 'Re-enter that database name to authorize the import'
if ([string]::IsNullOrWhiteSpace($ddiApprovedDatabase) -or $ddiApprovedDatabase -cne $ddiConfirmedDatabase) { throw 'Import not confirmed.' }
npm run ddi:import
if ($LASTEXITCODE -ne 0) { throw 'Import failed; investigate without deleting records.' }
npm run ddi:verify
if ($LASTEXITCODE -ne 0) { throw 'Verification failed; do not release the module.' }
```

The manual gate records operator intent, not an independent URI comparison; the preceding live database-name check remains mandatory. The importer creates required indexes and upserts in batches of 1000. It does not erase collections. A conflicting existing document can cause a unique-index error; investigate rather than forcing a replacement. Re-running the exact snapshot is idempotent, as tested in Task 3. Restart application processes after importing/updating the catalog because the resolver caches reference names in memory.

| Verification | Expected |
| --- | ---: |
| Medicines | 1939 |
| Interaction documents / unique pairs | 160235 / 160235 |
| Major | 26914 |
| Moderate | 96675 |
| Minor | 6833 |
| Unknown | 29813 |
| Missing/mismatched medicines, reversed/duplicate/self pairs, dangling references, missing CSV pairs, provenance mismatches | 0 each |

Verifier also checks medicine _id/searchName indexes, unique medicineA+medicineB index and five random real CSV pairs. Collection names are exactly `medicines` and `druginteractions`; do not rename them. Unknown is 29,813 / 160,235 = **18.61%** of unique recorded pairs, not a low-risk category.

## Test commands

Populate a dedicated local reference database first. Never set TEST_MONGODB_URI to the shared database. From backend/:

```powershell
$env:TEST_MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
node -e 'process.env.JWT_SECRET=require("node:crypto").randomBytes(48).toString("hex");const r=require("node:child_process").spawnSync("npm.cmd",["test"],{stdio:"inherit",env:process.env,shell:true});process.exit(r.status??1)'
```

The test JWT secret exists only in the child environment. API tests create/delete their isolated auth fixture and monitor endpoint writes. Other Member 1 suites use mocks. Do not run ddi:import against a shared environment just to execute tests.

From frontend/:

```powershell
$env:CI='true'
npm test -- --watchAll=false --runInBand
npm run build:ddi
npm run build
```

The Vite build includes the DDI page through the temporary entry. The CRA build currently validates Member 1's unchanged App.jsx and still contains its placeholder until the documented route replacement. Run both `npm audit --omit=dev --json` and `npm audit --json` in each directory. [Task 9 close-out](14-closeout.md) separates production flags from toolchain ownership: backend production has 3 affected-package entries, full backend 5; frontend has 70 under either command because Member 1 lists CRA/testing tools as dependencies. No audit fix/force upgrade was run. Module 3 csv-parse 6.2.1 has no non-breaking fix; its proposed 7.x upgrade remains a separate decision.

## Remove only after successful integrated smoke tests

Temporary preview files: frontend/ddi-preview.html, frontend/src/ddi-preview.jsx, frontend/vite.config.mjs. Remove dev:ddi/build:ddi scripts and Vite dependency/lock entries only if the team will retain CRA. Do not remove DDI page/components/service/tests/reference fixture or Member 1's baseline frontend. Remove generated dist-ddi output through normal local cleanup; it is not committed.

Local-only backend/dev/ddiLocal.js, ddiDemoSource.js, ddiServer.js, ddiToken.js and README.md can be removed or retained as explicitly non-deployed developer tooling. Never deploy the fixture-creation script or local harness as the production entry point. The local fixture may be removed from the local development DB separately after testing; do not touch patient or reference collections. All removal instructions here are handoff notes, not deletions performed now.

## Release decisions

Resolve critical/high dependency audit findings with the team before deployment; major-version fixes need compatibility testing. Task 9 fixes a reproduced synchronization race in the DDI test helper and adds a deferred-response regression: an existing duplicate chip is no longer treated as completion of a new request. The exact historical Task 8 failure cannot be attributed retrospectively because its original assertion output was truncated. See the before/after full-suite campaign evidence in [14-closeout.md](14-closeout.md); keep full CI diagnostics rather than retries. Firefox and Chromium passed the Task 10B local checks. Safari and assistive-technology checks remain open. Confirm the real source contract and perform the application mounts before release.
