# Prescription page and dashboard card — Task 10B

The protected preview reuses Member 1's Layout, AuthContext, PatientContext, Axios client and login page. The application route still needs Member 1's mount. The default view requests GET /api/interactions/summary once for both counts and the per-prescription list, avoiding inconsistent reads. GET /api/interactions/prescriptions is also available independently. GET /api/interactions/meta supplies the citation.

- `pages/DrugInteractions.jsx` selects the prescription view with SHOW_MANUAL_CHECK = false. ManualChecker remains for regression coverage. The default patient router has no search, resolve or arbitrary check handlers.
- `components/ddi/InteractionSummaryCard.jsx` can be rendered as `<InteractionSummaryCard />` within the team's providers. The page adds showPrescriptions. A non-self selection hides the results. The component cancels stale reads, distinguishes loading, unavailable (503), empty and failed requests, and supports retry. The shared 401 interceptor clears the session.
- `PrescriptionCard.jsx` renders matched names, exclusions, badges with text and icons, warnings and advice. No descriptions are supplied by DDInter. Unknown severity stays unclassified. Interactions across different prescriptions are not detected.
- Results are kept in React memory only. A disconnected source displays “Prescription records are not available yet.” A successful empty response displays “No current prescriptions.”

## Reproduce locally

Use a populated isolated loopback database and the existing harness instructions in backend/dev/README.md. Set DDI_LOCAL_MONGODB_URI, a private JWT_SECRET and a private DDI_DEV_PASSWORD in the backend process environment. From backend run `node dev/ddiToken.js` with stdout discarded to provision the dedicated local account. Set DDI_DEMO=1 and run `node dev/ddiServer.js`. Without that flag the default disconnected source is used. Never deploy the harness.

From frontend run `npm run dev:ddi -- --port 55173` and open http://127.0.0.1:55173/login. Sign in as member3-ddi-local@example.invalid with the local fixture password. “DEMO DATA, local only” identifies synthetic groupings derived from actual local DDInter records. The demo is restricted to dedicated local fixtures. It is never imported by the application router.

## Observed on 16 December 2026

Full React suite passed 90/90 in 13 suites. Both npm run build and npm run build:ddi succeeded. The application build still contains Member 1's placeholder. The preview build exercises the DDI page. Vite warned about two lucide-react client directives.

| Headless browser | 360 px | 768 px | 1280 px |
| --- | --- | --- | --- |
| Chromium 149 | Pass | Pass | Pass |
| Firefox 151 | Pass | Pass | Pass |

At each size the local browser test used keyboard login, opened the reference disclosure and retried requests with the keyboard. Five labeled demo prescriptions yielded three analyzed, two with hits and two unchecked. Major and unknown pairs appeared inside their respective cards. A different verified major pair split into two singletons produced two insufficient-medicine messages and no hit. A no-record card used the approved wording. No horizontal overflow was measured. The DDI disclosure and reference links measured at least 44 px high.

Restarting the harness without the demo showed the 503 state. Stopping it and retrying produced a proxy 502 with an unavailable message. Retrying with an expired local JWT produced a 401, token removal and login redirect. Browser storage checks found only token and user keys in local storage, no demo medicines in local or session storage and no demo names in captured browser console messages. The disposable local account was deleted. No real prescription retrieval or production dashboard integration was tested.

The only outstanding **DDI data connection** is the body of `backend/services/ddi/prescriptionSource.js`:

```ts
getCurrentPrescriptions(userId: Types.ObjectId): Promise<Array<{
  id: string;
  date: string;
  medicines: Array<{ name: string; medicineId?: string }>;
}>>
```

The default router already injects this function. Its argument is the protected user's ObjectId. Return only owned, current prescriptions, one stable string ID and ISO date per record. Supply only confirmed DDInter IDs. Otherwise pass the original generic name. Throw `PrescriptionSourceNotConnectedError` while disconnected. Return [] only after a successful complete read with no eligible records. No new route, storage or client wiring is needed to replace the source.

<details>
<summary>Archived Task 7 manual checker and original testing evidence</summary>

## Existing frontend and scope

This checkout initially had no frontend. With approval, the frontend baseline was copied from Member 1's local checkout at commit `2cae77fac7919f466be42df79ebdcd6318917c37`. Of its 48 files, 46 remain byte-identical; only package.json and package-lock.json were merged with preview tooling. No source file in Member 1's checkout was edited.

The baseline supplies React Router, Layout with Sidebar and Navbar, AuthContext, PatientContext, Login, Axios API client, Tailwind and Inter. The existing Sidebar already has a Drug Interaction entry. App.jsx still contains the original interactions placeholder. The isolated preview uses those existing components rather than creating a second login or dashboard. Backend server.js and authentication code remain unchanged.

