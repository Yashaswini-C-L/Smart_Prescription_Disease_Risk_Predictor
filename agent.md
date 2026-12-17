# Module 3 integration notes

Use [to-do.md](to-do.md) for release tasks and [the handoff](handoff.md) for setup, DDInter verification and test commands.

## Deployment

Use the [Members 1–3 runbook](docs/deployment.md). The main frontend and optional preview both require Vite. Run tests against a populated loopback database. The latest release checks used local MongoDB only.

## Shared database and authentication

Verified on 18 December 2026 from `SMART-RISKMERGED` at `6702c84`. The app ran locally against the shared `SmartPrescriptionDB`.

- The one-time DDInter import is complete. Do not repeat it during setup. Verification found 1,939 medicines and 160,235 unique pairs (26,914 major, 96,675 moderate, 6,833 minor and 29,813 unknown). All three index checks and five CSV spot checks passed with zero missing or mismatched records.
- This checkout loads a persistent `JWT_SECRET` from the ignored `backend/.env`. Keep it stable across restarts. Other checkouts need their own private configuration. Never print or commit credentials.
- Coordinate database credential rotation with the database owner. Update private configurations and verify connectivity after rotation.

## Dashboard and detailed results

- `frontend/src/pages/Dashboard.jsx` mounts `InteractionSummaryCard` once. The legacy `stats.drugInteractionsDetected` value is a placeholder. Keep it out of the UI.
- `frontend/src/pages/DrugInteractions.jsx` enables prescription details on the same card. Keep the manual checker hidden.
- Use the authenticated client and the selected patient profile. The summary covers the latest 20 saved prescriptions. Older records are available through paginated history.
- Keep account ownership and active profile checks on the server. Analyze each saved prescription independently. Never infer current use or combine medicines across prescriptions. Keep unrecognized names, unknown severity, unavailable data and empty results distinct.
- Do not log or persist medicine lists in the browser. Keep credentials, patient files and raw DDInter downloads out of Git.

## Name matching

The [reviewed synonyms](backend/services/ddi/synonyms.json) map Aspirin to Acetylsalicylic acid, Paracetamol to Acetaminophen, Adrenaline to Epinephrine and Albuterol to Salbutamol. Follow the [verification procedure](docs/ddi/06-name-standardization.md#adding-an-entry) before adding names. Show the saved spelling and checked name on the card. Deduplicate by DDInter ID within each prescription. Never auto-accept fuzzy suggestions or map brands such as Panadol.

## Latest end-to-end check

- A disposable account saved one prescription containing warfarin and aspirin through the timeline form. Chromium stayed signed in across a backend restart. Firefox also passed with a fresh login.
- Both browsers showed the red Major card, the aspirin mapping and the consultation recommendation. The dashboard reported one stored, one analyzed, one with interactions and one Major finding. No medicine was left unchecked.
- Both views passed at 360, 768 and 1280 px without horizontal overflow. The test prescription, profile and account were removed and cleanup was verified.
- The [Task 12 automated checks](handoff.md#task-12-verification) ran separately on local data. All 175 backend and 112 frontend tests and both frontend builds passed.

## Regression checks

Run the frontend suite and production build. With a dedicated local test database, compare the dashboard and interaction page for a real DDInter pair within one prescription, then switch to a profile with that pair split across two prescriptions. Confirm both single-medicine records are unchecked and switching back restores the original totals. Use local test accounts only and remove fixtures afterward.
