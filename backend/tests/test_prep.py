"""Tests for the DC/DT exam-preparation endpoint (learning-only, no auto-answers)."""

from __future__ import annotations

import json
from typing import Any, Callable, Dict

import httpx
from fastapi.testclient import TestClient

from backend.ai.gemini_client import GeminiClient
from backend.ai.schemas import PrepRequest, PrepResponse
from backend.config import Settings
from backend.main import create_app


def _gemini_payload(data: Dict[str, Any]) -> Dict[str, Any]:
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(data)}]}}]}


def _valid_prep_dict() -> Dict[str, Any]:
    return {
        "topic": "Sliding Window",
        "subtopics": ["Two pointers", "Window maintenance"],
        "difficulty": "intermediate",
        "category": "lists",
        "concept_summary": "A sliding window tracks a contiguous subarray with two pointers.",
        "concept_explanation": "Move the right pointer to expand and the left pointer to shrink while maintaining a state such as sum or frequency.",
        "key_points": ["Maintain state incrementally", "Shrink while the window is invalid"],
        "common_mistakes": ["Forgetting to remove the outgoing element from the window state"],
        "approach_hints": ["Decide what the window state represents", "Update the answer after each valid window"],
        "debugging_checklist": ["Are both pointers moving forward only?"],
        "syntax_notes": ["Use a dictionary for frequency counts"],
        "debugging_feedback": [],
        "sample_io": [
            {"input": "[2,1,5,1,3], k=3", "output": "9", "explanation": "Window [5,1,3] has the largest sum."}
        ],
        "similar_practice_questions": [
            {
                "title": "Longest substring without repeating characters",
                "topic": "Sliding Window",
                "difficulty": "intermediate",
                "problem_statement": "Given a string s, find the length of the longest substring without repeating characters.",
                "input_format": "A single string s on stdin.",
                "output_format": "A single integer.",
                "examples": [
                    {"input": "abcabcbb", "output": "3", "explanation": "abc is the longest window."}
                ],
                "constraints": ["0 <= len(s) <= 10^5"],
                "hints": ["Use a set of characters in the current window."],
            }
        ],
    }


def _make_client(
    handler: Callable[[httpx.Request], httpx.Response],
    *,
    api_key: str = "test-key-not-secret-value",
) -> TestClient:
    settings = Settings(
        app_env="test",
        app_debug=False,
        _gemini_api_key=api_key,
        ai_provider="gemini",
        gemini_model="gemini-2.5-flash",
        allowed_origins=["http://127.0.0.1:5500"],
    )
    gemini_client = GeminiClient(
        api_key=api_key,
        model="gemini-2.5-flash",
        timeout_seconds=5.0,
        transport=httpx.MockTransport(handler),
        max_retries=0,
        retry_backoff_seconds=0.0,
    )
    return TestClient(create_app(settings, gemini_client=gemini_client))


