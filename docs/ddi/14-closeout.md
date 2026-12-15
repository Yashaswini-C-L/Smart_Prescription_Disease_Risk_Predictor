# Module 3 close-out — Task 9

15 December 2026. Baseline: `3d10d28`. Scope: test synchronization, audit/secret review and measured compatibility evidence. No features, reference data, shared database, server.js, authentication or other members' source files are changed.

## Frontend synchronization defect

`DrugInteractions.test.jsx` originally used `add(name)` to submit a name and then await `findByRole('button', { name: 'Remove ' + name })`. On a duplicate addition that chip is already present. Its presence proves only that the **previous** request finished, not that the **current** resolve request finished. Consequently the helper can return before the duplicate notice is rendered. It also allows assertions/cleanup to race pending resolver state updates.

A controlled diagnostic held the second Warfarin resolution promise open. After allowing Testing Library's already-present-element lookup wrapper to complete one zero-delay turn, the old helper had completed while the button still read Resolving. The assertion `completedBeforeResponse === false` failed with **received true**. Releasing the response rendered the duplicate notice correctly: this is a test synchronization defect, not evidence of a broken matching service, debounce or stale-request filter.

The fix adds a positive completion boundary to the helper: wait for the current Resolving button to disappear, then retain the original chip assertion. The regression holds the second response open and verifies the helper has not completed, explicitly releases it, then verifies the duplicate notice and single chip. No retries, relaxed expectations, increased timeout, skipped tests or production delay were added. The zero-delay turn in the regression flushes the test lookup wrapper; it does not supply or time the deferred response.

An earlier 25 ms delayed-response diagnostic failed at the duplicate-notice assertion. The first controlled probe with only a microtask flush passed because the lookup wrapper had not yet completed; adding its zero-delay turn exposed the premature completion. The final controlled diagnostic failed before the fix and passed after it. The regression is retained in the main test suite; temporary diagnostic code is removed.

The exact failing assertion from Task 8 was lost in truncated output. This task therefore establishes and repairs a reproducible race in the same helper, but cannot prove retrospectively that it was the sole cause of that historical failure. That uncertainty is preserved rather than inventing a before/after failure rate.

### Twenty full-suite runs per version

Campaign results are recorded in [task9-test-runs.json](task9-test-runs.json). Each run is a new process invoking the **full frontend suite**, sequentially, with the same default test timeouts and no retry policy:

```text
node node_modules/react-scripts/bin/react-scripts.js test --watchAll=false --runInBand --silent --json --outputFile <per-run JSON>
```

`CI=true`. Runs are independent repetitions for measurement, not retries that replace failures. Any failed run remains in the denominator. Diagnostic tests were excluded from the normal filename pattern during the before campaign; no baseline application/test file changed until all 20 baseline runs finished. Raw per-run JSON/logs are local under `D:/PROJECT/Smart-Risk/task9-evidence/`; the committed evidence contains totals and failure summaries, not auth credentials or patient data.

| Version | Full-suite passes | Pass rate | Tests / suites per run | Aggregate child-process wall time |
| --- | ---: | ---: | --- | ---: |
| Before, 3d10d28 | **20/20** | **100%** | 84 / 13 | 394.041 s |
| After, 310385a | **20/20** | **100%** | 85 / 13 | 453.216 s |

All **3380 individual test executions** in these campaigns passed: 1680 before and 1700 after. The after suite contains 18 DDI tests (17 original plus the new regression). The controlled old-helper diagnostic was **0/1 passed**, fixed-helper diagnostic **1/1 passed**. The retained regression also passed in all 20 after runs. No failure was removed from either campaign denominator.

There is **no measured ordinary-suite pass-rate improvement to claim**: both campaigns were green. The evidence of the repair is the controlled scheduling failure before the change and the stronger completion assertion afterward. Before-run process times ranged 17.558–26.642 s; after 19.481–30.503 s. These are suite/process measurements under normal workstation load (including other validation work), not a runtime application benchmark or controlled performance comparison. No application code changed.

## Production versus development dependency findings

Ran `npm audit --omit=dev --json` and `npm audit --json` separately in backend/ and frontend/ against the official npm registry. Both return exit 1 because findings exist. Complete affected-package paths, ranges, advisory links and suggested fixes are in [task9-audit.json](task9-audit.json).

