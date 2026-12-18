"""Unit and API tests for Task 7 configurable health monitoring roadmap."""

import asyncio
import copy
import os
import sys
import unittest
from pathlib import Path

ML_SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

from main import reset_rate_limiter_state  # noqa: E402
from roadmap import build_monitoring_roadmap, load_roadmap_config  # noqa: E402
from test_api import EPHEMERAL_TEST_ML_SECRET, asgi_request, auth_headers  # noqa: E402


class MonitoringRoadmapTests(unittest.TestCase):
    def test_supports_3m_6m_1y_intervals_and_clinician_review_notice(self) -> None:
        result = build_monitoring_roadmap(
            risk_category="High",
            metrics={
                "systolicBp": 146,
                "diastolicBp": 92,
                "fastingBloodSugar": 130,
                "smoking": True,
            },
        )
        self.assertTrue(result["clinicianReviewRequired"])
        self.assertIn("healthcare professional", result["reviewNotice"].lower())
        self.assertIn("do not prescribe", result["reviewNotice"].lower())

        roadmap = result["roadmap"]
        self.assertIn("threeMonth", roadmap)
        self.assertIn("sixMonth", roadmap)
        self.assertIn("oneYear", roadmap)
        self.assertEqual(
            [m["interval"] for m in result["roadmapMilestones"]],
            ["3-Month", "6-Month", "1-Year"],
        )
        self.assertEqual(len(result["contextualFocusNotes"]), 3)

    def test_roadmap_is_configurable_via_override(self) -> None:
        custom_config = copy.deepcopy(load_roadmap_config())
        custom_config["configVersion"] = "2.0.0-custom"
        custom_config["intervalsByRiskCategory"]["Low"]["threeMonth"]["summary"] = (
            "Custom clinic 3-month wellness check."
        )

        result = build_monitoring_roadmap(
            risk_category="Low",
            metrics={},
            config_override=custom_config,
        )
        self.assertEqual(result["configVersion"], "2.0.0-custom")
        self.assertEqual(
            result["roadmap"]["threeMonth"], "Custom clinic 3-month wellness check."
        )

    def test_roadmap_endpoints_and_predict_integration(self) -> None:
        orig_secret = os.environ.get("ML_SERVICE_SECRET")
        os.environ["ML_SERVICE_SECRET"] = EPHEMERAL_TEST_ML_SECRET
        reset_rate_limiter_state()
        try:
            cfg_status, cfg = asyncio.run(
                asgi_request(
                    "GET",
                    "/monitoring-roadmap/config",
                    extra_headers=auth_headers(),
                )
            )
            self.assertEqual(cfg_status, 200)
            self.assertTrue(cfg["success"])
            self.assertTrue(cfg["data"]["clinicianReviewRequired"])

            rm_status, rm = asyncio.run(
                asgi_request(
                    "POST",
                    "/monitoring-roadmap",
                    {"riskCategory": "Moderate"},
                    extra_headers=auth_headers(),
                )
            )
            self.assertEqual(rm_status, 200)
            self.assertTrue(rm["success"])
            self.assertEqual(len(rm["data"]["roadmapMilestones"]), 3)

            pred_status, pred = asyncio.run(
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
            self.assertEqual(pred_status, 200)
            self.assertIn("threeMonth", pred["roadmap"])
            self.assertIn("sixMonth", pred["roadmap"])
            self.assertIn("oneYear", pred["roadmap"])
            self.assertTrue(pred["roadmapMeta"]["clinicianReviewRequired"])
        finally:
            reset_rate_limiter_state()
            if orig_secret is None:
                os.environ.pop("ML_SERVICE_SECRET", None)
            else:
                os.environ["ML_SERVICE_SECRET"] = orig_secret


if __name__ == "__main__":
    unittest.main()
