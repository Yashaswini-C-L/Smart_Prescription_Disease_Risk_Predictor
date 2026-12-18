# Module 4 — Task 4: Model Evaluation Report

**Evaluated At:** 2026-12-18T14:11:01.087876+00:00  
**Selected Model:** `Logistic Regression`  
**Dataset:** `ml-service/dataset/framingham.csv` (`4240` rows; evaluated strictly on `848` untouched test rows)  

> **Disclaimer:** This model was trained on the Framingham educational/teaching dataset and is NOT clinically validated. Outputs are statistical estimates for academic demonstration and healthcare-professional discussion only, not a medical diagnosis.

## 1. Held-Out Test Set Metrics

- **ROC-AUC:** `0.6996`
- **PR-AUC (Average Precision):** `0.2942` (baseline positive prevalence = `0.1521`)
- **Brier Score (Probability Calibration):** `0.1216`

| Evaluation Threshold | Accuracy | Precision | Recall | F1-Score | Specificity |
| :--- | :---: | :---: | :---: | :---: | :---: |
| **Default Cutoff (`0.50`)** | 0.8420 | 0.3529 | 0.0465 | 0.0822 | 0.9847 |
| **Pre-Committed CV Screening Cutoff (`0.17`)** | 0.7146 | 0.2802 | 0.5581 | 0.3731 | 0.7427 |

*(Note: The `0.17` screening threshold was derived strictly from 5-fold cross-validation on `X_train` during Task 3 and was **not** tuned on the test set.)*

## 2. Confusion Matrices (Held-Out Test Set, n = 848)

### At Default Threshold (`0.50`)

| Actual \ Predicted | Predicted 0 (No CHD) | Predicted 1 (CHD) |
| :--- | :---: | :---: |
| **Actual 0 (No CHD)** | TN = 708 | FP = 11 |
| **Actual 1 (CHD)** | FN = 123 | TP = 6 |

### At Pre-Committed CV Screening Threshold (`0.17`)

| Actual \ Predicted | Predicted 0 (No CHD) | Predicted 1 (CHD) |
| :--- | :---: | :---: |
| **Actual 0 (No CHD)** | TN = 534 | FP = 185 |
| **Actual 1 (CHD)** | FN = 57 | TP = 72 |

## 3. Risk Tier Calibration Check (Held-Out Test Set)

| Predicted Risk Tier | Test Patients | Actual CHD Cases | Observed 10-Year CHD Incidence |
| :--- | :---: | :---: | :---: |
| Low (< 15%) | 540 | 51 | 9.44% |
| Moderate (15% - < 30%) | 205 | 43 | 20.98% |
| High (>= 30%) | 103 | 35 | 33.98% |

## 4. Class Imbalance & Data Leakage Checks

- **Class Imbalance:** Training set has `2877` negative (`0`) vs. `515` positive (`1`, `15.18%`); held-out test set has `719` negative (`0`) vs. `129` positive (`1`, `15.21%`). Stratified splitting preserved exact parity (`~15.2%` positive). Test data was **not** oversampled, undersampled, or modified.
- **Data Leakage Audit:** `0` overlapping feature rows between train and test; fitted numeric median imputer (`glucose` = `78.0`) matches `X_train` median (`78.0`) rather than `X_test` (`78.0`). Leakage detected: **`False`**.

## 5. Model Limitations

1. **Not Clinically Validated:** Trained on an educational/teaching Framingham extract (`4,240` records from mid-20th-century Framingham, Massachusetts); cannot generalize across all modern populations, ethnicities, or clinical settings without prospective validation.
2. **Class Imbalance & Cutoff Sensitivity:** With only `15.19%` positive cases, the standard `0.50` classification threshold misses most future CHD cases (`recall = 0.0465`), whereas lowering the screening threshold to `0.17` raises recall (`0.5581`) at the expense of precision (`0.2802` / more false positives).
3. **Moderate Discriminative Power (`ROC-AUC = 0.6996`):** Linear baseline risk factors explain substantial population risk, but unmeasured clinical markers (e.g., LDL/HDL subfractions, HbA1c, family history, medication adherence, longitudinal lab trajectories) are absent from `framingham.csv`.
4. **Missing Baseline Labs:** `glucose` is missing in `9.15%` of records (`388/4,240`) and imputed via training median; predictions for patients missing glucose or cholesterol carry higher uncertainty.
5. **Fixed Target Scope:** Estimates **10-year Coronary Heart Disease** risk only—not acute emergencies, other organ diseases, or 5-year multi-disease progression.
