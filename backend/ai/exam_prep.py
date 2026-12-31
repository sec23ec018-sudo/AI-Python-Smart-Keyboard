"""DC/DT exam-preparation coach backed by Gemini (learning-only, never auto-answers assessments)."""

from __future__ import annotations

import json

from pydantic import ValidationError

from backend.ai.gemini_client import GeminiClient, GeminiResponseError
from backend.ai.schemas import PrepResponse
from backend.validator.syntax_validator import validate_python_syntax

PREP_SYSTEM_INSTRUCTION = """You are a Python exam-preparation coach helping a student prepare for SkillRack DC and DT assessments.
You receive an assessment-style question (and optionally the student's draft code).

This is a PREPARATION workflow only:
- Do NOT provide a complete solution, final code, or direct answers for the submitted question.
- Do NOT write code that solves the submitted question; give concepts, hints, debugging guidance and similar practice questions instead.
- Live graded assessments must never be auto-answered, auto-completed, or submitted.

Required JSON keys:
- "topic": string (concise topic name, e.g. "Sliding Window", "Dynamic Programming")
- "subtopics": array of strings (specific sub-skills involved)
- "difficulty": "beginner" | "intermediate" | "advanced"
- "category": string (one of: python_fundamentals, strings, lists, tuples, dictionaries, sets, nested_collections,
  number_theory, mathematics, patterns, searching, sorting, recursion, matrix, stacks_queues, linked_lists, trees,
  graphs, hashing, dynamic_programming, greedy, oop, exceptions, comprehensions, iterators_generators, lambda_functions,
  input_output, general)
- "concept_summary": string (2-4 sentence plain-language explanation of the concept)
- "concept_explanation": string (structured explanation of how the concept works with a tiny illustrative example
  that is NOT a solution to the submitted question)
- "key_points": array of strings (what to remember)
- "common_mistakes": array of strings (typical mistakes students make on this topic)
- "approach_hints": array of strings (step-by-step thinking hints WITHOUT writing the solution)
- "debugging_checklist": array of strings (questions to ask while debugging code for this topic)
- "syntax_notes": array of strings (Python syntax/idiom reminders relevant to this topic)
- "debugging_feedback": array of strings (specific observations about the provided draft code, empty array if no code given;
  do NOT provide corrected complete code)
- "sample_io": array of objects {"input": string, "output": string, "explanation": string}
  (small examples illustrating the concept, not answers to the submitted question)
- "similar_practice_questions": array of 3 objects, each with keys:
    "title": string
    "topic": string
    "difficulty": "beginner" | "intermediate" | "advanced"
    "problem_statement": string (a NEW practice problem on the same topic, distinct from the submitted question)
    "input_format": string
    "output_format": string
    "examples": array of {"input": string, "output": string, "explanation": string} (at least one valid example)
    "constraints": array of strings
    "hints": array of strings (hints only, not the solution)

Return strictly valid JSON with no extra commentary."""


async def prepare_exam_topic(
    question: str,
    client: GeminiClient,
    *,
    code: str | None = None,
    focus: str = "full",
) -> PrepResponse:
    """Produce a learning-only DC/DT preparation plan for the given question."""
    prompt_parts = [f"Assessment-style question for preparation:\n{question}"]
    prompt_parts.append(f"Preparation focus: {focus}")
    if code is not None and code.strip():
        prompt_parts.append(
            "Student draft code to review (static analysis only; do not rewrite it as a complete solution):\n"
            f"```python\n{code}\n```"
        )
    else:
        prompt_parts.append("Student draft code: none provided.")

    raw_json = await client.generate_json(
        system_instruction=PREP_SYSTEM_INSTRUCTION,
        user_prompt="\n\n".join(prompt_parts),
    )
    if not isinstance(raw_json, dict):
        raise GeminiResponseError("Gemini preparation response was not a JSON object.")

    payload = dict(raw_json)
    payload["debugging_feedback"] = payload.get("debugging_feedback") or []

    if code is not None and code.strip():
        syntax = validate_python_syntax(code)
        payload["code_syntax_valid"] = syntax.valid
        payload["code_syntax_message"] = syntax.message
        if not syntax.valid:
            note = f"Static syntax check: {syntax.message}"
            existing = [str(x) for x in payload.get("debugging_feedback", [])]
            if not any("syntax" in item.lower() for item in existing):
                existing.insert(0, note)
            payload["debugging_feedback"] = existing
        # Never trust model output as the syntax truth for the draft code.
    else:
        payload["code_syntax_valid"] = None
        payload["code_syntax_message"] = None

    try:
        return PrepResponse.model_validate(payload)
    except ValidationError as exc:
        raise GeminiResponseError(
            "Gemini preparation response did not match the expected schema."
        ) from exc