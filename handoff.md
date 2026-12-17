# Module 3 final handoff — Drug Interaction Detection

**Smart Prescription & Disease Risk Predictor** · [Merged implementation, PR #7](https://github.com/Yashaswini-C-L/Smart_Prescription_Disease_Risk_Predictor/pull/7)

The dashboard and the protected `/interactions` page are integrated. Both read the selected profile’s saved prescriptions from Member 2’s medical records. The router, sidebar and dashboard card are already mounted. No additional result collection or migration is needed.

**The shared DDInter import is complete.** The team can use `SmartPrescriptionDB` without importing the CSVs again. See the [verification results](#shared-database-import) and [remaining release checks](#release-checks).

[Release checklist](to-do.md) · [Maintenance notes](agent.md) · [API contract](docs/ddi/09-api.md) · [Frontend guide](docs/ddi/10-frontend.md) · [Prescription source](docs/ddi/11-integration-contract.md)

## Deployment verification for Members 1–3

On 18 December 2026 the [deployment checks](docs/deployment.md) passed locally on code commit `4a43b87`. The suite passed 178 backend and 112 frontend tests. Full and production-only npm audits reported zero findings in each directory. The upgraded app passed both builds and browser checks against local MongoDB. The shared-database run below predates these dependency changes.

## Latest integration check

On 18 December 2026 the local production React build and Express backend ran against the shared `SmartPrescriptionDB` on `SMART-RISKMERGED` (application commit `6702c84`). This check did not cover a deployed server.

| Check | Observed result |
| --- | --- |
| Authentication | The backend loaded the persistent signing key from the ignored `backend/.env`. Chromium stayed signed in across a second backend restart. Firefox signed in separately. The health endpoint returned HTTP 200. |
| Prescription entry | A disposable account started with an empty profile. Member 2’s form saved one prescription containing warfarin and aspirin (HTTP 201). Both names were present on the intended profile. |
| Drug Interaction page | The red Major card showed both catalog names, “aspirin (checked as Acetylsalicylic acid)” and the consultation recommendation. Both medicines were checked. |
| Dashboard | 1 stored, 1 analyzed, 1 with interactions and 0 with too few medicines. Severity totals were 1 major, 0 moderate, 0 minor and 0 unknown. |
| Browser coverage | Chromium 149 and Firefox 151 displayed both views at 360, 768 and 1280 px without horizontal overflow. |
| Cleanup | Removed the temporary prescription, profile and account. Confirmed zero remaining records for that test owner. |

The [latest automated run](#task-12-verification) used local data. All **287 tests** passed (175 backend and 112 frontend), along with the React production build and DDI preview build. The shared check above was a separate browser run.

## What the results mean

- Each saved prescription is checked independently. The same pair in two prescriptions counts twice. **Interactions across different prescriptions are not detected.** A saved prescription does not establish current use.
- The checker accepts exact standardized catalog names and the four verified generic alternatives below. It leaves ambiguous and unrecognized entries unchecked. Brand matching and automatic acceptance of suggestions are disabled.
- A prescription with fewer than two matched medicines is unchecked. A pair with no record means “No interaction found in this database”. An unknown severity means “Recorded, severity not classified.” DDInter supplies severity only, without descriptions.
- Results are limited by DDInter coverage and are not medical advice. Consult a doctor or pharmacist before changing any medicine.

## Data flow and API

Member 1’s authentication middleware identifies the account. The profile middleware verifies that the selected profile belongs to that account and is active. In [prescriptionSource.js](backend/services/ddi/prescriptionSource.js), `prescriptionFilter(accountOwnerId, patientProfileId)` applies both checks to counts and reads. Only prescription records qualify. Lab reports are excluded. Never infer active medication use from dates or free-text duration.

| Authenticated GET endpoint | Purpose |
| --- | --- |
| `/api/interactions/summary?patientProfileId=<id>` | Counts and individual results for the latest 20 prescriptions, with the full total and a truncation flag. |
| `/api/interactions/prescriptions?patientProfileId=<id>&page=1&limit=20` | Newest-first history, up to 20 per page. The API also supports cursors. |
| `/api/interactions/meta` | Dataset version, attribution and disclaimer. No profile selector required. |

Results are computed on request. Keep the empty profile, unavailable catalog and failed request states distinct. Never display missing data as zero interactions. Manual medicine browsing remains disabled.

## Fresh local import and workflow verification

On 17 December 2026, the integration check used the eight existing DDInter 2.0 CSVs in `data/raw/ddinter/` and a new, empty database named `ddi_integration_20261217_a7_test` on loopback port 27183. Both `MONGODB_URI` and `TEST_MONGODB_URI` pointed to this local database for the checks. This earlier run preceded the [shared verification](#shared-database-import).

From `backend/`, the dry run (`npm.cmd run ddi:import -- '--dry-run'`) read 222,383 rows and found 62,148 duplicates. The subsequent `npm run ddi:import` inserted 1,939 medicines and 160,235 interaction pairs in 56.209 seconds. The snapshot SHA-256 was `be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a`.

| Local verification | Observed |
| --- | --- |
| Severity counts | 26,914 major, 96,675 moderate, 6,833 minor, 29,813 unknown |
| `npm run ddi:verify` | Zero missing or mismatched medicines or pairs, duplicate or reversed pairs, self pairs, dangling references or provenance mismatches. All three index checks and all five random CSV spot checks passed in 6.373 seconds. |
| `node --test tests/ddi/*.test.js` | 45 passed, 0 failed, 0 skipped. Includes five CSV examples per severity, unresolved names and all pair combinations for 2, 3, 10 and 20 medicines. |
| `npm test` | 171 passed, 0 failed, 0 skipped across the full backend suite, including the DDI tests. |

The production frontend and Express backend used the verified local catalog. A disposable account saved five prescriptions through Member 2’s upload form. A matched pair absent from DDInter displayed “No interaction found in this database”. Prescriptions with zero or one medicine showed an incomplete check. A recorded unknown pair displayed “Recorded, severity not classified.” A three-entry prescription containing warfarin, acetylsalicylic acid and Panadol displayed the red Major card for the two matched medicines and “Medicines not checked: 1” for the unmatched entry.

Chromium 149 and Firefox 151 displayed all five saved results at 360, 768 and 1280 px. The dashboard summary omitted medicine names. The browser checks found no horizontal overflow or test medicine names in local storage. The five records, profile and account were removed after testing. The verified reference catalog remains available in the dedicated test database.

## Task 12 common names

Aspirin resolves to Acetylsalicylic acid, Paracetamol to Acetaminophen, Adrenaline to Epinephrine and Albuterol to Salbutamol. See the [official sources and procedure for adding a name](docs/ddi/06-name-standardization.md#verified-common-names). Edit only [synonyms.json](backend/services/ddi/synonyms.json) for additions, verify the target against the catalog, run the list tests and restart the backend. No catalog migration or package installation is required.

The [prescription response](docs/ddi/08-interaction-checking.md#verified-names-in-saved-prescriptions) preserves the alias for display. The alias and canonical name count once per prescription. No brand, salt, combination or class mapping was added. Panadol remains unchecked. Fuzzy results require confirmation and are excluded from saved-prescription checks. This supersedes the pre-Task 12 aspirin observation in the [integration report](docs/integration-report.md).

### Task 12 verification

- Only local `smart_integration_dev` was used. All 175 backend tests passed across 24 suites (19.076 s). This includes every alias target, duplicate spellings, the same interaction for both aspirin spellings, independent prescriptions, brand exclusion and fuzzy suggestions.
- Frontend tests passed 112/112 across 14 suites (31.806 s) after correcting a duplicate render in the new test. Both `npm run build` and `npm run build:ddi` passed. Vite repeated two lucide-react directive warnings.
- Chromium 149.0.7827.55 and Firefox 151.0 passed at 360, 768 and 1280 px. Each width used fresh form submissions for warfarin with aspirin and warfarin with Panadol. The first showed the red Major highlight and “aspirin (checked as Acetylsalicylic acid)”. The second showed Panadol as not checked and too few medicines to compare. No horizontal overflow was measured on the checked results.
- On each browser's profile the dashboard progressed from 1 to 2 to 3 for each metric (analyzed, with interactions, too few) as each pair of records was added. No dashboard or legacy API edit was needed.
- Removed 12 temporary records, two profiles and two users. Final counts were zero for those collections, with 1,939 medicines and 160,235 pairs remaining.

## Dashboard integration

`frontend/src/pages/Dashboard.jsx` renders one `<InteractionSummaryCard />` beneath the three remaining statistics. The old “Active Interactions” tile was removed. The dashboard controller still returns a fixed zero in `stats.drugInteractionsDetected`. The UI ignores this field.

The card uses the authenticated client to request `GET /api/interactions/summary?patientProfileId=<selectedPatient._id>`. It resets on account or profile changes and cancels the previous request. The summary covers the latest 20 saved prescriptions and shows the total available. The protected `/interactions` page uses the same component with `showPrescriptions` for paginated details. No additional dashboard request or mount is needed.

### Local dashboard verification

An earlier dashboard build passed all 108 frontend tests then present across 14 suites. The Drug Interaction page highlights the highest-severity pair with its prescription number. Enter generic names in Medicine Details during upload. Attached files are not scanned for names. See the [result states](docs/ddi/10-frontend.md#results-after-saving-a-prescription).

Chromium exercised the upload form with five temporary prescriptions covering a major pair, an unknown-severity pair, a pair without a record, one medicine and no names. Chromium and Firefox displayed the resulting cards at 360, 768 and 1280 px without horizontal overflow. No fixture names appeared in local storage. The temporary records, profile and account were removed.

Earlier dashboard checks follow. The dashboard regression tests cover the selected profile, missing profile and empty state. The account reactivation test checks its own status banner while the card announces its loading state independently.

Chromium 149 and Firefox 151 each passed at 360, 768 and 1280 px using the production build, Express and local MongoDB. The temporary records used a major pair from the local DDInter catalog.

| Profile scenario | Dashboard and interaction page |
| --- | --- |
| Both medicines in one prescription | 1 analyzed, 1 with interactions, 0 unchecked, 1 major interaction |
| Same medicines split between two prescriptions | 0 analyzed, 0 with interactions, 2 unchecked |

Switching back restored the first profile’s counts. The lab report was excluded. Neither screen overflowed horizontally. Chromium also showed the empty state before records were added. The temporary account, two profiles and four records were removed. No shared database was used.

## Additional verification

The backend suite passed **171/171 tests across 24 suites** in the 17 December 2026 run. The request monitor recorded 143 fixed-path audit entries for 143 HTTP requests and zero writes. Tests covered foreign and archived profiles, unavailable catalogs, unmatched names and pagination. With 21 prescriptions, 20 entered the summary window and one remained available in history.

Earlier browser checks also confirmed that an expired token redirected to login and that fixture medicine names did not appear in local storage. See the [latest integration check](#latest-integration-check) for current browser results.

## Environment and setup

Run `npm ci` in both `backend/` and `frontend/`. Configure the environment below, then run `npm start` in each directory using separate terminals. For local work, use a dedicated local database populated with the verified reference catalog. The integrated app runs without the Vite preview.

| Variable | Purpose |
| --- | --- |
| MONGODB_URI | Explicit team database URI for normal backend/import/verify; no built-in fallback |
| JWT_SECRET | Existing Member 1 auth; privately supplied random secret, at least 32 characters, not a known placeholder |
| JWT_EXPIRES_IN | Existing token expiry; default 7d; use short duration only for local expiry tests |
| PORT | Existing backend port, default 5000 |
| CLIENT_URL | Development default http://localhost:3000. The production launcher requires the exact HTTPS origin with no trailing slash. |
| HOST, TRUSTED_PROXY | Optional production bind host and explicitly trusted proxy addresses. See the runbook. |
| NODE_ENV | Existing runtime mode; local harness rejects production |
| REACT_APP_API_URL | Existing frontend API base including /api; never include credentials in this public build setting |
| TEST_MONGODB_URI | Tests only: loopback populated _dev/_test database, no query options |
| DDI_LOCAL_MONGODB_URI | Isolated preview only; same local restrictions, no fallback to shared URI |
| DDI_DEV_PASSWORD | Optional private password for the dedicated local preview fixture account |
| DDI_DEV_PORT | Optional harness port; default 5001; update only preview proxy if overriding |

Configure each checkout privately. This checkout’s `JWT_SECRET` persists across restarts. Keep it stable and out of Git. The application loads `backend/.env` on startup. The standalone import and verification scripts need `MONGODB_URI` in the process environment. See [local development notes](backend/dev/README.md) for the optional preview.

## Shared database import

**Completed and verified in `SmartPrescriptionDB`.** The dry run parsed eight CSVs with 222,383 rows and 62,148 duplicates. Both reference collections were empty before the import. The importer inserted 1,939 medicines and 160,235 pairs without changing existing documents. Import took 5,130.920 seconds and verification took 21.708 seconds.

All [verification counts](#shared-verification-counts) matched the source. All three index checks and five random CSV comparisons passed. No additional import is needed for this database.

### Future imports only

Use this procedure only for a new database or an approved catalog change. Skip it for normal application setup.

Obtain the eight approved, unchanged CSVs through DDInter's official download route as described in [license and citation notes](docs/ddi/02-license-notes.md). Place them in repository-root `data/raw/ddinter/`: `ddinter_downloads_code_A.csv`, B, D, H, L, P, R and V with the same filename pattern. Raw files and import logs are gitignored. The importer pins the inspected SHA-256 snapshot; different source files must be inspected and approved, not forced through by editing the hash/counts.

For a future shared import, confirm the target and import window with the database owner. Set `MONGODB_URI` privately in the shell, arrange a backup for existing collections and stop on conflicts without deleting data.

From `backend/` in PowerShell

```powershell
npm.cmd run ddi:import -- '--dry-run'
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

### Shared verification counts

| Check | Verified in SmartPrescriptionDB |
| --- | ---: |
| Medicines | 1,939 |
| Interaction documents / unique pairs | 160,235 / 160,235 |
| Major | 26,914 |
| Moderate | 96,675 |
| Minor | 6,833 |
| Unknown | 29,813 |
| Missing or mismatched medicines, reversed or duplicate pairs, noncanonical or self pairs, dangling references, missing CSV pairs and pair or provenance mismatches | 0 each |

Verifier also checks medicine _id/searchName indexes, unique medicineA+medicineB index and five random real CSV pairs. Collection names are exactly `medicines` and `druginteractions`; do not rename them. Unknown is 29,813 / 160,235 = **18.61%** of unique recorded pairs, not a low-risk category.

## Test commands

The commands below use PowerShell on Windows.

Populate a dedicated local reference database first. Never set `TEST_MONGODB_URI` to the shared database. Run from `backend/` in a separate test shell and close it afterward so the local database settings do not override normal app startup.

```powershell
$env:TEST_MONGODB_URI='mongodb://127.0.0.1:27183/smart_integration_dev'
$env:MONGODB_URI=$env:TEST_MONGODB_URI
node -e 'process.env.JWT_SECRET=require("node:crypto").randomBytes(48).toString("hex");const r=require("node:child_process").spawnSync("npm.cmd",["test"],{stdio:"inherit",env:process.env,shell:true});process.exit(r.status??1)'
```

The test JWT secret exists only in the child environment. API tests create/delete their isolated auth fixture and monitor endpoint writes. Other Member 1 suites use mocks. Do not run ddi:import against a shared environment just to execute tests.

Run from `frontend/`.

```powershell
$env:CI='true'
npm.cmd test -- --watchAll=false --runInBand
npm run build
npm run build:ddi
```

## Release checks

- Coordinate credential rotation with the database owner, update private configurations and verify connectivity after rotation.
- Repeat `npm audit --omit=dev` and `npm audit` in both directories for every release. The [deployment report](docs/deployment.md) supersedes the historical Task 9 dependency findings.
- Repeat the profile-switch test on the deployed build using designated test accounts. Check unavailable-catalog handling in an isolated test environment. Safari and assistive-technology checks remain open.
- Keep the [DDInter attribution](docs/ddi/02-license-notes.md) in the application and report. Keep raw CSV files, import logs, credentials and patient documents out of Git.

## Optional preview cleanup

If retiring the preview, remove only `frontend/ddi-preview.html`, `frontend/src/ddi-preview.jsx`, the preview scripts and preview-specific configuration. Keep Vite, `frontend/vite.config.mjs`, `frontend/index.html` and the integrated DDI code.

The harness in `backend/dev/` is for local development only. Never deploy its fixture or token scripts. Use the shared Express application for normal operation.
