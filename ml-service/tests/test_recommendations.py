"""Unit and API tests for Task 6 reference-backed laboratory recommendations."""

import asyncio
import os
import sys
import unittest
from pathlib import Path

ML_SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

from main import reset_rate_limiter_state  # noqa: E402
from recommendations import recommend_lab_tests  # noqa: E402
from test_api import EPHEMERAL_TEST_ML_SECRET, asgi_request, auth_headers  # noqa: E402


class LabRecommendationsTests(unittest.TestCase):
    def test_high_risk_triggers_expected_guideline_tests_with_references(self) -> None:
        result = recommend_lab_tests(
            risk_category="High",
            metrics={
                "age": 60,
                "bmi": 30.2,
                "systolicBp": 150,
                "diastolicBp": 95,
                "fastingBloodSugar": 135,
                "cholesterol": 250,
                "diabetes": True,
                "prevalentHyp": True,
            },
        )
        self.assertTrue(result["forClinicianDiscussionOnly"])
        self.assertIn("healthcare professional", result["professionalDiscussionNote"].lower())

        test_names = {item["testName"] for item in result["suggestedLabTests"]}
        self.assertIn("Fasting Lipid Panel", test_names)
        self.assertIn("Hemoglobin A1c (HbA1c)", test_names)
        self.assertIn("Urine Albumin-to-Creatinine Ratio (uACR)", test_names)
        self.assertIn("Resting 12-Lead Electrocardiogram (ECG)", test_names)

        for item in result["suggestedLabTests"]:
            self.assertTrue(item["purpose"])
            self.assertTrue(item["referenceSource"])
            self.assertTrue(item["reason"])

    def test_low_risk_young_healthy_patient_avoids_over_testing(self) -> None:
        result = recommend_lab_tests(
            risk_category="Low",
            metrics={
                "age": 28,
                "bmi": 22.0,
                "systolicBp": 115,
                "diastolicBp": 75,
                "fastingBloodSugar": 88,
                "cholesterol": 170,
                "diabetes": False,
                "prevalentHyp": False,
                "prevalentStroke": False,
            },
        )
        self.assertEqual(result["totalSuggested"], 0)
        self.assertTrue(result["forClinicianDiscussionOnly"])

    def test_invalid_risk_category_raises_value_error(self) -> None:
        with self.assertRaises(ValueError):
            recommend_lab_tests("Critical")

    def test_predict_and_lab_recommendations_endpoints(self) -> None:
        orig_secret = os.environ.get("ML_SERVICE_SECRET")
        os.environ["ML_SERVICE_SECRET"] = EPHEMERAL_TEST_ML_SECRET
        reset_rate_limiter_state()
        try:
            status, pred = asyncio.run(
                asgi_request(
                    "POST",
                    "/predict",
                    {
                        "age": 55,
                        "gender": "male",
                        "bmi": 28.4,
                        "systolicBp": 142,
                        "diastolicBp": 88,
                        "fastingBloodSugar": 126,
                        "cholesterol": 240,
                        "smoking": True,
                        "cigsPerDay": 10,
                    },
                    extra_headers=auth_headers(),
                )
            )
            self.assertEqual(status, 200)
            self.assertGreater(len(pred["suggestedLabTests"]), 0)
            self.assertTrue(pred["labRecommendationMeta"]["forClinicianDiscussionOnly"])

            rec_status, rec = asyncio.run(
                asgi_request(
                    "POST",
                    "/lab-recommendations",
                    {"riskCategory": "Moderate"},
                    extra_headers=auth_headers(),
                )
            )
            self.assertEqual(rec_status, 200)
            self.assertTrue(rec["success"])
            self.assertGreater(rec["data"]["totalSuggested"], 0)
        finally:
            reset_rate_limiter_state()
            if orig_secret is None:
                os.environ.pop("ML_SERVICE_SECRET", None)
            else:
                os.environ["ML_SERVICE_SECRET"] = orig_secret


if __name__ == "__main__":
    unittest.main()
