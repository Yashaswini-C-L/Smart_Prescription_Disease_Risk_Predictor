# Smart Prescription & Disease Risk Predictor

An AI-driven healthcare web application designed to help patients organize digital medical records, detect potentially dangerous drug-drug interactions, estimate longitudinal disease risks using machine learning, and provide structured health monitoring roadmaps.

---

## Deploy Members 1–3

See the [deployment runbook and verified results](docs/deployment.md). Use Node.js 22.13+ and npm. The production command serves the React build and Express API from one origin. It requires a configured database, a private signing key and an HTTPS origin. Member 4’s ML service is outside this release.

```sh
npm --prefix backend ci --omit=dev
npm --prefix frontend ci --include=dev
npm --prefix frontend run build
npm --prefix backend run start:production
```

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
| **Member 2** | `member-2-medical-records` | Prescription & Lab Report upload, OCR extraction, chronological medical history timeline |
| **Member 3** | `member-3-drug-interactions` | Drug-drug interaction database matching, severity alerts, safety recommendations |
| **Member 4** | `member-4-ml-prediction` | Scikit-learn disease risk models, FastAPI inference, lab test recommendation, health monitoring roadmap |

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
   - `JWT_EXPIRES_IN`: Token lifetime (default `7d`).
   - `PORT`: Backend HTTP port (default `5000`).
   - `CLIENT_URL`: Allowed frontend origin (default `http://localhost:3000`).
3. Install dependencies:
   ```bash
   npm ci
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
2. First populate the separate test database using the [dataset steps](#setup-and-dataset) with a temporary local `MONGODB_URI` in a separate shell. Keep the app on its own development database. Target a local `_test` or `_dev` database via `TEST_MONGODB_URI` (for example `mongodb://127.0.0.1:27017/smart_prescription_test`) and provide an ephemeral test `JWT_SECRET` (>= 32 characters) in the test shell:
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
   npm ci
   ```
3. Development uses the backend on port 5000. Production builds use same-origin `/api` by default. For a different base URL, set `REACT_APP_API_URL` including `/api` before starting or building (see `frontend/.env.example`). Start the React development server:
   ```bash
   npm start
   ```
   *Open `http://localhost:3000` in your browser.*

### 3. Machine Learning Service (FastAPI & Python, separate from Members 1–3)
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
4. Start the FastAPI server:
   ```bash
   python main.py
   # or
   uvicorn main:app --reload --port 8000
   ```
   *The ML service will run at `http://localhost:8000` with interactive docs at `http://localhost:8000/docs`*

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

The mounted patient router requires Bearer authentication. Both prescription reads take the active profile ID from the shared patient context. The server checks ownership before reading any records.

| GET endpoint | Purpose |
| --- | --- |
| `/api/interactions/summary?patientProfileId=<id>` | Dashboard and page summary over the latest 20 saved prescriptions |
| `/api/interactions/prescriptions?patientProfileId=<id>&page=1&limit=20` | Prescription history, up to 20 per page |
| `/api/interactions/meta` | DDInter source, version, citation and disclaimer |

Manual catalog search, resolution and checking are disabled on this router. See the [API contract](docs/api-contracts.md#52-saved-prescription-http-api) and [integration results](docs/integration-report.md).

### DDInter attribution and citation

DDInter 2.0, © Computational Biology & Drug Design Group. [Original data](https://ddinter2.scbdd.com/download/) under [CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/). Raw CSVs unchanged. Counts, normalized names and reference fixtures derived for Smart Prescription & Disease Risk Predictor under the same license. [Source disclaimer](https://ddinter2.scbdd.com/terms/) applies. The authors do not guarantee completeness or accuracy and disclaim liability. The project is for non-commercial academic use; consult [02-license-notes.md](docs/ddi/02-license-notes.md) before expanding scope.

> Tian Y, et al. DDInter 2.0: an enhanced drug interaction resource with expanded data coverage, new interaction types, and improved user interface. Nucleic Acids Research. 2025, 53(D1), D1356–D1362. https://doi.org/10.1093/nar/gkae726

This is the project's citation copied from the license notes; those notes explain that the source does not mandate one exact citation sentence.

### Honest limitations

- Generic catalog names and [four verified alternatives](docs/ddi/06-name-standardization.md#verified-common-names) are supported. The card shows which name was checked. Brands such as Panadol remain unsupported. The resolver does not infer salts, combinations or formulations.
- Severity-only data; no descriptions, mechanisms or individualized recommendations. The UI explicitly says descriptions are unavailable.
- Pairwise only: no multi-drug, dose, allergy, disease, pregnancy or patient-specific clinical assessment.
- Unknown severity is **recorded, severity not classified**: 29,813 pairs, **18.61%** of recorded pairs. It is not minor or safe.
- Missing entries mean **no interaction found in this database**, never proof of safety. Coverage and accuracy depend on the source snapshot.
- This is not medical advice. Consult a doctor or pharmacist and never stop a medicine without professional advice. The module does not diagnose, prescribe or modify a doctor's prescription.
- Each saved prescription is checked separately. Medicines across prescriptions are never compared. A saved record does not establish current use. The [integration report](docs/integration-report.md) describes tested browsers and remaining limits.
