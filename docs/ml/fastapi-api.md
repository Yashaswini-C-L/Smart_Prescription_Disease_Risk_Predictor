# FastAPI ML Service API Documentation (Module 4 — Task 5)

**Service Base URL:** `http://localhost:8000`  
**OpenAPI Interactive Docs:** `http://localhost:8000/docs`  
**Boundary:** Stateless inference service. It loads the serialized Scikit-learn pipeline (`ml-service/models/chd_risk_pipeline.joblib`) once on startup and never retrains per request or queries MongoDB directly.

> **Clinical Disclaimer:** Predictions come from a Logistic Regression model trained on the Framingham educational/teaching extract (`4,240` records) for **10-Year Coronary Heart Disease (`TenYearCHD`)** risk. The model is **not clinically validated** and must not be used for diagnosis or prescribing.

---

## 1. `GET /` — Health Check

Returns service status and whether the trained model artifact is loaded.

### Response (`200 OK`)

```json
{
  "service": "ml-service",
  "status": "online",
  "modelLoaded": true,
  "selectedModel": "Logistic Regression",
  "clinicallyValidated": false
}
```

---

## 2. `GET /model-info` — Model Metadata & Schema

Returns model name, expected features, excluded API fields (`familyHistory`), calibrated risk-tier cutoffs, CV metrics, and disclaimer.

### Responses
- `200 OK`: Model metadata returned.
- `503 Service Unavailable`: Model or metadata file missing.

---

## 3. `POST /predict` — 10-Year CHD Risk Prediction

Validates patient metrics, maps them to the 15 Framingham input features (`familyHistory` is explicitly excluded from scoring), transforms inputs via the saved `ColumnTransformer` pipeline, and returns probability, `0–100` risk score, risk tier, and screening classification.

### Request Body (`application/json`, extra fields rejected with `422`)

| Field | Type | Required | Constraints / Notes |
| :--- | :--- | :---: | :--- |
| `age` | `int` | Yes | `18–120` (training cohort range `32–70`; warning emitted outside `32–70`) |
| `gender` | `string` | No (default `"other"`) | `"male"`, `"female"`, or `"other"` (`"other"` is imputed by pipeline) |
| `bmi` | `float` | Yes | `10.0–80.0` |
| `systolicBp` | `float` | Yes | `50.0–300.0`; must be strictly `> diastolicBp` |
| `diastolicBp` | `float` | Yes | `30.0–200.0` |
| `fastingBloodSugar` | `float \| null` | No | `20.0–600.0` mg/dL (mapped to `glucose`; imputed if omitted) |
| `cholesterol` | `float \| null` | No | `50.0–700.0` mg/dL (mapped to `totChol`; imputed if omitted) |
| `smoking` | `bool` | No (default `false`) | Current smoker indicator |
| `cigsPerDay` | `float \| null` | No | `0.0–100.0`; must be `0` or omitted when `smoking` is `false` |
| `bpMeds` | `bool \| null` | No | Blood pressure medication flag |
| `prevalentStroke` | `bool` | No (default `false`) | Prior stroke history |
| `prevalentHyp` | `bool \| null` | No | Prevalent hypertension flag |
| `diabetes` | `bool \| null` | No | Diabetes diagnosis flag |
| `heartRate` | `float \| null` | No | `30.0–220.0` bpm |
| `education` | `int \| null` | No | `1–4` Framingham education category |
| `familyHistory` | `bool \| null` | No | Display/audit context only; **excluded from model scoring** |

### Example Request

```json
{
  "age": 55,
  "gender": "male",
  "bmi": 28.4,
  "systolicBp": 142,
  "diastolicBp": 88,
  "fastingBloodSugar": 126,
  "cholesterol": 240,
  "smoking": true,
  "cigsPerDay": 10,
  "familyHistory": true
}
```

### Example Success Response (`200 OK`)

```json
{
  "disease": "10-Year Coronary Heart Disease (TenYearCHD)",
  "probability": 0.2871,
  "riskScore": 28.71,
  "riskCategory": "Moderate",
  "predictedOutcome": 1,
  "predictedOutcomeLabel": "Elevated 10-Year CHD Risk (Screening Positive)",
  "screeningThreshold": 0.17,
  "modelInfo": {
    "selectedModel": "Logistic Regression",
    "targetColumn": "TenYearCHD",
    "trainedAtUtc": "...",
    "excludedApiFields": {
      "familyHistory": "Not present in framingham.csv; excluded from model features and kept display-only/optional in UI and API metadata."
    }
  },
  "imputedFields": ["heartRate", "BPMeds", "prevalentHyp", "diabetes", "education"],
  "excludedFields": ["familyHistory"],
  "warnings": ["..."],
  "suggestedLabTests": [
    {
      "testName": "Fasting Lipid Panel",
      "purpose": "Measures total cholesterol, LDL-C, HDL-C, and triglycerides...",
      "priority": "Recommended",
      "ruleId": "ACC_AHA_LIPID_PANEL",
      "reason": "Assessed 10-year CHD risk category is Moderate.",
      "referenceSource": "ACC/AHA Guideline on the Primary Prevention of Cardiovascular Disease"
    }
  ],
  "labRecommendationMeta": {
    "matchedRuleIds": ["ACC_AHA_LIPID_PANEL", "..."],
    "forClinicianDiscussionOnly": true,
    "professionalDiscussionNote": "These suggested laboratory tests are informational discussion points..."
  },
  "clinicallyValidated": false,
  "disclaimer": "This model was trained on the Framingham educational/teaching dataset and is NOT clinically validated..."
}
```

---

## 4. `POST /lab-recommendations` — Reference-Backed Lab Test Rules

Evaluates deterministic guideline rules (`ACC/AHA`, `USPSTF`, `ADA`, `KDIGO`) for a supported `riskCategory` (`"Low"`, `"Moderate"`, `"High"`) and optional patient metrics, returning suggested tests with descriptions, rule reasons, reference sources, and an explicit healthcare-professional discussion notice.

### Example Request

```json
{
  "riskCategory": "Moderate",
  "disease": "10-Year Coronary Heart Disease (TenYearCHD)"
}
```

---

## 5. `GET /monitoring-roadmap/config` & `POST /monitoring-roadmap` — Configurable Monitoring Intervals

Supports **3-month (`threeMonth`)**, **6-month (`sixMonth`)**, and **1-year (`oneYear`)** preventive follow-up intervals driven by `ml-service/roadmap_config.json`. All recommendations include `clinicianReviewRequired: true` and `reviewNotice` stating that intervals are subject to healthcare professional review and do not prescribe tests or treatments.

`POST /predict` also includes `roadmap`, `roadmapMilestones`, and `roadmapMeta` in its response.

### Error Responses

- `422 Unprocessable Entity` (invalid range, `systolicBp <= diastolicBp`, non-smoker with `cigsPerDay > 0`, or unknown extra field):
```json
{
  "success": false,
  "message": "Invalid patient metrics input",
  "errors": [
    {
      "field": "",
      "message": "Value error, systolicBp must be strictly greater than diastolicBp"
    }
  ]
}
```
- `503 Service Unavailable`: Saved model pipeline or metadata file not found.
- `500 Internal Server Error`: Unexpected internal error (no stack trace exposed).
