# Module 4 — Task 3: Model Comparison Report

**Generated:** 2026-12-18 14:01 UTC  
**Objective:** 10-Year Coronary Heart Disease (`TenYearCHD`) incident risk prediction  
**Dataset:** `ml-service/dataset/framingham.csv` (`4,240` rows; `3,392` stratified training / `848` held-out test)  
**Validation Method:** 5-fold `StratifiedKFold` cross-validation strictly on `X_train` (`3,392` rows); held-out `X_test` (`848` rows) remained untouched for Task 4.  

> **Disclaimer:** This model was trained on the Framingham educational/teaching dataset and is NOT clinically validated. Outputs are statistical estimates for academic demonstration and healthcare-professional discussion only, not a medical diagnosis.

## 1. Cross-Validation Comparison (5-Fold Stratified on Training Set)

| Model | CV ROC-AUC (Mean ± SD) | CV PR-AUC (Mean ± SD) | CV Brier Score | Default (0.50) Acc / Prec / Rec / F1 | CV F1-Tuned Threshold (Thresh / Prec / Rec / F1) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Logistic Regression **(Selected)** | 0.7314 ± 0.0321 | 0.3652 ± 0.0415 | 0.1158 | 0.8555 / 0.6667 / 0.0971 / 0.1695 | 0.17 / 0.2935 / 0.6291 / 0.4002 |
| Random Forest Classifier | 0.7187 ± 0.0364 | 0.3398 ± 0.0333 | 0.1178 | 0.8502 / 0.5443 / 0.0835 / 0.1448 | 0.23 / 0.3117 / 0.5029 / 0.3848 |
| Gradient Boosting Classifier | 0.7166 ± 0.0326 | 0.3350 ± 0.0413 | 0.1183 | 0.8496 / 0.5238 / 0.1068 / 0.1774 | 0.16 / 0.2841 / 0.6194 / 0.3895 |

## 2. Model Selection Rationale

- **Selected Model:** `Logistic Regression`
- **Selection Criteria:** On an imbalanced 10-year incident risk dataset (`15.18%` positive `TenYearCHD`), probability discrimination (**ROC-AUC**, **PR-AUC**) and probability calibration (**Brier Score**) are the primary criteria because the application reports an estimated percentage risk score (`0–100%`) and risk category rather than only a hard `0.50` binary cutoff.
- **Why default 0.50 threshold shows low recall across all models:** Because baseline 10-year CHD incidence is `15.18%`, most at-risk individuals fall in the `15%–45%` predicted probability range. Using CV-calibrated thresholds (or `cv_optimal_f1_threshold` / clinical risk tiers `<15%` Low, `15%–29.9%` Moderate, `>=30%` High) preserves calibrated probabilities without distorting them via synthetic resampling.
- **Artifact Saved:** Complete unfitted-then-train-fitted Scikit-learn `Pipeline` (`ColumnTransformer` + `Logistic Regression`) saved to `ml-service/models/chd_risk_pipeline.joblib` (gitignored), with metadata in `ml-service/models/model_metadata.json`.

## 3. Scope & Limitations

- **Not clinically validated:** Trained on an educational/teaching Framingham extract (`4,240` records); must not be used for clinical diagnosis or treatment.
- **Excluded API field:** `familyHistory` is not present in `framingham.csv` and is excluded from model inputs.
- **Held-out evaluation:** Final test-set evaluation (`848` unseen records, confusion matrix, ROC-AUC) is reserved for **Task 4**.
