"""Unit tests for Task 4 held-out test evaluation and leakage verification."""

import json
import sys
import tempfile
import unittest
from pathlib import Path

ML_SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

from evaluate import evaluate_model  # noqa: E402


class EvaluatePipelineTests(unittest.TestCase):
    def test_evaluate_generates_required_metrics_and_passes_leakage_audit(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            json_out = tmp / "evaluation_report.json"
            md_out = tmp / "model-evaluation-report.md"

            report = evaluate_model(eval_json_path=json_out, eval_md_path=md_out)

            self.assertTrue(json_out.exists())
            self.assertTrue(md_out.exists())
            self.assertEqual(report["held_out_test_rows"], 848)
            self.assertFalse(report["clinically_validated"])
            self.assertFalse(report["data_leakage_audit"]["leakage_detected"])
            self.assertTrue(
                report["data_leakage_audit"]["fitted_glucose_median_matches_train"]
            )

            cm = report["metrics_at_default_0_50"]["confusion_matrix"]
            self.assertEqual(cm["tn"] + cm["fp"] + cm["fn"] + cm["tp"], 848)
            self.assertGreater(report["roc_auc"], 0.65)

            saved = json.loads(json_out.read_text(encoding="utf-8"))
            self.assertEqual(saved["roc_auc"], report["roc_auc"])


if __name__ == "__main__":
    unittest.main()
