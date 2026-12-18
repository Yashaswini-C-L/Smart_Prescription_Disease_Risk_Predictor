"""
Inference helper for loading the persisted Framingham 10-year CHD pipeline
once and scoring validated patient metrics without retraining.

Maintained by Member 4 (member-4-ml-prediction).
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

from preprocess import EXCLUDED_API_FIELDS, FEATURE_COLUMNS

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"
DEFAULT_PIPELINE_PATH = MODELS_DIR / "chd_risk_pipeline.joblib"
DEFAULT_METADATA_PATH = MODELS_DIR / "model_metadata.json"

TRAINING_AGE_MIN = 32
TRAINING_AGE_MAX = 70


@lru_cache(maxsize=1)
def load_prediction_model(model_path: str = str(DEFAULT_PIPELINE_PATH)) -> Any:
    """Load and cache the serialized Scikit-learn preprocessing + model pipeline."""
    path = Path(model_path)
    if not path.exists():
        raise FileNotFoundError(f"Saved model pipeline not found at {path}")
    return joblib.load(path)


@lru_cache(maxsize=1)
def load_model_metadata(metadata_path: str = str(DEFAULT_METADATA_PATH)) -> dict[str, Any]:
    """Load and cache training metadata, thresholds, and disclaimers."""
    path = Path(metadata_path)
    if not path.exists():
        raise FileNotFoundError(f"Model metadata not found at {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def map_api_metrics_to_model_row(
    metrics: dict[str, Any],
) -> tuple[pd.DataFrame, list[str], list[str], list[str]]:
    """
    Map validated camelCase API inputs to the exact Framingham model feature
    columns. Missing optional values remain None for pipeline imputation.
    Returns (DataFrame, imputed_fields, excluded_fields, warnings).
    """
    gender = metrics.get("gender")
    if gender == "male":
        male_val: float = 1.0
    elif gender == "female":
        male_val = 0.0
    else:
        male_val = np.nan

    smoking = bool(metrics.get("smoking", False))
    cigs_per_day = metrics.get("cigsPerDay")
    if not smoking and cigs_per_day is None:
        cigs_per_day = 0.0

    def to_binary(val: bool | None) -> float:
        if val is None:
            return np.nan
        return 1.0 if val else 0.0

    row = {
        "age": float(metrics["age"]),
        "cigsPerDay": float(cigs_per_day) if cigs_per_day is not None else np.nan,
        "totChol": (
            float(metrics["cholesterol"])
            if metrics.get("cholesterol") is not None
            else np.nan
        ),
        "sysBP": float(metrics["systolicBp"]),
        "diaBP": float(metrics["diastolicBp"]),
        "BMI": float(metrics["bmi"]),
        "heartRate": (
            float(metrics["heartRate"])
            if metrics.get("heartRate") is not None
            else np.nan
        ),
        "glucose": (
            float(metrics["fastingBloodSugar"])
            if metrics.get("fastingBloodSugar") is not None
            else np.nan
        ),
        "male": male_val,
        "currentSmoker": 1.0 if smoking else 0.0,
        "BPMeds": to_binary(metrics.get("bpMeds")),
        "prevalentStroke": 1.0 if metrics.get("prevalentStroke", False) else 0.0,
        "prevalentHyp": to_binary(metrics.get("prevalentHyp")),
        "diabetes": to_binary(metrics.get("diabetes")),
        "education": (
            float(metrics["education"])
            if metrics.get("education") is not None
            else np.nan
        ),
    }

    imputed_fields = [col for col in FEATURE_COLUMNS if pd.isna(row[col])]
    excluded_fields: list[str] = []
    warnings: list[str] = []

    if metrics.get("familyHistory") is not None:
        excluded_fields.append("familyHistory")
        warnings.append(
            "familyHistory is accepted for display context only and excluded from "
            "model scoring because framingham.csv does not contain family history."
        )

    age_val = int(metrics["age"])
    if age_val < TRAINING_AGE_MIN or age_val > TRAINING_AGE_MAX:
        warnings.append(
            f"Age {age_val} is outside the Framingham training range "
            f"({TRAINING_AGE_MIN}-{TRAINING_AGE_MAX} years); treat estimate cautiously."
        )

    if imputed_fields:
        warnings.append(
            "Missing clinical fields were imputed using training-set statistics: "
            + ", ".join(imputed_fields)
        )

    df = pd.DataFrame([row], columns=FEATURE_COLUMNS, dtype="float64")
    return df, imputed_fields, excluded_fields, warnings


def classify_risk_tier(probability: float, metadata: dict[str, Any]) -> str:
    """Classify calibrated probability into Low, Moderate, or High risk tiers."""
    tiers = metadata.get("risk_category_thresholds", {})
    low_max = float(tiers.get("low_max_exclusive", 0.15))
    mod_max = float(tiers.get("moderate_max_exclusive", 0.30))

    if probability < low_max:
        return "Low"
    if probability < mod_max:
        return "Moderate"
    return "High"


def predict_chd_risk(
    metrics: dict[str, Any],
    model_path: str = str(DEFAULT_PIPELINE_PATH),
    metadata_path: str = str(DEFAULT_METADATA_PATH),
) -> dict[str, Any]:
    """
    Generate a 10-year Coronary Heart Disease risk prediction using the
    saved Scikit-learn pipeline and return structured probabilities and metadata.
    """
    pipeline = load_prediction_model(model_path)
    metadata = load_model_metadata(metadata_path)

    row_df, imputed_fields, excluded_fields, warnings = map_api_metrics_to_model_row(
        metrics
    )
    prob = float(pipeline.predict_proba(row_df)[0, 1])

    screening_threshold = float(
        metadata["selection_metrics_cv"]["cv_optimal_f1_threshold"]["threshold"]
    )
    predicted_outcome = 1 if prob >= screening_threshold else 0
    risk_category = classify_risk_tier(prob, metadata)

    return {
        "disease": metadata.get(
            "target_disease", "10-Year Coronary Heart Disease (TenYearCHD)"
        ),
        "probability": round(prob, 4),
        "riskScore": round(prob * 100.0, 2),
        "riskCategory": risk_category,
        "predictedOutcome": predicted_outcome,
        "predictedOutcomeLabel": (
            "Elevated 10-Year CHD Risk (Screening Positive)"
            if predicted_outcome == 1
            else "Below Screening Threshold"
        ),
        "screeningThreshold": screening_threshold,
        "modelInfo": {
            "selectedModel": metadata.get("selected_model"),
            "targetColumn": metadata.get("target_column"),
            "trainedAtUtc": metadata.get("trained_at_utc"),
            "excludedApiFields": EXCLUDED_API_FIELDS,
        },
        "imputedFields": imputed_fields,
        "excludedFields": excluded_fields,
        "warnings": warnings,
        "clinicallyValidated": False,
        "disclaimer": metadata.get("disclaimer"),
    }
