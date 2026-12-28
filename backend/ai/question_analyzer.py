"""AI-powered Python programming question analyzer (Milestone 4)."""

from __future__ import annotations

from pydantic import ValidationError

from backend.ai.gemini_client import GeminiClient, GeminiResponseError
from backend.ai.schemas import AnalyzeResponse

ANALYZER_SYSTEM_INSTRUCTION = """You are a precise Python programming problem analyzer.
Given ONLY the programming question submitted by the user, extract a structured analysis as a single JSON object.
Do NOT generate full solution code.

Required JSON keys:
- "problem_title": string (concise title)
- "problem_description": string (clear summary of what must be solved)
- "input_format": string (expected input parameters and types)
- "output_format": string (expected return value or output format)
- "constraints": array of strings (time, space, or value bounds)
- "sample_inputs": array of strings (explicit or representative sample inputs)
- "expected_outputs": array of strings (corresponding expected outputs)
- "edge_cases": array of strings (important boundary or corner cases)
- "required_language": string (default "Python")
- "implementation_requirements": array of strings (key algorithmic or structural requirements)

Return strictly valid JSON with no markdown or extra commentary."""


async def analyze_question(question: str, client: GeminiClient) -> AnalyzeResponse:
    """Analyze a Python programming question using Gemini and validate the structured schema."""
    user_prompt = f"Analyze the following Python programming question:\n\n{question}"
    raw_json = await client.generate_json(
        system_instruction=ANALYZER_SYSTEM_INSTRUCTION,
        user_prompt=user_prompt,
    )

    try:
        return AnalyzeResponse.model_validate(raw_json)
    except ValidationError as exc:
        raise GeminiResponseError(
            "Gemini analysis response did not match the expected schema."
        ) from exc
