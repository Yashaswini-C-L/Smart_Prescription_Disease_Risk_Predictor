# Module 3 final quality pass

Date: 15 December 2026. Reviewed baseline commit c204537, then documentation-only changes for Task 8. No application/backend/auth/Member 1 source changes, dependency upgrades, shared database access or reference-data edits were made. The local preview authentication fixture password was regenerated in memory for UI checks; it was not saved in a file.

Task 9 follow-up: [14-closeout.md](14-closeout.md) records a reproduced test-helper race and fix, full-suite before/after campaigns, production-only audits and expanded branch-history secret scanning. The Task 8 results below remain historical evidence. NFR-02 and NFR-07 remain **Partly**; production dependency findings and unavailable Firefox testing do not support upgrading either status.

## Test and build results

| Check | Actual result |
| --- | --- |
| Full backend `npm test`, local TEST_MONGODB_URI and generated test JWT secret | **148 passed, 19 suites, 0 failed**, 12903.5557 ms |
| Full frontend first run, concurrent with backend/build/audit | **83 passed, 1 failed**, 13 suites, 37.607 s |
| Focused DDI frontend rerun | **17 passed, 0 failed**, 7.958 s |
| Full frontend rerun `npm test -- --watchAll=false --runInBand --silent` | **84 passed, 13 suites, 0 failed**, 18.143 s |
| `npm run build:ddi` | Passed, Vite 8.4.3, 2208 modules, 4.89 s; JS 359.36 kB / 113.35 kB gzip |
| Existing `npm run build` | Passed after allowing access to OS temp directory; gzip main JS 245.01 kB, CSS 5.69 kB, additional chunk 1.77 kB |
| Local `npm run ddi:verify` | All checks passed, elapsed 3.965 s |
| Focused HTTP suite repeated for read-only evidence | **15 passed**, 108 requests, 2203.6231 ms |

The initial frontend failure is **not hidden by the reruns**: it occurred in the DDI suite while other work ran concurrently. The captured initial diagnostic output was truncated, so the exact failing assertion/root cause is unconfirmed. Focused and full reruns passed unchanged; no expectation was weakened and no timeout was increased. Treat this as unresolved intermittent test reliability evidence and reproduce with retained full diagnostics in CI before claiming consistently green runs. Existing act/router warnings remain; the DDI build reports lucide client-directive warnings. The first CRA build attempt failed on sandbox OS-temp permissions (EPERM), not compilation; the authorized retry compiled successfully.

The CRA build still uses Member 1's placeholder App.jsx route; the Vite build includes the actual DDI page. A successful build does not prove final application mounting. Exact reproduction commands and mounts are in [12-handoff.md](12-handoff.md).

### Reference verification and measured behavior

The verifier read the existing local reference database. It found **1939 medicines, 160235 unique pairs**, major **26914**, moderate **96675**, minor **6833**, unknown **29813**. All medicine, pair, source/version, missing-reference, duplicate/order checks and required indexes passed; no mismatches. Five random raw CSV comparisons passed: code_B record 12769, code_A 17987, code_L 22568, code_B 3292, code_B 4005. Raw bytes were unchanged and the pinned snapshot hash was accepted.

The full backend suite rechecked five raw CSV examples per severity (20 total) and the actual pair query used **190 IXSCAN branches** on medicineA_1_medicineB_1 for 190 pairs, reading 13 keys/documents in this sample (Mongo executionTimeMillis 8). End-to-end 20-medicine service time was **14.87 ms**. The standardization benchmark was **5890.770 ms for 1000 lookups** under this run's load. Typo top-five success stayed **270/300 (90%)**: swaps 70/100, drops 100/100, insertions 100/100. These are local sample measurements, not throughput guarantees.

Literal name examples reported by the database: Warfarin + Acetylsalicylic acid **major**, Metformin + Cimetidine **moderate**, Simvastatin + Clarithromycin **major**. Literal Aspirin was absent from this generic catalog; no synonym was invented. The UI keyboard check again displayed the real Warfarin/Acetylsalicylic acid major record.

