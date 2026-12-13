# API Contracts: Smart Prescription & Disease Risk Predictor

This document outlines the standard REST API contracts across all four modules to ensure smooth collaboration among the team members.

---

## 1. General Standards
- **Base URL**: `http://localhost:5000/api`
- **ML Service URL**: `http://localhost:8000`
- **Content-Type**: `application/json` (or `multipart/form-data` for file uploads)
- **Authentication**: JWT Bearer Token in `Authorization` header (`Bearer <token>`) for protected routes.

### Standard Response Envelope
```json
{
  "success": true,
  "message": "Operation successful description",
  "data": {}
}
```

### Standard Error Envelope
```json
{
  "success": false,
  "message": "Error description here",
  "errors": []
}
```

---

## 2. Module 1: Authentication & Patient Profile (Member 1)
- Owner: **Member 1** (`member-1-auth-dashboard`)

### 2.1 Register User
- **Method**: `POST`
- **Endpoint**: `/api/auth/register`
- **Request Body**:
  ```json
  {
    "name": "John Doe",
    "email": "john@example.com",
    "password": "SecurePassword123"
  }
  ```
- **Response** (`201 Created`):
  ```json
  {
    "success": true,
    "message": "User registered successfully",
    "data": {
      "user": {
        "id": "673cf901...",
        "name": "John Doe",
        "email": "john@example.com"
      },
      "token": "jwt_token_string"
    }
  }
  ```

### 2.2 Login User
- **Method**: `POST`
- **Endpoint**: `/api/auth/login`
- **Request Body**:
  ```json
  {
    "email": "john@example.com",
    "password": "SecurePassword123"
  }
  ```
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "message": "Login successful",
    "data": {
      "user": {
        "id": "673cf901...",
        "name": "John Doe",
        "email": "john@example.com"
      },
      "token": "jwt_token_string"
    }
  }
  ```

### 2.3 Get Current User Profile
- **Method**: `GET`
- **Endpoint**: `/api/auth/profile`
- **Headers**: `Authorization: Bearer <token>`
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "data": {
      "user": {
        "id": "673cf901...",
        "name": "John Doe",
        "email": "john@example.com",
        "age": 45,
        "gender": "male",
        "bloodGroup": "O+",
        "contactNumber": "+1234567890",
        "address": "123 Health Ave",
        "allergies": ["Penicillin"],
        "chronicConditions": ["Hypertension"]
      }
    }
  }
  ```

### 2.4 Update Patient Profile
- **Method**: `PUT`
- **Endpoint**: `/api/auth/profile`
- **Headers**: `Authorization: Bearer <token>`
- **Request Body**:
  ```json
  {
    "name": "John Doe",
    "age": 46,
    "gender": "male",
    "bloodGroup": "O+",
    "contactNumber": "+1234567890",
    "address": "123 Health Ave",
    "allergies": ["Penicillin"],
    "chronicConditions": ["Hypertension"]
  }
  ```
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "message": "Profile updated successfully",
    "data": { "user": { ... } }
  }
  ```

### 2.5 Get Dashboard Summary
- **Method**: `GET`
- **Endpoint**: `/api/dashboard/summary`
- **Headers**: `Authorization: Bearer <token>` (Rate-limited & JWT-protected)
- **Current Unavailable-Data Behavior**:
  - `user` returns the authenticated patient's actual profile summary from MongoDB (password excluded).
  - `stats` fields (`totalPrescriptions`, `totalLabReports`, `activeMedicationsCount`, `drugInteractionsDetected`) default to `0` and `recentRecords` is `[]` until Members 2 and 3 integrate their modules.
  - `latestAssessment` is `null`, `riskTrend` is `[]`, and `assessmentStatus.available` is `false` until Member 4's ML prediction module generates a validated assessment.
  - `healthRoadmapSummary` is `[]` and `roadmapStatus.available` is `false` until a personalized monitoring roadmap is generated.
  - Note: Previously drafted top-level keys (`totalPrescriptions`, `totalLabReports`, `latestRiskAssessment`, `activeWarningsCount`) are not used; the implementation nests counts under `stats` and uses `latestAssessment` and `stats.drugInteractionsDetected`.
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "data": {
      "user": {
        "id": "673cf901...",
        "name": "John Doe",
        "email": "john@example.com",
        "age": null,
        "gender": "other",
        "bloodGroup": "O+",
        "allergies": [],
        "chronicConditions": []
      },
      "stats": {
        "totalPrescriptions": 0,
        "totalLabReports": 0,
        "activeMedicationsCount": 0,
        "drugInteractionsDetected": 0
      },
      "latestAssessment": null,
      "assessmentStatus": {
        "available": false,
        "message": "No disease risk assessment has been generated yet."
      },
      "riskTrend": [],
      "recentRecords": [],
      "healthRoadmapSummary": [],
      "roadmapStatus": {
        "available": false,
        "message": "No personalized health roadmap has been generated yet."
      }
    }
  }
  ```

