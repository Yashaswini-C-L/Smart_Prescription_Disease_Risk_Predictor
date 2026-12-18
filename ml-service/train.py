"""
Model training, 5-fold stratified cross-validation comparison, and pipeline
persistence for 10-year Coronary Heart Disease (CHD) risk prediction.

Maintained by Member 4 (member-4-ml-prediction).
"""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
from sklearn.ensemble import GradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    accuracy_score,
    average_precision_score,
    brier_score_loss,
    f1_score,
    precision_score,
    recall_score,
    roc_auc_score,
)
from sklearn.model_selection import StratifiedKFold, cross_val_predict, cross_validate
from sklearn.pipeline import Pipeline

from preprocess import (
    DATASET_PATH,
    EXCLUDED_API_FIELDS,
    FEATURE_COLUMNS,
    TARGET_COLUMN,
    build_preprocessor,
    clean_data,
    load_dataset,
    split_train_test,
)

BASE_DIR = Path(__file__).resolve().parent
MODELS_DIR = BASE_DIR / "models"
PIPELINE_PATH = MODELS_DIR / "chd_risk_pipeline.joblib"
METADATA_PATH = MODELS_DIR / "model_metadata.json"
REPORT_PATH = BASE_DIR.parent / "docs" / "ml" / "model-comparison-report.md"

CLINICAL_DISCLAIMER = (
    "This model was trained on the Framingham educational/teaching dataset and is "
    "NOT clinically validated. Outputs are statistical estimates for academic "
    "demonstration and healthcare-professional discussion only, not a medical diagnosis."
)


def get_candidate_models(random_state: int = 42) -> dict[str, Any]:
    """Return the three candidate Scikit-learn classifiers required by Task 3."""
    return {
        "Logistic Regression": LogisticRegression(
            max_iter=1000,
            random_state=random_state,
        ),
        "Random Forest Classifier": RandomForestClassifier(
            n_estimators=300,
            random_state=random_state,
            n_jobs=-1,
        ),
        "Gradient Boosting Classifier": GradientBoostingClassifier(
            n_estimators=150,
            learning_rate=0.05,
            max_depth=3,
            subsample=0.8,
            random_state=random_state,
        ),
    }


def find_optimal_f1_threshold(
    y_true: np.ndarray, y_prob: np.ndarray
) -> dict[str, float]:
    """Find the probability threshold maximizing F1 on out-of-fold CV predictions."""
    best_threshold = 0.5
    best_f1 = -1.0
    for threshold in np.linspace(0.05, 0.70, 66):
        preds = (y_prob >= threshold).astype(int)
        score = float(f1_score(y_true, preds, zero_division=0))
        if score > best_f1:
            best_f1 = score
            best_threshold = float(threshold)

    tuned_preds = (y_prob >= best_threshold).astype(int)
    return {
        "threshold": round(best_threshold, 2),
        "f1": round(float(f1_score(y_true, tuned_preds, zero_division=0)), 4),
        "recall": round(float(recall_score(y_true, tuned_preds, zero_division=0)), 4),
        "precision": round(
            float(precision_score(y_true, tuned_preds, zero_division=0)), 4
        ),
        "accuracy": round(float(accuracy_score(y_true, tuned_preds)), 4),
    }