The existing API client attaches its stored authentication token. On 401 it clears authentication state and emits the existing expiry event; the protected preview redirects to Login through the existing AuthProvider. DDI code adds no token storage. Selected medicines, pending resolutions and results exist only in React memory and disappear on refresh. They are not written to browser storage or logged.

## Files and data flow

| File | Responsibility |
| --- | --- |
| frontend/src/pages/DrugInteractions.jsx | Selected medicines, pending confirmations, request cancellation, result focus, metadata and disclaimer |
| frontend/src/components/ddi/MedicinePicker.jsx | 250 ms debounced, abortable autocomplete; keyboard combobox; free-text resolution |
| frontend/src/components/ddi/ResolutionFeedback.jsx | Explicit suggestion confirmation and generic-name guidance |
| frontend/src/components/ddi/InteractionResults.jsx | Severity summaries, sorted cards, absent pairs and incomplete-check notices |
| frontend/src/components/ddi/SeverityBadge.jsx | Text and distinct icons for all four severities |
| frontend/src/components/ddi/ddi.css | Scoped responsive styles and focus/target sizing |
| frontend/src/services/interactionService.js | Existing Axios client wrappers for search, resolve, check and meta |
| frontend/src/pages/DrugInteractions.test.jsx | 17 Jest/Testing Library tests |
| frontend/src/components/ddi/__fixtures__/reference.json | Captured real local reference responses, with source attribution; no patient data |

Typing at least two characters requests autocomplete. New input aborts previous requests and stale responses are ignored. Arrow keys navigate, Enter selects and Escape closes. Free-text Add name calls resolve; only matched items are added automatically. Suggestions require an explicit click, and not_found asks for a generic name. Stripped dose/form tokens are reported. Salt/combination identities remain intact; the page does not split names or infer mappings.

IDs are opaque DDInter strings. Selection deduplicates by ID and stops at 20. The check button requires two medicines and sends confirmed IDs only. Changing selection cancels outstanding checks and clears stale results. Pending unresolved names remain visible and are explicitly excluded from the check. Both API incomplete responses and local unresolved inputs produce notices.

Results retain major, moderate, minor, unknown ordering. Unknown reads **Recorded, severity not classified**. Absent pairs read **No interaction found in this database**. Recorded cards say **Description not available in the reference data** and **Consult your doctor or pharmacist. Do not stop any medicine without professional advice.** A failed request never becomes an absent-record result.

The disclaimer stays visible in a sticky panel, including before metadata loads. GET /meta supplies source, snapshot version and citation to the footer; failure has a retry state. The footer also links the source, terms and license and identifies the derived presentation. Citation wording is not used as a substitute for license attribution.

## Temporary preview and local harness

Temporary frontend scaffold files are exactly `frontend/ddi-preview.html`, `frontend/src/ddi-preview.jsx` and `frontend/vite.config.mjs`. The additional `dev:ddi` and `build:ddi` package scripts and Vite dependency can be removed when Member 1 integrates the page. The copied application baseline is not a replacement scaffold to discard blindly.

**Vite ^8.4.3 is the only added direct package.** React, Tailwind, Axios, icons, Jest and Testing Library reuse existing dependencies. Vite handles JSX in Member 1's .js files without changing them. The preview proxies /api to loopback port 5001 and supplies the existing client's API URL at build time. Its proxy error logger omits URLs so medicine query strings are not printed. No new component-test package was needed.

`backend/dev/ddiLocal.js`, `ddiServer.js`, `ddiToken.js` and README.md are local-only utilities. They read DDI_LOCAL_MONGODB_URI, never fall back to MONGODB_URI or load an .env file, reject production mode, and require a loopback database ending in _dev or _test without URI query options. Automatic index/collection creation is disabled. Guard checks accepted one local target and rejected six invalid target/mode cases.

The standalone app mounts the router and its error adapter and reuses existing login/profile/patient-list reads for the frontend contexts. The token utility intentionally creates/updates one dedicated local fixture user; no medicines, interactions or patient documents are written. Regenerating its token invalidates earlier fixture tokens. Supply credentials privately through the process environment, never in committed files.

Start the already-populated local MongoDB, then from backend/ in a shell with a privately supplied JWT_SECRET and optional DDI_DEV_PASSWORD:

```powershell
$env:DDI_LOCAL_MONGODB_URI='mongodb://127.0.0.1:27183/smart_risk_ddi_dev'
node dev/ddiToken.js
node dev/ddiServer.js
```

The token command prints a token for local testing; do not capture it in tracked files. For the existing login form, set DDI_DEV_PASSWORD before creating the fixture and sign in as `member3-ddi-local@example.invalid`. Use the same JWT_SECRET for the token utility and server. The harness listens only on 127.0.0.1:5001 by default.