---

## 3. Module 2: Medical Record Management (Member 2)
- Owner: **Member 2** (`member-2-medical-records`)
- **Cross-Module Dependencies**:
  - **Module 1 (Dashboard)**: Reads `totalPrescriptions`, `totalLabReports`, `activeMedicationsCount`, and `recentRecords` from `MedicalRecord`.
  - **Module 3 (Drug Interactions)**: Can consume `medicines` (`[{ name, dosage, frequency, duration }]`) from a patient's prescription records.
  - **Module 4 (ML Risk & Roadmap)**: Can reference `disease`, `recordDate`, and `description` from longitudinal records.

### 3.1 Upload Prescription / Lab Report
- **Method**: `POST`
- **Endpoint**: `/api/records`
- **Headers**: `Authorization: Bearer <token>`, `Content-Type: multipart/form-data`
- **Form Data**:
  - `file`: (Optional or required binary document: `PDF`, `JPG`, `PNG`, max `10 MB`)
  - `recordType`: `"prescription"` | `"lab_report"` (Required)
  - `recordDate`: `"YYYY-MM-DD"` (Required)
  - `title`: `"Dr. Smith Consultation"` (Required, 2–150 chars)
  - `doctorOrLabName`: `"City Health Clinic"` (Optional)
  - `disease`: `"Type 2 Diabetes"` (Optional; manual disease / diagnosis info)
  - `medicines`: JSON string of medicines `[{"name": "Metformin", "dosage": "500mg", "frequency": "Twice daily", "duration": "30 days"}]` (Applicable to prescriptions)
  - `description`: `"Follow-up after blood sugar test"` (Report description / clinical notes; also accepts `notes` alias)
- **Response** (`201 Created`):
  ```json
  {
    "success": true,
    "message": "Medical record uploaded successfully",
    "data": {
      "_id": "673d0a...",
      "userId": "673cf901...",
      "recordType": "prescription",
      "title": "Dr. Smith Consultation",
      "recordDate": "2026-11-20T00:00:00.000Z",
      "doctorOrLabName": "City Health Clinic",
      "disease": "Type 2 Diabetes",
      "description": "Follow-up after blood sugar test",
      "fileName": "prescription.pdf",
      "fileUrl": "/api/records/673d0a.../file",
      "fileMimeType": "application/pdf",
      "fileSizeBytes": 42180,
      "medicines": [
        { "name": "Metformin", "dosage": "500mg", "frequency": "Twice daily", "duration": "30 days" }
      ],
      "createdAt": "2026-11-20T10:00:00.000Z",
      "updatedAt": "2026-11-20T10:00:00.000Z"
    }
  }
  ```