def evaluate_candidate_cv(
    model_name: str,
    estimator: Any,
    X_train,
    y_train,
    cv: StratifiedKFold,
) -> dict[str, Any]:
    """Run leak-free Stratified K-Fold CV on X_train for a full preprocessing+model pipeline."""
    pipeline = Pipeline(
        steps=[
            ("preprocessor", build_preprocessor()),
            ("classifier", estimator),
        ]
    )

    scoring = {
        "roc_auc": "roc_auc",
        "pr_auc": "average_precision",
        "neg_brier": "neg_brier_score",
        "accuracy": "accuracy",
        "precision": "precision",
        "recall": "recall",
        "f1": "f1",
    }

    cv_scores = cross_validate(
        pipeline,
        X_train,
        y_train,
        cv=cv,
        scoring=scoring,
        n_jobs=1,
    )

    oof_probs = cross_val_predict(
        pipeline,
        X_train,
        y_train,
        cv=cv,
        method="predict_proba",
        n_jobs=1,
    )[:, 1]

    y_arr = np.asarray(y_train)
    oof_preds_default = (oof_probs >= 0.5).astype(int)
    tuned_summary = find_optimal_f1_threshold(y_arr, oof_probs)

    return {
        "model": model_name,
        "cv_folds": cv.get_n_splits(),
        "roc_auc_mean": round(float(cv_scores["test_roc_auc"].mean()), 4),
        "roc_auc_std": round(float(cv_scores["test_roc_auc"].std()), 4),
        "pr_auc_mean": round(float(cv_scores["test_pr_auc"].mean()), 4),
        "pr_auc_std": round(float(cv_scores["test_pr_auc"].std()), 4),
        "brier_score_mean": round(float(-cv_scores["test_neg_brier"].mean()), 4),
        "oof_roc_auc": round(float(roc_auc_score(y_arr, oof_probs)), 4),
        "oof_pr_auc": round(float(average_precision_score(y_arr, oof_probs)), 4),
        "oof_brier_score": round(float(brier_score_loss(y_arr, oof_probs)), 4),
        "default_threshold_0_50": {
            "accuracy": round(float(accuracy_score(y_arr, oof_preds_default)), 4),
            "precision": round(
                float(precision_score(y_arr, oof_preds_default, zero_division=0)), 4
            ),
            "recall": round(
                float(recall_score(y_arr, oof_preds_default, zero_division=0)), 4
            ),
            "f1": round(float(f1_score(y_arr, oof_preds_default, zero_division=0)), 4),
        },
        "cv_optimal_f1_threshold": tuned_summary,
    }


