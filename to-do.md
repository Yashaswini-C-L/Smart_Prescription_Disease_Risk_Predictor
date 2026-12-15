# Module 3 – Drug Interaction Detection: To-Do & Handoff

---

## 1. Status

Member 3's build work is complete and tested. The module is **not live in the app** until Member 1 mounts the router and adds the page route.

| Area | Status |
|---|---|
| Dataset (DDInter) selected, license reviewed, data inspected | Done |
| Database import: 1,939 medicines, 160,235 interaction pairs | Done, verified |
| Name standardization (generic names only) | Done |
| Interaction checking logic | Done |
| API endpoints | Done, not yet mounted |
| Frontend page | Done, not yet routed |
| Tests | 148 backend, 84 frontend, both builds pass |
| README, handoff docs, quality report | Done |

Severity counts in the database: major 26,914 · moderate 96,675 · minor 6,833 · unknown 29,813.

---

## 2. How to run (local)

**Needs:** Node.js, a local MongoDB, and a `backend/.env` file.

**Environment variables** (placeholders only, never commit real values):

```
MONGODB_URI=<your database connection string>
TEST_MONGODB_URI=<a LOCAL database used only for tests>
```

**Steps**

1. Install dependencies in `backend/` and `frontend/` (`npm install`).
2. Get the raw DDInter CSV files (see `docs/ddi/02-license-notes.md`). They are not in git. Place them in `data/raw/ddinter/`.
3. Import the data: `npm run ddi:import` (try `--dry-run` first).
4. Verify the import: `npm run ddi:verify`. Expected: 1,939 medicines and 160,235 pairs.
5. Start the local dev harness and the frontend. The exact commands are in `docs/ddi/12-handoff.md` and `docs/ddi/10-frontend.md`.
6. Run tests: `npm test` in `backend/` and in `frontend/`.

**Rules**

- Tests and experiments use only `TEST_MONGODB_URI` (a local database), never the shared database.
- Never commit `.env`, passwords, tokens or the MongoDB URI. If the URI ever leaks, ask the project owner to rotate the database password.

---

## 3. API summary

