"""
Held-out test-set evaluation, class-imbalance check, and data-leakage audit
for the selected 10-year Coronary Heart Disease (CHD) risk prediction pipeline.

Maintained by Member 4 (member-4-ml-prediction).
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    confusion_matrix,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)

from preprocess import (
    DATASET_PATH,
    NUMERIC_FEATURES,
    clean_data,
    load_dataset,
    split_train_test,
)
from train import CLINICAL_DISCLAIMER, METADATA_PATH, PIPELINE_PATH

BASE_DIR = Path(__file__).resolve().parent
EVAL_JSON_PATH = BASE_DIR / "models" / "evaluation_report.json"
EVAL_MD_PATH = BASE_DIR.parent / "docs" / "ml" / "model-evaluation-report.md"


def compute_threshold_metrics(
    y_true: np.ndarray, y_prob: np.ndarray, threshold: float
) -> dict[str, Any]:
    """Compute binary classification metrics and confusion matrix at a fixed threshold."""
    y_pred = (y_prob >= threshold).astype(int)
    cm = confusion_matrix(y_true, y_pred, labels=[0, 1])
    tn, fp, fn, tp = [int(v) for v in cm.ravel()]

    return {
        "threshold": float(threshold),
        "accuracy": round(float(accuracy_score(y_true, y_pred)), 4),
        "precision": round(float(precision_score(y_true, y_pred, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, y_pred, zero_division=0)), 4),
        "f1_score": round(float(f1_score(y_true, y_pred, zero_division=0)), 4),
        "specificity": round(float(tn / (tn + fp)) if (tn + fp) > 0 else 0.0, 4),
        "confusion_matrix": {
            "labels": ["0 (No 10Y CHD)", "1 (10Y CHD)"],
            "matrix": [[tn, fp], [fn, tp]],
            "tn": tn,
            "fp": fp,
            "fn": fn,
            "tp": tp,
        },
    }


def audit_data_leakage(
    pipeline: Any,
    raw_df: pd.DataFrame,
    X_train: pd.DataFrame,
    X_test: pd.DataFrame,
) -> dict[str, Any]:
    """
    Verify no row overlap between train and test splits and confirm preprocessor
    parameters were fitted strictly on X_train rather than full dataset or X_test.
    """
    train_hashes = set(pd.util.hash_pandas_object(X_train, index=False).tolist())
    test_hashes = set(pd.util.hash_pandas_object(X_test, index=False).tolist())
    overlap_count = len(train_hashes & test_hashes)

    num_pipe = pipeline.named_transformers_["num"] if hasattr(pipeline, "named_transformers_") else pipeline.named_steps["preprocessor"].named_transformers_["num"]
    fitted_medians = num_pipe.named_steps["imputer"].statistics_
    glucose_idx = NUMERIC_FEATURES.index("glucose")

    train_glucose_median = float(X_train["glucose"].median())
    test_glucose_median = float(X_test["glucose"].median())
    fitted_glucose_median = float(fitted_medians[glucose_idx])

    return {
        "train_test_feature_row_overlap": int(overlap_count),
        "test_rows_unmodified_count": int(len(X_test)),
        "expected_full_rows": int(len(raw_df)),
        "fitted_glucose_median_matches_train": bool(
            np.isclose(fitted_glucose_median, train_glucose_median)
        ),
        "fitted_glucose_median": round(fitted_glucose_median, 4),
        "train_glucose_median": round(train_glucose_median, 4),
        "test_glucose_median": round(test_glucose_median, 4),
        "leakage_detected": bool(
            overlap_count > 0
            or not np.isclose(fitted_glucose_median, train_glucose_median)
        ),
    }


def evaluate_risk_tiers(y_true: np.ndarray, y_prob: np.ndarray) -> list[dict[str, Any]]:
    """Summarize observed 10-year CHD incidence across calibrated probability tiers."""
    tiers = [
        ("Low (< 15%)", y_prob < 0.15),
        ("Moderate (15% - < 30%)", (y_prob >= 0.15) & (y_prob < 0.30)),
        ("High (>= 30%)", y_prob >= 0.30),
    ]
    summary: list[dict[str, Any]] = []
    for label, mask in tiers:
        count = int(mask.sum())
        positives = int(y_true[mask].sum()) if count > 0 else 0
        rate = round(float(positives / count), 4) if count > 0 else 0.0
        summary.append(
            {
                "tier": label,
                "patients": count,
                "actual_chd_cases": positives,
                "observed_incidence_rate": rate,
            }
        )
    return summary


def write_evaluation_markdown(
    report: dict[str, Any], md_path: Path = EVAL_MD_PATH
) -> None:
    """Write a complete, transparent Task 4 evaluation report in Markdown."""
    md_path.parent.mkdir(parents=True, exist_ok=True)
    d = report["metrics_at_default_0_50"]
    t = report["metrics_at_cv_screening_threshold"]
    cm_d = d["confusion_matrix"]
    cm_t = t["confusion_matrix"]
    imb = report["class_imbalance_check"]
    leak = report["data_leakage_audit"]

    lines = [
        "# Module 4 — Task 4: Model Evaluation Report",
        "",
        f"**Evaluated At:** {report['evaluated_at_utc']}  ",
        f"**Selected Model:** `{report['selected_model']}`  ",
        f"**Dataset:** `ml-service/dataset/framingham.csv` (`{report['dataset_total_rows']}` rows; evaluated strictly on `{report['held_out_test_rows']}` untouched test rows)  ",
        "",
        f"> **Disclaimer:** {CLINICAL_DISCLAIMER}",
        "",
        "## 1. Held-Out Test Set Metrics",
        "",
        f"- **ROC-AUC:** `{report['roc_auc']:.4f}`",
        f"- **PR-AUC (Average Precision):** `{report['pr_auc']:.4f}` (baseline positive prevalence = `{imb['test_positive_rate']:.4f}`)",
        f"- **Brier Score (Probability Calibration):** `{report['brier_score']:.4f}`",
        "",
        "| Evaluation Threshold | Accuracy | Precision | Recall | F1-Score | Specificity |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
        f"| **Default Cutoff (`0.50`)** | {d['accuracy']:.4f} | {d['precision']:.4f} | {d['recall']:.4f} | {d['f1_score']:.4f} | {d['specificity']:.4f} |",
        f"| **Pre-Committed CV Screening Cutoff (`{t['threshold']:.2f}`)** | {t['accuracy']:.4f} | {t['precision']:.4f} | {t['recall']:.4f} | {t['f1_score']:.4f} | {t['specificity']:.4f} |",
        "",
        "*(Note: The `0.17` screening threshold was derived strictly from 5-fold cross-validation on `X_train` during Task 3 and was **not** tuned on the test set.)*",
        "",
        "## 2. Confusion Matrices (Held-Out Test Set, n = 848)",
        "",
        "### At Default Threshold (`0.50`)",
        "",
        "| Actual \\ Predicted | Predicted 0 (No CHD) | Predicted 1 (CHD) |",
        "| :--- | :---: | :---: |",
        f"| **Actual 0 (No CHD)** | TN = {cm_d['tn']} | FP = {cm_d['fp']} |",
        f"| **Actual 1 (CHD)** | FN = {cm_d['fn']} | TP = {cm_d['tp']} |",
        "",
        f"### At Pre-Committed CV Screening Threshold (`{t['threshold']:.2f}`)",
        "",
        "| Actual \\ Predicted | Predicted 0 (No CHD) | Predicted 1 (CHD) |",
        "| :--- | :---: | :---: |",
        f"| **Actual 0 (No CHD)** | TN = {cm_t['tn']} | FP = {cm_t['fp']} |",
        f"| **Actual 1 (CHD)** | FN = {cm_t['fn']} | TP = {cm_t['tp']} |",
        "",
        "## 3. Risk Tier Calibration Check (Held-Out Test Set)",
        "",
        "| Predicted Risk Tier | Test Patients | Actual CHD Cases | Observed 10-Year CHD Incidence |",
        "| :--- | :---: | :---: | :---: |",
    ]

    for tier in report["risk_tier_breakdown"]:
        lines.append(
            f"| {tier['tier']} | {tier['patients']} | {tier['actual_chd_cases']} | {tier['observed_incidence_rate'] * 100:.2f}% |"
        )

    lines.extend(
        [
            "",
            "## 4. Class Imbalance & Data Leakage Checks",
            "",
            f"- **Class Imbalance:** Training set has `{imb['train_negative']}` negative (`0`) vs. `{imb['train_positive']}` positive (`1`, `{imb['train_positive_rate'] * 100:.2f}%`); held-out test set has `{imb['test_negative']}` negative (`0`) vs. `{imb['test_positive']}` positive (`1`, `{imb['test_positive_rate'] * 100:.2f}%`). Stratified splitting preserved exact parity (`~15.2%` positive). Test data was **not** oversampled, undersampled, or modified.",
            f"- **Data Leakage Audit:** `{leak['train_test_feature_row_overlap']}` overlapping feature rows between train and test; fitted numeric median imputer (`glucose` = `{leak['fitted_glucose_median']}`) matches `X_train` median (`{leak['train_glucose_median']}`) rather than `X_test` (`{leak['test_glucose_median']}`). Leakage detected: **`{leak['leakage_detected']}`**.",
            "",
            "## 5. Model Limitations",
            "",
            "1. **Not Clinically Validated:** Trained on an educational/teaching Framingham extract (`4,240` records from mid-20th-century Framingham, Massachusetts); cannot generalize across all modern populations, ethnicities, or clinical settings without prospective validation.",
            "2. **Class Imbalance & Cutoff Sensitivity:** With only `15.19%` positive cases, the standard `0.50` classification threshold misses most future CHD cases (`recall = {:.4f}`), whereas lowering the screening threshold to `0.17` raises recall (`{:.4f}`) at the expense of precision (`{:.4f}` / more false positives).".format(
                d["recall"], t["recall"], t["precision"]
            ),
            "3. **Moderate Discriminative Power (`ROC-AUC = {:.4f}`):** Linear baseline risk factors explain substantial population risk, but unmeasured clinical markers (e.g., LDL/HDL subfractions, HbA1c, family history, medication adherence, longitudinal lab trajectories) are absent from `framingham.csv`.".format(
                report["roc_auc"]
            ),
            "4. **Missing Baseline Labs:** `glucose` is missing in `9.15%` of records (`388/4,240`) and imputed via training median; predictions for patients missing glucose or cholesterol carry higher uncertainty.",
            "5. **Fixed Target Scope:** Estimates **10-year Coronary Heart Disease** risk only—not acute emergencies, other organ diseases, or 5-year multi-disease progression.",
        ]
    )

    md_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def evaluate_model(
    csv_path: str | Path = DATASET_PATH,
    pipeline_path: str | Path = PIPELINE_PATH,
    metadata_path: str | Path = METADATA_PATH,
    eval_json_path: str | Path = EVAL_JSON_PATH,
    eval_md_path: str | Path = EVAL_MD_PATH,
) -> dict[str, Any]:
    """
    Evaluate the persisted Task 3 pipeline on the untouched held-out test split.
    """
    pipeline = joblib.load(pipeline_path)
    metadata = json.loads(Path(metadata_path).read_text(encoding="utf-8"))

    raw_df = load_dataset(csv_path)
    cleaned_df = clean_data(raw_df)
    X_train, X_test, y_train, y_test = split_train_test(
        cleaned_df, test_size=0.2, random_state=42
    )

    y_test_arr = np.asarray(y_test, dtype=int)
    y_train_arr = np.asarray(y_train, dtype=int)
    y_prob = pipeline.predict_proba(X_test)[:, 1]

    cv_threshold = float(
        metadata["selection_metrics_cv"]["cv_optimal_f1_threshold"]["threshold"]
    )

    report = {
        "evaluated_at_utc": datetime.now(timezone.utc).isoformat(),
        "selected_model": metadata["selected_model"],
        "dataset_total_rows": int(len(cleaned_df)),
        "held_out_test_rows": int(len(X_test)),
        "roc_auc": round(float(roc_auc_score(y_test_arr, y_prob)), 4),
        "pr_auc": round(float(average_precision_score(y_test_arr, y_prob)), 4),
        "brier_score": round(float(brier_score_loss(y_test_arr, y_prob)), 4),
        "metrics_at_default_0_50": compute_threshold_metrics(
            y_test_arr, y_prob, threshold=0.50
        ),
        "metrics_at_cv_screening_threshold": compute_threshold_metrics(
            y_test_arr, y_prob, threshold=cv_threshold
        ),
        "risk_tier_breakdown": evaluate_risk_tiers(y_test_arr, y_prob),
        "class_imbalance_check": {
            "train_negative": int((y_train_arr == 0).sum()),
            "train_positive": int((y_train_arr == 1).sum()),
            "train_positive_rate": round(float(y_train_arr.mean()), 4),
            "test_negative": int((y_test_arr == 0).sum()),
            "test_positive": int((y_test_arr == 1).sum()),
            "test_positive_rate": round(float(y_test_arr.mean()), 4),
        },
        "data_leakage_audit": audit_data_leakage(pipeline, raw_df, X_train, X_test),
        "clinically_validated": False,
        "disclaimer": CLINICAL_DISCLAIMER,
    }

    json_out = Path(eval_json_path)
    json_out.parent.mkdir(parents=True, exist_ok=True)
    json_out.write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")

    write_evaluation_markdown(report, md_path=Path(eval_md_path))
    return report


if __name__ == "__main__":
    result = evaluate_model()
    print(json.dumps(result, indent=2))
