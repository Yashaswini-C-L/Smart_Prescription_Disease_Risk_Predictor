"""Endpoint, authentication, resource protection, and error-handling tests for FastAPI ML service."""

import asyncio
import json
import os
import sys
import unittest
from pathlib import Path
from typing import Any
from unittest.mock import patch

ML_SERVICE_DIR = Path(__file__).resolve().parents[1]
if str(ML_SERVICE_DIR) not in sys.path:
    sys.path.insert(0, str(ML_SERVICE_DIR))

from main import (  # noqa: E402
    ML_SECRET_HEADER,
    _prediction_semaphore,
    app,
    reset_rate_limiter_state,
    resolve_uvicorn_runtime_config,
    validate_ml_service_config,
)
from predict import (  # noqa: E402
    compute_file_sha256,
    ensure_model_artifact,
    load_model_metadata,
    load_prediction_model,
    verify_model_artifact_integrity,
)

EPHEMERAL_TEST_ML_SECRET = "ephemeral_test_ml_secret_for_unit_tests_only_9f8a7b6c5d4e"
VALID_PREDICT_PAYLOAD = {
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


async def asgi_request(
    method: str,
    path: str,
    payload: dict[str, Any] | None = None,
    extra_headers: dict[str, str] | None = None,
    raw_body: bytes | None = None,
) -> tuple[int, dict[str, Any]]:
    """Invoke the FastAPI ASGI app directly in-process without external HTTP clients."""
    if raw_body is not None:
        body_bytes = raw_body
    elif payload is not None:
        body_bytes = json.dumps(payload).encode("utf-8")
    else:
        body_bytes = b""

    headers = [(b"host", b"testserver")]
    if payload is not None or raw_body is not None:
        headers.append((b"content-type", b"application/json"))
        headers.append((b"content-length", str(len(body_bytes)).encode("ascii")))
    if extra_headers:
        for key, value in extra_headers.items():
            headers.append((key.lower().encode("latin-1"), value.encode("latin-1")))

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
    return response_status, json.loads(raw) if raw else {}


def auth_headers(secret: str = EPHEMERAL_TEST_ML_SECRET) -> dict[str, str]:
    return {ML_SECRET_HEADER: secret}


class FastAPIServiceTests(unittest.TestCase):
    def setUp(self) -> None:
        self._orig_secret = os.environ.get("ML_SERVICE_SECRET")
        self._orig_env = os.environ.get("ENVIRONMENT")
        self._orig_render = os.environ.get("RENDER")
        self._orig_rate = os.environ.get("ML_RATE_LIMIT_MAX")
        os.environ["ML_SERVICE_SECRET"] = EPHEMERAL_TEST_ML_SECRET
        reset_rate_limiter_state()

    def tearDown(self) -> None:
        reset_rate_limiter_state()
        for key, orig in (
            ("ML_SERVICE_SECRET", self._orig_secret),
            ("ENVIRONMENT", self._orig_env),
            ("RENDER", self._orig_render),
            ("ML_RATE_LIMIT_MAX", self._orig_rate),
        ):
            if orig is None:
                os.environ.pop(key, None)
            else:
                os.environ[key] = orig

    def test_health_endpoints_are_minimal_and_unauthenticated(self) -> None:
        for path in ("/", "/health"):
            status, health = asyncio.run(asgi_request("GET", path))
            self.assertEqual(status, 200)
            self.assertEqual(health, {"service": "ml-service", "status": "online"})
            self.assertNotIn("selectedModel", health)
            self.assertNotIn("modelLoaded", health)
            self.assertNotIn("featureColumns", health)

        # Interactive OpenAPI schema routes must remain disabled by default
        for doc_path in ("/docs", "/redoc", "/openapi.json"):
            doc_status, _ = asyncio.run(asgi_request("GET", doc_path))
            self.assertEqual(doc_status, 404)

    def test_all_protected_endpoints_reject_missing_empty_and_wrong_secrets(self) -> None:
        protected_calls: list[tuple[str, str, dict[str, Any] | None]] = [
            ("GET", "/model-info", None),
            ("POST", "/predict", VALID_PREDICT_PAYLOAD),
            ("POST", "/lab-recommendations", {"riskCategory": "Moderate"}),
            ("GET", "/monitoring-roadmap/config", None),
            ("POST", "/monitoring-roadmap", {"riskCategory": "Moderate"}),
        ]

        for method, path, payload in protected_calls:
            # 1. Missing secret header
            status_missing, body_missing = asyncio.run(asgi_request(method, path, payload))
            self.assertEqual(status_missing, 401, f"{method} {path} must reject missing secret")
            self.assertFalse(body_missing["success"])

            # 2. Empty / whitespace secret header
            status_empty, _ = asyncio.run(
                asgi_request(method, path, payload, extra_headers=auth_headers("   "))
            )
            self.assertEqual(status_empty, 401, f"{method} {path} must reject empty secret")

            # 3. Wrong secret header
            status_wrong, body_wrong = asyncio.run(
                asgi_request(method, path, payload, extra_headers=auth_headers("wrong-secret"))
            )
            self.assertEqual(status_wrong, 401, f"{method} {path} must reject wrong secret")
            self.assertNotIn(EPHEMERAL_TEST_ML_SECRET, json.dumps(body_wrong))

            # 4. Correct secret header succeeds
            status_ok, _ = asyncio.run(
                asgi_request(method, path, payload, extra_headers=auth_headers())
            )
            self.assertEqual(status_ok, 200, f"{method} {path} should allow valid secret")

    def test_unconfigured_server_secret_fails_closed(self) -> None:
        os.environ.pop("ML_SERVICE_SECRET", None)
        status_no_hdr, _ = asyncio.run(asgi_request("GET", "/model-info"))
        self.assertEqual(status_no_hdr, 401)

        status_with_hdr, _ = asyncio.run(
            asgi_request("GET", "/model-info", extra_headers=auth_headers())
        )
        self.assertEqual(status_with_hdr, 503)

    def test_production_config_validation_fails_without_valid_secret(self) -> None:
        os.environ["ENVIRONMENT"] = "production"
        os.environ.pop("ML_SERVICE_SECRET", None)
        with self.assertRaises(RuntimeError):
            validate_ml_service_config()

        os.environ["ML_SERVICE_SECRET"] = "   "
        with self.assertRaises(RuntimeError):
            validate_ml_service_config()

        os.environ["ML_SERVICE_SECRET"] = "your_ml_service_secret_change_in_production"
        with self.assertRaises(RuntimeError):
            validate_ml_service_config()

        os.environ.pop("ENVIRONMENT", None)
        os.environ["RENDER"] = "true"
        os.environ.pop("ML_SERVICE_SECRET", None)
        with self.assertRaises(RuntimeError):
            validate_ml_service_config()

        os.environ["ML_SERVICE_SECRET"] = EPHEMERAL_TEST_ML_SECRET
        validate_ml_service_config()

    def test_authenticated_model_info_and_predict_contracts(self) -> None:
        info_status, info = asyncio.run(
            asgi_request("GET", "/model-info", extra_headers=auth_headers())
        )
        self.assertEqual(info_status, 200)
        self.assertTrue(info["success"])
        self.assertEqual(info["data"]["selectedModel"], "Logistic Regression")
        self.assertIn("familyHistory", info["data"]["excludedApiFields"])

        status, data = asyncio.run(
            asgi_request(
                "POST",
                "/predict",
                VALID_PREDICT_PAYLOAD,
                extra_headers=auth_headers(),
            )
        )
        self.assertEqual(status, 200)
        self.assertEqual(data["disease"], "10-Year Coronary Heart Disease (TenYearCHD)")
        self.assertGreaterEqual(data["probability"], 0.0)
        self.assertLessEqual(data["probability"], 1.0)
        self.assertAlmostEqual(data["riskScore"], round(data["probability"] * 100, 2), places=2)
        self.assertIn(data["riskCategory"], {"Low", "Moderate", "High"})
        self.assertIn("familyHistory", data["excludedFields"])
        self.assertFalse(data["clinicallyValidated"])

        # Verify familyHistory has zero effect on model output (not fabricated into features)
        payload_no_fh = {**VALID_PREDICT_PAYLOAD, "familyHistory": False}
        status2, data2 = asyncio.run(
            asgi_request("POST", "/predict", payload_no_fh, extra_headers=auth_headers())
        )
        self.assertEqual(status2, 200)
        self.assertEqual(data["probability"], data2["probability"])

    def test_predict_rejects_invalid_clinical_extra_and_oversized_inputs(self) -> None:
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
                extra_headers=auth_headers(),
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
                extra_headers=auth_headers(),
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
                extra_headers=auth_headers(),
            )
        )
        self.assertEqual(status3, 422)
        self.assertFalse(err3["success"])

        # 4. Oversized payload (>16 KB) rejected with 413
        oversized_raw = b'{"padding":"' + (b"a" * 20000) + b'"}'
        status4, err4 = asyncio.run(
            asgi_request(
                "POST",
                "/predict",
                raw_body=oversized_raw,
                extra_headers=auth_headers(),
            )
        )
        self.assertEqual(status4, 413)
        self.assertFalse(err4["success"])

    def test_rate_limit_and_prediction_concurrency_protections(self) -> None:
        os.environ["ML_RATE_LIMIT_MAX"] = "2"
        s1, _ = asyncio.run(asgi_request("GET", "/model-info", extra_headers=auth_headers()))
        s2, _ = asyncio.run(asgi_request("GET", "/model-info", extra_headers=auth_headers()))
        s3, err3 = asyncio.run(asgi_request("GET", "/model-info", extra_headers=auth_headers()))
        self.assertEqual(s1, 200)
        self.assertEqual(s2, 200)
        self.assertEqual(s3, 429)
        self.assertFalse(err3["success"])

        reset_rate_limiter_state()
        os.environ.pop("ML_RATE_LIMIT_MAX", None)

        with patch.object(_prediction_semaphore, "acquire", return_value=False):
            busy_status, busy_body = asyncio.run(
                asgi_request(
                    "POST",
                    "/predict",
                    VALID_PREDICT_PAYLOAD,
                    extra_headers=auth_headers(),
                )
            )
            self.assertEqual(busy_status, 503)
            self.assertFalse(busy_body["success"])

    def test_model_artifact_sha256_integrity_and_bootstrap_guards(self) -> None:
        import tempfile

        load_model_metadata.cache_clear()
        load_prediction_model.cache_clear()
        meta = load_model_metadata()
        expected_sha = meta.get("pipeline_sha256", "")
        self.assertEqual(len(expected_sha), 64)

        verified = verify_model_artifact_integrity(
            ML_SERVICE_DIR / "models" / "chd_risk_pipeline.joblib",
            meta,
        )
        self.assertEqual(verified, expected_sha)

        with tempfile.TemporaryDirectory() as tmpdir:
            tampered_path = Path(tmpdir) / "tampered.joblib"
            tampered_path.write_bytes(b"not-a-valid-pickle-or-tampered-bytes")

            # Mismatched SHA-256 must fail BEFORE joblib.load is ever called
            with patch("predict.joblib.load") as mock_joblib_load:
                with self.assertRaises(ValueError):
                    verify_model_artifact_integrity(tampered_path, meta)
                mock_joblib_load.assert_not_called()

            # Production requires expected SHA-256 checksum
            with patch.dict(os.environ, {"ENVIRONMENT": "production", "ML_MODEL_SHA256": ""}, clear=False):
                with self.assertRaises(RuntimeError):
                    verify_model_artifact_integrity(tampered_path, {})

            # Non-HTTPS URL rejected by ensure_model_artifact
            missing_target = Path(tmpdir) / "absent.joblib"
            with patch.dict(
                os.environ,
                {"ML_MODEL_ARTIFACT_URL": "http://insecure.example.com/model.joblib"},
                clear=False,
            ):
                with self.assertRaises(ValueError):
                    ensure_model_artifact(model_path=str(missing_target))

            # Actual file hash computes deterministically
            self.assertEqual(len(compute_file_sha256(tampered_path)), 64)

    def test_sec12_uvicorn_startup_config_and_production_port_handling(self) -> None:
        # Development defaults: port 8000, reload enabled
        with patch.dict(
            os.environ,
            {"ENVIRONMENT": "development", "RENDER": ""},
            clear=False,
        ):
            os.environ.pop("PORT", None)
            dev_cfg = resolve_uvicorn_runtime_config()
            self.assertEqual(dev_cfg["host"], "0.0.0.0")
            self.assertEqual(dev_cfg["port"], 8000)
            self.assertTrue(dev_cfg["reload"])

        # Production / Render: uses PORT env var and disables reload
        with patch.dict(
            os.environ,
            {
                "RENDER": "true",
                "PORT": "10000",
                "ML_SERVICE_SECRET": EPHEMERAL_TEST_ML_SECRET,
            },
            clear=False,
        ):
            prod_cfg = resolve_uvicorn_runtime_config()
            self.assertEqual(prod_cfg["host"], "0.0.0.0")
            self.assertEqual(prod_cfg["port"], 10000)
            self.assertFalse(prod_cfg["reload"])

        # Invalid PORT must fail loudly instead of silently falling back
        with patch.dict(
            os.environ,
            {
                "RENDER": "true",
                "PORT": "not_a_port",
                "ML_SERVICE_SECRET": EPHEMERAL_TEST_ML_SECRET,
            },
            clear=False,
        ):
            with self.assertRaises(RuntimeError):
                resolve_uvicorn_runtime_config()

        with patch.dict(
            os.environ,
            {
                "ENVIRONMENT": "production",
                "PORT": "70000",
                "ML_SERVICE_SECRET": EPHEMERAL_TEST_ML_SECRET,
            },
            clear=False,
        ):
            with self.assertRaises(RuntimeError):
                resolve_uvicorn_runtime_config()

        # Missing secret in production fails startup validation
        with patch.dict(
            os.environ,
            {
                "ENVIRONMENT": "production",
                "PORT": "8000",
                "ML_SERVICE_SECRET": "",
            },
            clear=False,
        ):
            with self.assertRaises(RuntimeError):
                resolve_uvicorn_runtime_config()


if __name__ == "__main__":
    unittest.main()
