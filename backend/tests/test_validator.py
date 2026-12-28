"""Unit and API tests for Milestone 6 syntax validation and controlled test execution."""

from __future__ import annotations

import os

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.main import create_app
from backend.validator.syntax_validator import validate_python_syntax
from backend.validator.test_runner import run_controlled_test


def _make_client(
    *,
    timeout_seconds: float = 2.0,
    max_output_bytes: int = 65536,
    max_code_length: int = 20000,
) -> TestClient:
    settings = Settings(
        app_env="test",
        app_debug=False,
        _gemini_api_key="test-key",
        validator_timeout_seconds=timeout_seconds,
        validator_max_output_bytes=max_output_bytes,
        validator_max_code_length=max_code_length,
        allowed_origins=["http://127.0.0.1:5500"],
    )
    return TestClient(create_app(settings))


def test_syntax_validator_valid_code() -> None:
    res = validate_python_syntax("def add(a, b):\n    return a + b\n")
    assert res.valid is True
    assert res.error_type is None
    assert res.line is None


def test_syntax_validator_syntax_error_with_line_number() -> None:
    code = "x = 1\ny = 2\nif x == 1\n    print(y)\n"
    res = validate_python_syntax(code)
    assert res.valid is False
    assert res.error_type == "syntax_error"
    assert res.line == 3
    assert "line 3" in res.message


def test_syntax_validator_empty_and_oversized_code() -> None:
    empty_res = validate_python_syntax("   \n\t ")
    assert empty_res.valid is False
    assert empty_res.error_type == "empty_code"

    oversized_res = validate_python_syntax("x = 1\n" * 100, max_code_length=50)
    assert oversized_res.valid is False
    assert oversized_res.error_type == "code_too_large"


def test_validate_endpoint_valid_and_syntax_error() -> None:
    client = _make_client()

    valid_res = client.post("/api/v1/validate", json={"code": "print('ok')"})
    assert valid_res.status_code == 200
    assert valid_res.json()["valid"] is True

    bad_res = client.post("/api/v1/validate", json={"code": "def f(:\n    pass"})
    assert bad_res.status_code == 200
    data = bad_res.json()
    assert data["valid"] is False
    assert data["error_type"] == "syntax_error"
    assert data["line"] == 1


def test_validate_endpoint_rejects_empty_and_oversized_requests() -> None:
    client = _make_client()

    res_empty = client.post("/api/v1/validate", json={"code": "   "})
    assert res_empty.status_code == 422

    res_missing = client.post("/api/v1/validate", json={})
    assert res_missing.status_code == 422

    res_oversized = client.post("/api/v1/validate", json={"code": "a = 1\n" * 5000})
    assert res_oversized.status_code == 422


def test_controlled_runner_successful_execution_and_stdin() -> None:
    client = _make_client()
    code = "name = input().strip()\nprint(f'Hello, {name}!')\n"
    res = client.post(
        "/api/v1/test",
        json={
            "code": code,
            "stdin_data": "Python\n",
            "expected_output": "Hello, Python!\n",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "passed"
    assert data["passed"] is True
    assert data["exit_code"] == 0
    assert data["actual_output"].strip() == "Hello, Python!"
    assert "not a complete security sandbox" in data["security_notice"].lower()


def test_controlled_runner_expected_output_mismatch() -> None:
    client = _make_client()
    res = client.post(
        "/api/v1/test",
        json={
            "code": "print(42)",
            "expected_output": "99",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "failed"
    assert data["passed"] is False
    assert data["actual_output"].strip() == "42"


def test_controlled_runner_runtime_error() -> None:
    client = _make_client()
    res = client.post(
        "/api/v1/test",
        json={"code": "print(1 / 0)"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "runtime_error"
    assert data["exit_code"] != 0
    assert "ZeroDivisionError" in data["stderr"]


def test_controlled_runner_infinite_loop_timeout() -> None:
    client = _make_client(timeout_seconds=0.4)
    res = client.post(
        "/api/v1/test",
        json={
            "code": "while True:\n    pass\n",
            "timeout_seconds": 0.3,
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "timeout"
    assert "timed out" in data["stderr"].lower()


def test_controlled_runner_output_size_limit() -> None:
    res = run_controlled_test(
        "print('A' * 5000)",
        max_output_bytes=128,
        timeout_seconds=2.0,
    )
    assert res.status_code if hasattr(res, "status_code") else True
    assert res.status == "completed"
    assert res.output_truncated is True
    assert len(res.actual_output.encode("utf-8")) <= 128


def test_controlled_runner_does_not_expose_server_env_secrets(monkeypatch) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "secret-key-must-not-leak")
    res = run_controlled_test(
        "import os\nprint(os.environ.get('GEMINI_API_KEY', 'MISSING'))\n",
        timeout_seconds=2.0,
    )
    assert res.status == "completed"
    assert res.actual_output.strip() == "MISSING"
    assert "secret-key-must-not-leak" not in res.actual_output


def test_controlled_runner_syntax_error_skips_execution() -> None:
    client = _make_client()
    res = client.post(
        "/api/v1/test",
        json={"code": "if True\n    print(1)", "expected_output": "1"},
    )
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "syntax_error"
    assert data["passed"] is False
    assert "line 1" in data["stderr"]


def test_test_endpoint_invalid_requests() -> None:
    client = _make_client()
    res_empty = client.post("/api/v1/test", json={"code": ""})
    assert res_empty.status_code == 422

    res_bad_timeout = client.post(
        "/api/v1/test",
        json={"code": "print(1)", "timeout_seconds": 999},
    )
    assert res_bad_timeout.status_code == 422
