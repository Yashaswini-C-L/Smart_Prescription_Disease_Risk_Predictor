# Integration report for Members 1, 2 and 3

17 December 2026 | `SMART-RISKMERGED` | Local MongoDB only

## Git and scope

Started at team `origin/main` (`4053647`, including PR #7). It already contained `member-1-auth-dashboard` (`4102cd6`), `family-health-management` (`eba2662`) and `member-2-medical-records` (`cedbe72`). Merged `origin/member-3-drug-interactions` (`0139186`) as `b2591af` without conflicts. The local-only launch script from the separate integration checkout was excluded. No changes to team main or member branches.

## Wiring audit

- Member 1's `backend/server.js` mounts auth at `/api/auth`, self and family profiles at `/api/patients`, dashboard at `/api/dashboard`, medical records at `/api/records` and interactions at `/api/interactions`. The interaction error adapter is mounted on the same prefix before the global handlers. Family operations use the patient routes. Adding a second family router would duplicate them.
- Startup calls the single connection in `backend/config/db.js` using only `MONGODB_URI`. The test helper uses a separate local `TEST_MONGODB_URI`. The optional preview has its own loopback guard. Neither is an application connection.
- One AuthProvider and one PatientProvider wrap the protected routes in `frontend/src/App.jsx`. The sidebar links to dashboard, family, timeline, drug interactions and profile. Risk assessment and roadmap links open existing placeholders outside this integration.
- Timeline and uploads use the patient context's selected ID. The DDI card uses the same selected profile's `_id`. Both clients send `patientProfileId` as a query parameter. Uploads also include it in multipart form data. Records, dashboard and DDI reads run `resolvePatientContext()` to enforce active profile and authenticated owner.
- Member 1's `frontend/src/pages/Dashboard.jsx` already renders `InteractionSummaryCard` (commit `2b2e95b`). No additional edit needed. The legacy dashboard API field `stats.drugInteractionsDetected` remains zero for compatibility with existing tests. The displayed counts come from `/api/interactions/summary` and change with the profile.
- No duplicate direct dependencies in either manifest (9 backend, 16 frontend). No repeated source basenames, identical source files or repeated top-level component names in the 38 non-test JS/JSX files checked. No duplicate template keys. No packages added.

## Change inventory

| Owner | Files edited in this pass | Reason |
| --- | --- | --- |
| Member 1 / shared backend | `backend/.env.example` | Document optional runtime mode and separate shell-only test and preview settings. |
| Member 1 / shared client | `frontend/.env.example` | Document the optional API base override without introducing a second API client. |
| Shared integration, Members 1–3 | `README.md`, `docs/api-contracts.md`, `docs/integration-report.md` | Correct setup, active routes, ownership and dashboard contract. Record results. |

No application, dependency, database schema or test code was edited in this pass. The merge brought in these existing Member 3 changes relative to team main:

- `frontend/src/components/ddi/InteractionResults.jsx`, `frontend/src/components/ddi/InteractionSummaryCard.jsx`, `frontend/src/components/ddi/PrescriptionCard.jsx`, `frontend/src/components/ddi/ddi.css`, `frontend/src/pages/DrugInteractions.test.jsx`.
- `README.md`, `agent.md`, `docs/api-contracts.md`, `docs/ddi/10-frontend.md`, `docs/ddi/11-integration-contract.md`, `docs/ddi/13-quality-report.md`, `to-do.md` and the move from `docs/ddi/12-handoff.md` to `handoff.md`.

## Test and build results

| Check | Observed |
| --- | --- |
| Backend, local test database via TEST_MONGODB_URI | `npm test` exited successfully. Explicit `node --test "tests/*.test.js" "tests/ddi/*.test.js"` across all 13 test files confirmed 171/171 passing in 24 suites, zero skipped or cancelled, 22.35 s. |
| Frontend, CI mode | `npm test -- --watchAll=false --runInBand` passed 111/111 in 14 suites, 54.681 s. |
| React production app | `npm run build` compiled successfully with a same-origin API base. |
| DDI preview | `npm run build:ddi` succeeded. Vite warned that two lucide-react module-level `use client` directives may be lost. |
| Backend production check | No backend build script exists. Started the CommonJS app in production mode against local development MongoDB. `GET /api/health` returned 200 with success true. |

## Reference data

Confirmed the loopback database `smart_integration_dev` was empty. From `backend/`, ran `npm.cmd run ddi:import -- '--dry-run'`, then `npm.cmd run ddi:import`, then `npm.cmd run ddi:verify`. The dry run parsed eight CSVs without connecting. It counted 222,383 rows and 62,148 duplicates. The import inserted 1,939 medicines and 160,235 unique pairs. Elapsed times were 3.212 s, 77.899 s and 6.134 s respectively.

| Major | Moderate | Minor | Unknown |
| ---: | ---: | ---: | ---: |
| 26,914 | 96,675 | 6,833 | 29,813 |

All three index checks and five sampled CSV rows passed. Zero medicine mismatches, duplicate/reversed pairs, noncanonical/self pairs, dangling references, missing pairs or pair/provenance mismatches. No shared database was contacted.

## End-to-end results

Used the production React build and real Express app on loopback with disposable local accounts. Playwright drove the browser UI. Each matrix run registered, logged in from a fresh session, created a family profile, saved six prescriptions via the timeline form, switched profiles, compared both views and let a short-lived token expire. No mocked responses or direct database inserts supplied the patient data. The fixtures exercise the catalog and make no clinical claims.

| Browser | Width | Registration, login, family and saves | DDI and dashboard match on both profiles | Expiry | Horizontal overflow |
| --- | ---: | --- | --- | --- | ---: |
| Chromium 149.0.7827.55 | 360 | Pass | Pass | 401, login | 0 px |
| Chromium 149.0.7827.55 | 768 | Pass | Pass | 401, login | 0 px |
| Chromium 149.0.7827.55 | 1280 | Pass | Pass | 401, login | 0 px |
| Firefox 151.0 | 360 | Pass | Pass | 401, login | 0 px |
| Firefox 151.0 | 768 | Pass | Pass | 401, login | 0 px |
| Firefox 151.0 | 1280 | Pass | Pass | 401, login | 0 px |

Overflow measured as document width beyond the viewport at registration, family and prescription submission and on both result views. The expiry check used a fresh login with a six-second JWT and waited seven seconds before navigating to interactions. The summary returned 401, the client removed its token and the browser returned to login.

- **Self profile, four saved prescriptions.** Warfarin with `aspirin` left aspirin marked “not checked” and showed “Not enough medicines to compare”. With `acetylsalicylic acid` instead, the application displayed both matched names and Major. The two other records showed “Recorded, severity not classified.” and “No interaction found in this database” respectively. Both views reported 3 analyzed, 2 with interactions and 1 with too few medicines.
- **Family profile, two saved prescriptions.** Split the two medicines of a verified major pair across two single-medicine prescriptions. Both displayed “Not enough medicines to compare”. Both views reported 0 analyzed, 0 with interactions and 2 with too few medicines. The self profile's findings did not carry over.
- **Cleanup.** Each run deleted its own six medical records, two patient profiles and one user and verified zero remaining for that owner. The initial cross-browser check and six independent matrix runs removed 42 records, 14 profiles and 7 users in total. Both local databases retained the reference catalog only.

## Still open

- Shared import, deployment and testing against a shared environment were excluded. The release owner must coordinate any shared import separately.
- The check covers saved prescriptions independently. It cannot establish current use or detect interactions between prescriptions. The dashboard covers the latest 20. Generic names must match the catalog. No aspirin alias was added. A missing record never establishes safety.
- Only the browser versions and widths listed above were exercised. The legacy dashboard API placeholder and the preview bundler warnings remain. The dashboard component does not use that placeholder.