| Tree / command | Low | Moderate | High | Critical | Total affected-package entries |
| --- | ---: | ---: | ---: | ---: | ---: |
| Backend omit=dev | 0 | 1 | 0 | 2 | **3** |
| Backend all | 0 | 3 | 0 | 2 | **5** |
| Frontend omit=dev | 4 | 45 | 19 | 2 | **70** |
| Frontend all | 4 | 45 | 19 | 2 | **70** |

Backend production entries are csv-parse (moderate), mongodb and mongoose (critical; mongoose propagates driver findings). Dev-only entries are minimatch and nodemon (moderate). Counts are affected-package entries, not distinct exploits.

The frontend manifest puts **react-scripts and Testing Library under dependencies**, inherited from Member 1. Therefore omit=dev still includes their CRA/Jest/build-server trees; all minus production is zero even though much of the reported code is development tooling. Do not describe 70 as 70 shipped-browser vulnerabilities or claim omit=dev removes CRA. React Router (`react-router-dom`, `react-router`, `@remix-run/router`) is browser-runtime dependency code with reported high findings. cross-spawn, websocket-driver, Jest, webpack-dev-server and the nested resolve-url-loader PostCSS are tooling-related findings, not automatically cleared by a static build. Actual exploitability was not tested.

### Ownership and allowed fixes

| Finding / owner | Decision |
| --- | --- |
| csv-parse — Module 3 | Installed **6.2.1**. Official `npm view csv-parse@6 version --json` returned 6.0.0, 6.1.0, 6.2.0, 6.2.1. Advisory affects versions below 7.0.2; npm proposes 7.0.3, a major upgrade. **No non-breaking fix exists in 6.x; left unchanged.** |
| Vite — Module 3 preview tooling | Installed 8.4.3; absent from returned audit findings. No fix needed from this audit. |
| mongoose / mongodb — Member 1 | npm proposes mongoose 9.13.5 as a major upgrade. Not changed. |
| nodemon / minimatch — Member 1 tooling | npm reports fixAvailable true; ownership still belongs to Member 1. Not changed. |
| React Router and cross-spawn chains — Member 1 frontend | npm reports fixes available. Not changed because these are another member's dependencies. |
| CRA/react-scripts and related chains — Member 1 frontend | Several suggestions name react-scripts 0.0.0 as a major change. Do not apply blindly; requires team-owned toolchain review. |

**Zero dependency changes were applied**: no eligible non-breaking fix was found in Module 3's own audited dependencies. This is not a clean audit or an assertion that leaving them vulnerable is acceptable for deployment. Do not use audit fix --force. Runtime auth/database risks and toolchain fixes remain team decisions. Package manifests and lockfiles are unchanged.

## Secrets search

At fix commit `310385a052f5e8466f116a75bdc73c75a7145a22`, the repository was **not shallow**. Scanned **128 tracked/nonignored working files**, plus env-style files discovered outside generated/dependency/raw/database directories; all **151 unique reachable blobs across 15 commits** on `member3-drug-interaction`; and all branch commit messages. Used `git rev-list --objects member3-drug-interaction` plus `git cat-file` for content, and a separate `git log --full-history --name-only` filename check so an env file sharing a blob with another path cannot evade the path check. No other branch was substituted for this branch history.

Patterns included mongodb+srv URLs, MongoDB URLs containing credentials, literal JWT structures, private-key headers, provider-token formats and quoted/unquoted JWT_SECRET/password/token assignments. A broader keyword review found 181 references across 23 tracked files at the initial baseline, covering configuration, auth/tests, docs and client token handling; references alone are not credentials. Exact regexes, scope, hashes and redacted finding locations are in [task9-secrets-scan.json](task9-secrets-scan.json).

Results: **0** mongodb+srv URL, credential-bearing MongoDB URL, literal JWT, private key or provider-token matches. **82** working assignment candidates were **77 test fixture/mock values and 5 documentation placeholders/type descriptions**. **95** historical candidates were **77 test fixture/mock values and 18 documentation occurrences across versions**. No live credential was identified. All commit-message pattern checks were clear. No candidate value is reproduced here.

The working tree and complete historical filename check found only **backend/.env.example** (two blob versions in history). **No .env or .env.* other than .env.example was found** in the searched source tree or reachable branch history. Ignore coverage remains in force. Scan evidence is pinned to the fix commit; subsequent close-out commits contain documentation/evidence only and receive a staged review before pushing.

No matched secret values are included in this document. The expanded scanner accepts quoted JSON keys as well as JavaScript assignments, unlike the narrower Task 8 pattern. Documentation examples and mock fixture values are not reported as live credentials. The validation denylist's intentionally rejected JWT defaults are not deployment secrets.

