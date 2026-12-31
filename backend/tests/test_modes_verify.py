"""Tests for expanded generation modes, AI classification, and the verification pipeline."""

from __future__ import annotations

import json
from typing import Any, Callable, Dict, List

import httpx
from fastapi.testclient import TestClient

from backend.ai.code_generator import resolve_generation_mode
from backend.ai.gemini_client import GeminiClient, GeminiResponseError
from backend.ai.schemas import AnalyzeResponse
from backend.config import Settings
from backend.main import create_app


def _gemini_payload(data: Dict[str, Any]) -> Dict[str, Any]:
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(data)}]}}]}


def _base_generation(**overrides: Any) -> Dict[str, Any]:
    payload = {
        "code": "print('ok')",
        "approach": "Approach",
        "explanation": "Explanation",
        "time_complexity": "O(1)",
        "space_complexity": "O(1)",
        "edge_case_handling": [],
        "assumptions": [],
    }
    payload.update(overrides)
    return payload


def _make_client(
    handler: Callable[[httpx.Request], httpx.Response],
    *,
    max_retries: int = 0,
    validator_enable_subprocess_execution: bool = True,
) -> TestClient:
    settings = Settings(
        app_env="test",
        app_debug=False,
        _gemini_api_key="test-key-not-secret-value",
        ai_provider="gemini",
        gemini_model="gemini-2.5-flash",
        allowed_origins=["http://127.0.0.1:5500"],
        validator_enable_subprocess_execution=validator_enable_subprocess_execution,
    )
    gemini_client = GeminiClient(
        api_key="test-key-not-secret-value",
        model="gemini-2.5-flash",
        timeout_seconds=5.0,
        transport=httpx.MockTransport(handler),
        max_retries=max_retries,
        retry_backoff_seconds=0.0,
    )
    return TestClient(create_app(settings, gemini_client=gemini_client))


def test_analyze_returns_ai_classification_fields() -> None:
    analysis = {
        "problem_title": "Armstrong Number",
        "problem_description": "Check whether a number is an Armstrong number.",
        "input_format": "A single integer n on stdin.",
        "output_format": "Print 'Yes' or 'No'.",
        "constraints": ["0 <= n <= 10^6"],
        "sample_inputs": ["153"],
        "expected_outputs": ["Yes"],
        "edge_cases": ["n = 0"],
        "required_language": "Python",
        "implementation_requirements": ["Sum of digits raised to power of digit count"],
        "problem_category": "number_theory",
        "detected_mode": "complete_program",
        "solution_pattern": "digit extraction loop",
        "expected_function_signature": "",
        "complexity_expectation": "O(log n)",
        "sample_test_cases": [
            {"name": "Armstrong 153", "stdin": "153\n", "expected_output": "Yes"},
            {"name": "Not Armstrong", "stdin": "123\n", "expected_output": "No"},
        ],
    }

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_gemini_payload(analysis))

    client = _make_client(handler)
    res = client.post("/api/v1/analyze", json={"question": "Check if a number is an Armstrong number."})
    assert res.status_code == 200
    body = res.json()
    assert body["problem_category"] == "number_theory"
    assert body["detected_mode"] == "complete_program"
    assert len(body["sample_test_cases"]) == 2
    assert body["sample_test_cases"][0]["stdin"] == "153\n"


def test_analyze_tolerates_null_lists_and_normalizes_mode_aliases() -> None:
    analysis = {
        "problem_title": "Fill Blanks",
        "problem_description": "Fill the blanks.",
        "input_format": "stdin",
        "output_format": "stdout",
        "constraints": None,
        "sample_inputs": None,
        "expected_outputs": None,
        "edge_cases": None,
        "required_language": "Python",
        "implementation_requirements": None,
        "detected_mode": "fill_in_the_blanks",
        "sample_test_cases": [{"input": "1\n", "output": "2"}, {"stdin": "x"}, "invalid"],
    }

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_gemini_payload(analysis))

    client = _make_client(handler)
    res = client.post("/api/v1/analyze", json={"question": "Fill the blanks in this program."})
    assert res.status_code == 200
    body = res.json()
    assert body["constraints"] == []
    assert body["detected_mode"] == "fill_in_the_blank"
    assert len(body["sample_test_cases"]) == 1
    assert body["sample_test_cases"][0]["stdin"] == "1\n"


