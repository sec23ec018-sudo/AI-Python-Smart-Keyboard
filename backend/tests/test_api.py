"""Pytest suite for Milestone 3–5 FastAPI backend, Question Analyzer, and Code Generator."""

from __future__ import annotations

import json
from typing import Any, Callable, Dict

import httpx
from fastapi.testclient import TestClient

from backend.ai.gemini_client import GeminiClient
from backend.config import Settings
from backend.main import create_app


def _gemini_success_payload(data: Dict[str, Any]) -> Dict[str, Any]:
    return {
        "candidates": [
            {
                "content": {
                    "parts": [{"text": json.dumps(data)}],
                }
            }
        ]
    }


def _valid_analysis_dict() -> Dict[str, Any]:
    return {
        "problem_title": "Two Sum",
        "problem_description": "Find indices of two integers in a list that add up to a target value.",
        "input_format": "nums: list[int], target: int",
        "output_format": "list[int] containing two distinct indices",
        "constraints": ["2 <= len(nums) <= 10^4", "-10^9 <= nums[i] <= 10^9"],
        "sample_inputs": ["nums = [2, 7, 11, 15], target = 9"],
        "expected_outputs": ["[0, 1]"],
        "edge_cases": ["Duplicate numbers such as [3, 3] with target 6", "Negative numbers"],
        "required_language": "Python",
        "implementation_requirements": [
            "Avoid using the same index twice",
            "Aim for O(n) average time complexity",
        ],
    }


def _valid_generation_dict() -> Dict[str, Any]:
    return {
        "code": (
            "```python\n"
            "def two_sum(nums: list[int], target: int) -> list[int]:\n"
            "    seen: dict[int, int] = {}\n"
            "    for idx, val in enumerate(nums):\n"
            "        complement = target - val\n"
            "        if complement in seen:\n"
            "            return [seen[complement], idx]\n"
            "        seen[val] = idx\n"
            "    return []\n"
            "```"
        ),
        "approach": "Single-pass hash map lookup for target complement.",
        "explanation": "Store each seen number's index in a dictionary and check if target - val exists.",
        "time_complexity": "O(n)",
        "space_complexity": "O(n)",
        "edge_case_handling": ["Handles duplicate values by checking before inserting current index."],
        "assumptions": ["Returns an empty list if no valid pair exists."],
    }


def _make_client(
    handler: Callable[[httpx.Request], httpx.Response] | None = None,
    api_key: str = "super-secret-do-not-expose",
) -> TestClient:
    settings = Settings(
        app_env="test",
        app_debug=False,
        _gemini_api_key=api_key,
        ai_provider="gemini",
        gemini_model="gemini-2.5-flash",
        allowed_origins=["http://127.0.0.1:5500", "http://localhost:5500"],
    )
    transport = httpx.MockTransport(handler) if handler is not None else None
    gemini_client = GeminiClient(
        api_key=api_key,
        model="gemini-2.5-flash",
        timeout_seconds=5.0,
        transport=transport,
    )
    return TestClient(create_app(settings, gemini_client=gemini_client))


def test_health_endpoint() -> None:
    client = _make_client()
    response = client.get("/health")
    assert response.status_code == 200
    data = response.json()
    assert data["status"] == "ok"
    assert data["app_name"] == "PyKey Companion API"
    assert data["version"] == "0.6.0"
    assert data["environment"] == "test"


def test_status_endpoint_hides_secrets() -> None:
    client = _make_client()
    response = client.get("/api/v1/status")
    assert response.status_code == 200
    assert "super-secret-do-not-expose" not in response.text
    data = response.json()
    assert data["available"] is True
    assert data["ai_configured"] is True
    assert data["ai_provider"] == "gemini"
    assert data["ai_model"] == "gemini-2.5-flash"
    assert data["validator_execution_enabled"] is False
    assert data["cors_origins_count"] == 2


def test_analyze_endpoint_with_mocked_gemini() -> None:
    captured_headers: Dict[str, str] = {}
    captured_body: Dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured_headers.update(dict(request.headers))
        captured_body.update(json.loads(request.content.decode("utf-8")))
        return httpx.Response(200, json=_gemini_success_payload(_valid_analysis_dict()))

    client = _make_client(handler=handler)
    question = "Given nums and target, return indices of two numbers that add up to target."
    response = client.post("/api/v1/analyze", json={"question": question})

    assert response.status_code == 200
    data = response.json()
    assert data["problem_title"] == "Two Sum"
    assert data["required_language"] == "Python"
    assert len(data["constraints"]) == 2
    assert len(data["sample_inputs"]) == 1
    assert len(data["expected_outputs"]) == 1
    assert len(data["edge_cases"]) == 2
    assert len(data["implementation_requirements"]) == 2
    assert captured_headers.get("x-goog-api-key") == "super-secret-do-not-expose"
    assert question in captured_body["contents"][0]["parts"][0]["text"]


def test_analyze_unconfigured_api_key_returns_503() -> None:
    client = _make_client(api_key="your_gemini_api_key_placeholder")
    response = client.post(
        "/api/v1/analyze",
        json={"question": "Write a function to check if a string is a palindrome."},
    )
    assert response.status_code == 503
    assert response.json()["error"] == "ai_not_configured"