Actual repeated API proof:

```text
API_SEVERITY_CHECKS {"major":1,"moderate":1,"minor":1,"unknown":1}
API_READ_ONLY_PROOF {"before":{"druginteractions":160235,"medicines":1939,"users":2},"after":{"druginteractions":160235,"medicines":1939,"users":2},"writeCommands":0,"requests":108,"auditEntries":108}
API_TEST_FIXTURE_CLEANUP PASS
tests 15 / pass 15 / fail 0 / duration_ms 2203.6231
```

The users count includes the existing preview fixture and temporary API fixture during the test; setup/cleanup is separate from endpoint execution. No new patient/interaction-result collection was created. Member 2 isolation tests cannot run because its model does not exist; do not confuse Member 1's passing profile-isolation tests with an implemented saved-prescription DDI integration.

## Dependency audit

Read-only `npm audit --json` ran against the official npm advisory service in both package directories. Initial restricted-network requests failed; the authorized network retry succeeded with audit exit 1 because findings exist. [Structured audit results](dependency-audit-2026-12-15.json) retain the returned package ranges, advisory URLs and suggested fixes.

| Package tree | Low | Moderate | High | Critical | Total affected-package entries |
| --- | ---: | ---: | ---: | ---: | ---: |
| Backend | 0 | 3 | 0 | 2 | **5** |
| Frontend | 4 | 45 | 19 | 2 | **70** |

These are npm affected-package entries, including propagated and build/dev findings, **not** distinct exploited vulnerabilities. No exploitability test or assurance of production safety is implied. The frontend baseline declares react-scripts among dependencies, so a dependency classification alone does not separate shipped browser code from build tooling.

