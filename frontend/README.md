# Smart Prescription frontend

The integrated React application uses React Router, Tailwind, Axios and Vite. Use Node.js 22.13+ and run these commands from `frontend/`.

| Command | Purpose |
| --- | --- |
| `npm ci --include=dev` | Install the locked build and test tools |
| `npm start` | Start Vite at http://localhost:3000 |
| `npm test -- --runInBand` | Run all Jest and Testing Library tests once |
| `npm run build` | Create the deployable app in `build/` |
| `npm run dev:ddi` and `npm run build:ddi` | Optional local DDI preview only |

The API client defaults to the local backend on port 5000 during development and same-origin `/api` in production. Only set `REACT_APP_API_URL` at build time for a different public API base including `/api`. Never put credentials in frontend settings.

Keep `index.html` at the frontend root. Both builds need `vite.config.mjs`, which also supports JSX in existing .js files. Jest uses its own jsdom and Babel configuration. See the [deployment runbook](../docs/deployment.md) and [local preview instructions](../backend/dev/README.md).