### 3.2 Get Medical Records Timeline
- **Method**: `GET`
- **Endpoint**: `/api/records?type=all&sort=desc&search=`
- **Headers**: `Authorization: Bearer <token>`
- **Query Params**:
  - `type`: `all` | `prescription` | `lab_report` (default `all`)
  - `sort`: `desc` | `asc` (sorts chronologically by `recordDate`, default `desc`)
  - `search`: optional text filter across `title`, `disease`, `doctorOrLabName`, `description`, and `medicines.name`
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "data": [
      {
        "_id": "673d0a...",
        "recordType": "prescription",
        "recordDate": "2026-11-20T00:00:00.000Z",
        "title": "Cardiology Visit",
        "disease": "Hypertension",
        "medicines": [{ "name": "Aspirin", "dosage": "75mg", "frequency": "Once daily", "duration": "30 days" }],
        "fileName": "sample.pdf",
        "fileUrl": "/api/records/673d0a.../file"
      }
    ]
  }
  ```

### 3.3 Get Individual Medical Record
- **Method**: `GET`
- **Endpoint**: `/api/records/:id`
- **Headers**: `Authorization: Bearer <token>`
- **Response** (`200 OK`): Returns single record owned by authenticated user (`404` if not found or owned by another user).

### 3.4 Retrieve Uploaded Document File
- **Method**: `GET`
- **Endpoint**: `/api/records/:id/file`
- **Headers**: `Authorization: Bearer <token>`
- **Response** (`200 OK`): Streams the stored PDF/JPG/PNG document inline after verifying JWT ownership.

### 3.5 Delete Medical Record
- **Method**: `DELETE`
- **Endpoint**: `/api/records/:id`
- **Headers**: `Authorization: Bearer <token>`
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "message": "Record deleted successfully"
  }
  ```

---

## 4. Module 3: Drug-Drug Interaction Detection (Member 3)
- Target Branch: `member-3-interactions`

### 4.1 Check Interactions for Medicine List
- **Method**: `POST`
- **Endpoint**: `/api/interactions/check`
- **Headers**: `Authorization: Bearer <token>` (Optional or Protected)
- **Request Body**:
  ```json
  {
    "medicines": ["Aspirin", "Warfarin", "Ibuprofen"]
  }
  ```
- **Response** (`200 OK`):
  ```json
  {
    "success": true,
    "data": {
      "hasInteractions": true,
      "totalAlerts": 1,
      "interactions": [
        {
          "drugA": "Aspirin",
          "drugB": "Warfarin",
          "severity": "High",
          "description": "Increased risk of severe bleeding when taken concurrently.",
          "recommendation": "Avoid combination or closely monitor INR levels."
        }
      ]
    }
  }
  ```

---

## 5. Module 4 & 5 & 6: Disease Risk & Health Roadmap (Member 4 / ML Service)
- Target Branch: `member-4-ml-roadmap`

### 5.1 FastAPI ML Endpoint: Predict Disease Risk
- **Method**: `POST`
- **Service**: FastAPI (`http://localhost:8000/predict`)
- **Request Body**:
  ```json
  {
    "age": 52,
    "gender": "male",
    "bmi": 28.4,
    "systolicBp": 138,
    "diastolicBp": 88,
    "fastingBloodSugar": 126,
    "cholesterol": 210,
    "smoking": false,
    "familyHistory": true
  }
  ```
- **Response** (`200 OK`):
  ```json
  {
    "disease": "Type 2 Diabetes / Cardiovascular Risk",
    "riskScore": 72.5,
    "riskCategory": "High",
    "contributingFactors": [
      { "factor": "Fasting Blood Sugar", "impact": "High" },
      { "factor": "BMI", "impact": "Moderate" }
    ],
    "suggestedLabTests": [
      {
        "testName": "HbA1c Glycated Hemoglobin",
        "purpose": "Evaluate 3-month average blood sugar levels."
      },
      {
        "testName": "Lipid Profile Panel",
        "purpose": "Assess LDL, HDL, and Triglycerides."
      }
    ],
    "roadmap": {
      "threeMonth": "Repeat HbA1c test and dietary review",
      "sixMonth": "Follow-up lipid profile and cardiovascular checkup",
      "oneYear": "Comprehensive annual metabolic panel"
    }
  }
  ```

### 5.2 Node.js Gateway Endpoint: Save Assessment
- **Method**: `POST`
- **Endpoint**: `/api/risk-assessments`
- **Headers**: `Authorization: Bearer <token>`
- **Request Body**: `{ ...assessment payload and input parameters... }`
- **Response** (`201 Created`):
  ```json
  {
    "success": true,
    "message": "Risk assessment saved successfully",
    "data": { "_id": "673d...", "createdAt": "2026-11-24T..." }
  }
  ```