From frontend/ in a second terminal:

```powershell
npm run dev:ddi
```

Default preview port is 5173. Windows later reserved that port during this session; the working recovery command was `npm run dev:ddi -- --port 55173`, serving http://127.0.0.1:55173/interactions. This was an operating-system port reservation, not an application failure. The default configuration was retained. Stop development processes with Ctrl+C when finished.

## Member 1 handoff — documentation only

In the existing App.jsx, import the page and replace the existing interactions placeholder inside the protected Layout routes:

```jsx
import DrugInteractions from './pages/DrugInteractions';
<Route path="interactions" element={<DrugInteractions />} />
```

Keep the existing single Sidebar entry (do not add a duplicate):

```jsx
{ name: 'Drug Interaction', path: '/interactions', icon: AlertTriangle }
```

Member 1 must also mount the backend router and error adapter as documented in 09-api.md. These integration edits have not been made. The preview exposes only the DDI page through the reused layout; its other navigation destinations are not an implementation of other members' features.

## Verification and observed results

Live checks used only the local reference database with 1,939 medicines and 160,235 interactions. Fixture responses were captured from that database/services rather than invented. The frontend tests use these in-memory responses and do not connect to a shared database.

| Live browser case | Observed result |
| --- | --- |
| warf autocomplete, keyboard selection | Warfarin selected with ArrowDown and Enter |
| Warfarin + Acetylsalicylic acid | One major interaction; result heading received focus |
| Simvastatin + Goserelin | One unknown interaction, explicit unclassified wording; minor count zero |
| Abacavir + Acamprosate | One pair with no record, zero recorded interactions |
| metformn | Metformin suggested; no selection until the suggestion was clicked |
| Panadol | Not found; generic-name instruction; pending item listed as not checked |
| Duplicate Metformin | Selection count unchanged |
| 20 real medicines selected from ab/ac/ad autocomplete | 190 pairs; 15 records: major 4, moderate 6, minor 0, unknown 5; 175 absent pairs |
| Attempted 21st medicine | Input and Add disabled at 20; removing one allowed a different real medicine to be added |
| Pending item dismissed | Notice removed |
| Backend stopped during check | Service unavailable message; no false absent-record result |
| Actual three-second JWT expired | Next authenticated search returned 401 and existing auth flow redirected to /login |

The 20-medicine sample differs from the ID-sorted sample in Task 5; their different record counts are not a dataset mismatch. Short JWT expiry and backend shutdown were local test configurations only; normal harness operation was restored afterward.

Responsive browser checks used widths 360, 768 and 1280 px. Document scroll widths equaled each viewport width. Measured DDI scroll/client widths were respectively 313/313, 568/568 and 945/945, with no DDI horizontal overflow. Cards stacked on narrow screens and used columns on desktop. Visible DDI touch targets at 360 px were at least 44 px high. Computed font was Inter, system-ui, sans-serif. These checks cover the DDI content, not a complete accessibility audit of Member 1's inherited navigation.

Autocomplete has labelled combobox/listbox semantics, active-option tracking and loading announcements. Results use live announcements and heading focus. Badges have text plus icons, not color alone. Foreground/background contrast calculations: major 6.53:1, moderate 6.03:1, minor 6.68:1, unknown 6.29:1; all exceed 4.5:1. No gradients or decorative animation were added to DDI styles.

Commands run from frontend/:

```powershell
$env:CI='true'
npm.cmd test -- --watchAll=false --runInBand --runTestsByPath src/pages/DrugInteractions.test.jsx
npm.cmd test -- --watchAll=false --runInBand
npm.cmd run build:ddi
```

The focused run passed all **17 tests** in **7.93 s**. The final full run, after the error-state wording improvement, reported:

```text
Test Suites: 13 passed, 13 total
Tests:       84 passed, 84 total
Snapshots:   0 total
Time:        35.356 s
Ran all test suites.
```

Tests cover debounce/cancellation and stale responses, keyboard operation, loading/no-match, confirmation, generic-name guidance, duplicates/removal, 20/21 selection, all required result states, partial resolution, dose stripping, request errors, and absence of medicine storage/console logging. The full suite includes Member 1's existing tests.

The final preview build passed in **3.80 s**, transforming **2,208 modules**. It emitted HTML 0.54 kB, CSS 32.96 kB and JavaScript 359.36 kB (113.35 kB gzip). Existing tests emit React act/router future warnings; the client build emits lucide use-client directive warnings. Existing CRA dependency deprecation notices were retained rather than upgrading another member's tooling. No final test failures remain. The backend's previous 148-test result is recorded in 09-api.md; it is not counted as a newly repeated Task 7 run.

</details>
