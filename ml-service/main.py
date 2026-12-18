"""
FastAPI Microservice Entrypoint for 10-Year Coronary Heart Disease (CHD)
Risk Prediction.

Maintained by Member 4 (member-4-ml-prediction).
"""

from __future__ import annotations

import math
import os
import secrets
import threading
import time
from collections import OrderedDict, deque
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Literal, Optional

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator
from starlette.exceptions import HTTPException as StarletteHTTPException

from predict import (
    ensure_model_artifact,
    load_model_metadata,
    load_prediction_model,
    predict_chd_risk,
)
from recommendations import recommend_lab_tests
from roadmap import build_monitoring_roadmap, load_roadmap_config

ML_SECRET_HEADER = "X-ML-Service-Secret"
MAX_REQUEST_BODY_BYTES = 16 * 1024  # 16 KB cap for JSON clinical payloads
MAX_RATE_LIMIT_BUCKETS = 1024
RATE_LIMIT_WINDOW_SECONDS = 60
DEFAULT_RATE_LIMIT_MAX = 120
DEFAULT_MAX_CONCURRENT_PREDICTIONS = 4
KNOWN_INSECURE_ML_SECRETS = {
    "your_ml_service_secret_change_in_production",
    "your_ml_service_secret_key_change_in_production",
    "changeme",
    "secret",
    "ml_service_secret",
}


def _load_local_env_file() -> None:
    """Load ml-service/.env in local development if present without third-party packages."""
    env_path = Path(__file__).resolve().parent / ".env"
    if not env_path.is_file():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip()
            if (
                len(value) >= 2
                and ((value[0] == '"' and value[-1] == '"') or (value[0] == "'" and value[-1] == "'"))
            ):
                value = value[1:-1]
            if key and key not in os.environ:
                os.environ[key] = value
    except OSError:
        pass


_load_local_env_file()


def is_production_env() -> bool:
    """Return True when running on Render or explicitly configured production env."""
    if os.getenv("RENDER", "").strip().lower() == "true":
        return True
    for env_key in ("ENVIRONMENT", "APP_ENV", "ENV", "NODE_ENV"):
        if os.getenv(env_key, "").strip().lower() == "production":
            return True
    return False


def get_expected_ml_service_secret() -> str:
    """Return the configured shared service secret from environment."""
    return os.getenv("ML_SERVICE_SECRET", "").strip()


def validate_ml_service_config() -> None:
    """
    Fail startup safely in production when ML_SERVICE_SECRET is missing,
    empty, or uses an insecure placeholder value.
    """
    secret = get_expected_ml_service_secret()
    if is_production_env():
        if not secret:
            raise RuntimeError(
                "[FATAL CONFIGURATION ERROR] ML_SERVICE_SECRET environment variable "
                "must be configured and non-empty in production."
            )
        if secret.lower() in KNOWN_INSECURE_ML_SECRETS:
            raise RuntimeError(
                "[FATAL CONFIGURATION ERROR] ML_SERVICE_SECRET must not use an "
                "insecure placeholder value in production."
            )


def _get_positive_int_env(name: str, default: int, *, upper_bound: int) -> int:
    raw = os.getenv(name, "").strip()
    if not raw:
        return default
    try:
        parsed = int(raw)
        if 1 <= parsed <= upper_bound:
            return parsed
    except ValueError:
        pass
    return default


MAX_CONCURRENT_PREDICTIONS = _get_positive_int_env(
    "ML_MAX_CONCURRENT_PREDICTIONS",
    DEFAULT_MAX_CONCURRENT_PREDICTIONS,
    upper_bound=32,
)
_prediction_semaphore = threading.BoundedSemaphore(MAX_CONCURRENT_PREDICTIONS)
_rate_limit_lock = threading.Lock()
_rate_limit_buckets: OrderedDict[str, deque[float]] = OrderedDict()


def reset_rate_limiter_state() -> None:
    """Clear in-memory sliding-window buckets (intended for unit tests)."""
    with _rate_limit_lock:
        _rate_limit_buckets.clear()


def verify_ml_service_secret(request: Request) -> None:
    """
    Enforce backend-to-backend shared-secret authentication using constant-time
    comparison on the X-ML-Service-Secret header. Never logs secret material.
    """
    provided = request.headers.get(ML_SECRET_HEADER)
    if not provided or not isinstance(provided, str) or not provided.strip():
        raise HTTPException(
            status_code=401,
            detail="Missing ML service authentication credentials",
        )

    expected = get_expected_ml_service_secret()
    if not expected:
        raise HTTPException(
            status_code=503,
            detail="ML service authentication is not configured",
        )

    if not secrets.compare_digest(
        provided.encode("utf-8"), expected.encode("utf-8")
    ):
        raise HTTPException(
            status_code=401,
            detail="Invalid ML service authentication credentials",
        )


def enforce_ml_rate_limit(request: Request) -> None:
    """Bounded-memory per-client sliding-window rate limit for protected routes."""
    limit_max = _get_positive_int_env(
        "ML_RATE_LIMIT_MAX",
        DEFAULT_RATE_LIMIT_MAX,
        upper_bound=10000,
    )
    client_key = request.client.host if request.client and request.client.host else "unknown"
    now = time.monotonic()
    cutoff = now - RATE_LIMIT_WINDOW_SECONDS

    with _rate_limit_lock:
        bucket = _rate_limit_buckets.get(client_key)
        if bucket is None:
            if len(_rate_limit_buckets) >= MAX_RATE_LIMIT_BUCKETS:
                _rate_limit_buckets.popitem(last=False)
            bucket = deque()
            _rate_limit_buckets[client_key] = bucket
        else:
            _rate_limit_buckets.move_to_end(client_key)

        while bucket and bucket[0] <= cutoff:
            bucket.popleft()

        if len(bucket) >= limit_max:
            retry_after = max(1, int(math.ceil(bucket[0] + RATE_LIMIT_WINDOW_SECONDS - now)))
            raise HTTPException(
                status_code=429,
                detail="ML service rate limit exceeded. Please try again shortly.",
                headers={"Retry-After": str(retry_after)},
            )

        bucket.append(now)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    """Validate security configuration and pre-load/verify model artifacts at startup."""
    validate_ml_service_config()
    try:
        ensure_model_artifact()
        load_model_metadata()
        load_prediction_model()
    except FileNotFoundError:
        # Allow health/startup to remain online and report 503 on inference routes
        pass
    yield


