"""Unit tests for Task 2 leak-free preprocessing pipeline."""

import sys
import unittest
from pathlib import Path

import numpy as np

ML_SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

from preprocess import (  # noqa: E402
    BINARY_FEATURES,
    CATEGORICAL_FEATURES,
    DATASET_PATH,
    EXCLUDED_API_FIELDS,
    FEATURE_COLUMNS,
    NUMERIC_FEATURES,
    build_preprocessor,
    clean_data,
    inspect_dataset,
    load_dataset,
    split_train_test,
)


class PreprocessPipelineTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.raw_df = load_dataset(DATASET_PATH)
        cls.cleaned_df = clean_data(cls.raw_df)
        cls.X_train, cls.X_test, cls.y_train, cls.y_test = split_train_test(
            cls.cleaned_df, test_size=0.2, random_state=42
        )

    def test_dataset_dimensions_and_inspection(self) -> None:
        info = inspect_dataset(self.raw_df)
        self.assertEqual(info["rows"], 4240)
        self.assertEqual(info["columns"], 16)
        self.assertEqual(info["exact_duplicate_rows"], 0)
        self.assertEqual(info["systolic_le_diastolic_count"], 0)
        self.assertIn("familyHistory", EXCLUDED_API_FIELDS)
        self.assertNotIn("familyHistory", FEATURE_COLUMNS)

    def test_stratified_split_preserves_class_balance(self) -> None:
        self.assertEqual(len(self.X_train), 3392)
        self.assertEqual(len(self.X_test), 848)
        self.assertAlmostEqual(
            float(self.y_train.mean()),
            float(self.y_test.mean()),
            places=3,
        )

    def test_preprocessor_removes_nans_and_avoids_leakage(self) -> None:
        preprocessor = build_preprocessor()
        X_train_t = preprocessor.fit_transform(self.X_train)
        X_test_t = preprocessor.transform(self.X_test)

        # 8 numeric + 6 binary + 4 one-hot education levels = 18 output features
        expected_cols = len(NUMERIC_FEATURES) + len(BINARY_FEATURES) + 4
        self.assertEqual(X_train_t.shape, (3392, expected_cols))
        self.assertEqual(X_test_t.shape, (848, expected_cols))
        self.assertEqual(int(np.isnan(X_train_t).sum()), 0)
        self.assertEqual(int(np.isnan(X_test_t).sum()), 0)

        # Verify fitted imputer statistics come strictly from X_train, not full data
        num_pipe = preprocessor.named_transformers_["num"]
        train_glucose_median = float(self.X_train["glucose"].median())
        full_glucose_median = float(self.cleaned_df["glucose"].median())
        fitted_glucose_median = float(num_pipe.named_steps["imputer"].statistics_[7])

        self.assertEqual(fitted_glucose_median, train_glucose_median)
        # Ensure scaler mean matches imputed X_train (zero mean after transform)
        self.assertAlmostEqual(float(X_train_t[:, 7].mean()), 0.0, places=6)
        self.assertIsNotNone(full_glucose_median)
        self.assertEqual(len(CATEGORICAL_FEATURES), 1)


if __name__ == "__main__":
    unittest.main()
