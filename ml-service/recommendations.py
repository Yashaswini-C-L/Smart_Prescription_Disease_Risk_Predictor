"""
Reference-backed laboratory test recommendation rules for 10-year Coronary
Heart Disease (CHD) risk assessments.

All rules are deterministic, configurable, and grounded in reviewed clinical
prevention references (ACC/AHA Primary Prevention Guidelines, USPSTF, ADA).
Recommendations are strictly informational for discussion with a healthcare
professional and are not medical orders or diagnoses.

Maintained by Member 4 (member-4-ml-prediction).
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Callable

LAB_RECOMMENDATION_NOTICE = (
    "These suggested laboratory tests are informational discussion points based on "
    "reviewed primary-prevention guidelines (ACC/AHA, USPSTF, ADA). They are NOT "
    "diagnostic orders or prescriptions—please review them with a qualified "
    "healthcare professional."
)


@dataclass(frozen=True)
class LabRecommendationRule:
    """Declarative rule mapping assessment/clinical criteria to a reference lab test."""

    rule_id: str
    test_name: str
    purpose: str
    priority: str
    reference_source: str
    condition: Callable[[str, dict[str, Any]], str | None]


def _num(metrics: dict[str, Any], key: str) -> float | None:
    value = metrics.get(key)
    return float(value) if value is not None else None


def _rule_lipid_panel(risk_category: str, metrics: dict[str, Any]) -> str | None:
    chol = _num(metrics, "cholesterol")
    age = _num(metrics, "age") or 0.0
    if risk_category in {"Moderate", "High"}:
        return f"Assessed 10-year CHD risk category is {risk_category}."
    if chol is None:
        return "Baseline total cholesterol was not provided."
    if chol >= 200:
        return f"Reported total cholesterol ({chol:.0f} mg/dL) is borderline or elevated (>= 200 mg/dL)."
    if age >= 40:
        return "Routine preventive cardiovascular lipid assessment for adults aged >= 40."
    return None


def _rule_hba1c(risk_category: str, metrics: dict[str, Any]) -> str | None:
    fbs = _num(metrics, "fastingBloodSugar")
    bmi = _num(metrics, "bmi") or 0.0
    age = _num(metrics, "age") or 0.0
    if metrics.get("diabetes") is True:
        return "Reported history of diabetes; HbA1c assesses glycemic control."
    if fbs is not None and fbs >= 100:
        return f"Reported blood glucose ({fbs:.0f} mg/dL) is >= 100 mg/dL."
    if risk_category in {"Moderate", "High"}:
        return f"Metabolic glycemic screening recommended for {risk_category} cardiovascular risk."
    if 35 <= age <= 70 and bmi >= 25:
        return "USPSTF glycemic screening criterion (age 35-70 with BMI >= 25 kg/m^2)."
    return None


def _rule_fasting_glucose(risk_category: str, metrics: dict[str, Any]) -> str | None:
    fbs = _num(metrics, "fastingBloodSugar")
    if fbs is None:
        return "Baseline fasting blood glucose was not provided."
    if fbs >= 100:
        return f"Confirm elevated blood glucose reading ({fbs:.0f} mg/dL >= 100 mg/dL)."
    if risk_category == "High":
        return "Periodic metabolic monitoring alongside High cardiovascular risk."
    return None


def _rule_cmp_renal(risk_category: str, metrics: dict[str, Any]) -> str | None:
    sbp = _num(metrics, "systolicBp") or 0.0
    dbp = _num(metrics, "diastolicBp") or 0.0
    if metrics.get("bpMeds") is True:
        return "Monitoring kidney function and electrolytes while on blood pressure medication."
    if metrics.get("prevalentHyp") is True or sbp >= 130 or dbp >= 80:
        return "Elevated blood pressure or hypertension history warrants baseline renal/metabolic evaluation."
    if metrics.get("diabetes") is True:
        return "Diabetes history warrants baseline kidney function (eGFR/creatinine) check."
    if risk_category in {"Moderate", "High"}:
        return f"Kidney function and electrolyte baseline for {risk_category} CHD risk."
    return None


def _rule_uacr(risk_category: str, metrics: dict[str, Any]) -> str | None:
    fbs = _num(metrics, "fastingBloodSugar")
    sbp = _num(metrics, "systolicBp") or 0.0
    if metrics.get("diabetes") is True or (fbs is not None and fbs >= 126):
        return "Diabetes or diabetic-range glucose warrants albuminuria screening."
    if risk_category == "High" and (metrics.get("prevalentHyp") is True or sbp >= 130):
        return "Combined High CHD risk and elevated blood pressure/hypertension."
    return None


def _rule_resting_ecg(risk_category: str, metrics: dict[str, Any]) -> str | None:
    sbp = _num(metrics, "systolicBp") or 0.0
    dbp = _num(metrics, "diastolicBp") or 0.0
    if metrics.get("prevalentStroke") is True:
        return "Prior stroke history warrants cardiac rhythm/baseline ECG discussion."
    if risk_category == "High":
        return "High estimated 10-year CHD risk warrants baseline resting ECG discussion."
    if sbp >= 140 or dbp >= 90:
        return "Stage 2 range blood pressure (>= 140/90 mmHg) warrants baseline cardiac assessment."
    return None


def _rule_risk_enhancers(risk_category: str, _metrics: dict[str, Any]) -> str | None:
    if risk_category in {"Moderate", "High"}:
        return (
            f"{risk_category} risk tier: optional risk-enhancing biomarkers may help "
            "clarify shared preventive decisions with a clinician."
        )
    return None


LAB_RECOMMENDATION_RULES: tuple[LabRecommendationRule, ...] = (
    LabRecommendationRule(
        rule_id="ACC_AHA_LIPID_PANEL",
        test_name="Fasting Lipid Panel",
        purpose=(
            "Measures total cholesterol, LDL-C, HDL-C, and triglycerides to assess "
            "atherogenic lipid burden and guide cardiovascular prevention."
        ),
        priority="Recommended",
        reference_source="ACC/AHA Guideline on the Primary Prevention of Cardiovascular Disease",
        condition=_rule_lipid_panel,
    ),
    LabRecommendationRule(
        rule_id="ADA_USPSTF_HBA1C",
        test_name="Hemoglobin A1c (HbA1c)",
        purpose=(
            "Estimates average blood glucose over the past 2-3 months to screen for "
            "prediabetes or type 2 diabetes, a major cardiovascular risk multiplier."
        ),
        priority="Recommended",
        reference_source="ADA Standards of Care / USPSTF Prediabetes & Type 2 Diabetes Screening",
        condition=_rule_hba1c,
    ),
    LabRecommendationRule(
        rule_id="ADA_FASTING_GLUCOSE",
        test_name="Fasting Plasma Glucose",
        purpose=(
            "Measures fasting blood sugar directly to establish baseline glycemic "
            "status or confirm elevated glucose readings."
        ),
        priority="Recommended",
        reference_source="ADA Standards of Care in Diabetes",
        condition=_rule_fasting_glucose,
    ),
    LabRecommendationRule(
        rule_id="ACC_AHA_CMP_EGFR",
        test_name="Comprehensive Metabolic Panel (CMP / eGFR & Creatinine)",
        purpose=(
            "Evaluates kidney function (serum creatinine, eGFR) and electrolytes, "
            "as chronic kidney disease is a key cardiovascular risk-enhancing factor."
        ),
        priority="Recommended",
        reference_source="ACC/AHA Primary Prevention & Hypertension Guidelines",
        condition=_rule_cmp_renal,
    ),
    LabRecommendationRule(
        rule_id="ADA_UACR_RENAL",
        test_name="Urine Albumin-to-Creatinine Ratio (uACR)",
        purpose=(
            "Screens for early microvascular kidney protein leakage associated with "
            "diabetes, hypertension, and elevated cardiovascular risk."
        ),
        priority="Targeted",
        reference_source="ADA Standards of Care / KDIGO CKD Screening",
        condition=_rule_uacr,
    ),
    LabRecommendationRule(
        rule_id="ACC_AHA_BASELINE_ECG",
        test_name="Resting 12-Lead Electrocardiogram (ECG)",
        purpose=(
            "Checks baseline cardiac rhythm and conduction when blood pressure, "
            "stroke history, or estimated CHD risk is elevated."
        ),
        priority="Discuss with Clinician",
        reference_source="ACC/AHA Hypertension & Cardiovascular Evaluation Guidelines",
        condition=_rule_resting_ecg,
    ),
    LabRecommendationRule(
        rule_id="ACC_AHA_RISK_ENHANCERS",
        test_name="Risk-Enhancing Biomarkers (hs-CRP / ApoB / Lp(a))",
        purpose=(
            "Optional inflammatory or lipoprotein markers that clinicians may consider "
            "when borderline/moderate risk decisions are uncertain."
        ),
        priority="Optional — Discuss with Clinician",
        reference_source="ACC/AHA Primary Prevention Risk-Enhancing Factors",
        condition=_rule_risk_enhancers,
    ),
)


def recommend_lab_tests(
    risk_category: str,
    metrics: dict[str, Any] | None = None,
    disease: str = "10-Year Coronary Heart Disease (TenYearCHD)",
) -> dict[str, Any]:
    """
    Evaluate deterministic clinical-guideline rules for a supported disease
    risk assessment and return structured test suggestions for clinician discussion.
    """
    valid_categories = {"Low", "Moderate", "High"}
    if risk_category not in valid_categories:
        raise ValueError(
            f"Unsupported riskCategory '{risk_category}'. Expected one of {sorted(valid_categories)}."
        )

    patient_metrics = metrics or {}
    suggested_tests: list[dict[str, str]] = []
    matched_rule_ids: list[str] = []

    for rule in LAB_RECOMMENDATION_RULES:
        trigger_reason = rule.condition(risk_category, patient_metrics)
        if trigger_reason:
            matched_rule_ids.append(rule.rule_id)
            suggested_tests.append(
                {
                    "testName": rule.test_name,
                    "purpose": rule.purpose,
                    "priority": rule.priority,
                    "ruleId": rule.rule_id,
                    "reason": trigger_reason,
                    "referenceSource": rule.reference_source,
                }
            )

    return {
        "disease": disease,
        "riskCategory": risk_category,
        "suggestedLabTests": suggested_tests,
        "matchedRuleIds": matched_rule_ids,
        "totalSuggested": len(suggested_tests),
        "forClinicianDiscussionOnly": True,
        "professionalDiscussionNote": LAB_RECOMMENDATION_NOTICE,
    }
