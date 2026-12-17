# Deploy Members 1–3

Release checks on 18 December 2026 used `SMART-RISKMERGED` through `4a43b87`, Windows, Node 26.13.0, npm 11.12.0 and local MongoDB. This covers accounts and family profiles, records and files, the dashboard and prescription interactions. Member 4's risk assessment and roadmap are outside this release. No hosted deployment or change to the shared database took place during this check.

## Before public access

1. Have the database owner rotate the previously shared credential and revoke the old one. Update the private runtime settings and confirm connectivity. Restrict access to the deployment network and back up the target database including GridFS.
2. Use an HTTPS host with a dedicated origin. The API sets HSTS including subdomains. Check that subdomains support HTTPS. Terminate TLS at a trusted proxy and forward traffic to the Node process. Keep the listener private and strip untrusted forwarded headers. Use a single instance for the existing in-memory rate limits or enforce shared limits upstream.
3. Provide a writable private `backend/uploads/` for temporary uploads and preserve any legacy disk-backed files. The API accepts up to 10 MB per file. Allow multipart overhead at the proxy. Never serve the uploads directory directly or log request bodies, tokens, query strings or health data.
4. Confirm that the target has the verified DDInter catalog. The [handoff](../handoff.md#shared-database-import) describes the one-time controlled import. Do not repeat it on every deploy. Keep the [academic license and attribution](ddi/02-license-notes.md) in scope. Review privacy, data retention and access controls before using real patient information.

## Build and start

Use a maintained Node release satisfying `>=22.13.0`. From the repository root in a clean checkout, install the locked dependencies and build the main frontend.

```sh
npm --prefix backend ci --omit=dev
npm --prefix frontend ci --include=dev
npm --prefix frontend run build
```

Leave `REACT_APP_API_URL` unset for this build. It defaults to relative `/api`. An override is public and must include the API prefix. The separate Vite development server defaults to port 3000 and calls the API on port 5000. Keep the backend and `frontend/build/` in sibling directories. Exclude real environment files, local scripts under `backend/dev/`, raw DDInter downloads, uploads, test fixtures, logs and `dist-ddi/` from the release artifact. The backend runs directly in Node.

Set the following variables privately in the runtime environment.

| Key | Requirement |
| --- | --- |
| MONGODB_URI | Required. Explicit target database and restricted application account. |
| JWT_SECRET | Required. Separate cryptographically random signing key of at least 32 characters. Keep stable across restarts. |
| JWT_EXPIRES_IN | Optional lifetime. Defaults to 7d. |
| CLIENT_URL | Required. Exact public HTTPS origin without a trailing slash or path. HTTP is allowed only on loopback for local checks. |
| HOST, PORT | Optional listener address and port. Default port 5000. |
| TRUSTED_PROXY | Optional specific proxy IP or CIDR. Leave unset without a proxy. Never trust all addresses. |

```sh
npm --prefix backend run start:production
```

The launcher sets production mode, checks the signing key, frontend build and origin, then connects to MongoDB before listening. Express serves the UI and the existing API together. API responses use no-store. Fingerprinted assets are cached for a year. Browser navigation to a protected React route loads the shell and still requires login for data. The original backend `npm start` remains API-only.

## Release checks and rollback

Run the [local test commands](../handoff.md#test-commands) in an isolated shell with a populated loopback database and disposable signing key. Run `npm audit` and `npm audit --omit=dev` in both directories and rerun both frontend builds. Keep test credentials and database settings out of the deployed process.

After deployment, require HTTP 200 JSON from `/api/health`, 401 from unauthenticated `/api/interactions/summary`, and a working hard refresh at `/interactions`. Health checks alone cannot verify data availability. Use a designated account to check profile switching, a disposable record and file, the interaction page and dashboard totals. Remove the fixtures. Check uploads, proxy rate limiting and HTTPS on the actual host. Safari and assistive technology checks remain open.

If checks fail, stop rollout and restore the last approved backend and matching built UI together. Keep rotated credentials. This release has no schema migration. Recheck health and authenticated flows before reopening access.

## Verification evidence

| Local check | Result |
| --- | --- |
| Backend npm audit, full / production | 5 / 3 before, 0 / 0 after |
| Frontend npm audit, full / production | 70 / 70 before, 0 / 0 after |
| Backend `npm test` | 178 passed across 25 suites in 16.606 s, zero skipped or failed |
| Frontend `npm test -- --runInBand` | 112 passed across 14 suites in 31.449 s |
| `npm run build` / `npm run build:ddi` | Both passed. 2,632 and 2,214 modules transformed respectively |
| Local DDInter `ddi:import -- --dry-run` then `ddi:verify` | Eight files, 222,383 rows, 62,148 duplicates. 1,939 medicines, 160,235 unique pairs. Major 26,914, moderate 96,675, minor 6,833, unknown 29,813. All indexes passed and zero mismatches. |
| Production HTTP | Health 200, missing API 404 JSON, protected summary 401, missing JS 404, interaction deep link 200. Three new regression tests also check headers, caching and startup guardrails. |
| Member 2 file storage | Authenticated upload of the app logo as a temporary file returned 201. GridFS download matched byte for byte. Deletion removed the file and chunks. |
| Chromium 149 and Firefox 151 | At 360, 768 and 1280 px, dashboard and interaction metrics matched across both profiles, with zero horizontal overflow on both pages. Expired tokens caused 401, cleared the token and redirected to login in each browser. |

Chromium registered the local account, added a family profile and saved six prescriptions through the UI. Both browsers signed in and switched profiles. The self profile had four analyzed, three with interactions and zero with too few medicines. Warfarin with aspirin showed Major and the acetylsalicylic acid mapping. Unknown severity and absent records remained distinct. The family profile held the two medicines of a recorded pair in separate prescriptions. Both had too few medicines and zero interactions across them. Cleanup left zero users, profiles, records, GridFS files or chunks in the local test database. The catalog remained intact.

## Dependency changes and limitations

- The backend uses [Mongoose 9](https://mongoosejs.com/docs/migrating_to_9.html), updated CSV parsing and Node watch mode. Update queries use `returnDocument: 'after'`. Database and authentication error logging omits connection details.
- The frontend moved from [Create React App](https://react.dev/blog/2025/02/14/sunsetting-create-react-app) to the existing Vite toolchain. Jest, jsdom, Babel and Testing Library are explicit development tools. The lockfile uses patched glob, minimatch and cross-spawn overrides. Recheck overrides when updating Jest.
- [React Router 7](https://reactrouter.com/upgrading/v6) changed navigation timing. An archive confirmation initially disappeared. The app and its test router now use synchronous navigation for the existing session redirects. Test assertions are unchanged.
- Vite reported ignored module directives in Lucide and React Router, and a large main JS chunk of 951.03 kB minified, 265.67 kB gzip. Consider route splitting in a later performance pass. Local Vite development login rendering also passed in Chromium.
- The npm results cover advisories available at check time. They do not establish security or regulatory compliance of a hosted deployment.
