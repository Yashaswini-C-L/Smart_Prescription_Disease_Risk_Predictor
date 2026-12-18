"""
Data inspection and leak-free Scikit-learn preprocessing pipeline for
10-year Coronary Heart Disease (CHD) risk prediction using framingham.csv.

Maintained by Member 4 (member-4-ml-prediction).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.impute import SimpleImputer
from sklearn.model_selection import train_test_split
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import OneHotEncoder, StandardScaler

BASE_DIR = Path(__file__).resolve().parent
DATASET_PATH = BASE_DIR / "dataset" / "framingham.csv"
TARGET_COLUMN = "TenYearCHD"

# Continuous physiological and behavioral measurements -> median imputation + scaling
NUMERIC_FEATURES: list[str] = [
    "age",
    "cigsPerDay",
    "totChol",
    "sysBP",
    "diaBP",
    "BMI",
    "heartRate",
    "glucose",
]

# Binary clinical/demographic indicators (0/1) -> most-frequent imputation
BINARY_FEATURES: list[str] = [
    "male",
    "currentSmoker",
    "BPMeds",
    "prevalentStroke",
    "prevalentHyp",
    "diabetes",
]

# Nominal/ordinal categorical codes (1..4) -> most-frequent imputation + one-hot encoding
CATEGORICAL_FEATURES: list[str] = [
    "education",
]

FEATURE_COLUMNS: list[str] = NUMERIC_FEATURES + BINARY_FEATURES + CATEGORICAL_FEATURES

# API fields present in earlier placeholder stubs that do NOT exist in framingham.csv.
# Excluded honestly rather than fabricated or silently defaulted.
EXCLUDED_API_FIELDS: dict[str, str] = {
    "familyHistory": (
        "Not present in framingham.csv; excluded from model features and kept "
        "display-only/optional in UI and API metadata."
    )
}

STRICTLY_POSITIVE_COLUMNS: tuple[str, ...] = (
    "age",
    "totChol",
    "sysBP",
    "diaBP",
    "BMI",
    "heartRate",
    "glucose",
)

BINARY_ALLOWED_VALUES: set[float] = {0.0, 1.0}
EDUCATION_CATEGORIES: list[list[float]] = [[1.0, 2.0, 3.0, 4.0]]


def load_dataset(csv_path: str | Path = DATASET_PATH) -> pd.DataFrame:
    """Load the Framingham CHD CSV dataset using Pandas."""
    path = Path(csv_path)
    if not path.exists():
        raise FileNotFoundError(
            f"Dataset not found at {path}. Place framingham.csv in ml-service/dataset/."
        )
    return pd.read_csv(path)


def inspect_dataset(df: pd.DataFrame) -> dict[str, Any]:
    """
    Inspect schema, data types, missing values, duplicates, class balance,
    and physiological validity checks without modifying the DataFrame.
    """
    missing_counts = {col: int(df[col].isna().sum()) for col in df.columns}
    missing_pct = {
        col: round(float(df[col].isna().mean() * 100), 2) for col in df.columns
    }

    non_positive_counts: dict[str, int] = {}
    for col in STRICTLY_POSITIVE_COLUMNS:
        if col in df.columns:
            series = df[col].dropna()
            non_positive_counts[col] = int((series <= 0).sum())

    sys_le_dia = (
        int((df["sysBP"] <= df["diaBP"]).sum())
        if {"sysBP", "diaBP"}.issubset(df.columns)
        else 0
    )

    invalid_binary: dict[str, int] = {}
    for col in BINARY_FEATURES + [TARGET_COLUMN]:
        if col in df.columns:
            vals = set(df[col].dropna().unique().tolist())
            unexpected = vals - BINARY_ALLOWED_VALUES
            invalid_binary[col] = int(len(unexpected))

    invalid_education = 0
    if "education" in df.columns:
        edu_vals = set(df["education"].dropna().unique().tolist())
        invalid_education = int(len(edu_vals - set(EDUCATION_CATEGORIES[0])))

    target_counts = (
        {str(int(k)): int(v) for k, v in df[TARGET_COLUMN].value_counts().items()}
        if TARGET_COLUMN in df.columns
        else {}
    )

    return {
        "rows": int(df.shape[0]),
        "columns": int(df.shape[1]),
        "column_dtypes": {col: str(dtype) for col, dtype in df.dtypes.items()},
        "missing_counts": missing_counts,
        "missing_percent": missing_pct,
        "rows_with_any_missing": int(df.isna().any(axis=1).sum()),
        "exact_duplicate_rows": int(df.duplicated().sum()),
        "non_positive_physiological_values": non_positive_counts,
        "systolic_le_diastolic_count": sys_le_dia,
        "invalid_binary_column_count": invalid_binary,
        "invalid_education_categories": invalid_education,
        "target_distribution": target_counts,
    }


def clean_data(df: pd.DataFrame) -> pd.DataFrame:
    """
    Remove exact duplicate rows and physiologically impossible rows
    (missing target, non-positive vitals/labs, or sysBP <= diaBP), while
    preserving rows with missing optional/lab values for in-pipeline imputation.
    """
    expected_columns = set(FEATURE_COLUMNS + [TARGET_COLUMN])
    missing_cols = expected_columns - set(df.columns)
    if missing_cols:
        raise ValueError(f"Dataset missing required columns: {sorted(missing_cols)}")

    cleaned = df.copy()
    cleaned = cleaned.drop_duplicates().reset_index(drop=True)
    cleaned = cleaned.dropna(subset=[TARGET_COLUMN])

    valid_mask = pd.Series(True, index=cleaned.index)
    for col in STRICTLY_POSITIVE_COLUMNS:
        # Preserve NaN for pipeline imputation; reject only impossible <= 0 values
        valid_mask &= cleaned[col].isna() | (cleaned[col] > 0)

    valid_mask &= (
        cleaned["sysBP"].isna()
        | cleaned["diaBP"].isna()
        | (cleaned["sysBP"] > cleaned["diaBP"])
    )

    if "cigsPerDay" in cleaned.columns:
        valid_mask &= cleaned["cigsPerDay"].isna() | (cleaned["cigsPerDay"] >= 0)

    return cleaned.loc[valid_mask].reset_index(drop=True)


def split_train_test(
    df: pd.DataFrame,
    test_size: float = 0.2,
    random_state: int = 42,
) -> tuple[pd.DataFrame, pd.DataFrame, pd.Series, pd.Series]:
    """
    Perform stratified train/test split BEFORE any imputation, encoding,
    or scaling to prevent data leakage.
    """
    X = df[FEATURE_COLUMNS].copy()
    y = df[TARGET_COLUMN].astype(int).copy()
    return train_test_split(
        X,
        y,
        test_size=test_size,
        random_state=random_state,
        stratify=y,
    )


def build_preprocessor() -> ColumnTransformer:
    """
    Build an unfitted Scikit-learn ColumnTransformer:
    - Numeric continuous features: median imputation + standard scaling
    - Binary indicator features: most-frequent imputation
    - Categorical features (education): most-frequent imputation + one-hot encoding
    """
    numeric_pipeline = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="median")),
            ("scaler", StandardScaler()),
        ]
    )

    binary_pipeline = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="most_frequent")),
        ]
    )

    categorical_pipeline = Pipeline(
        steps=[
            ("imputer", SimpleImputer(strategy="most_frequent")),
            (
                "onehot",
                OneHotEncoder(
                    categories=EDUCATION_CATEGORIES,
                    handle_unknown="ignore",
                    sparse_output=False,
                ),
            ),
        ]
    )

    return ColumnTransformer(
        transformers=[
            ("num", numeric_pipeline, NUMERIC_FEATURES),
            ("bin", binary_pipeline, BINARY_FEATURES),
            ("cat", categorical_pipeline, CATEGORICAL_FEATURES),
        ],
        remainder="drop",
        verbose_feature_names_out=True,
    )


def run_preprocessing_pipeline(
    csv_path: str | Path = DATASET_PATH,
    test_size: float = 0.2,
    random_state: int = 42,
) -> dict[str, Any]:
    """
    Execute the complete Task 2 inspection and leak-free preprocessing check.
    Fits the preprocessor strictly on X_train, then transforms X_train and X_test.
    """
    raw_df = load_dataset(csv_path)
    inspection = inspect_dataset(raw_df)
    cleaned_df = clean_data(raw_df)

    X_train, X_test, y_train, y_test = split_train_test(
        cleaned_df,
        test_size=test_size,
        random_state=random_state,
    )

    preprocessor = build_preprocessor()
    X_train_processed = preprocessor.fit_transform(X_train)
    X_test_processed = preprocessor.transform(X_test)
    output_features = preprocessor.get_feature_names_out().tolist()

    return {
        "dataset_path": str(Path(csv_path)),
        "inspection": inspection,
        "cleaned_shape": [int(cleaned_df.shape[0]), int(cleaned_df.shape[1])],
        "rows_removed_during_cleaning": int(raw_df.shape[0] - cleaned_df.shape[0]),
        "excluded_api_fields": EXCLUDED_API_FIELDS,
        "feature_groups": {
            "numeric_median_scaled": NUMERIC_FEATURES,
            "binary_mode_imputed": BINARY_FEATURES,
            "categorical_mode_onehot": CATEGORICAL_FEATURES,
        },
        "split": {
            "test_size": test_size,
            "random_state": random_state,
            "stratified": True,
            "train_rows": int(X_train.shape[0]),
            "test_rows": int(X_test.shape[0]),
            "train_positive_rate": round(float(y_train.mean()), 4),
            "test_positive_rate": round(float(y_test.mean()), 4),
        },
        "transformed_shapes": {
            "X_train_processed": list(X_train_processed.shape),
            "X_test_processed": list(X_test_processed.shape),
            "X_train_nan_count": int(np.isnan(X_train_processed).sum()),
            "X_test_nan_count": int(np.isnan(X_test_processed).sum()),
        },
        "output_feature_names": output_features,
    }


if __name__ == "__main__":
    summary = run_preprocessing_pipeline()
    print(json.dumps(summary, indent=2))