def test_generate_error_correction_mode_and_validation() -> None:
    payload = _base_generation(
        code="print(fruitName)\nprint(vegetableName)\nprint(movieName)",
        corrections=["Corrected moviename to movieName."],
    )

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_gemini_payload(payload))

    client = _make_client(handler)
    res = client.post(
        "/api/v1/generate",
        json={
            "question": "Correct the errors in the given Python program.",
            "mode": "error_correction",
            "existing_code": "print(fruitName)\nprint(vegetableName)\nprint(moviename)",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["completion_mode"] == "error_correction"
    assert body["corrections"] == ["Corrected moviename to movieName."]
    assert body["syntax_valid"] is True
    assert body["is_tested"] is False

    missing_existing = client.post(
        "/api/v1/generate",
        json={"question": "Correct the errors in the given Python program.", "mode": "error_correction"},
    )
    assert missing_existing.status_code == 422


def test_generate_debug_existing_code_mode() -> None:
    captured: Dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured.update(json.loads(request.content.decode("utf-8")))
        return httpx.Response(
            200,
            json=_gemini_payload(
                _base_generation(
                    code="n = int(input())\nprint(n // 2)",
                    debug_findings=["Integer division was used instead of multiplication by 2."],
                )
            ),
        )

    client = _make_client(handler)
    res = client.post(
        "/api/v1/generate",
        json={
            "question": "Debug the program so it prints double the input.",
            "mode": "debug_existing_code",
            "existing_code": "n = int(input())\nprint(n // 2)",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["completion_mode"] == "debug_existing_code"
    assert body["debug_findings"]
    assert body["syntax_valid"] is True
    assert "debugger" in captured["systemInstruction"]["parts"][0]["text"].lower()


def test_generate_fill_in_the_blank_canonical_mode_and_placeholder_validation() -> None:
    payload = {
        "blank_answers": ["int(input())", "int(input())", "a + b"],
        "approach": "Read and sum.",
        "explanation": "Three blanks.",
        "time_complexity": "O(1)",
        "space_complexity": "O(1)",
        "edge_case_handling": [],
        "assumptions": [],
    }

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_gemini_payload(payload))

    client = _make_client(handler)
    res = client.post(
        "/api/v1/generate",
        json={
            "question": "Fill in the blanks to read two integers and print their sum.",
            "mode": "fill_in_the_blank",
            "challenge_template": "a = [[BLANK_0]]\nb = [[BLANK_1]]\nprint([[BLANK_2]])",
            "blank_count": 3,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["completion_mode"] == "fill_in_the_blank"
    assert body["blank_answers"] == ["int(input())", "int(input())", "a + b"]
    assert body["template_completed_code"] == "a = int(input())\nb = int(input())\nprint(a + b)"
    assert body["syntax_valid"] is True

    missing_placeholder = client.post(
        "/api/v1/generate",
        json={
            "question": "Fill in the blanks to read two integers and print their sum.",
            "mode": "fill_in_the_blank",
            "challenge_template": "a = [[BLANK_0]]\nprint(a)",
            "blank_count": 2,
        },
    )
    assert missing_placeholder.status_code == 502
    assert missing_placeholder.json()["error"] == "ai_invalid_response"


def test_generate_auto_mode_uses_ai_detected_mode_then_heuristics() -> None:
    analysis = AnalyzeResponse.model_validate(
        {
            "problem_title": "Edit Lines",
            "problem_description": "Edit the lines to fix case sensitivity.",
            "input_format": "starter code",
            "output_format": "stdout",
            "detected_mode": "edit_existing_code",
        }
    )
    assert (
        resolve_generation_mode(
            "Fix the given program.",
            analysis=analysis,
            existing_code="print(moviename)",
        )
        == "edit_existing_code"
    )
    # AI says edit, but no starter code exists -> cannot edit; fall back to complete program.
    assert resolve_generation_mode("Fix the given program.", analysis=analysis) == "complete_program"

    assert (
        resolve_generation_mode(
            "Insert the missing lines of code so the program prints sum.",
            existing_code="a = int(input())\nb = int(input())",
        )
        == "fill_missing_lines"
    )
    assert (
        resolve_generation_mode(
            "Fill in the 3 blanks.",
            challenge_template="a = [[BLANK_0]]\nprint([[BLANK_1]])",
            blank_count=2,
        )
        == "fill_in_the_blank"
    )
    assert (
        resolve_generation_mode("Debug the program.", existing_code="print(1/0)")
        == "debug_existing_code"
    )
    assert resolve_generation_mode("Write a Python program to add two numbers.") == "complete_program"


def test_generate_auto_mode_endpoint_returns_resolved_completion_mode() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json=_gemini_payload(
                _base_generation(
                    code="a = int(input())\nb = int(input())\nprint(a + b)",
                )
            ),
        )

    client = _make_client(handler)
    res = client.post(
        "/api/v1/generate",
        json={
            "question": "Write a Python program to add two integers.",
            "mode": "auto",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["completion_mode"] == "complete_program"


def test_generate_retries_syntax_repair_once_for_invalid_whole_program() -> None:
    calls = {"count": 0}

    def handler(request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        body = json.loads(request.content.decode("utf-8"))
        prompt = body["contents"][0]["parts"][0]["text"]
        if "Broken Python Code" in prompt:
            return httpx.Response(200, json=_gemini_payload({"code": "print('fixed')", "explanation": "Closed quote"}))
        return httpx.Response(200, json=_gemini_payload(_base_generation(code="print('broken)")))

    client = _make_client(handler)
    res = client.post(
        "/api/v1/generate",
        json={"question": "Write a program that prints hello.", "mode": "complete_program"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["code"] == "print('fixed')"
    assert body["syntax_valid"] is True
    assert calls["count"] == 2


def test_generate_still_reports_syntax_invalid_when_repair_fails() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_gemini_payload(_base_generation(code="print('broken)")))

    client = _make_client(handler)
    res = client.post(
        "/api/v1/generate",
        json={"question": "Write a program that prints hello.", "mode": "complete_program"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["syntax_valid"] is False
    assert "SyntaxError" in body["syntax_message"]


def test_gemini_client_retries_rate_limit_and_extracts_embedded_json() -> None:
    calls = {"count": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        if calls["count"] == 1:
            return httpx.Response(429, json={"error": {"message": "quota"}})
        text = 'Here is the result:\n{"ok": true, "value": "x"}'
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": text}]}}]},
        )

    client = _make_client(handler, max_retries=2)
    res = client.post("/api/v1/analyze", json={"question": "Write a program to print x."})
    # Analysis schema is incomplete -> 502, but the underlying retry + JSON extraction must have happened.
    assert calls["count"] == 2
    assert res.status_code == 502
    assert res.json()["error"] == "ai_invalid_response"


def test_verify_endpoint_syntax_error_no_execution() -> None:
    client = _make_client(lambda _req: httpx.Response(500))
    res = client.post(
        "/api/v1/verify",
        json={
            "code": "if True\n    print(1)",
            "test_cases": [{"name": "basic", "stdin": "", "expected_output": "1"}],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["verified"] is False
    assert body["status"] == "syntax_error"
    assert body["syntax_valid"] is False
    assert body["results"] == []


def test_verify_endpoint_no_test_cases_is_not_claimed_verified() -> None:
    client = _make_client(lambda _req: httpx.Response(500))
    res = client.post("/api/v1/verify", json={"code": "print(1)"})
    assert res.status_code == 200
    body = res.json()
    assert body["syntax_valid"] is True
    assert body["verified"] is False
    assert body["status"] == "no_test_cases"
    assert "NOT been execution-verified" in body["message"]


def test_verify_endpoint_runs_cases_and_reports_failures() -> None:
    client = _make_client(lambda _req: httpx.Response(500))
    res = client.post(
        "/api/v1/verify",
        json={
            "code": "a = int(input())\nb = int(input())\nprint(a + b)",
            "test_cases": [
                {"name": "passing", "stdin": "2\n3\n", "expected_output": "5"},
                {"name": "failing", "stdin": "2\n3\n", "expected_output": "6"},
            ],
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["verified"] is False
    assert body["status"] == "failed"
    assert body["total_cases"] == 2
    assert body["passed_cases"] == 1
    assert body["failed_cases"] == 1
    statuses = {case["name"]: case for case in body["results"]}
    assert statuses["passing"]["status"] == "passed"
    assert statuses["failing"]["status"] == "failed"
    assert statuses["failing"]["actual_output"].strip() == "5"


def test_verify_endpoint_uses_analysis_sample_cases_and_can_pass() -> None:
    client = _make_client(lambda _req: httpx.Response(500))
    analysis = {
        "problem_title": "Sum",
        "problem_description": "Add two ints.",
        "input_format": "two lines",
        "output_format": "sum",
        "sample_test_cases": [
            {"name": "small", "stdin": "1\n2\n", "expected_output": "3"},
            {"name": "negative", "stdin": "-2\n2\n", "expected_output": "0"},
        ],
    }
    res = client.post(
        "/api/v1/verify",
        json={
            "code": "a = int(input())\nb = int(input())\nprint(a + b)",
            "analysis": analysis,
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["verified"] is True
    assert body["status"] == "verified"
    assert body["passed_cases"] == 2
    assert body["attempts"] == 1


def test_verify_endpoint_timeout_and_runtime_error_are_reported() -> None:
    client = _make_client(lambda _req: httpx.Response(500))
    res = client.post(
        "/api/v1/verify",
        json={
            "code": "while True:\n    pass",
            "test_cases": [{"name": "hang", "stdin": "", "expected_output": "x"}],
            "timeout_seconds": 0.3,
        },
    )
    body = res.json()
    assert body["verified"] is False
    assert body["status"] == "failed"
    assert body["results"][0]["status"] == "timeout"

    runtime_res = client.post(
        "/api/v1/verify",
        json={
            "code": "print(1 / 0)",
            "test_cases": [{"name": "boom", "stdin": "", "expected_output": "1"}],
        },
    )
    runtime_body = runtime_res.json()
    assert runtime_body["verified"] is False
    assert runtime_body["results"][0]["status"] == "runtime_error"


def test_verify_endpoint_improves_failing_solution_once_and_reverifies() -> None:
    calls = {"count": 0}

    def handler(_request: httpx.Request) -> httpx.Response:
        calls["count"] += 1
        return httpx.Response(
            200,
            json=_gemini_payload(
                _base_generation(
                    code="a = int(input())\nb = int(input())\nprint(a + b)",
                )
            ),
        )

    client = _make_client(handler)
    res = client.post(
        "/api/v1/verify",
        json={
            "code": "a = int(input())\nb = int(input())\nprint(a - b)",
            "test_cases": [{"name": "sum", "stdin": "2\n3\n", "expected_output": "5"}],
            "improve_on_failure": True,
            "question": "Read two integers and print their sum.",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert calls["count"] == 1
    assert body["improved"] is True
    assert body["attempts"] == 2
    assert body["verified"] is True
    assert body["status"] == "verified"
    assert body["code"] == "a = int(input())\nb = int(input())\nprint(a + b)"


def test_verify_endpoint_execution_disabled_returns_503_for_cases() -> None:
    client = _make_client(lambda _req: httpx.Response(500), validator_enable_subprocess_execution=False)
    res = client.post(
        "/api/v1/verify",
        json={
            "code": "print(1)",
            "test_cases": [{"name": "basic", "expected_output": "1"}],
        },
    )
    assert res.status_code == 503
    assert res.json()["error"] == "http_error"
    assert "disabled" in res.json()["message"].lower()

    syntax_only = client.post("/api/v1/verify", json={"code": "print(1)"})
    assert syntax_only.status_code == 200
    assert syntax_only.json()["status"] == "no_test_cases"

    test_res = client.post("/api/v1/test", json={"code": "print(1)"})
    assert test_res.status_code == 503


def test_request_size_guard_rejects_oversized_body() -> None:
    client = _make_client(lambda _req: httpx.Response(500))
    huge = json.dumps({"question": "x" * 3_000_000})
    res = client.post(
        "/api/v1/analyze",
        content=huge,
        headers={"Content-Type": "application/json"},
    )
    assert res.status_code == 413
    assert res.json()["error"] == "request_too_large"


def test_api_response_schema_and_is_tested_flags():
    # Ensure GenerateResponse never claims is_tested=True from /generate.
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_gemini_payload(_base_generation(is_tested=True)))

    client = _make_client(handler)
    res = client.post(
        "/api/v1/generate",
        json={"question": "Write a Python program to print ok.", "mode": "complete_program"},
    )
    assert res.status_code == 200
    assert res.json()["is_tested"] is False


def test_verifier_rejects_unknown_mode_types_via_schema() -> None:
    # Sanity: invalid test case payloads are rejected by Pydantic.
    client = _make_client(lambda _req: httpx.Response(500))
    res = client.post(
        "/api/v1/verify",
        json={"code": "print(1)", "test_cases": [{"name": "bad"}]},
    )
    assert res.status_code == 422
    assert res.json()["error"] == "validation_error"
