"""AI-powered Python programming question analyzer."""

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
- "input_format": string (expected input parameters, stdin layout, and types)
- "output_format": string (expected return value or exact stdout format)
- "constraints": array of strings (time, space, or value bounds)
- "sample_inputs": array of strings (explicit or representative sample inputs)
- "expected_outputs": array of strings (corresponding expected outputs)
- "edge_cases": array of strings (important boundary or corner cases)
- "required_language": string (default "Python")
- "implementation_requirements": array of strings (key algorithmic or structural requirements)
- "problem_category": string, one of:
  "python_fundamentals", "strings", "lists", "tuples", "dictionaries", "sets",
  "nested_collections", "number_theory", "mathematics", "patterns", "searching",
  "sorting", "recursion", "matrix", "stacks_queues", "linked_lists", "trees",
  "graphs", "hashing", "dynamic_programming", "greedy", "oop", "exceptions",
  "comprehensions", "iterators_generators", "lambda_functions", "input_output",
  "general"
- "detected_mode": string describing the exercise type. Choose exactly one of:
  - "fill_in_the_blank": the question shows a code template with blanks/input fields to fill (for example [[BLANK_0]] placeholders or a SkillRack multi-blank challenge).
  - "fill_missing_lines": the question asks to insert/complete missing lines of already-provided starter code.
  - "edit_existing_code": the question asks to edit specific existing lines (for example case-sensitivity fixes) of provided code.
  - "error_correction": the question asks to correct errors in provided code and the fix is local/structural.
  - "debug_existing_code": the question asks to debug/fix a buggy provided program (logic or runtime bug).
  - "complete_program": the question asks to write a complete program or function without existing starter code.
  - "uncertain": use only when the prompt truly does not indicate any of the above.
  Base this decision on the exercise wording AND any starter code or template included in the question, not on isolated keywords alone.
- "solution_pattern": string (short description of the intended algorithm/approach, e.g. "single-pass hash map")
- "expected_function_signature": string (expected function/class signature if stated, else "")
- "complexity_expectation": string (required/expected complexity if stated, else "")
- "sample_test_cases": array of objects {"name": string, "stdin": string, "expected_output": string}.
  Include concrete stdin/stdout cases ONLY when the program reads from standard input and prints output.
  Copy exact stdin text including newlines and exact expected stdout. If the task is a function-return/class exercise with no stdin/stdout contract, return an empty array.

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