def test_analyze_malformed_gemini_json_returns_502() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": "not valid json {{{"}]}}]},
        )

    client = _make_client(handler=handler)
    response = client.post(
        "/api/v1/analyze",
        json={"question": "Write a function to sort a list of numbers."},
    )
    assert response.status_code == 502
    assert response.json()["error"] == "ai_invalid_response"


def test_analyze_incomplete_schema_from_gemini_returns_502() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json=_gemini_success_payload({"problem_title": "Incomplete Only"}),
        )

    client = _make_client(handler=handler)
    response = client.post(
        "/api/v1/analyze",
        json={"question": "Write a function to compute factorial recursively."},
    )
    assert response.status_code == 502
    assert response.json()["error"] == "ai_invalid_response"


def test_analyze_rate_limit_returns_429() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"message": "Quota exceeded"}})

    client = _make_client(handler=handler)
    response = client.post(
        "/api/v1/analyze",
        json={"question": "Write a Python function to merge two sorted lists."},
    )
    assert response.status_code == 429
    assert response.json()["error"] == "ai_rate_limited"


def test_analyze_timeout_returns_504() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("Simulated timeout", request=request)

    client = _make_client(handler=handler)
    response = client.post(
        "/api/v1/analyze",
        json={"question": "Write a Python function to detect a cycle in a linked list."},
    )
    assert response.status_code == 504
    assert response.json()["error"] == "ai_timeout"


def test_analyze_upstream_error_returns_502() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(500, json={"error": "Internal error"})

    client = _make_client(handler=handler)
    response = client.post(
        "/api/v1/analyze",
        json={"question": "Write a Python function to find prime numbers up to N."},
    )
    assert response.status_code == 502
    assert response.json()["error"] == "ai_upstream_error"


def test_generate_endpoint_with_mocked_gemini() -> None:
    captured_body: Dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured_body.update(json.loads(request.content.decode("utf-8")))
        return httpx.Response(200, json=_gemini_success_payload(_valid_generation_dict()))

    client = _make_client(handler=handler)
    gen_res = client.post(
        "/api/v1/generate",
        json={
            "question": "Given nums and target, return indices of two numbers adding to target.",
            "analysis": _valid_analysis_dict(),
        },
    )
    assert gen_res.status_code == 200
    data = gen_res.json()
    assert data["code"].startswith("def two_sum")
    assert "```" not in data["code"]
    assert data["approach"]
    assert data["explanation"]
    assert data["time_complexity"] == "O(n)"
    assert data["space_complexity"] == "O(n)"
    assert data["complexity"] == {"time": "O(n)", "space": "O(n)"}
    assert len(data["edge_case_handling"]) == 1
    assert len(data["assumptions"]) == 1
    assert data["is_tested"] is False
    assert "Two Sum" in captured_body["contents"][0]["parts"][0]["text"]


def test_generate_unconfigured_api_key_returns_503() -> None:
    client = _make_client(api_key="")
    res = client.post(
        "/api/v1/generate",
        json={"question": "Write a Python function to reverse a string."},
    )
    assert res.status_code == 503
    assert res.json()["error"] == "ai_not_configured"


def test_generate_malformed_gemini_json_returns_502() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"candidates": [{"content": {"parts": [{"text": "{bad json"}]}}]},
        )

    client = _make_client(handler=handler)
    res = client.post(
        "/api/v1/generate",
        json={"question": "Write a Python function to check prime numbers."},
    )
    assert res.status_code == 502
    assert res.json()["error"] == "ai_invalid_response"


def test_generate_incomplete_schema_from_gemini_returns_502() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json=_gemini_success_payload({"code": "print('hello')"}),
        )

    client = _make_client(handler=handler)
    res = client.post(
        "/api/v1/generate",
        json={"question": "Write a Python function to print hello."},
    )
    assert res.status_code == 502
    assert res.json()["error"] == "ai_invalid_response"


def test_generate_rate_limit_and_timeout_handling() -> None:
    def rate_limit_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"message": "Rate limit"}})

    client_429 = _make_client(handler=rate_limit_handler)
    res_429 = client_429.post(
        "/api/v1/generate",
        json={"question": "Write a Python function to compute Fibonacci numbers."},
    )
    assert res_429.status_code == 429
    assert res_429.json()["error"] == "ai_rate_limited"

    def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("Simulated timeout", request=request)

    client_504 = _make_client(handler=timeout_handler)
    res_504 = client_504.post(
        "/api/v1/generate",
        json={"question": "Write a Python function to compute Fibonacci numbers."},
    )
    assert res_504.status_code == 504
    assert res_504.json()["error"] == "ai_timeout"


def test_invalid_requests_return_422() -> None:
    client = _make_client()

    res_blank = client.post("/api/v1/analyze", json={"question": "   "})
    assert res_blank.status_code == 422
    assert res_blank.json()["error"] == "validation_error"

    res_missing = client.post("/api/v1/generate", json={})
    assert res_missing.status_code == 422
    assert res_missing.json()["error"] == "validation_error"

    res_short = client.post("/api/v1/generate", json={"question": "hi"})
    assert res_short.status_code == 422


def test_cors_allows_local_and_blocks_disallowed_origin() -> None:
    client = _make_client()

    allowed = client.get("/health", headers={"Origin": "http://127.0.0.1:5500"})
    assert allowed.status_code == 200
    assert allowed.headers.get("access-control-allow-origin") == "http://127.0.0.1:5500"

    ext_origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop"
    allowed_ext = client.get("/health", headers={"Origin": ext_origin})
    assert allowed_ext.status_code == 200
    assert allowed_ext.headers.get("access-control-allow-origin") == ext_origin

    blocked = client.get("/health", headers={"Origin": "https://untrusted.example.com"})
    assert blocked.status_code == 200
    assert "access-control-allow-origin" not in blocked.headers


def test_swagger_ui_available() -> None:
    client = _make_client()
    docs_res = client.get("/docs")
    assert docs_res.status_code == 200
    openapi_res = client.get("/openapi.json")
    assert openapi_res.status_code == 200
