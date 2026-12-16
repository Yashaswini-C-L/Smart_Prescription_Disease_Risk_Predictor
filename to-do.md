# Module 3 – Drug Interaction Detection: To-Do & Handoff

---

## 1. Status — Task 10B

Contract mode on member-3-drug-interactions. The endpoints, page and InteractionSummaryCard are built. The team app still needs Member 1's mounts and Member 2's current-record contract. Interactions across different prescriptions are not detected.

DDInter reference snapshot verified at import: 1,939 medicines and 160,235 pairs (26,914 major, 96,675 moderate, 6,833 minor and 29,813 unknown). No reimport was performed in Task 10B.

## 2. Local verification

Follow [the preview instructions](docs/ddi/10-frontend.md). Use DDI_DEMO=1 in the local harness only. Never enable demo records in the team application. The default source produces a real 503. Run backend npm test against TEST_MONGODB_URI on loopback only. Use frontend npm test -- --watchAll=false --runInBand, npm run build and npm run build:ddi.

## 3. Built API

Under /api/interactions, GET /prescriptions returns independent analyses, GET /summary includes the same list and aggregates, and GET /meta supplies attribution. All require protect. No user selectors, manual checker or catalog browsing on the patient router. The request cap is 20 current prescriptions. See [API contracts](docs/api-contracts.md).

## 4. Member 3

The only outstanding **DDI data connection** is the body of `backend/services/ddi/prescriptionSource.js`:

```ts
getCurrentPrescriptions(userId: Types.ObjectId): Promise<Array<{
  id: string;
  date: string;
  medicines: Array<{ name: string; medicineId?: string }>;
}>>
```

The default router already injects this function. Its argument is the protected user's ObjectId. Return only owned, current prescriptions, one stable string ID and ISO date per record. Supply only confirmed DDInter IDs. Otherwise pass the original generic name. Throw `PrescriptionSourceNotConnectedError` while disconnected. Return [] only after a successful complete read with no eligible records. No new route, storage or client wiring is needed to replace the source.

- [x] 159 backend tests, 90 frontend tests, both builds passed.
- [x] Chromium and Firefox passed at 360, 768 and 1280 px including keyboard, split-pair isolation, major, unknown, no-record, unavailable, expired login and storage checks.
- [ ] Once the source is connected, verify ownership and eligibility against Member 2's real schema. Repeat the browser tests after the application mounts.

## 5. Member 1

- [ ] Mount the router and scoped error adapter, replace the protected interactions placeholder and retain the existing sidebar entry once. See [handoff](docs/ddi/12-handoff.md).
- [ ] Render InteractionSummaryCard in Dashboard.jsx. Respect self-profile context. Use the unavailable state until records are connected.
- [ ] Confirm the shared import target and exclude local preview tooling from deployment.

## 6. Member 2

- [ ] Integrate MedicalRecord after agreeing self/family ownership and a reliable current-status rule. Optional free-text duration alone is insufficient.
- [ ] Confirm the fields and fixture workflow in [the source contract](docs/ddi/11-integration-contract.md). Keep generic names on each prescription and supply only confirmed DDInter IDs when available. No result persistence.

## 7. One-time shared database import (one person, once)

1. Confirm the exact database name with the team.
2. Run the import with `--dry-run` first and check the counts.
3. Run the real import once. It is safe to re-run (idempotent), but only one person should do it.
4. Run `npm run ddi:verify`. Expected: 1,939 medicines, 160,235 pairs, severity counts as in section 1.
5. Tell the team when done.

---

## 8. Remaining decisions

Resolve the ownership and current-status rules above and review dependency audit findings with the team.

## 9. SRS status (Module 3 only)

| Requirement | Status |
|---|---|
| FR-07 Drug interaction detection | Partly end to end. Demo detection and warnings pass. Real prescription reads and application mounts pending. DDInter has no descriptions. |
| NFR-02 Security | Partly. Token and injected-owner tests pass. Real record filtering still unverified. |
| NFR-04 Usability | Met |
| NFR-07 Compatibility | Met for tested scope. Chromium 149 and Firefox 151 at 360, 768 and 1280 px. |
| Acceptance criterion 5 | Met |
| Drug Interaction Testing | Met |

Password hashing and document storage are not part of Module 3.

---

## 10. Known limitations (state these in reports)

- Generic medicine names only. The dataset has no brand names or synonyms.
- Severity only. The DDInter files contain no interaction descriptions.
- Pairwise checking only. It does not detect effects of three or more drugs together.
- About 18.6% of pairs have unknown severity. They are shown as "recorded, severity not classified," not as minor or safe.
- DDInter is the only source, so coverage is limited. "No interaction found" means not found in this database, not that the combination is safe.
- This is not medical advice. Users should consult a doctor or pharmacist and never stop a medicine without professional advice.

## 11. Required citation

Use the exact DDInter citation text in `docs/ddi/02-license-notes.md` (also returned by `GET /meta`) in the README and the final report.

---

## 12. Ready-to-paste agent prompt for Member 1

```
Read docs/ddi/12-handoff.md and 09-api.md on member-3-drug-interactions.
Explain the files you will change first. Preserve existing auth, profile checks and routes.
Mount the DDI router and scoped error adapter. Replace the interactions placeholder inside the existing protected layout and retain the existing sidebar link. Render InteractionSummaryCard on the dashboard only with self-profile context.
Check that both prescription GETs return 401 without a token and 503 while disconnected. Confirm the page shows unavailable, never zero alerts for a failed read. Do not enable the manual checker or ship demo fixtures.
Run both suites and the production build. Report actual results. Do not import shared data or expose credentials.
```

## 13. Ready-to-paste agent prompt for Member 2

```
Read docs/ddi/11-integration-contract.md on member-3-drug-interactions. Confirm the final MedicalRecord model, record ID, user and profile ownership fields, prescription date and medicines array. Agree on a trustworthy current-status rule with the project owner before changing the schema.
Document handling of discontinued, historical and ambiguous records. Preserve individual prescription boundaries, keep name strings in medicine entries and only include confirmed DDInter IDs when available.
Verify cross-user and profile isolation with local test data. Share the resulting contract with Member 3. Do not store DDI results, expose patient documents or edit DDI code.
```

## 14. Before release

Confirm the shared import window with the database owner. Repeat the isolation tests against the real record source and run the integrated page and dashboard smoke tests. Keep the existing dependency review and secrets scan in the release checklist.
