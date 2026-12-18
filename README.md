# Smart Prescription & Disease Risk Predictor

An AI-driven healthcare web application designed to help patients organize digital medical records, detect potentially dangerous drug-drug interactions, estimate longitudinal disease risks using machine learning, and provide structured health monitoring roadmaps.

---

## 🏗️ Repository Architecture

This repository is organized to enable 4 members to collaborate cleanly on their dedicated branches without collisions:

```
Smart_Prescription_Disease_Risk_Predictor/
│
├── frontend/                     # React JS + Tailwind CSS Application (Client)
│   ├── public/
│   └── src/
│       ├── components/           # Reusable UI widgets (Sidebar, Navbar, Layout, Cards)
│       ├── pages/                # App views (Dashboard, Profile, Login, Register)
│       ├── services/             # API client, AuthContext, & service wrappers
│       ├── App.jsx               # Main React router and authentication guards
│       └── index.css             # Tailwind setup, Inter typography, custom theme palette
│
├── backend/                      # Node.js + Express REST API Gateway
│   ├── config/                   # MongoDB connection logic (db.js)
│   ├── models/                   # Mongoose data schemas (User.js)
│   ├── controllers/              # Route controller business logic (auth, dashboard)
│   ├── routes/                   # Express route definitions
│   ├── middleware/               # JWT authentication middleware
│   ├── .env.example              # Template for backend environment variables
│   └── server.js                 # Express server entrypoint
│
├── ml-service/                   # Python FastAPI & Scikit-learn Service
│   ├── dataset/                  # Medical datasets for model training (.gitkeep)
│   ├── models/                   # Serialized ML model artifacts (.joblib / .pkl)
│   ├── notebooks/                # Exploratory data analysis notebooks
│   ├── preprocess.py             # Feature engineering & dataset preprocessing
│   ├── train.py                  # Model training pipeline
│   ├── predict.py                # Inference helper
│   ├── main.py                   # FastAPI prediction service entrypoint
│   └── requirements.txt          # Python dependencies
│
├── docs/                         # Team Project Documentation
│   ├── api-contracts.md          # Shared REST API specifications across all 4 modules
│   └── database-schema.md        # MongoDB schema design definitions
│
└── README.md
```

---

## 👥 Team Work Allocation & Branches

| Team Member | Branch Name | Assigned Functional Scope |
| :--- | :--- | :--- |
| **Member 1 (You)** | `member-1-auth-dashboard` | Initial repo setup, React frontend, Node backend, JWT authentication, Patient profile, Main dashboard |
| **Member 2** | `member-2-records` | Prescription & Lab Report upload, OCR extraction, chronological medical history timeline |
| **Member 3** | `member-3-interactions` | Drug-drug interaction database matching, severity alerts, safety recommendations |
| **Member 4** | `member-4-ml-roadmap` | Scikit-learn disease risk models, FastAPI inference, lab test recommendation, health monitoring roadmap |

---

## 🎨 Design System & Aesthetic Standard

The application uses a clinical, minimal aesthetic avoiding excessive animations and harsh colors:

- **Primary Color**: Forest Green (`#263B36`)
- **Secondary Color**: Sage (`#A8B8A0`)
- **Background**: Ivory (`#F3F0E8`)
- **Card Elements**: Crisp white with rounded corners (`rounded-xl`) and subtle shadows (`shadow-card`)
- **Typography**: Inter
- **Navigation**: Always-expanded Dark Forest Green sidebar with active sage indicators

---

## 🚀 How to Run the Application Locally

### 1. Backend (Node.js & Express)
1. Navigate to the backend directory:
   ```bash
   cd backend
   ```
