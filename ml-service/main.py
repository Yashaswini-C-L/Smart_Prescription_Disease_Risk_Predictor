"""
FastAPI Microservice Entrypoint for 10-Year Coronary Heart Disease (CHD)
Risk Prediction.

Maintained by Member 4 (member-4-ml-prediction).
"""

from __future__ import annotations

import math
from contextlib import asynccontextmanager
from typing import Literal, Optional

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from predict import (
    load_model_metadata,
    load_prediction_model,
    predict_chd_risk,
)
from recommendations import recommend_lab_tests
from roadmap import build_monitoring_roadmap, load_roadmap_config


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Pre-load the saved model pipeline and metadata once at service startup."""
    try:
        load_prediction_model()
        load_model_metadata()
    except FileNotFoundError:
        # Allow health/startup to report unavailable model cleanly on / and /predict
        pass
    yield


app = FastAPI(
    title="Smart Prescription Disease Risk Predictor - ML Service",
    description=(
        "Stateless Scikit-learn inference microservice for 10-year Coronary Heart "
        "Disease (CHD) risk estimation based on the Framingham teaching dataset. "
        "Not clinically validated."
    ),
    version="1.0.0",
    lifespan=lifespan,
)


class HealthMetricsInput(BaseModel):
    """Validated patient clinical and demographic metrics for CHD risk scoring."""

    model_config = ConfigDict(extra="forbid")

    age: int = Field(..., ge=18, le=120, description="Patient age in years")
    gender: Literal["male", "female", "other"] = Field(
        default="other",
        description="Biological sex ('male'/'female'); 'other' triggers pipeline imputation",
    )
    bmi: float = Field(..., ge=10.0, le=80.0, description="Body Mass Index (kg/m^2)")
    systolicBp: float = Field(
        ..., ge=50.0, le=300.0, description="Systolic blood pressure (mmHg)"
    )
    diastolicBp: float = Field(
        ..., ge=30.0, le=200.0, description="Diastolic blood pressure (mmHg)"
    )
    fastingBloodSugar: Optional[float] = Field(
        default=None,
        ge=20.0,
        le=600.0,
        description="Blood glucose (mg/dL); optional, imputed if omitted",
    )
    cholesterol: Optional[float] = Field(
        default=None,
        ge=50.0,
        le=700.0,
        description="Total serum cholesterol (mg/dL); optional, imputed if omitted",
    )
    smoking: bool = Field(default=False, description="Current smoker indicator")
    cigsPerDay: Optional[float] = Field(
        default=None,
        ge=0.0,
        le=100.0,
        description="Cigarettes smoked per day; defaults to 0 when smoking=false",
    )
    bpMeds: Optional[bool] = Field(
        default=None,
        description="Currently on blood pressure medication",
    )
    prevalentStroke: bool = Field(
        default=False,
        description="Prior stroke history",
    )
    prevalentHyp: Optional[bool] = Field(
        default=None,
        description="Prevalent hypertension indicator",
    )
    diabetes: Optional[bool] = Field(
        default=None,
        description="Diabetes diagnosis indicator",
    )
    heartRate: Optional[float] = Field(
        default=None,
        ge=30.0,
        le=220.0,
        description="Resting heart rate (bpm)",
    )
    education: Optional[int] = Field(
        default=None,
        ge=1,
        le=4,
        description="Education level code (1-4)",
    )
    familyHistory: Optional[bool] = Field(
        default=None,
        description="Optional context field only; excluded from Framingham model scoring",
    )

    @field_validator(
        "bmi",
        "systolicBp",
        "diastolicBp",
        "fastingBloodSugar",
        "cholesterol",
        "cigsPerDay",
        "heartRate",
    )
    @classmethod
    def ensure_finite(cls, value: Optional[float]) -> Optional[float]:
        if value is not None and not math.isfinite(value):
            raise ValueError("Value must be a finite number")
        return value

    @model_validator(mode="after")
    def validate_clinical_consistency(self) -> "HealthMetricsInput":
        if self.systolicBp <= self.diastolicBp:
            raise ValueError("systolicBp must be strictly greater than diastolicBp")
        if not self.smoking and self.cigsPerDay is not None and self.cigsPerDay > 0:
            raise ValueError("cigsPerDay must be 0 or omitted when smoking is false")
        return self


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(
    _request: Request, exc: RequestValidationError
) -> JSONResponse:
    """Return structured 422 validation errors without internal stack traces."""
    formatted_errors = [
        {
            "field": ".".join(str(part) for part in err.get("loc", []) if part != "body"),
            "message": err.get("msg", "Invalid value"),
        }
        for err in exc.errors()
    ]
    return JSONResponse(
        status_code=422,
        content={
            "success": False,
            "message": "Invalid patient metrics input",
            "errors": formatted_errors,
        },
    )


@app.exception_handler(FileNotFoundError)
async def missing_model_exception_handler(
    _request: Request, _exc: FileNotFoundError
) -> JSONResponse:
    """Return 503 if model artifacts have not been trained/placed yet."""
    return JSONResponse(
        status_code=503,
        content={
            "success": False,
            "message": "Trained ML model artifact is currently unavailable",
        },
    )


@app.exception_handler(Exception)
async def generic_exception_handler(
    _request: Request, _exc: Exception
) -> JSONResponse:
    """Fail-safe 500 handler without leaking stack traces."""
    return JSONResponse(
        status_code=500,
        content={
            "success": False,
            "message": "Internal ML service error",
        },
    )


@app.get("/")
def health_check():
    """Service health and loaded-model status check."""
    model_loaded = False
    selected_model = None
    try:
        load_prediction_model()
        meta = load_model_metadata()
        model_loaded = True
        selected_model = meta.get("selected_model")
    except FileNotFoundError:
        model_loaded = False

    return {
        "service": "ml-service",
        "status": "online",
        "modelLoaded": model_loaded,
        "selectedModel": selected_model,
        "clinicallyValidated": False,
    }


@app.get("/model-info")
def get_model_info():
    """Return model metadata, feature schema, risk tiers, and clinical disclaimer."""
    meta = load_model_metadata()
    return {
        "success": True,
        "data": {
            "targetDisease": meta.get("target_disease"),
            "selectedModel": meta.get("selected_model"),
            "featureColumns": meta.get("feature_columns"),
            "excludedApiFields": meta.get("excluded_api_fields"),
            "riskCategoryThresholds": meta.get("risk_category_thresholds"),
            "cvMetrics": meta.get("selection_metrics_cv"),
            "clinicallyValidated": meta.get("clinically_validated", False),
            "disclaimer": meta.get("disclaimer"),
            "trainedAtUtc": meta.get("trained_at_utc"),
        },
    }


@app.post("/predict")
def predict_risk(metrics: HealthMetricsInput):
    """
    Run 10-year CHD risk prediction and attach guideline-based lab suggestions
    plus a configurable 3-month, 6-month, and 1-year monitoring roadmap.
    """
    payload = metrics.model_dump()
    prediction = predict_chd_risk(payload)
    lab_recommendations = recommend_lab_tests(
        risk_category=prediction["riskCategory"],
        metrics=payload,
        disease=prediction["disease"],
    )
    monitoring_roadmap = build_monitoring_roadmap(
        risk_category=prediction["riskCategory"],
        metrics=payload,
    )
    return {
        **prediction,
        "suggestedLabTests": lab_recommendations["suggestedLabTests"],
        "labRecommendationMeta": {
            "matchedRuleIds": lab_recommendations["matchedRuleIds"],
            "forClinicianDiscussionOnly": lab_recommendations[
                "forClinicianDiscussionOnly"
            ],
            "professionalDiscussionNote": lab_recommendations[
                "professionalDiscussionNote"
            ],
        },
        "roadmap": monitoring_roadmap["roadmap"],
        "roadmapMilestones": monitoring_roadmap["roadmapMilestones"],
        "roadmapMeta": {
            "configVersion": monitoring_roadmap["configVersion"],
            "clinicianReviewRequired": monitoring_roadmap["clinicianReviewRequired"],
            "reviewNotice": monitoring_roadmap["reviewNotice"],
            "contextualFocusNotes": monitoring_roadmap["contextualFocusNotes"],
        },
    }


class LabRecommendationRequest(BaseModel):
    """Input schema for standalone Task 6 laboratory recommendation evaluation."""

    model_config = ConfigDict(extra="forbid")

    riskCategory: Literal["Low", "Moderate", "High"]
    disease: str = Field(
        default="10-Year Coronary Heart Disease (TenYearCHD)",
        min_length=2,
        max_length=150,
    )
    metrics: Optional[HealthMetricsInput] = None


@app.post("/lab-recommendations")
def get_lab_recommendations(request: LabRecommendationRequest):
    """Evaluate deterministic guideline rules for a risk assessment."""
    metrics_dict = request.metrics.model_dump() if request.metrics is not None else {}
    return {
        "success": True,
        "data": recommend_lab_tests(
            risk_category=request.riskCategory,
            metrics=metrics_dict,
            disease=request.disease,
        ),
    }


class MonitoringRoadmapRequest(BaseModel):
    """Input schema for standalone Task 7 monitoring roadmap generation."""

    model_config = ConfigDict(extra="forbid")

    riskCategory: Literal["Low", "Moderate", "High"]
    metrics: Optional[HealthMetricsInput] = None


@app.get("/monitoring-roadmap/config")
def get_monitoring_roadmap_config():
    """Expose configurable monitoring roadmap templates and review disclaimer."""
    return {
        "success": True,
        "data": load_roadmap_config(),
    }


@app.post("/monitoring-roadmap")
def create_monitoring_roadmap(request: MonitoringRoadmapRequest):
    """Generate 3-month, 6-month, and 1-year monitoring intervals for review."""
    metrics_dict = request.metrics.model_dump() if request.metrics is not None else {}
    return {
        "success": True,
        "data": build_monitoring_roadmap(
            risk_category=request.riskCategory,
            metrics=metrics_dict,
        ),
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
