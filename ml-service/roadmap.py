"""
Configurable 3-month, 6-month, and 1-year health monitoring roadmap generator.

All follow-up intervals are driven by ml-service/roadmap_config.json (or an
injected config override), subject to healthcare professional review, and never
automatically prescribe tests or treatments.

Maintained by Member 4 (member-4-ml-prediction).
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

BASE_DIR = Path(__file__).resolve().parent
DEFAULT_ROADMAP_CONFIG_PATH = BASE_DIR / "roadmap_config.json"


@lru_cache(maxsize=1)
def load_roadmap_config(
    config_path: str = str(DEFAULT_ROADMAP_CONFIG_PATH),
) -> dict[str, Any]:
    """Load and cache the configurable roadmap template file."""
    path = Path(config_path)
    if not path.exists():
        raise FileNotFoundError(f"Roadmap configuration not found at {path}")
    return json.loads(path.read_text(encoding="utf-8"))


def _collect_contextual_notes(
    metrics: dict[str, Any], topics: dict[str, str]
) -> list[str]:
    notes: list[str] = []
    sbp = metrics.get("systolicBp")
    dbp = metrics.get("diastolicBp")
    if (
        metrics.get("prevalentHyp") is True
        or (sbp is not None and float(sbp) >= 130)
        or (dbp is not None and float(dbp) >= 80)
    ):
        if "elevatedBloodPressure" in topics:
            notes.append(topics["elevatedBloodPressure"])

    fbs = metrics.get("fastingBloodSugar")
    if metrics.get("diabetes") is True or (fbs is not None and float(fbs) >= 100):
        if "elevatedGlucoseOrDiabetes" in topics:
            notes.append(topics["elevatedGlucoseOrDiabetes"])

    if metrics.get("smoking") is True and "currentSmoker" in topics:
        notes.append(topics["currentSmoker"])

    return notes


def build_monitoring_roadmap(
    risk_category: str,
    metrics: dict[str, Any] | None = None,
    config_override: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """
    Generate a configurable 3-month, 6-month, and 1-year preventive monitoring
    roadmap subject to healthcare professional review.
    """
    config = (
        config_override
        if config_override is not None
        else load_roadmap_config()
    )
    templates = config.get("intervalsByRiskCategory", {})
    if risk_category not in templates:
        raise ValueError(
            f"Unsupported riskCategory '{risk_category}'. Expected one of {sorted(templates.keys())}."
        )

    tier_template = templates[risk_category]
    patient_metrics = metrics or {}
    contextual_notes = _collect_contextual_notes(
        patient_metrics, config.get("contextualTopics", {})
    )

    three_month_text = tier_template["threeMonth"]["summary"]
    if contextual_notes:
        three_month_text = f"{three_month_text} " + " ".join(contextual_notes)

    six_month_text = tier_template["sixMonth"]["summary"]
    one_year_text = tier_template["oneYear"]["summary"]

    roadmap = {
        "threeMonth": three_month_text,
        "sixMonth": six_month_text,
        "oneYear": one_year_text,
    }

    milestones = [
        {
            "interval": "3-Month",
            "intervalKey": "threeMonth",
            "title": tier_template["threeMonth"]["title"],
            "task": three_month_text,
            "status": "Subject to Clinician Review",
        },
        {
            "interval": "6-Month",
            "intervalKey": "sixMonth",
            "title": tier_template["sixMonth"]["title"],
            "task": six_month_text,
            "status": "Subject to Clinician Review",
        },
        {
            "interval": "1-Year",
            "intervalKey": "oneYear",
            "title": tier_template["oneYear"]["title"],
            "task": one_year_text,
            "status": "Subject to Clinician Review",
        },
    ]

    return {
        "riskCategory": risk_category,
        "roadmap": roadmap,
        "roadmapMilestones": milestones,
        "contextualFocusNotes": contextual_notes,
        "configVersion": config.get("configVersion", "1.0.0"),
        "clinicianReviewRequired": bool(
            config.get("clinicianReviewRequired", True)
        ),
        "reviewNotice": config.get("reviewNotice", ""),
    }