2. Copy environment configuration:
   ```bash
   cp .env.example .env
   ```
   Configure `backend/.env` privately (never commit `.env`):
   - `MONGODB_URI`: MongoDB connection string (local or team Atlas URI).
   - `JWT_SECRET`: Unique random secret of at least 32 characters (placeholder values are rejected at startup).
   - `JWT_EXPIRES_IN`: Token lifetime (default `1d`).
   - `PORT`: Backend HTTP port (default `5000`).
   - `CLIENT_URL`: Allowed frontend origin (default `http://localhost:3000`).
   - `ML_SERVICE_URL`: FastAPI service base URL (default `http://localhost:8000`).
   - `ML_SERVICE_SECRET`: Shared backend-to-ML authentication secret sent via `X-ML-Service-Secret` (must match the ML service; never expose to React/`REACT_APP_*`).
3. Install dependencies:
   ```bash
   npm install
   ```
4. Start the backend server:
   ```bash
   npm run dev
   # or
   npm start
   ```
   *The backend will run at `http://localhost:5000` (Health Check: `http://localhost:5000/api/health`)*

#### Local MongoDB Setup for Automated Backend Tests
Automated DDI database tests require a local MongoDB instance and **must never target production MongoDB Atlas**:
1. Create the local MongoDB data directory (if it does not already exist) and start MongoDB locally (Windows example with MongoDB Server 8.2.5):
   ```powershell
   New-Item -ItemType Directory -Force -Path C:\data\db | Out-Null
   mongod --dbpath C:\data\db --bind_ip 127.0.0.1 --port 27017
   ```
2. Target a local `_test` or `_dev` database via `TEST_MONGODB_URI` (for example `mongodb://127.0.0.1:27017/smart_prescription_test`) and provide an ephemeral test `JWT_SECRET` (>= 32 characters) in the test shell:
   ```powershell
   $env:TEST_MONGODB_URI='mongodb://127.0.0.1:27017/smart_prescription_test'
   $env:JWT_SECRET='<ephemeral-32plus-char-test-secret>'
   npm test
   ```

### 2. Frontend (React JS & Tailwind CSS)
1. Open a new terminal and navigate to the frontend directory:
   ```bash
   cd frontend
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the React development server:
   ```bash
   npm start
   ```
   *The frontend will launch in your browser at `http://localhost:3000`*

### 3. Machine Learning Service (FastAPI & Python)
1. Navigate to the ml-service directory:
   ```bash
   cd ml-service
   ```
2. Create and activate a virtual environment:
   ```bash
   python -m venv venv
   # On Windows:
   .\venv\Scripts\activate
   # On macOS/Linux:
   source venv/bin/activate
   ```
3. Install dependencies:
   ```bash
   pip install -r requirements.txt
   ```
4. Configure `ml-service/.env` privately from `ml-service/.env.example` (never commit `.env` or expose `ML_SERVICE_SECRET` to React/`REACT_APP_*`):
   Generate a strong shared secret:
   ```bash
   python -c "import secrets; print(secrets.token_hex(32))"
   ```
   Set the **same** `ML_SERVICE_SECRET` in both `backend/.env` and `ml-service/.env`.
5. Start the FastAPI server:
   ```bash
   uvicorn main:app --port 8000
   ```
   *The ML service will run at `http://localhost:8000`. Only `GET /` and `GET /health` are unauthenticated for Render health checks; `GET /model-info`, `POST /predict`, `POST /lab-recommendations`, `GET /monitoring-roadmap/config`, and `POST /monitoring-roadmap` require the `X-ML-Service-Secret` header.*