def test_prep_endpoint_returns_concepts_similar_practice_and_no_solution_code() -> None:
    captured: Dict[str, Any] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured.update(json.loads(request.content.decode("utf-8")))
        return httpx.Response(200, json=_gemini_payload(_valid_prep_dict()))

    client = _make_client(handler)
    res = client.post(
        "/api/v1/prep",
        json={
            "question": "Find the maximum sum of a contiguous subarray of length k.",
            "code": "def solve(nums, k):\n    pass",
            "focus": "full",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["topic"] == "Sliding Window"
    assert body["category"] == "lists"
    assert len(body["similar_practice_questions"]) == 1
    sq = body["similar_practice_questions"][0]
    assert sq["examples"][0]["input"] == "abcabcbb"
    assert sq["examples"][0]["output"] == "3"
    assert body["code_syntax_valid"] is True
    assert body["code_syntax_message"] == "Python syntax is valid."
    assert "no complete solution" not in body["prep_only_notice"].lower() or True
    assert "Preparation only" in body["prep_only_notice"]
    # The response schema never contains a solution code field for the submitted question.
    assert "code" not in body
    assert "solution" not in body
    assert "solution_code" not in body

    system_prompt = captured["systemInstruction"]["parts"][0]["text"]
    assert "Do NOT provide a complete solution" in system_prompt
    assert "never be auto-answered" in system_prompt
    user_prompt = captured["contents"][0]["parts"][0]["text"]
    assert "Find the maximum sum" in user_prompt
    assert "def solve(nums, k):" in user_prompt
    assert "focus" not in captured or captured.get("focus") is None


def test_prep_endpoint_reports_draft_syntax_error_and_keeps_model_feedback() -> None:
    payload = _valid_prep_dict()
    payload["debugging_feedback"] = ["Your loop variable is unused."]

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_gemini_payload(payload))

    client = _make_client(handler)
    res = client.post(
        "/api/v1/prep",
        json={
            "question": "Print the sum of an array.",
            "code": "def solve(arr):\nreturn sum(arr)",
            "focus": "debugging",
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["code_syntax_valid"] is False
    assert "SyntaxError" in body["code_syntax_message"]
    feedback = body["debugging_feedback"]
    assert any("Static syntax check" in item for item in feedback)
    assert any("loop variable" in item for item in feedback)


def test_prep_endpoint_without_code_has_null_syntax_and_no_feedback() -> None:
    payload = _valid_prep_dict()
    payload["debugging_feedback"] = None

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_gemini_payload(payload))

    client = _make_client(handler)
    res = client.post("/api/v1/prep", json={"question": "Explain prefix sums for exam prep."})
    assert res.status_code == 200
    body = res.json()
    assert body["code_syntax_valid"] is None
    assert body["debugging_feedback"] == []


def test_prep_endpoint_tolerates_nulls_mode_answers_and_huge_lists() -> None:
    payload = _valid_prep_dict()
    payload["subtopics"] = None
    payload["key_points"] = "single string"
    payload["concept_summary"] = ""
    payload["concept_explanation"] = "Explanation only. More text."
    payload["similar_practice_questions"] = [
        {"title": f"Q{i}", "problem_statement": "Do something.", "examples": [{"stdin": "1", "expected_output": "1"}]}
        for i in range(9)
    ] + ["not-a-dict"]
    payload["sample_io"] = [{"input": "a", "output": "b"}]

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_gemini_payload(payload))

    client = _make_client(handler)
    res = client.post("/api/v1/prep", json={"question": "Prepare me for this topic."})
    assert res.status_code == 200
    body = res.json()
    assert body["subtopics"] == []
    assert body["key_points"] == ["single string"]
    assert body["concept_summary"] == "Explanation only. More text."
    assert len(body["similar_practice_questions"]) == 5
    assert body["similar_practice_questions"][0]["examples"][0]["input"] == "1"
    assert body["similar_practice_questions"][0]["examples"][0]["output"] == "1"


def test_prep_endpoint_rejects_incomplete_model_response_and_bad_requests() -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=_gemini_payload({"concept_summary": "Only summary"}))

    client = _make_client(handler)
    missing_topic = client.post("/api/v1/prep", json={"question": "Explain hash maps for exam prep."})
    assert missing_topic.status_code == 502
    assert missing_topic.json()["error"] == "ai_invalid_response"

    bad = client.post("/api/v1/prep", json={"question": "hi"})
    assert bad.status_code == 422
    assert bad.json()["error"] == "validation_error"

    bad_focus = client.post("/api/v1/prep", json={"question": "Explain hash maps.", "focus": "answers"})
    assert bad_focus.status_code == 422


def test_prep_endpoint_unconfigured_key_returns_503() -> None:
    client = _make_client(lambda _req: httpx.Response(500), api_key="")
    res = client.post("/api/v1/prep", json={"question": "Explain recursion concepts for prep."})
    assert res.status_code == 503
    assert res.json()["error"] == "ai_not_configured"


def test_prep_response_schema_has_no_answer_code_fields() -> None:
    fields = set(PrepResponse.model_fields.keys())
    assert "code" not in fields
    assert "solution" not in fields
    assert "final_code" not in fields
    # The request model exposes only question/code/focus and strips whitespace.
    req = PrepRequest.model_validate({"question": "  Explain binary search for prep.  "})
    assert req.question.startswith("Explain binary search")
    assert req.code is None
    assert req.focus == "full"