# Module 3 — saved prescription handoff

## Implemented

Verified on 18 December 2026 on `SMART-RISKMERGED`. The app ran locally against the shared database. See the [integration results](handoff.md#latest-integration-check).

- [x] Integrated authentication, family profile selection, medical records and the protected interaction routes. Both `/api/interactions/prescriptions` and `/api/interactions/summary` require `patientProfileId`.
- [x] Completed the [shared DDInter import](#shared-database-import). No repeat import is needed.
- [x] Configured a persistent signing key in this checkout’s ignored `backend/.env`. Chromium retained its session across a backend restart. Firefox passed a fresh login.
- [x] Added verified names for Aspirin, Paracetamol, Adrenaline and Albuterol. The card shows the checked catalog name. Duplicate spellings count once per ID. See [name maintenance](docs/ddi/06-name-standardization.md#adding-an-entry).
- [x] Saved warfarin and aspirin through the timeline form. The red Major card showed the aspirin mapping and recommendation. The dashboard showed 1 stored, 1 analyzed, 1 with interactions, 1 Major and 0 with too few medicines.
- [x] Verified both views in Chromium 149 and Firefox 151 at 360, 768 and 1280 px. Removed the temporary prescription, profile and user and confirmed cleanup.
- [x] Passed [287 automated tests on local data](handoff.md#task-12-verification) (175 backend, 112 frontend) and both frontend builds. Earlier [local profile-switch checks](handoff.md#local-dashboard-verification) confirmed that counts follow the selected profile.

Each saved prescription is analyzed independently for the selected active patient profile. Interactions across different prescriptions are not detected. No medicines are pooled across people. Saved is not the same as currently taken. Only generic names are supported. Brand names are not matched. There is no brand-to-generic mapping. Unrecognized and ambiguous names are shown as “not checked”. Only exact standardized matches enter pair checks. DDInter provides severity only, with no descriptions.

The single inclusion rule is `prescriptionFilter(accountOwnerId, patientProfileId)` in `backend/services/ddi/prescriptionSource.js`. Both history and summary use this filter for counts and reads. Keep both ownership predicates mandatory. If a reliable active-status field is agreed later, add the eligibility predicate there. Never infer activity from the record date or free-text duration.

## Dashboard integration

The dashboard and interaction page use the same profile-scoped summary for the latest 20 saved prescriptions. The interaction page also provides paginated history. The dashboard ignores the legacy fixed-zero counter. No additional dashboard mount, collection or migration is needed. See [dashboard verification](handoff.md#dashboard-integration).

## Shared database import

**Complete.** The eight-file DDInter snapshot in `SmartPrescriptionDB` contains 1,939 medicines and 160,235 unique pairs. The verifier counted 26,914 major, 96,675 moderate, 6,833 minor and 29,813 unknown. All three index checks and five CSV spot checks passed with zero missing or mismatched records. See [shared verification counts](handoff.md#shared-verification-counts).

## Remaining release checks

- [ ] Coordinate database credential rotation with the owner. Update private configurations and confirm connectivity afterward.
- [x] Resolve dependency findings and rerun full and production-only audits for both apps. All four checks returned zero findings. See [deployment checks](docs/deployment.md).
- [ ] Configure the HTTPS host and verify the release against the target environment with a designated test account.
- [ ] On the deployed build, repeat the profile-switch check using designated accounts. Safari and assistive-technology checks remain open.

## Local setup and coordination

Follow the [setup instructions](handoff.md#environment-and-setup) and [test commands](handoff.md#test-commands). Keep automated tests on a dedicated loopback database. Preserve Member 2’s record fields `accountOwnerId`, `patientProfileId`, `recordType`, `recordDate` and `medicines[].name`. Coordinate eligibility changes with Member 3.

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