Base path (after mounting): `/api/interactions`. All routes require login (Member 1's `protect` middleware).

| Method | Path | Purpose |
|---|---|---|
| GET | `/medicines/search?q=&limit=` | Autocomplete (q min 2 chars, limit 1–20) |
| POST | `/resolve` | Body `{ names: [...] }`. Returns matched / suggestions / not_found per item |
| POST | `/check` | Body `{ medicineIds: [...] }` **or** `{ names: [...] }`, never both. Max 20 medicines |
| GET | `/meta` | Source, dataset version, citation text, disclaimer |

Behavior to know:

- Medicine IDs are DDInter IDs. Treat them as opaque strings, not ObjectIds.
- Fuzzy "did you mean" suggestions are never checked automatically. The user must confirm them.
- If some names are unresolved, the response has `complete: false` and an `unresolved` list.
- Nothing is stored. No new collection.
- Collections used: `medicines`, `druginteractions`.
- Full request/response examples: `docs/ddi/09-api.md` and `docs/api-contracts.md`.

---

## 4. My remaining to-do (Member 3)

- [ ] Walk through the page at phone width (360px) with the demo checklist below.
- [ ] Run `npm test` in backend and frontend. Note the one known intermittent frontend test.
- [ ] Run `npm audit --omit=dev` in both folders. The audit found 5 backend and 70 frontend findings, no upgrades applied. Report which are in code that runs for users.
- [ ] Run the secrets check on git history:
  - `git log -p --all -S"mongodb+srv" --oneline`
  - `git ls-files | findstr /i ".env"` (only `.env.example` may appear)
- [ ] Open the page once in a second browser (Firefox or Edge). This supports NFR-07.
- [ ] Copy the misspelling success rate from `docs/ddi/06-name-standardization.md` into the final report.

**Demo checklist**

- [ ] A misspelling shows "Did you mean…" and is not added automatically.
- [ ] A known major pair shows the correct severity.
- [ ] An unknown-severity pair shows "Recorded, severity not classified."
- [ ] A pair with no record shows "No interaction found in this database" (never "safe").
- [ ] A brand name such as Panadol asks for the generic name.
- [ ] 20 medicines work; a 21st is refused.
- [ ] No medicine data appears in browser local storage.

---

## 5. To-do for Member 1 (Authentication & Dashboard)

- [ ] In `server.js` add the line below, plus the small error adapter described in `docs/ddi/12-handoff.md`:
  ```js
  app.use('/api/interactions', require('./routes/interactionRoutes'));
  ```
- [ ] Add a route and a sidebar entry for `pages/DrugInteractions.jsx`.
- [ ] Dashboard "latest drug interaction results" (FR-11): this is computed on request from the patient's saved medicines. Nothing is stored. Member 3 will supply the function once Member 2's records exist. It returns a clear empty state when the patient has fewer than 2 medicines.
- [ ] Confirm the shared database name, so the one-time data import goes to the right place.
- [ ] Remove the temporary preview files listed in the handoff once integration is done.
- [ ] Check for a duplicate Vite dependency in `frontend/package.json`.

---

## 6. To-do for Member 2 (Medical Records)

- [ ] Share the name of the medical-record model/collection and the field that holds the patient's user ID.
- [ ] Store each prescription's medicines as an array of strings, plus the prescription date.
- [ ] Preferably let the medicine field use the autocomplete endpoint (`GET /api/interactions/medicines/search`) and store the returned medicine ID with the name. This makes checks exact. Free text such as "Metformin 500mg tab" cannot always be matched, and unmatched medicines are skipped.
- [ ] Brand names (e.g. Panadol) are not in the dataset. Only generic names match.
- [ ] Once the records model exists, Member 3 adds a read-only "Use my saved medicines" button. The user still confirms every medicine. A patient can only ever see their own data.

Contract details: `docs/ddi/11-integration-contract.md` (if this file is missing, see `12-handoff.md`).

---

## 7. One-time shared database import (one person, once)

1. Confirm the exact database name with the team.
2. Run the import with `--dry-run` first and check the counts.
3. Run the real import once. It is safe to re-run (idempotent), but only one person should do it.
4. Run `npm run ddi:verify`. Expected: 1,939 medicines, 160,235 pairs, severity counts as in section 1.
5. Tell the team when done.

---

## 8. Open decisions for the project owner / guide

- **"Medicine information management"**: built as read-only search and listing of medicines. If an admin must add or edit medicines, that is not built and needs an admin role.
- **Dashboard results**: computed on demand from saved medicines (no new collection). The SRS lists no collection for saved checks, so this needs approval.
- **Dependency audit findings** across the project need a team decision.

---

## 9. SRS status (Module 3 only)

| Requirement | Status |
|---|---|
| FR-07 Drug interaction detection | Met (descriptions unavailable in the data, shown as such) |
| NFR-02 Security | Partly |
| NFR-04 Usability | Met |
| NFR-07 Compatibility | Partly (more browser testing needed) |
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

Fill in the location line, paste the team's "Common project context" block at the top, then send.

```
TASK: Mount and wire the Drug Interaction module (Member 3's work) into the app.
Drug Interaction code location: <paste repo URL> , branch member3-drug-interaction

Step 0: Inspect my project and report what exists (server.js, routes, middleware, frontend layout, router, sidebar, package.json). Then read these files from Member 3's branch: docs/ddi/12-handoff.md, docs/ddi/09-api.md, docs/ddi/10-frontend.md. Tell me your plan and which files you will change BEFORE changing anything.

Step 1: Bring Member 3's files into my working branch. Do not overwrite any of my files. Merge package.json dependencies instead of replacing the file. Do NOT copy the temporary preview/dev files that 12-handoff.md lists as temporary.

Step 2: Backend: in server.js add the router mount and the error adapter exactly as described in 12-handoff.md. Keep my existing routes unchanged.

Step 3: Frontend: add the route and sidebar entry for pages/DrugInteractions.jsx using my existing layout, auth and API client. Do not create a second layout or login.

Step 4: Run the backend and frontend test suites and the production build. Start the app and verify: login, open the Drug Interaction page, search a medicine, check two medicines, and confirm an unauthenticated request to /api/interactions/check returns 401. Report the real results.

Step 5: Do NOT run the drug data import against the shared database, and never print or commit .env values. Tell me what database name the import would use, and I will run it myself.

Step 6: Dashboard "latest drug interaction results": do not implement it yet. Document what you need from Member 3 and Member 2.

RULES: no invented data, no credentials in files, do not change Member 2's code, small commits.
STOP and summarize what you changed, test results, and anything blocked.
```

---

## 13. Ready-to-paste agent prompt for Member 2

Fill in the location line, paste the team's "Common project context" block at the top, then send.

```
TASK: Make Medical Records compatible with the Drug Interaction module (Member 3).
Drug Interaction code location: <paste repo URL> , branch member3-drug-interaction

Step 0: Inspect my project and report my medical-record model, collection, routes and upload/entry forms. Read docs/ddi/09-api.md, docs/ddi/10-frontend.md and docs/ddi/12-handoff.md from Member 3's branch. Tell me your plan BEFORE changing anything.

Step 1: Each prescription must store its medicines as an array (not one free-text field), plus the prescription date. Preferably store each medicine as { name, medicineId }, where the name and ID come from Member 3's autocomplete endpoint (GET /api/interactions/medicines/search?q=). Brand names are not in the dataset, so the form must tell users to enter generic names. Keep a free-text fallback only if I approve it.

Step 2: In the prescription form, reuse Member 3's autocomplete component and service if they exist in the project. Do not duplicate them and do not edit Member 3's files.

Step 3: Do NOT store any drug interaction results in medical records. Member 3's checker computes results on demand.

Step 4: Test that a patient can only read their own prescriptions.

Step 5: Give me a short block to send to Member 3: model name, collection name, the field holding the user ID, the field names for medicines and date, and the exact shape of one saved prescription.

RULES: no invented data, no credentials in files, do not edit other members' code, small commits.
STOP and summarize.
```

---

## 14. What cannot be automated

- The one-time shared database import needs the real database credentials, so a person must run it (section 7).
- The "Use my saved medicines" button and the dashboard result need Member 2's record shape first (the block from step 5 of the Member 2 prompt).
- After wiring, a person should repeat the demo checklist in section 4.