Backend findings: csv-parse moderate; minimatch/nodemon moderate; mongodb/mongoose critical (mongoose propagates driver findings). Npm proposes major-version csv-parse 7.0.3 and mongoose 9.13.5 fixes. The [driver SRV advisory](https://github.com/advisories/GHSA-qmhq-mh7j-xr7c) and [CSV columns-path advisory](https://github.com/advisories/GHSA-8cw4-87c7-c6xx) were also checked against GitHub's reviewed records. The local harness uses a loopback non-SRV URI; that does not clear the team's shared deployment. The importer uses arrays with a fixed header check, not a user-controlled columns mapping, but its dependency finding still needs review.

Frontend critical entries include cross-spawn and websocket-driver; high entries include the React Router chain and CRA/build dependencies. See the [Windows spawn advisory](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) and complete audit file. Some CRA chains propose react-scripts 0.0.0 as a major change; do not apply that automatically. Vite is not listed in these returned findings. No `npm audit fix`, forced upgrade, lockfile change or new package was applied. The team must schedule a reviewed dependency remediation checkpoint before deployment.

## Secrets and repository hygiene

Performed a redacted pattern scan of **121 tracked/nonignored working files**, **143 unique reachable history blobs** across **12 commits** (all locally available refs at c204537), plus commit messages. Patterns covered credential-bearing MongoDB URLs, mongodb+srv URLs, literal JWTs, private keys, common provider tokens, and literal secret/password/token assignments. Git history was inspected through rev-list/cat-file; matched values were never printed or copied into this report.

Results: no mongodb+srv/credential-bearing MongoDB URL, literal JWT, private key or provider token match. There were **76 assignment candidates in the working tree and 76 in history**, all in existing `.test.js` fixtures/mock-auth tests; no candidate occurred in runtime code. Known-insecure-secret examples also exist in Member 1's validation denylist; they are rejected defaults, not configuration. No live deployment credential was identified by this bounded review. This is a heuristic scan, not proof that all secrets are absent; encoded/custom credentials, unreachable objects and remote-only history were not covered.

The only env-style tracked/history path was **backend/.env.example**, in two historical versions. No actual .env file was tracked or found by the working-tree env filename search. No .env contents are reproduced. Ignore checks passed for root/backend .env, data/raw/, data/import-skipped.log and root/backend uploads. Generated builds and node_modules remain ignored. Test fixtures contain public reference rows, not patient prescriptions.

## DDI endpoint review

| Endpoint | Authentication and validation | Read/data-leak review |
| --- | --- | --- |
| GET /medicines/search | Router-wide protect; q single string 2–100; limit integer 1–20; rejects operator/repeated/extra query values | Regex metacharacters escaped before indexed prefix/contains queries; only id/genericName returned |
| POST /resolve | protect; JSON object; only names field; at most 20 strings; trim/drop blanks; length bounds | Catalog-only exact/suggestion resolution, no brand inference, no record lookup; input echo belongs to that authenticated request |
| POST /check | protect; exactly one of names/medicineIds; strict string arrays, limits, DDInter ID syntax/existence | Canonical pair lookup; no user-supplied query operators; exact matches only; unknown/absent/error states distinct; no persistence |
| GET /meta | protect; no database filter constructed from caller values | Public reference metadata and fixed disclaimer only |

Each uses Member 1's JWT verification (algorithm/issuer/expiry/subject), active-user/tokenVersion checks and req.user attachment. Unsupported DDI paths are authenticated then return generic 404. Invalid input is 400; unexpected failures are generic 500 without stacks/driver text. Router/error-adapter responses have no-store and the disclaimer. The DDI audit logger records only fixed method/path/status/timing; it excludes query strings, names, IDs, body, tokens and arbitrary URL segments. The Vite proxy error logger also suppresses query-bearing URLs. React renders names as text, with no raw HTML injection.

Remaining integration concerns: Member 1's auth middleware logs raw `dbError.message` on database failure; it was not edited. This is an inherited diagnostic-redaction risk for the team to review. Host middleware may reject before the DDI adapter, and deployment proxies/access logs must not record medicine query strings or bodies. The DDI router does not apply a dedicated rate limiter; it has bounded input and body size but fuzzy work is still costly under repeated authenticated requests. Member 1 already has apiLimiter for its dashboard; the team should decide how to apply a shared DDI request budget. No new rate-limit package or policy was added.

No DDI endpoint reads another patient's records because none reads any patient records. That is not proof of future records isolation. The required ownership tests are explicitly pending in 11-integration-contract.md.

## Keyboard, labels and responsive recheck

Used the real local harness and reference database in the available in-app browser. Keyboard actions exercised: type warf, ArrowDown/Enter selection, enter Acetylsalicylic acid, Tab/Enter Add name, Tab through Clear all and two remove controls to Check interactions, Enter check, then keyboard removal. The check returned one major record and focus moved to the Interaction overview heading. Removal returned focus to the labelled generic-name combobox and disabled checking with one medicine.

The accessibility tree exposed Generic medicine name, matching listbox/options, selected medicines, named remove controls, Medical disclaimer, results heading and citation. aria-activedescendant followed the selected autocomplete option. Two polite live regions exposed search state and result announcements. Screen-reader **labels/tree** were checked; actual NVDA/JAWS/VoiceOver speech was not tested, so this is not an assistive-technology certification.

| Viewport width | Document scroll width | DDI client / scroll width |
| --- | ---: | ---: |
| 360 px | 360 | 313 / 313 |
| 768 px | 768 | 625 / 625 |
| 1280 px | 1280 | 1115 / 1115 |

No DDI horizontal overflow was measured. Widths differ from Task 7 because the inherited sidebar state was collapsed during this pass. Visible DDI input/button/summary targets under 44 px at 360 px: **0**. Cards stack on narrow screens and use desktop columns. The existing sidebar can show an internal horizontal scrollbar while changing width; no Member 1 layout code was changed. Temporary viewport overrides were reset.

## SRS mapping — user-supplied wording, Module 3 only

The user supplied the exact wording during Task 8; no missing requirement text was inferred. Status refers to this implemented/tested module, with shared application mounting still pending.

| Requirement | Status | Evidence / boundary |
| --- | --- | --- |
| FR-07: collect entered medicines | Met | Page chips, resolver, max20/duplicate tests |
| FR-07: compare combinations against database | Met | Canonical pairs, real Mongo queries, full verifier and IXSCAN evidence |
| FR-07: identify known potentially harmful combinations | Met | Actual major/moderate/minor/unknown records returned; CSV cross-checks; no clinical inference beyond source |
| FR-07: display warnings | Met | Sorted labelled/icon badges, browser major result, component tests |
| FR-07: available descriptions and severity | Met | All four severities; dataset has no descriptions, explicitly shown unavailable, never fabricated |
| FR-07: indicate unavailable information | Met | No-record wording, unknown severity, missing descriptions, errors/unresolved results kept distinct |
| **FR-07 overall** | **Met** | Module works in tested harness; Member 1 application mounting remains pending |
| NFR-02: securely hashed passwords | Not applicable to Module 3 | Owned by Member 1; reused auth, no new password scheme |
| NFR-02: protected-resource authentication | Met | All four routes protected; missing/bad/expired tokens tested |
| NFR-02: patients only access own records | Not applicable to Module 3's current reference-only endpoints | No record integration exists; future saved-record isolation is pending, not claimed passed |
| NFR-02: secure medical-document storage | Not applicable to Module 3 | No document reads/uploads/storage |
| NFR-02: no sensitive information through unauthorized requests | Met for tested DDI responses | 401 tests, generic errors, no-store, endpoint write/log assertions; no saved records exposed |
| **NFR-02 overall** | **Partly** | Functional auth/validation passes; Task 9 production-only audit still reports backend critical driver entries and frontend findings. Expanded secret scan found no live credentials, but vulnerabilities and inherited auth diagnostic logging remain. See [close-out evidence](14-closeout.md). |
| NFR-04: simple interface, consistent navigation, clear medical information, desktop/mobile | **Met** | Reused layout/navigation, explicit statuses/disclaimer, keyboard flow and three widths; no formal user study claimed |
| NFR-07: modern browsers and responsive sizes | **Partly** | Responsive checks and Task 9 live check passed in available browser; Firefox unavailable, no second-engine/Safari or physical-device results claimed. See [close-out evidence](14-closeout.md). |
| Acceptance criterion 5: known interactions identified using selected dataset | **Met** | Real CSV/DB comparisons across all severities; Warfarin/Acetylsalicylic acid major in UI |
| Drug Interaction Testing: verify against known examples | **Met** | 20 CSV severity examples in backend tests, four API severity samples, five random verifier comparisons, frontend reference fixtures and live example |

Saved-record integration and dashboard computation from saved medicines are **Not met / blocked on Member 2**, outside the implemented reference-only endpoints; this is the conditional Task 8 contract branch, not a fabricated completed feature. Nothing performs diagnosis, generates prescriptions, changes a doctor's prescription or replaces consultation. Findings depend on DDInter coverage/accuracy; unknown is 18.61% of recorded pairs and missing records never mean safe.

## Decisions and outstanding work

1. Team-owned dependency remediation and review of inherited raw auth-error logging before deployment.
2. Member 2's real schema/eligibility rules, self-versus-family scope agreement and subsequent isolation tests.
3. Member 1's backend/frontend mounts and integrated smoke tests; approved shared database target before import.
4. Reproduce the intermittent frontend test failure with full CI diagnostics, and run broader browser/assistive-technology checks.

No application features, fake data, new collection, shared import or breaking upgrade were introduced in Task 8. Checkpoints are pushed only to the authorized Surabhi member3 branch.
