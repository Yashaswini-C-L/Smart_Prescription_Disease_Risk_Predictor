"""Unit tests for Task 3 model training, CV comparison, and pipeline persistence."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

import joblib
import pandas as pd

ML_SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

from preprocess import DATASET_PATH, FEATURE_COLUMNS  # noqa: E402
from train import train_model  # noqa: E402


class TrainPipelineTests(unittest.TestCase):
    def test_train_compares_all_three_models_and_saves_pipeline(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            pipeline_path = tmp / "chd_risk_pipeline.joblib"
            metadata_path = tmp / "model_metadata.json"
            report_path = tmp / "model_comparison.md"

            metadata = train_model(
                csv_path=DATASET_PATH,
                pipeline_path=pipeline_path,
                metadata_path=metadata_path,
                report_path=report_path,
            )

            self.assertTrue(pipeline_path.exists())
            self.assertTrue(metadata_path.exists())
            self.assertTrue(report_path.exists())
            self.assertFalse(metadata["clinically_validated"])

            candidate_names = {c["model"] for c in metadata["all_candidates_cv"]}
            self.assertEqual(
                candidate_names,
                {
                    "Logistic Regression",
                    "Random Forest Classifier",
                    "Gradient Boosting Classifier",
                },
            )

            loaded_pipeline = joblib.load(pipeline_path)
            self.assertIn("preprocessor", loaded_pipeline.named_steps)
            self.assertIn("classifier", loaded_pipeline.named_steps)

            # Verify end-to-end prediction works on raw DataFrame with missing values
            sample = pd.DataFrame(
                [
                    {
                        "age": 55,
                        "cigsPerDay": 10.0,
                        "totChol": 240.0,
                        "sysBP": 142.0,
                        "diaBP": 88.0,
                        "BMI": 28.4,
                        "heartRate": 75.0,
                        "glucose": None,
                        "male": 1,
                        "currentSmoker": 1,
                        "BPMeds": 0.0,
                        "prevalentStroke": 0,
                        "prevalentHyp": 1,
                        "diabetes": 0,
                        "education": 2.0,
                    }
                ],
                columns=FEATURE_COLUMNS,
            )
            probs = loaded_pipeline.predict_proba(sample)
            self.assertEqual(probs.shape, (1, 2))
            self.assertGreaterEqual(float(probs[0, 1]), 0.0)
            self.assertLessEqual(float(probs[0, 1]), 1.0)

            saved_meta = json.loads(metadata_path.read_text(encoding="utf-8"))
            self.assertEqual(saved_meta["selected_model"], metadata["selected_model"])


if __name__ == "__main__":
    unittest.main()