Limitations: heuristic patterns do not prove the absence of encoded/custom secrets. The scan covers the complete reachable history of this non-shallow branch, not deleted/unreachable objects, other branches, GitHub logs/issues, or the contents of dependency/build/raw-database directories. Ignored source env files are searched by filename and scanned if present; their contents are never printed. No history rewrite or credential rotation was needed based on identified evidence.

## Browser evidence

The browser inventory offered the in-app browser and MCP Apps only; native inventory showed Brave, not Firefox. Firefox executable checks at the two standard Program Files locations were negative. Edge is installed, but it shares Chromium and would not establish Firefox/Gecko compatibility. No browser was downloaded or installed for this task.

The available in-app browser again completed live warf autocomplete, ArrowDown/Enter Warfarin selection, and a real Warfarin + Acetylsalicylic acid check with one major interaction and heading focus. This is observed single-browser evidence only. Task 8's 360/768/1280 responsive measurements remain recorded in 13-quality-report.md. **Firefox was not run; no cross-engine pass is claimed.**

## Actual name-standardization limitations

From [06-name-standardization.md](06-name-standardization.md), the deterministic sample uses the first 100 alphabetically sorted single-word alphabetic source names of length at least five. One swap, one deletion and one insertion per name yielded **270/300 top-five hits (90%)**: swaps **70/100**, deletions **100/100**, insertions **100/100**. **No generated typo auto-matched**. This is candidate recall on that sample, not general clinical accuracy; 30 swaps missed the correct top-five candidate. Ordinary Levenshtein counts a swap as two edits, which can fail the 0.8 score threshold for short names. Thresholds were not tuned to improve the reported rate.

Normalization preserves ASCII punctuation, parentheses, slashes and qualifiers. Only recognized trailing dose/form tokens are stripped; exact full source names take precedence. Calcitriol and Calcitriol (topical) remain separate. The import report found **20 names containing sodium** and **3 containing a slash or plus**, including Salicylic acid (sodium) and Human botulinum neurotoxin A/B immune globulin. Such punctuation is not proof of a combination and is not split. No name contained non-printable/non-ASCII display characters in that inspected snapshot. A hydrochloride-only omission case was **absent**, so that specific real-data scenario remains a test coverage gap. No salt equivalence, combination expansion, synonym or brand map was invented.

The Task 9 full backend run reconfirmed **270/300**, zero typo auto-matches and `Salt-only omission case present: false`. It passed **148 tests in 19 suites**, zero failures, in **12443.0536 ms**. The measured 1000-lookup time was **4802.965 ms** under that run's load. It also rechecked 20 real CSV pairs (five per severity), zero mismatches; HTTP checks monitored 108 requests and zero write commands with reference counts unchanged at 1939/160235.

Both production builds passed after the synchronization fix: Vite DDI **2208 modules in 2.07 s**, JS 359.36 kB / 113.35 kB gzip; existing CRA gzip main JS 245.01 kB, CSS 5.69 kB, additional JS chunk 1.77 kB. Build hashes match the prior build because no application code changed. The CRA application still requires Member 1's documented DDI route replacement; its placeholder build is not proof of mounting. Existing build warnings are unchanged.

## SRS status update

| Requirement | Status | Evidence and remaining gap |
| --- | --- | --- |
| FR-07 | Met for implemented reference module | Real database/CSV detection and explicit unavailable descriptions; no feature change |
| NFR-02 | **Partly — unchanged** | Auth/validation/no-write tests remain; production audit retains critical driver findings and inherited auth diagnostic logging still needs review. No live secrets identified by the bounded scan does not establish overall security. |
| NFR-04 | Met | Existing keyboard, wording and responsive evidence; helper fix changes tests only |
| NFR-07 | **Partly — unchanged** | Single-browser live checks and three widths observed; no Firefox/second-engine run |
| Acceptance criterion 5 | Met | Known reference interactions returned and cross-checked |
| Drug Interaction Testing | Met | Real examples and full regression runs; sampled typo limits remain explicit |

Password hashing and medical document storage remain **Not applicable to Module 3**. The current module reads no patient records. Saved-record integration remains blocked on Member 2 and must gain ownership tests before release; it is not made complete by this close-out.

## Remaining decisions

Approve a separately tested major CSV parser upgrade and team-owned dependency remediation; obtain second-engine/assistive-technology testing; complete Member 1 mounts and Member 2's real-record contract before claiming integrated saved-medicine functionality. No new feature was started.