_enable_dev_docs = (
    not is_production_env()
    and os.getenv("ENABLE_ML_DOCS", "").strip().lower() in {"1", "true", "yes"}
)

app = FastAPI(
    title="Smart Prescription Disease Risk Predictor - ML Service",
    description=(
        "Stateless Scikit-learn inference microservice for 10-year Coronary Heart "
        "Disease (CHD) risk estimation based on the Framingham teaching dataset. "
        "Not clinically validated."
    ),
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs" if _enable_dev_docs else None,
    redoc_url="/redoc" if _enable_dev_docs else None,
    openapi_url="/openapi.json" if _enable_dev_docs else None,
)


@app.middleware("http")
async def enforce_request_size_and_security_headers(request: Request, call_next):
    """Reject oversized payloads before buffering and apply defensive HTTP headers."""
    content_length_raw = request.headers.get("content-length")
    if content_length_raw is not None:
        try:
            declared_length = int(content_length_raw)
        except ValueError:
            return JSONResponse(
                status_code=400,
                content={"success": False, "message": "Invalid Content-Length header"},
            )
        if declared_length < 0:
            return JSONResponse(
                status_code=400,
                content={"success": False, "message": "Invalid Content-Length header"},
            )
        if declared_length > MAX_REQUEST_BODY_BYTES:
            return JSONResponse(
                status_code=413,
                content={
                    "success": False,
                    "message": "Request payload exceeds maximum allowed size",
                },
            )

    if request.method in {"POST", "PUT", "PATCH"}:
        received_chunks: list[bytes] = []
        total_bytes = 0
        async for chunk in request.stream():
            if not chunk:
                continue
            total_bytes += len(chunk)
            if total_bytes > MAX_REQUEST_BODY_BYTES:
                return JSONResponse(
                    status_code=413,
                    content={
                        "success": False,
                        "message": "Request payload exceeds maximum allowed size",
                    },
                )
            received_chunks.append(chunk)
        request._body = b"".join(received_chunks)

    response = await call_next(request)
    response.headers.setdefault("Cache-Control", "no-store")
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    return response


protected_router = APIRouter(
    dependencies=[Depends(verify_ml_service_secret), Depends(enforce_ml_rate_limit)]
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


@app.exception_handler(StarletteHTTPException)
async def http_exception_handler(
    _request: Request, exc: StarletteHTTPException
) -> JSONResponse:
    """Return consistent JSON errors for HTTP auth, rate-limit, and routing errors."""
    return JSONResponse(
        status_code=exc.status_code,
        content={
            "success": False,
            "message": str(exc.detail) if exc.detail else "Request rejected",
        },
        headers=getattr(exc, "headers", None) or None,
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
@app.get("/health")
def health_check():
    """
    Minimal unauthenticated readiness probe for Render health checks.
    Never exposes model metadata, filesystem paths, or configuration details.
    """
    return {
        "service": "ml-service",
        "status": "online",
    }


@protected_router.get("/model-info")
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


@protected_router.post("/predict")
def predict_risk(metrics: HealthMetricsInput):
    """
    Run 10-year CHD risk prediction and attach guideline-based lab suggestions
    plus a configurable 3-month, 6-month, and 1-year monitoring roadmap.
    """
    acquired = _prediction_semaphore.acquire(blocking=True, timeout=0.25)
    if not acquired:
        raise HTTPException(
            status_code=503,
            detail="ML prediction service is currently busy. Please retry shortly.",
            headers={"Retry-After": "2"},
        )

    try:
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
    finally:
        _prediction_semaphore.release()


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


@protected_router.post("/lab-recommendations")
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


@protected_router.get("/monitoring-roadmap/config")
def get_monitoring_roadmap_config():
    """Expose configurable monitoring roadmap templates and review disclaimer."""
    return {
        "success": True,
        "data": load_roadmap_config(),
    }


@protected_router.post("/monitoring-roadmap")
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


app.include_router(protected_router)


def resolve_uvicorn_runtime_config() -> dict[str, Any]:
    """
    Validate startup configuration and resolve Uvicorn runtime options.
    Uses Render's PORT environment variable and disables reload in production.
    """
    validate_ml_service_config()
    raw_port = os.getenv("PORT", "").strip()
    if not raw_port:
        port = 8000
    else:
        try:
            port = int(raw_port)
        except ValueError as exc:
            raise RuntimeError(f"[FATAL CONFIGURATION ERROR] Invalid PORT value: {raw_port!r}") from exc
        if not (1 <= port <= 65535):
            raise RuntimeError(
                f"[FATAL CONFIGURATION ERROR] PORT out of valid range (1-65535): {port}"
            )

    return {
        "host": "0.0.0.0",
        "port": port,
        "reload": not is_production_env(),
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn_config = resolve_uvicorn_runtime_config()
    uvicorn.run(
        "main:app",
        host=uvicorn_config["host"],
        port=uvicorn_config["port"],
        reload=uvicorn_config["reload"],
    )
