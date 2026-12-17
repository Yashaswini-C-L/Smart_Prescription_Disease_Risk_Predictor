# Module 3 — saved prescription handoff

## Implemented

- [x] [Task 12 verification](handoff.md#task-12-verification) passed 175 backend and 112 frontend tests, both builds and six browser/width combinations.
- [x] Task 12 added exact aliases for Aspirin, Paracetamol, Adrenaline and Albuterol. Show the checked name, deduplicate by ID and keep fuzzy candidates unchecked. See [maintenance and verification](docs/ddi/06-name-standardization.md#adding-an-entry).

- [x] Imported the pinned eight-file DDInter snapshot into a fresh local test database and verified all reference counts and indexes. All 45 DDI tests passed. The full backend suite passed 171/171. [Import and workflow results](handoff.md#fresh-local-import-and-workflow-verification)

- [x] Merge team main, including real medical records, authentication, selected profile and route mounts.
- [x] Read saved prescriptions through GET /api/interactions/prescriptions and GET /api/interactions/summary with patientProfileId. Full history uses pages of up to 20. Summary covers the latest 20 and states the total.
- [x] Verify real local records and cross-profile isolation. Browser checks passed at three widths in Chromium and Firefox. See [verification evidence](docs/ddi/10-frontend.md). Task 11 backend tests passed 171/171.
- [x] Replace the dashboard placeholder with `InteractionSummaryCard`. The production build and all 103 frontend tests passed across 14 suites.
- [x] Compare the dashboard with `/interactions` before and after switching profiles in Chromium and Firefox at 360, 768 and 1280 px.

Each saved prescription is analyzed independently for the selected active patient profile. Interactions across different prescriptions are not detected. No medicines are pooled across people. Saved is not the same as currently taken. Only generic names are supported. Brand names are not matched. There is no brand-to-generic mapping. Unrecognized and ambiguous names are shown as “not checked”. Only exact standardized matches enter pair checks. DDInter provides severity only, with no descriptions.

The single inclusion rule is `prescriptionFilter(accountOwnerId, patientProfileId)` in `backend/services/ddi/prescriptionSource.js`. Both history and summary use this filter for counts and reads. Keep both ownership predicates mandatory. If a reliable active-status field is agreed later, add the eligibility predicate there. Never infer activity from the record date or free-text duration.

## Dashboard integration

The dashboard and interaction page use the same profile-scoped summary for the latest 20 saved prescriptions. The interaction page also provides paginated history. The dashboard ignores the legacy fixed-zero counter. No additional dashboard mount, collection or migration is needed. See [dashboard verification](handoff.md#dashboard-integration).

## One-time shared database import (one person, once)

1. Confirm the exact database name with the team.
2. Run the import with `--dry-run` first and check the counts.
3. Run the real import once. It is safe to re-run (idempotent), but only one person should do it.
4. Run `npm run ddi:verify`. Expected: 1,939 medicines, 160,235 pairs, major 26,914, moderate 96,675, minor 6,833 and unknown 29,813.
5. Tell the team when done.

---

## Local setup and coordination

See [the handoff](handoff.md) for environment settings and test commands. Use the integrated React app and the Express server with a dedicated local database. Use the Family Management selector before checking prescriptions. Never use shared credentials for tests.

Member 2's MedicalRecord contract is now connected. Preserve accountOwnerId, patientProfileId, prescription record type, date and medicines[].name. Coordinate any eligibility changes with Member 3. Before deployment, confirm the shared DDInter import and verification with the team, review dependency audit findings and repeat the dashboard profile-switch check in the target environment.

## SRS status (Module 3 only)

| Requirement | Status |
|---|---|
| FR-07 Drug interaction detection | Met for saved prescriptions. Real profile records, warnings, unavailability and severity checks passed. DDInter supplies no descriptions. |
| NFR-02 Security | Met for Module 3 tested scope. JWT, owner/profile isolation, archived profile rejection and read-only checks passed against the real schema. |
| NFR-04 Usability | Met |
| NFR-07 Compatibility | Met for tested scope. Chromium 149 and Firefox 151 at 360, 768 and 1280 px. |
| Acceptance criterion 5 | Met |
| Drug Interaction Testing | Met |

Password hashing and document storage are not part of Module 3.

---

## Known limitations (state these in reports)

- Generic catalog names plus the [reviewed common names](docs/ddi/06-name-standardization.md#verified-common-names) only. Brand names remain unsupported.
- Severity only. The DDInter files contain no interaction descriptions.
- Pairwise checking only. It does not detect effects of three or more drugs together.
- About 18.6% of pairs have unknown severity. They are shown as "recorded, severity not classified," not as minor or safe.
- DDInter is the only source, so coverage is limited. "No interaction found" means not found in this database, not that the combination is safe.
- This is not medical advice. Users should consult a doctor or pharmacist and never stop a medicine without professional advice.

## Required citation

Use the exact DDInter citation text in `docs/ddi/02-license-notes.md` (also returned by `GET /meta`) in the README and the final report.

---