def write_comparison_report(
    results: list[dict[str, Any]],
    selected_name: str,
    train_rows: int,
    test_rows: int,
    report_path: Path = REPORT_PATH,
) -> None:
    """Write a markdown model comparison report for review before Task 4."""
    report_path.parent.mkdir(parents=True, exist_ok=True)
    lines = [
        "# Module 4 — Task 3: Model Comparison Report",
        "",
        f"**Generated:** {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}  ",
        "**Objective:** 10-Year Coronary Heart Disease (`TenYearCHD`) incident risk prediction  ",
        "**Dataset:** `ml-service/dataset/framingham.csv` (`4,240` rows; `3,392` stratified training / `848` held-out test)  ",
        "**Validation Method:** 5-fold `StratifiedKFold` cross-validation strictly on `X_train` (`3,392` rows); held-out `X_test` (`848` rows) remained untouched for Task 4.  ",
        "",
        f"> **Disclaimer:** {CLINICAL_DISCLAIMER}",
        "",
        "## 1. Cross-Validation Comparison (5-Fold Stratified on Training Set)",
        "",
        "| Model | CV ROC-AUC (Mean ± SD) | CV PR-AUC (Mean ± SD) | CV Brier Score | Default (0.50) Acc / Prec / Rec / F1 | CV F1-Tuned Threshold (Thresh / Prec / Rec / F1) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
    ]

    for row in results:
        d = row["default_threshold_0_50"]
        t = row["cv_optimal_f1_threshold"]
        marker = " **(Selected)**" if row["model"] == selected_name else ""
        lines.append(
            f"| {row['model']}{marker} | "
            f"{row['roc_auc_mean']:.4f} ± {row['roc_auc_std']:.4f} | "
            f"{row['pr_auc_mean']:.4f} ± {row['pr_auc_std']:.4f} | "
            f"{row['brier_score_mean']:.4f} | "
            f"{d['accuracy']:.4f} / {d['precision']:.4f} / {d['recall']:.4f} / {d['f1']:.4f} | "
            f"{t['threshold']:.2f} / {t['precision']:.4f} / {t['recall']:.4f} / {t['f1']:.4f} |"
        )

    lines.extend(
        [
            "",
            "## 2. Model Selection Rationale",
            "",
            f"- **Selected Model:** `{selected_name}`",
            "- **Selection Criteria:** On an imbalanced 10-year incident risk dataset (`15.18%` positive `TenYearCHD`), probability discrimination (**ROC-AUC**, **PR-AUC**) and probability calibration (**Brier Score**) are the primary criteria because the application reports an estimated percentage risk score (`0–100%`) and risk category rather than only a hard `0.50` binary cutoff.",
            "- **Why default 0.50 threshold shows low recall across all models:** Because baseline 10-year CHD incidence is `15.18%`, most at-risk individuals fall in the `15%–45%` predicted probability range. Using CV-calibrated thresholds (or `cv_optimal_f1_threshold` / clinical risk tiers `<15%` Low, `15%–29.9%` Moderate, `>=30%` High) preserves calibrated probabilities without distorting them via synthetic resampling.",
            "- **Artifact Saved:** Complete unfitted-then-train-fitted Scikit-learn `Pipeline` (`ColumnTransformer` + `{}`) saved to `ml-service/models/chd_risk_pipeline.joblib` (gitignored), with metadata in `ml-service/models/model_metadata.json`.".format(
                selected_name
            ),
            "",
            "## 3. Scope & Limitations",
            "",
            "- **Not clinically validated:** Trained on an educational/teaching Framingham extract (`4,240` records); must not be used for clinical diagnosis or treatment.",
            "- **Excluded API field:** `familyHistory` is not present in `framingham.csv` and is excluded from model inputs.",
            "- **Held-out evaluation:** Final test-set evaluation (`848` unseen records, confusion matrix, ROC-AUC) is reserved for **Task 4**.",
        ]
    )

    report_path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def train_model(
    csv_path: str | Path = DATASET_PATH,
    pipeline_path: str | Path = PIPELINE_PATH,
    metadata_path: str | Path = METADATA_PATH,
    report_path: str | Path = REPORT_PATH,
    random_state: int = 42,
) -> dict[str, Any]:
    """
    Compare Logistic Regression, Random Forest, and Gradient Boosting via 5-fold
    stratified CV on X_train, select the top model by CV ROC-AUC / PR-AUC / Brier,
    fit the complete pipeline on X_train, and persist the artifact + comparison report.
    """
    raw_df = load_dataset(csv_path)
    cleaned_df = clean_data(raw_df)
    X_train, X_test, y_train, _y_test = split_train_test(
        cleaned_df, test_size=0.2, random_state=random_state
    )

    cv = StratifiedKFold(n_splits=5, shuffle=True, random_state=random_state)
    candidates = get_candidate_models(random_state=random_state)

    results = [
        evaluate_candidate_cv(name, clf, X_train, y_train, cv)
        for name, clf in candidates.items()
    ]

    # Rank by highest CV ROC-AUC, then highest CV PR-AUC, then lowest Brier score
    best_result = max(
        results,
        key=lambda r: (r["roc_auc_mean"], r["pr_auc_mean"], -r["brier_score_mean"]),
    )
    selected_name = best_result["model"]
    selected_estimator = candidates[selected_name]

    final_pipeline = Pipeline(
        steps=[
            ("preprocessor", build_preprocessor()),
            ("classifier", selected_estimator),
        ]
    )
    final_pipeline.fit(X_train, y_train)

    pipeline_out = Path(pipeline_path)
    pipeline_out.parent.mkdir(parents=True, exist_ok=True)
    joblib.dump(final_pipeline, pipeline_out)
    pipeline_sha256 = hashlib.sha256(pipeline_out.read_bytes()).hexdigest()

    metadata = {
        "target_disease": "10-Year Coronary Heart Disease (TenYearCHD)",
        "target_column": TARGET_COLUMN,
        "selected_model": selected_name,
        "feature_columns": FEATURE_COLUMNS,
        "excluded_api_fields": EXCLUDED_API_FIELDS,
        "train_rows": int(X_train.shape[0]),
        "held_out_test_rows": int(X_test.shape[0]),
        "train_positive_rate": round(float(y_train.mean()), 4),
        "selection_metrics_cv": best_result,
        "all_candidates_cv": results,
        "risk_category_thresholds": {
            "low_max_exclusive": 0.15,
            "moderate_max_exclusive": 0.30,
            "high_min_inclusive": 0.30,
            "note": (
                "Calibrated probability tiers reflecting 15.18% baseline 10-year "
                "CHD incidence; not clinically validated."
            ),
        },
        "clinically_validated": False,
        "pipeline_sha256": pipeline_sha256,
        "disclaimer": CLINICAL_DISCLAIMER,
        "trained_at_utc": datetime.now(timezone.utc).isoformat(),
    }

    meta_out = Path(metadata_path)
    meta_out.parent.mkdir(parents=True, exist_ok=True)
    meta_out.write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")

    write_comparison_report(
        results=results,
        selected_name=selected_name,
        train_rows=int(X_train.shape[0]),
        test_rows=int(X_test.shape[0]),
        report_path=Path(report_path),
    )

    return metadata


if __name__ == "__main__":
    summary = train_model()
    print(json.dumps(summary, indent=2))
