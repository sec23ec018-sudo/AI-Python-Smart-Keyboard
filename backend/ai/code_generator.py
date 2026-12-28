"""AI-powered Python code generator and explanation builder (Milestone 5)."""

from __future__ import annotations

import json
import re
from typing import Optional

from pydantic import ValidationError

from backend.ai.gemini_client import GeminiClient, GeminiResponseError
from backend.ai.schemas import AnalyzeResponse, GenerateResponse

CODE_GENERATOR_SYSTEM_INSTRUCTION = """You are an expert Python 3 software engineer and educator.
Given a Python programming question (and optional structured analysis), produce a clean solution and explanation as a single JSON object.

Rules:
- Generate valid Python 3 code using standard Python libraries only (avoid unnecessary third-party libraries).
- Follow the exact input/output format described in the question.
- Do not include interactive input prompts (such as input("Enter ...")) when standard input/output or function signatures are expected.
- Write clean, coding-platform-ready Python code.
- Do not invent constraints or examples not present in the question or analysis.
- Return source code separately from explanations.
- Never claim the code has been executed or tested.

Required JSON keys:
- "code": string (complete Python 3 source code only, no markdown fences)
- "approach": string (short summary of the solution approach)
- "explanation": string (clear algorithm explanation)
- "time_complexity": string (Big-O time complexity)
- "space_complexity": string (Big-O space complexity)
- "edge_case_handling": array of strings (how important edge cases are handled)
- "assumptions": array of strings (explicit assumptions made, or empty array if none)

Return strictly valid JSON with no extra commentary."""


def _strip_python_fences(code: str) -> str:
    cleaned = code.strip()
    match = re.match(r"^```(?:python|py)?\s*\n?(.*?)\n?```$", cleaned, re.DOTALL | re.IGNORECASE)
    if match:
        return match.group(1).strip()
    return cleaned


async def generate_python_solution(
    question: str,
    client: GeminiClient,
    analysis: Optional[AnalyzeResponse] = None,
) -> GenerateResponse:
    """Generate Python 3 code and explanations via Gemini without executing the code."""
    prompt_parts = [f"Python Programming Question:\n{question}"]
    if analysis is not None:
        prompt_parts.append(
            "Structured Analysis:\n"
            + json.dumps(analysis.model_dump(), indent=2)
        )

    raw_json = await client.generate_json(
        system_instruction=CODE_GENERATOR_SYSTEM_INSTRUCTION,
        user_prompt="\n\n".join(prompt_parts),
    )

    if isinstance(raw_json.get("code"), str):
        raw_json["code"] = _strip_python_fences(raw_json["code"])

    try:
        return GenerateResponse.model_validate(raw_json)
    except ValidationError as exc:
        raise GeminiResponseError(
            "Gemini code generation response did not match the expected schema."
        ) from exc
