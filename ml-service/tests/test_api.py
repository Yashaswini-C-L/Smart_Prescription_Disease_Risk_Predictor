"""Endpoint and error-handling tests for Task 5 FastAPI ML service."""

import asyncio
import json
import sys
import unittest
from pathlib import Path
from typing import Any

ML_SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

from main import app  # noqa: E402


async def asgi_request(
    method: str,
    path: str,
    payload: dict[str, Any] | None = None,
) -> tuple[int, dict[str, Any]]:
    """Invoke the FastAPI ASGI app directly in-process without external HTTP clients."""
    body_bytes = json.dumps(payload).encode("utf-8") if payload is not None else b""
    headers = [(b"host", b"testserver")]
    if payload is not None:
        headers.append((b"content-type", b"application/json"))
        headers.append((b"content-length", str(len(body_bytes)).encode("ascii")))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("ascii"),
        "query_string": b"",
        "headers": headers,
        "client": ("127.0.0.1", 12345),
        "server": ("testserver", 80),
    }

    sent_once = False
    response_status = 500
    response_chunks: list[bytes] = []

    async def receive() -> dict[str, Any]:
        nonlocal sent_once
        if not sent_once:
            sent_once = True
            return {"type": "http.request", "body": body_bytes, "more_body": False}
        return {"type": "http.disconnect"}

    async def send(message: dict[str, Any]) -> None:
        nonlocal response_status
        if message["type"] == "http.response.start":
            response_status = int(message["status"])
        elif message["type"] == "http.response.body":
            response_chunks.append(message.get("body", b""))

    await app(scope, receive, send)
    raw = b"".join(response_chunks).decode("utf-8")
    return response_status, json.loads(raw)


class FastAPIServiceTests(unittest.TestCase):
    def test_health_check_and_model_info(self) -> None:
        status, health = asyncio.run(asgi_request("GET", "/"))
        self.assertEqual(status, 200)
        self.assertEqual(health["service"], "ml-service")
        self.assertTrue(health["modelLoaded"])
        self.assertEqual(health["selectedModel"], "Logistic Regression")
        self.assertFalse(health["clinicallyValidated"])

        info_status, info = asyncio.run(asgi_request("GET", "/model-info"))
        self.assertEqual(info_status, 200)
        self.assertTrue(info["success"])
        self.assertIn("familyHistory", info["data"]["excludedApiFields"])

    def test_predict_valid_patient_payload_and_excludes_family_history(self) -> None:
        payload = {
            "age": 55,
            "gender": "male",
            "bmi": 28.4,
            "systolicBp": 142,
            "diastolicBp": 88,
            "fastingBloodSugar": 126,
            "cholesterol": 240,
            "smoking": True,
            "cigsPerDay": 10,
            "familyHistory": True,
        }
        status, data = asyncio.run(asgi_request("POST", "/predict", payload))
        self.assertEqual(status, 200)
        self.assertEqual(data["disease"], "10-Year Coronary Heart Disease (TenYearCHD)")
        self.assertGreaterEqual(data["probability"], 0.0)
        self.assertLessEqual(data["probability"], 1.0)
        self.assertAlmostEqual(data["riskScore"], round(data["probability"] * 100, 2), places=2)
        self.assertIn(data["riskCategory"], {"Low", "Moderate", "High"})
        self.assertIn("familyHistory", data["excludedFields"])
        self.assertFalse(data["clinicallyValidated"])

        # Verify familyHistory has zero effect on model output (not fabricated into features)
        payload_no_fh = {**payload, "familyHistory": False}
        status2, data2 = asyncio.run(asgi_request("POST", "/predict", payload_no_fh))
        self.assertEqual(status2, 200)
        self.assertEqual(data["probability"], data2["probability"])

    def test_predict_rejects_invalid_clinical_and_extra_inputs(self) -> None:
        # 1. systolicBp <= diastolicBp
        status1, err1 = asyncio.run(
            asgi_request(
                "POST",
                "/predict",
                {
                    "age": 45,
                    "gender": "female",
                    "bmi": 23.5,
                    "systolicBp": 80,
                    "diastolicBp": 90,
                },
            )
        )
        self.assertEqual(status1, 422)
        self.assertFalse(err1["success"])

        # 2. Non-smoker with positive cigsPerDay
        status2, err2 = asyncio.run(
            asgi_request(
                "POST",
                "/predict",
                {
                    "age": 45,
                    "gender": "female",
                    "bmi": 23.5,
                    "systolicBp": 120,
                    "diastolicBp": 80,
                    "smoking": False,
                    "cigsPerDay": 5,
                },
            )
        )
        self.assertEqual(status2, 422)
        self.assertFalse(err2["success"])

        # 3. Unknown extra field rejected
        status3, err3 = asyncio.run(
            asgi_request(
                "POST",
                "/predict",
                {
                    "age": 45,
                    "gender": "female",
                    "bmi": 23.5,
                    "systolicBp": 120,
                    "diastolicBp": 80,
                    "unexpectedField": "bad",
                },
            )
        )
        self.assertEqual(status3, 422)
        self.assertFalse(err3["success"])


if __name__ == "__main__":
    unittest.main()
