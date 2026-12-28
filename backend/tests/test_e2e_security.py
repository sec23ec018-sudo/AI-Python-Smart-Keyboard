"""End-to-end integration and security tests for PyKey Companion (Milestone 9)."""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any, Dict

import httpx
from fastapi.testclient import TestClient

from backend.ai.gemini_client import GeminiClient
from backend.config import PROJECT_ROOT, Settings
from backend.main import create_app


def _gemini_payload(data: Dict[str, Any]) -> Dict[str, Any]:
    return {"candidates": [{"content": {"parts": [{"text": json.dumps(data)}]}}]}


def test_full_end_to_end_analyze_generate_validate_test_and_editor() -> None:
    """Exercise /health -> /analyze -> /generate -> /validate -> /test -> /practice-editor/."""
    analysis_data = {
        "problem_title": "Sum Two Numbers",
        "problem_description": "Read two integers from stdin and print their sum.",
        "input_format": "Two space-separated integers on one line.",
        "output_format": "Single integer representing their sum.",
        "constraints": ["-10^6 <= a, b <= 10^6"],
        "sample_inputs": ["3 5"],
        "expected_outputs": ["8"],
        "edge_cases": ["Negative numbers", "Zero values"],
        "required_language": "Python",
        "implementation_requirements": ["Read from standard input", "Print integer result"],
    }
    generation_data = {
        "code": "a, b = map(int, input().split())\nprint(a + b)\n",
        "approach": "Parse two integers from stdin and print their sum.",
        "explanation": "Splits the input line, converts tokens to int, and prints a + b.",
        "time_complexity": "O(1)",
        "space_complexity": "O(1)",
        "edge_case_handling": ["Handles negative integers and zeros natively."],
        "assumptions": ["Input contains two valid integers."],
    }

    call_count = 0

    def handler(request: httpx.Request) -> httpx.Response:
        nonlocal call_count
        call_count += 1
        body = json.loads(request.content.decode("utf-8"))
        prompt_text = body["contents"][0]["parts"][0]["text"]
        if "Analyze the following" in prompt_text:
            return httpx.Response(200, json=_gemini_payload(analysis_data))
        return httpx.Response(200, json=_gemini_payload(generation_data))

    settings = Settings(
        app_env="test",
        _gemini_api_key="e2e-secret-key-never-exposed",
        allowed_origins=["http://127.0.0.1:8000", "http://127.0.0.1:5500"],
    )
    client = TestClient(
        create_app(
            settings,
            gemini_client=GeminiClient(
                api_key="e2e-secret-key-never-exposed",
                transport=httpx.MockTransport(handler),
            ),
        )
    )

    # 1. Health & Status
    assert client.get("/health").status_code == 200
    status_res = client.get("/api/v1/status")
    assert status_res.status_code == 200
    assert "e2e-secret-key-never-exposed" not in status_res.text

    # 2. Analyze
    analyze_res = client.post(
        "/api/v1/analyze",
        json={"question": "Read two integers from stdin and print their sum."},
    )
    assert analyze_res.status_code == 200
    analyzed = analyze_res.json()
    assert analyzed["problem_title"] == "Sum Two Numbers"

    # 3. Generate
    gen_res = client.post(
        "/api/v1/generate",
        json={
            "question": "Read two integers from stdin and print their sum.",
            "analysis": analyzed,
        },
    )
    assert gen_res.status_code == 200
    generated = gen_res.json()
    assert generated["is_tested"] is False
    assert call_count == 2

    # 4. Validate syntax
    val_res = client.post("/api/v1/validate", json={"code": generated["code"]})
    assert val_res.status_code == 200
    assert val_res.json()["valid"] is True

    # 5. Controlled Test Execution
    test_res = client.post(
        "/api/v1/test",
        json={
            "code": generated["code"],
            "stdin_data": "3 5\n",
            "expected_output": "8\n",
        },
    )
    assert test_res.status_code == 200
    test_data = test_res.json()
    assert test_data["status"] == "passed"
    assert test_data["passed"] is True
    assert test_data["actual_output"].strip() == "8"

    # 6. Practice editor served cleanly with official markers
    editor_res = client.get("/practice-editor/")
    assert editor_res.status_code == 200
    assert "official-local-practice-editor" in editor_res.text
    assert 'data-pykey-official-editor="true"' in editor_res.text
    assert 'id="practice-code-editor"' in editor_res.text


def test_security_client_files_contain_no_secrets_or_broad_permissions() -> None:
    """Confirm extension and practice editor hold zero API keys or wildcard permissions."""
    secret_patterns = (
        re.compile(r"AIza[0-9A-Za-z_-]{20,}"),
        re.compile(r"GEMINI_API_KEY"),
        re.compile(r"generativelanguage\.googleapis\.com"),
    )
    for folder in ("extension", "practice-editor"):
        for file_path in (PROJECT_ROOT / folder).rglob("*"):
            if file_path.is_file() and file_path.suffix in {".js", ".html", ".css", ".json"}:
                content = file_path.read_text(encoding="utf-8")
                for pattern in secret_patterns:
                    assert not pattern.search(content), (
                        f"Forbidden secret/API reference {pattern.pattern} in {file_path}"
                    )

    manifest = json.loads((PROJECT_ROOT / "extension" / "manifest.json").read_text(encoding="utf-8"))
    for perm in manifest.get("host_permissions", []):
        assert "<all_urls>" not in perm
        assert perm.startswith("http://127.0.0.1") or perm.startswith("http://localhost")


def test_security_gitignore_and_env_example_hygiene() -> None:
    """Confirm .env is gitignored and .env.example uses placeholders only."""
    gitignore = (PROJECT_ROOT / ".gitignore").read_text(encoding="utf-8")
    assert "\n.env\n" in f"\n{gitignore}\n"
    assert ".env.*" in gitignore

    env_example = (PROJECT_ROOT / ".env.example").read_text(encoding="utf-8")
    assert "AIza" not in env_example
    assert "GEMINI_API_KEY=your_gemini_api_key_placeholder" in env_example


def test_security_request_size_limits_enforced() -> None:
    """Confirm oversized question and code payloads are rejected with HTTP 422."""
    client = TestClient(create_app(Settings(app_env="test")))

    oversized_question = "x" * 10001
    res_q = client.post("/api/v1/analyze", json={"question": oversized_question})
    assert res_q.status_code == 422

    oversized_code = "a = 1\n" * 4000
    res_c = client.post("/api/v1/test", json={"code": oversized_code})
    assert res_c.status_code == 422