### Production Deployment on Render (`ML_SERVICE_SECRET`)
- **Runtime (Node.js Engine Pinning):** Both `backend/package.json` and `frontend/package.json` pin `"engines": { "node": "22.x" }` (tested on Node.js `v22.14.0` LTS). Configure Render to use Node 22 LTS (via `engines.node` or Render's `NODE_VERSION` environment setting).
- **Backend Render Service (`backend/`):** In Render Dashboard -> **Environment**, set `NODE_ENV=production`, `ML_SERVICE_URL=https://<ml-service>.onrender.com`, and `ML_SERVICE_SECRET=<generated-64-char-secret>`.
- **ML Render Service (`ml-service/`):** In Render Dashboard -> **Environment**, set `ENVIRONMENT=production` and the **same** `ML_SERVICE_SECRET=<generated-64-char-secret>`. Use start command `uvicorn main:app --host 0.0.0.0 --port $PORT` and health check `/health` (or `/`). Both services fail startup safely in production if `ML_SERVICE_SECRET` is missing, empty, or a placeholder.

### Production MongoDB Atlas Security Checklist
- **Transport Encryption (TLS):** Always use a MongoDB Atlas SRV connection string (`mongodb+srv://...`) or explicitly set `tls=true` (with `retryWrites=true&w=majority`). Never disable TLS certificate verification (`tlsInsecure=true` / `tlsAllowInvalidCertificates=true`).
- **Least-Privilege Database User:** Create a dedicated Atlas database user for the Render backend with `readWrite` permissions scoped **only** to the single production database (never `atlasAdmin`, `readWriteAnyDatabase`, or shared personal/dev credentials). Use separate Atlas databases/clusters for development, testing, and production.
- **Network Access Allowlisting:** In Atlas Network Access, allowlist only Render's dedicated static outbound IP addresses (available on paid Render tiers) whenever possible. Avoid `0.0.0.0/0` in production environments handling sensitive health information; if dynamic egress forces broader CIDR rules temporarily, treat it as a compensated risk requiring strong unique credentials, TLS, and short credential rotation intervals.
- **Credential Handling:** Store `MONGODB_URI` solely in Render's encrypted environment variables (`backend/.env` locally, gitignored). Application database connection logs (`backend/config/db.js`) emit only host/error metadata and never credentials or connection strings.

### Authentication & Cookie Architecture Note
- **Cross-Origin Firebase Hosting -> Render Tradeoff:** Because the React frontend on `*.web.app` / `*.firebaseapp.com` communicates cross-site with the backend on `*.onrender.com`, the backend issues a dual `HttpOnly` `sp_auth_token` cookie (`SameSite=None; Secure` in production) while preserving `Authorization: Bearer` compatibility (`1d` default expiry, server-side `tokenVersion` revocation on `POST /api/auth/logout`, and strict `Content-Security-Policy` blocking inline scripts).
- **Path to Full `localStorage` Removal:** Completely eliminating `localStorage` JWT storage requires **both** (1) serving frontend and `/api/*` behind a **same-origin reverse proxy** (so `SameSite=Lax` / first-party cookies are not blocked by browser third-party cookie restrictions such as Safari ITP or Chrome 3PCD), and (2) implementing explicit **CSRF protection** (e.g., synchronizer/double-submit CSRF token validation on state-changing routes).

---

## 🔐 Security & Git Practices
- Never commit `.env` files or secrets to GitHub. Both root and subfolder `.gitignore` files are pre-configured.
- Always communicate through [`docs/api-contracts.md`](docs/api-contracts.md) before altering cross-module payload structures.

## Member 3 — Drug Interaction Detection

The DDI module resolves generic medicine names and compares up to 20 confirmed medicines (190 unique pairs) against the approved DDInter snapshot. It returns known recorded severity, explicit unresolved inputs and database-specific absent-record wording. Checks are stateless; no patient interaction history is stored. Brand names and fuzzy suggestions are never silently converted or accepted.

See the [Module 3 handoff](handoff.md) for setup, release checks and test results. The [dashboard summary](handoff.md#dashboard-integration) and [interaction page](docs/ddi/10-frontend.md) use the [protected API](docs/ddi/09-api.md) to analyze [saved prescriptions for the selected profile](docs/ddi/11-integration-contract.md).

The [Task 9 close-out](docs/ddi/14-closeout.md) contains the test synchronization fix, repeated-suite measurements, production-only dependency audit, branch-history secret review and browser coverage limits. See [current Module 3 SRS status](to-do.md#srs-status-module-3-only) for later evidence.

### Setup and dataset

Run `npm ci` in `backend/` and `frontend/`. Supply `MONGODB_URI` and `JWT_SECRET` (>= 32 characters) privately; use `backend/.env.example` only as a placeholder reference and never commit real credentials.

Download the eight official DDInter 2.0 CSVs (`ddinter_downloads_code_A.csv`, `B`, `D`, `H`, `L`, `P`, `R`, `V`) from `https://ddinter2.scbdd.com/download/` as described in [license notes](docs/ddi/02-license-notes.md) and place them unchanged in repository-root `data/raw/ddinter/` (gitignored).

From `backend/`, point `MONGODB_URI` at your local test database (e.g. `mongodb://127.0.0.1:27017/smart_prescription_test`) and run `npm.cmd run ddi:import -- '--dry-run'` (or `npm run ddi:import -- --dry-run` in bash) first. Then follow the handoff's explicit live database-name confirmation procedure before `npm run ddi:import` and `npm run ddi:verify`. Expected counts: **1,939 medicines, 160,235 pairs** (major 26,914, moderate 96,675, minor 6,833, unknown 29,813). The importer pins the inspected source SHA-256 hash (`be2278c7d472e0a04babd3df7d0f1585e69f473efbab034387147a608f83003a`); a newer download needs a separate review. Local tests use `TEST_MONGODB_URI` (loopback `_dev`/`_test` only) and `JWT_SECRET`. See the handoff for full backend/frontend tests, builds, and the isolated preview commands.

### API summary

All routes require Member 1's Bearer authentication, under /api/interactions after mounting:

| Method/path | Purpose |
| --- | --- |
| GET /medicines/search?q=&limit= | Generic autocomplete; q length 2–100, limit 1–20, default 10 |
| POST /resolve | `{ names: string[] }`; exact matches, suggestions or not_found |
| POST /check | Either `{ medicineIds: string[] }` or `{ names: string[] }`; never both; at most 20 items |
| GET /meta | DDInter source, version, citation and disclaimer |

Medicine IDs are opaque DDInter strings, not ObjectIds. Names are limited to 100 characters after trimming. Fewer than two checkable medicines returns checked:false; unresolved names are explicit. See the full contract for response/error shapes. No saved-record or alerts-history endpoint exists.

### DDInter attribution and citation

DDInter 2.0, © Computational Biology & Drug Design Group. [Original data](https://ddinter2.scbdd.com/download/) under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Raw CSVs unchanged. Counts, normalized names and reference fixtures derived for Smart Prescription & Disease Risk Predictor under the same license. [Source disclaimer](https://ddinter2.scbdd.com/terms/) applies. The authors do not guarantee completeness or accuracy and disclaim liability. The project is for non-commercial academic use; consult [02-license-notes.md](docs/ddi/02-license-notes.md) before expanding scope.

> Tian Y, et al. DDInter 2.0: an enhanced drug interaction resource with expanded data coverage, new interaction types, and improved user interface. Nucleic Acids Research. 2025, 53(D1), D1356–D1362. https://doi.org/10.1093/nar/gkae726

This is the project's citation copied from the license notes; those notes explain that the source does not mandate one exact citation sentence.

### Honest limitations

- Generic catalog names only; no brand names or synonyms. Salts, combinations and formulations are not split/merged by guessing.
- Severity-only data; no descriptions, mechanisms or individualized recommendations. The UI explicitly says descriptions are unavailable.
- Pairwise only: no multi-drug, dose, allergy, disease, pregnancy or patient-specific clinical assessment.
- Unknown severity is **recorded, severity not classified**: 29,813 pairs, **18.61%** of recorded pairs. It is not minor or safe.
- Missing entries mean **no interaction found in this database**, never proof of safety. Coverage and accuracy depend on the source snapshot.
- This is not medical advice. Consult a doctor or pharmacist and never stop a medicine without professional advice. The module does not diagnose, prescribe or modify a doctor's prescription.
- Dependency findings, cross-browser testing gaps and pending application/records integration are listed in the final quality report. Passing unit tests does not remove those limitations.
