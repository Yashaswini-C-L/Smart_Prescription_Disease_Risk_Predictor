# Member 3 handoff — saved prescription analysis

Team main f3871d1 was merged. The application router, scoped adapter, protected page and sidebar are already wired. The data source reads Member 2’s MedicalRecord directly. The dashboard now displays the selected profile’s interaction summary.

Each saved prescription is analyzed independently for the selected active patient profile. Interactions across different prescriptions are not detected. No medicines are pooled across people. Saved is not the same as currently taken. Only generic names are supported. Brand names are not matched. There is no brand-to-generic mapping. Unrecognized and ambiguous names are shown as “not checked”. Only exact standardized matches enter pair checks. DDInter provides severity only, with no descriptions.

The single inclusion rule is `prescriptionFilter(accountOwnerId, patientProfileId)` in `backend/services/ddi/prescriptionSource.js`. Both history and summary use this filter for counts and reads. Keep both ownership predicates mandatory. If a reliable active-status field is agreed later, add the eligibility predicate there. Never infer activity from the record date or free-text duration.

## Dashboard integration

`frontend/src/pages/Dashboard.jsx` renders one `<InteractionSummaryCard />` beneath the three remaining statistics. The old “Active Interactions” tile was removed. The dashboard controller still returns a fixed zero in `stats.drugInteractionsDetected`. The UI ignores this field.

The card uses the authenticated client to request `GET /api/interactions/summary?patientProfileId=<selectedPatient._id>`. It resets on account or profile changes and cancels the previous request. The summary covers the latest 20 saved prescriptions and shows the total available. The protected `/interactions` page uses the same component with `showPrescriptions` for paginated details. No additional dashboard request or mount is needed.

### Local dashboard verification

The production build compiled and all 103 frontend tests passed across 14 suites. The dashboard regression tests cover the selected profile, missing profile and empty state. The account reactivation test checks its own status banner while the card announces its loading state independently.

Chromium 149 and Firefox 151 each passed at 360, 768 and 1280 px using the production build, Express and local MongoDB. The temporary records used a major pair from the local DDInter catalog.

| Profile scenario | Dashboard and interaction page |
| --- | --- |
| Both medicines in one prescription | 1 analyzed, 1 with interactions, 0 unchecked, 1 major interaction |
| Same medicines split between two prescriptions | 0 analyzed, 0 with interactions, 2 unchecked |

Switching back restored the first profile’s counts. The lab report was excluded. Neither screen overflowed horizontally. Chromium also showed the empty state before records were added. The temporary account, two profiles and four records were removed. No shared database was used.

## Task 11 verification — 17 December 2026

- Full backend npm test passed 171/171 in 24 suites (21.34 s). During 143 HTTP requests the monitor recorded 143 fixed-path audit entries and zero writes. Counts stayed at 1,939 medicines, 160,235 pairs, 25 medical records, five profiles and three users during the request window. Temporary fixtures were removed. The local two-account tests covered foreign and archived profiles, labs, name-only matching, an unmatched brand and unavailable catalogs. The 21-prescription case reported 20 in the window, one analyzed, 19 skipped, one outside the window. Equal-date boundaries matched the cursor and page reads.
- Frontend Jest passed 102/102 in 14 suites (52.14 s). The first run failed the legacy 20-item checker test. Restricting repeated DOM queries to the picker and exact removal label preserved the assertions and timeout. The production React build compiled successfully.
- The real Express app and production React build ran on loopback with TEST_MONGODB_URI and transient credentials. One disposable account had two profiles. One profile had a DDInter major pair in one prescription. The other had those same names split into two prescriptions. The browser used the real login, sidebar, Family Management selection and interaction routes. No demo harness or shared database was used.

| Browser | 360 px | 768 px | 1280 px |
| --- | --- | --- | --- |
| Chromium 149 | Pass | Pass | Pass |
| Firefox 151 | Pass | Pass | Pass |

Every case displayed the within-prescription major warning, switched to two separate “Not enough medicines to compare.” cards without a hit, and redirected to login with a 401 after a signed expired test token was supplied. No horizontal overflow or fixture medicine names in local storage were detected. All three browser records, both profiles and the account were removed. History pagination beyond the first window was tested via HTTP and React tests. The later dashboard checks are recorded under [Dashboard integration](#dashboard-integration).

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
npm run build
```

The production build includes the integrated page. Run both `npm audit --omit=dev --json` and `npm audit --json` in each directory. [Task 9 close-out](14-closeout.md) separates production flags from toolchain ownership: backend production has 3 affected-package entries, full backend 5; frontend has 70 under either command because Member 1 lists CRA/testing tools as dependencies. No audit fix/force upgrade was run. Module 3 csv-parse 6.2.1 has no non-breaking fix; its proposed 7.x upgrade remains a separate decision.

## Remove only after successful integrated smoke tests

Temporary preview files: frontend/ddi-preview.html, frontend/src/ddi-preview.jsx, frontend/vite.config.mjs. Remove dev:ddi/build:ddi scripts and Vite dependency/lock entries only if the team will retain CRA. Do not remove DDI page/components/service/tests/reference fixture or Member 1's baseline frontend. Remove generated dist-ddi output through normal local cleanup; it is not committed.

Local-only backend/dev/ddiLocal.js, ddiDemoSource.js, ddiServer.js, ddiToken.js and README.md can be removed or retained as explicitly non-deployed developer tooling. Never deploy the fixture-creation script or local harness as the production entry point. The local fixture may be removed from the local development DB separately after testing; do not touch patient or reference collections. All removal instructions here are handoff notes, not deletions performed now.

## Release decisions

Resolve critical/high dependency audit findings with the team before deployment; major-version fixes need compatibility testing. Task 9 fixes a reproduced synchronization race in the DDI test helper and adds a deferred-response regression: an existing duplicate chip is no longer treated as completion of a new request. The exact historical Task 8 failure cannot be attributed retrospectively because its original assertion output was truncated. See the before/after full-suite campaign evidence in [14-closeout.md](14-closeout.md); keep full CI diagnostics rather than retries. Firefox and Chromium passed the Task 10B local checks. Safari and assistive-technology checks remain open. After deployment, confirm the selected profile’s dashboard counts agree with the interaction page and verify the unavailable-catalog state in a test environment.
