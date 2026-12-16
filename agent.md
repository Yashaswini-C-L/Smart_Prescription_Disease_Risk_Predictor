# Module 3 integration notes

Use [to-do.md](to-do.md) for release tasks and [the handoff](docs/ddi/12-handoff.md) for setup, DDInter verification and test commands.

## Dashboard and detailed results

- `frontend/src/pages/Dashboard.jsx` mounts `InteractionSummaryCard` once. The legacy `stats.drugInteractionsDetected` value is a placeholder. Keep it out of the UI.
- `frontend/src/pages/DrugInteractions.jsx` enables prescription details on the same card. Keep the manual checker hidden.
- Use the authenticated client and the selected patient profile. The summary covers the latest 20 saved prescriptions. Older records are available through paginated history.
- Keep account ownership and active profile checks on the server. Analyze each saved prescription independently. Never infer current use or combine medicines across prescriptions. Keep unrecognized names, unknown severity, unavailable data and empty results distinct.
- Do not log or persist medicine lists in the browser. Keep credentials, patient files and raw DDInter downloads out of Git.

## Regression checks

Run the frontend suite and production build. With a dedicated local test database, compare the dashboard and interaction page for a real DDInter pair within one prescription, then switch to a profile with that pair split across two prescriptions. Confirm both single-medicine records are unchecked and switching back restores the original totals. Use local test accounts only and remove fixtures afterward.
