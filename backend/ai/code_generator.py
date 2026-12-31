"""AI-powered Python code generator, mode router, and solution improver."""

from __future__ import annotations

import json
import re
from typing import Any, List, Literal, Optional, Tuple

from pydantic import ValidationError

from backend.ai.gemini_client import GeminiClient, GeminiClientError, GeminiResponseError
from backend.ai.schemas import (
    AnalyzeResponse,
    CompletionMode,
    GenerateResponse,
    RequestMode,
)
from backend.validator.syntax_validator import validate_python_syntax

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

FILL_MISSING_LINES_SYSTEM_INSTRUCTION = """You are an expert Python 3 software engineer and educator.
The user is solving a fill-in-the-missing-lines Python exercise where starter code already exists in the editor.

Rules:
- Return ONLY the missing Python 3 lines needed to complete the starter code.
- DO NOT repeat or include lines that are already present in the starter code.
- DO NOT rewrite the whole program: only output the missing lines.
- Preserve exact Python indentation and line breaks required at the insertion point.
- Do not include markdown fences.
- Do not invent constraints or examples not present in the question or analysis.
- Never claim the code has been executed or tested.

Required JSON keys:
- "code": string (ONLY the missing Python 3 lines to insert, no markdown fences)
- "insertion_row": integer or null (0-based line index in the starter code where the missing lines belong, or null if uncertain)
- "approach": string (short summary of the solution approach)
- "explanation": string (clear explanation of the missing lines)
- "time_complexity": string (Big-O time complexity)
- "space_complexity": string (Big-O space complexity)
- "edge_case_handling": array of strings (how important edge cases are handled)
- "assumptions": array of strings (explicit assumptions made, or empty array if none)

Return strictly valid JSON with no extra commentary."""

EDIT_EXISTING_CODE_SYSTEM_INSTRUCTION = """You are an expert Python 3 software engineer and educator.
The user is solving an error-fixing / line-editing exercise where starter code already exists in the editor.

Rules:
- Preserve the existing starter code structure, variable names, and formatting wherever it is already correct.
- Edit ONLY the necessary lines to resolve the issue described in the question (such as case-sensitivity, syntax, or logic).
- DO NOT rewrite unrelated parts of the program.
- DO NOT invent missing variable declarations, input() calls, or sys.stdin boilerplate that are not in the starter code.
- Return the corrected Python 3 code with no markdown fences.
- Never claim the code has been executed or tested.

Required JSON keys:
- "code": string (the corrected Python 3 code preserving existing structure, no markdown fences)
- "approach": string (short summary of the fix)
- "explanation": string (clear explanation of what was fixed)
- "time_complexity": string (Big-O time complexity)
- "space_complexity": string (Big-O space complexity)
- "edge_case_handling": array of strings (how important edge cases are handled)
- "assumptions": array of strings (explicit assumptions made, or empty array if none)

Return strictly valid JSON with no extra commentary."""

ERROR_CORRECTION_SYSTEM_INSTRUCTION = """You are an expert Python 3 software engineer and educator.
The user is solving an error-correction exercise where provided code contains actual errors (syntax, naming, type, or logic errors).

Rules:
- Identify the actual errors in the provided code from the question and code together.
- Correct ONLY those errors; keep all correct lines and the original program structure intact.
- Do not add unrelated features, refuse to pad the program, or rewrite it from scratch unless the error makes the original unusable.
- Return the corrected Python 3 code with no markdown fences.
- Never claim the code has been executed or tested.

Required JSON keys:
- "code": string (corrected Python 3 code, no markdown fences)
- "corrections": array of strings (each actual error found and how it was corrected)
- "approach": string (short summary of the corrections)
- "explanation": string (clear explanation of each correction)
- "time_complexity": string (Big-O time complexity)
- "space_complexity": string (Big-O space complexity)
- "edge_case_handling": array of strings
- "assumptions": array of strings (explicit assumptions made, or empty array if none)

Return strictly valid JSON with no extra commentary."""

DEBUG_EXISTING_CODE_SYSTEM_INSTRUCTION = """You are an expert Python 3 debugger and educator.
The user is solving a debugging exercise where the provided program is intended to satisfy the question but has bugs.

Rules:
- Diagnose the root cause(s) of the incorrect behavior in the provided code.
- Fix the bug(s) while preserving the program's intended input/output behavior and structure.
- Make minimal, targeted edits; do not invent a different problem statement.
- Return the debugged Python 3 code with no markdown fences.
- Never claim the code has been executed or tested.

Required JSON keys:
- "code": string (debugged Python 3 code, no markdown fences)
- "debug_findings": array of strings (each bug found and its root cause)
- "approach": string (short summary of the debugging approach)
- "explanation": string (clear explanation of the fix)
- "time_complexity": string (Big-O time complexity)
- "space_complexity": string (Big-O space complexity)
- "edge_case_handling": array of strings
- "assumptions": array of strings (explicit assumptions made, or empty array if none)

Return strictly valid JSON with no extra commentary."""

FILL_IN_THE_BLANK_SYSTEM_INSTRUCTION = """You are an expert Python 3 software engineer and educator.
The user is solving a fill-in-the-blank Python exercise.
You are given the question and a reconstructed incomplete Python program containing unique placeholders [[BLANK_0]], [[BLANK_1]], ..., [[BLANK_{N-1}]].

Rules:
- Generate EXACTLY one short Python expression, statement, or token sequence per blank placeholder, in order from [[BLANK_0]] to [[BLANK_{N-1}]].
- The answer for each blank must make the completed program syntactically valid and satisfy the question.
- Preserve exact Python syntax and indentation context around each blank.
- Do NOT include surrounding code that is already present in the template.
- Do NOT include markdown fences.
- Do not return a complete program in place of blank answers.
- Never claim the code has been executed or tested.

Required JSON keys:
- "blank_answers": array of strings (exact length matching the number of [[BLANK_i]] placeholders, in order)
- "approach": string (short summary of the solution approach)
- "explanation": string (clear explanation of what each blank fills in)
- "time_complexity": string (Big-O time complexity)
- "space_complexity": string (Big-O space complexity)
- "edge_case_handling": array of strings
- "assumptions": array of strings (explicit assumptions made, or empty array if none)

Return strictly valid JSON with no extra commentary."""

SYNTAX_REPAIR_SYSTEM_INSTRUCTION = """You are an expert Python 3 code repair engine.
The provided Python code failed a static AST syntax check. Return a corrected complete Python 3 program as JSON.

Required JSON keys:
- "code": string (corrected complete Python code, no markdown fences)
- "explanation": string (what was fixed)

Return strictly valid JSON with no extra commentary."""

SOLUTION_IMPROVE_SYSTEM_INSTRUCTION = """You are an expert Python 3 engineer improving a solution after automated test failures.
You receive the original question, the current code, and the actual test results. Fix the code so that it satisfies the question and passes the tests.

Rules:
- Return a complete, corrected Python 3 program.
- Do not change the required input/output contract from the question.
- Prefer fixing the root cause rather than hardcoding test outputs.
- Do not include markdown fences.
- Never claim the code has been tested.

Required JSON keys:
- "code": string (corrected complete Python 3 program, no markdown fences)
- "approach": string (short summary of the fix)
- "explanation": string (explanation of what changed and why)
- "time_complexity": string
- "space_complexity": string
- "edge_case_handling": array of strings
- "assumptions": array of strings

Return strictly valid JSON with no extra commentary."""


def _strip_python_fences(code: str) -> str:
    cleaned = code.strip("\r\n")
    match = re.match(r"^```(?:python|py)?\s*\n?(.*?)\n?```$", cleaned.strip(), re.DOTALL | re.IGNORECASE)
    if match:
        return match.group(1).strip("\r\n")
    return cleaned


def _norm_line(line: str) -> str:
    return re.sub(r"\s+", " ", line.strip())


def _is_comment_only(line: str) -> bool:
    return line.strip().startswith("#")


def _extract_input_assignment_var(line: str) -> Optional[str]:
    match = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*.*\binput\s*\(", line)
    return match.group(1) if match else None


def extract_missing_lines(
    generated_code: str,
    existing_code: str,
    cursor_row: Optional[int] = None,
) -> Tuple[str, Optional[int]]:
    """Strip any duplicated starter lines and resolve a safe 0-based insertion row."""
    gen_lines = generated_code.replace("\r\n", "\n").split("\n")
    ext_lines = existing_code.replace("\r\n", "\n").split("\n")

    ext_non_empty = [i for i, l in enumerate(ext_lines) if l.strip()]
    if not ext_non_empty:
        return generated_code.strip("\r\n"), 0

    # 1. Align longest matching prefix of non-empty lines (skipping leading AI-added comments)
    gen_idx = 0
    ext_idx = 0
    matched_prefix_ext_end = -1
    while gen_idx < len(gen_lines) and ext_idx < len(ext_lines):
        if not gen_lines[gen_idx].strip():
            gen_idx += 1
            continue
        if not ext_lines[ext_idx].strip():
            ext_idx += 1
            continue
        if _norm_line(gen_lines[gen_idx]) == _norm_line(ext_lines[ext_idx]):
            matched_prefix_ext_end = ext_idx
            gen_idx += 1
            ext_idx += 1
        elif matched_prefix_ext_end == -1 and _is_comment_only(gen_lines[gen_idx]):
            gen_idx += 1
        else:
            break

    # 2. Align longest matching suffix from remaining lines
    gen_end = len(gen_lines) - 1
    ext_end = len(ext_lines) - 1
    matched_suffix_ext_start = len(ext_lines)
    while gen_end >= gen_idx and ext_end > matched_prefix_ext_end:
        if not gen_lines[gen_end].strip():
            gen_end -= 1
            continue
        if not ext_lines[ext_end].strip():
            ext_end -= 1
            continue
        if _norm_line(gen_lines[gen_end]) == _norm_line(ext_lines[ext_end]):
            matched_suffix_ext_start = ext_end
            gen_end -= 1
            ext_end -= 1
        else:
            break

    # Extract remaining non-duplicated lines
    candidate_lines: List[str] = gen_lines[gen_idx : gen_end + 1]
    while candidate_lines and not candidate_lines[0].strip():
        candidate_lines.pop(0)
    while candidate_lines and not candidate_lines[-1].strip():
        candidate_lines.pop()

    # Remove any remaining exact starter-line duplicates or re-declared input() variables
    existing_set = {_norm_line(l) for l in ext_lines if l.strip()}
    existing_input_vars = {
        var for var in (_extract_input_assignment_var(l) for l in ext_lines) if var
    }
    filtered: List[str] = []
    for l in candidate_lines:
        if not l.strip():
            filtered.append(l)
            continue
        if _norm_line(l) in existing_set:
            continue
        assigned_var = _extract_input_assignment_var(l)
        if assigned_var and assigned_var in existing_input_vars:
            continue
        filtered.append(l)
    if filtered:
        candidate_lines = filtered
        while candidate_lines and not candidate_lines[0].strip():
            candidate_lines.pop(0)
        while candidate_lines and not candidate_lines[-1].strip():
            candidate_lines.pop()

    missing_code = "\n".join(candidate_lines).strip("\r\n")

    # 3. Resolve safe insertion row
    is_cursor_on_blank = (
        cursor_row is not None
        and 0 <= cursor_row < len(ext_lines)
        and ext_lines[cursor_row].strip() == ""
    )

    resolved_row: Optional[int] = None
    if is_cursor_on_blank:
        resolved_row = cursor_row
    elif matched_prefix_ext_end >= 0 or matched_suffix_ext_start < len(ext_lines):
        gap_start = matched_prefix_ext_end + 1
        gap_end = matched_suffix_ext_start
        blank_in_gap = [r for r in range(gap_start, gap_end) if ext_lines[r].strip() == ""]
        if blank_in_gap:
            resolved_row = blank_in_gap[0]
        else:
            resolved_row = gap_start
    else:
        mid_blanks = [
            i for i in range(1, max(1, len(ext_lines) - 1)) if ext_lines[i].strip() == ""
        ]
        if len(mid_blanks) == 1:
            resolved_row = mid_blanks[0]
        elif cursor_row is not None and cursor_row >= len(ext_lines) - 1:
            resolved_row = len(ext_lines)
        elif ext_lines[-1].strip() == "":
            resolved_row = len(ext_lines) - 1

    return missing_code, resolved_row


def assemble_missing_lines(existing_code: str, missing_code: str, insertion_row: int) -> str:
    """Insert missing lines into starter code at the 0-based insertion row."""
    ext_lines = existing_code.replace("\r\n", "\n").split("\n")
    missing_lines = missing_code.replace("\r\n", "\n").split("\n")
    row = max(0, min(int(insertion_row), len(ext_lines)))
    combined = ext_lines[:row] + missing_lines + ext_lines[row:]
    return "\n".join(combined)


def build_challenge_completed_code(template: str, blank_answers: List[str]) -> str:
    """Substitute [[BLANK_i]] placeholders with answers to form a complete program."""
    completed = template
    for idx, answer in enumerate(blank_answers):
        completed = completed.replace(f"[[BLANK_{idx}]]", answer)
    return completed


def resolve_generation_mode(
    question: str,
    *,
    analysis: Optional[AnalyzeResponse] = None,
    existing_code: Optional[str] = None,
    challenge_template: Optional[str] = None,
    blank_count: Optional[int] = None,
) -> CompletionMode:
    """Resolve the automatic mode using AI analysis first, then structured heuristics."""
    has_existing = bool((existing_code or "").strip())
    has_template = bool((challenge_template or "").strip()) and bool(blank_count)

    if analysis is not None and analysis.detected_mode and analysis.detected_mode != "uncertain":
        ai_mode = analysis.detected_mode
        if ai_mode == "fill_in_the_blank":
            if has_template or "[[" in (question or "") and "BLANK_" in (question or ""):
                return "fill_in_the_blank"
        elif ai_mode in {"fill_missing_lines", "edit_existing_code", "error_correction", "debug_existing_code"}:
            if has_existing:
                return ai_mode  # type: ignore[return-value]
        elif ai_mode == "complete_program":
            return "complete_program"

    text = (question or "").lower()
    if has_template and (
        re.search(r"\bblank", text) or "[[blank_" in (challenge_template or "").lower()
    ):
        return "fill_in_the_blank"

    if re.search(r"\b(insert\s+the\s+missing\s+lines?|fill\s+in\s+the\s+missing\s+lines?|missing\s+lines?\s+of\s+code)\b", text):
        return "fill_missing_lines" if has_existing else "complete_program"
    if re.search(r"\b(edit\s+the\s+lines?|modify\s+the\s+(given\s+)?lines?|edit\s+existing\s+code)\b", text):
        return "edit_existing_code" if has_existing else "complete_program"
    if re.search(r"\b(fill\s+in\s+the\s+blanks?|complete\s+the\s+blanks?)\b", text):
        if has_template:
            return "fill_in_the_blank"
        if has_existing:
            return "fill_missing_lines"
        return "complete_program"
    if re.search(r"\b(debug|bugs?|not\s+working|wrong\s+output|incorrect\s+output|traceback|runtime\s+error)\b", text):
        return "debug_existing_code" if has_existing else "complete_program"
    if re.search(r"\b(error\s+correction|correct\s+the\s+(given\s+)?(errors?|program|code)|resolve\s+the\s+errors?|fix\s+the\s+(errors?|program|code)|case\s+sensitivity)\b", text):
        return "error_correction" if has_existing else "complete_program"
    return "complete_program"


async def _attempt_syntax_repair(
    client: GeminiClient,
    question: str,
    code: str,
    syntax_message: str,
    *,
    max_code_length: int = 20000,
) -> Optional[str]:
    """Ask the model once to repair syntactically invalid generated code."""
    user_prompt = (
        f"Programming Question:\n{question}\n\n"
        f"Broken Python Code:\n```python\n{code}\n```\n\n"
        f"Syntax Check Error:\n{syntax_message}"
    )
    try:
        raw_json = await client.generate_json(
            system_instruction=SYNTAX_REPAIR_SYSTEM_INSTRUCTION,
            user_prompt=user_prompt,
        )
    except GeminiClientError:
        return None
    repaired = raw_json.get("code") if isinstance(raw_json, dict) else None
    if not isinstance(repaired, str) or not repaired.strip():
        return None
    repaired = _strip_python_fences(repaired)
    if not validate_python_syntax(repaired, max_code_length=max_code_length).valid:
        return None
    return repaired


async def generate_python_solution(
    question: str,
    client: GeminiClient,
    analysis: Optional[AnalyzeResponse] = None,
    *,
    mode: RequestMode = "complete_program",
    existing_code: Optional[str] = None,
    cursor_row: Optional[int] = None,
    cursor_column: Optional[int] = None,
    challenge_template: Optional[str] = None,
    blank_count: Optional[int] = None,
) -> GenerateResponse:
    """Generate Python 3 code and explanations via Gemini and run static AST validation."""
    resolved_requested_mode: CompletionMode
    if mode == "auto":
        resolved_requested_mode = resolve_generation_mode(
            question,
            analysis=analysis,
            existing_code=existing_code,
            challenge_template=challenge_template,
            blank_count=blank_count,
        )
    else:
        resolved_requested_mode = mode  # type: ignore[assignment]

    use_challenge_mode = resolved_requested_mode in {"challenge_fill_blanks", "fill_in_the_blank"}
    use_fill_mode = resolved_requested_mode == "fill_missing_lines" and bool((existing_code or "").strip())
    use_edit_mode = resolved_requested_mode == "edit_existing_code"
    use_error_correction_mode = resolved_requested_mode == "error_correction"
    use_debug_mode = resolved_requested_mode == "debug_existing_code"

    if use_challenge_mode:
        if not challenge_template or not challenge_template.strip() or not blank_count or blank_count < 1:
            raise GeminiResponseError(
                "Fill-in-the-blank mode requires a valid challenge_template and positive blank_count."
            )
        for idx in range(blank_count):
            if f"[[BLANK_{idx}]]" not in challenge_template:
                raise GeminiResponseError(
                    f"Challenge template is missing placeholder [[BLANK_{idx}]]; cannot map {blank_count} blanks reliably."
                )
    if use_edit_mode and not (existing_code or "").strip():
        raise GeminiResponseError("Edit Existing Code mode requires non-empty existing_code from the editor.")
    if use_error_correction_mode and not (existing_code or "").strip():
        raise GeminiResponseError("Error Correction mode requires non-empty existing_code from the editor.")
    if use_debug_mode and not (existing_code or "").strip():
        raise GeminiResponseError("Debug Existing Code mode requires non-empty existing_code from the editor.")

    prompt_parts = [f"Python Programming Question:\n{question}"]
    if analysis is not None:
        prompt_parts.append("Structured Analysis:\n" + json.dumps(analysis.model_dump(), indent=2))
    if use_challenge_mode:
        prompt_parts.append(
            f"Challenge Code Template ({blank_count} blanks: [[BLANK_0]] through [[BLANK_{blank_count - 1}]]):\n"
            f"```python\n{challenge_template}\n```"
        )
    elif (use_fill_mode or use_edit_mode or use_error_correction_mode or use_debug_mode) and existing_code is not None:
        cursor_info = (
            f"Cursor Position: row={cursor_row}, column={cursor_column}"
            if cursor_row is not None
            else "Cursor Position: unknown"
        )
        prompt_parts.append(
            f"Existing Starter Code in Editor:\n```python\n{existing_code}\n```\n{cursor_info}"
        )

    system_instruction = CODE_GENERATOR_SYSTEM_INSTRUCTION
    if use_challenge_mode:
        system_instruction = FILL_IN_THE_BLANK_SYSTEM_INSTRUCTION
    elif use_fill_mode:
        system_instruction = FILL_MISSING_LINES_SYSTEM_INSTRUCTION
    elif use_edit_mode or use_error_correction_mode or use_debug_mode:
        if resolved_requested_mode == "edit_existing_code":
            system_instruction = EDIT_EXISTING_CODE_SYSTEM_INSTRUCTION
        elif resolved_requested_mode == "error_correction":
            system_instruction = ERROR_CORRECTION_SYSTEM_INSTRUCTION
        else:
            system_instruction = DEBUG_EXISTING_CODE_SYSTEM_INSTRUCTION

    raw_json = await client.generate_json(
        system_instruction=system_instruction,
        user_prompt="\n\n".join(prompt_parts),
    )

    completed_program_for_syntax: Optional[str] = None

    if use_challenge_mode:
        answers = raw_json.get("blank_answers")
        if not isinstance(answers, list) or len(answers) != blank_count:
            got_len = len(answers) if isinstance(answers, list) else 0
            raise GeminiResponseError(
                f"Challenge blank count mismatch: expected {blank_count} answers, got {got_len}."
            )
        cleaned_answers: List[str] = []
        for answer in answers:
            if answer is None or isinstance(answer, (dict, list)):
                cleaned_answers.append("")
            else:
                cleaned_answers.append(_strip_python_fences(str(answer)).strip("\r\n"))
        raw_json["blank_answers"] = cleaned_answers
        raw_json["code"] = "\n".join(
            f"[[BLANK_{idx}]] -> {ans}" for idx, ans in enumerate(cleaned_answers)
        )
        # Keep the legacy completion_mode value when requested for compatibility.
        raw_json["completion_mode"] = resolved_requested_mode
        raw_json["insertion_row"] = None
        completed_program_for_syntax = build_challenge_completed_code(
            challenge_template or "", cleaned_answers
        )
        raw_json["template_completed_code"] = completed_program_for_syntax
    else:
        if isinstance(raw_json.get("code"), str):
            raw_json["code"] = _strip_python_fences(raw_json["code"])

        if use_fill_mode and existing_code is not None and isinstance(raw_json.get("code"), str):
            cleaned_missing, resolved_row = extract_missing_lines(
                raw_json["code"],
                existing_code,
                cursor_row=cursor_row,
            )
            if cleaned_missing:
                raw_json["code"] = cleaned_missing
            model_row = raw_json.get("insertion_row")
            if resolved_row is not None:
                raw_json["insertion_row"] = resolved_row
            elif isinstance(model_row, int) and 0 <= model_row <= len(existing_code.splitlines()):
                raw_json["insertion_row"] = model_row
            else:
                raw_json["insertion_row"] = None
            raw_json["completion_mode"] = "fill_missing_lines"
            raw_json["blank_answers"] = None
            raw_json["template_completed_code"] = None
            if isinstance(raw_json.get("insertion_row"), int) and isinstance(raw_json.get("code"), str):
                completed_program_for_syntax = assemble_missing_lines(
                    existing_code, raw_json["code"], raw_json["insertion_row"]
                )
                raw_json["template_completed_code"] = completed_program_for_syntax
        elif use_edit_mode:
            raw_json["completion_mode"] = "edit_existing_code"
            raw_json["insertion_row"] = None
            raw_json["blank_answers"] = None
            raw_json["template_completed_code"] = None
            if isinstance(raw_json.get("code"), str):
                completed_program_for_syntax = raw_json["code"]
        elif use_error_correction_mode:
            raw_json["completion_mode"] = "error_correction"
            raw_json["insertion_row"] = None
            raw_json["blank_answers"] = None
            raw_json["template_completed_code"] = None
            if isinstance(raw_json.get("code"), str):
                completed_program_for_syntax = raw_json["code"]
        elif use_debug_mode:
            raw_json["completion_mode"] = "debug_existing_code"
            raw_json["insertion_row"] = None
            raw_json["blank_answers"] = None
            raw_json["template_completed_code"] = None
            if isinstance(raw_json.get("code"), str):
                completed_program_for_syntax = raw_json["code"]
        else:
            raw_json["completion_mode"] = "complete_program"
            raw_json["insertion_row"] = None
            raw_json["blank_answers"] = None
            raw_json["template_completed_code"] = None
            if isinstance(raw_json.get("code"), str):
                completed_program_for_syntax = raw_json["code"]

    raw_json["is_tested"] = False

    # Validate the produced code statically. For whole-program modes, attempt one
    # automatic syntax repair pass before reporting failure.
    if completed_program_for_syntax is not None:
        syntax_result = validate_python_syntax(completed_program_for_syntax)
        if (
            not syntax_result.valid
            and not use_challenge_mode
            and not use_fill_mode
            and isinstance(raw_json.get("code"), str)
        ):
            repaired = await _attempt_syntax_repair(
                client, question, raw_json["code"], syntax_result.message
            )
            if repaired is not None:
                raw_json["code"] = repaired
                completed_program_for_syntax = repaired
                raw_json["template_completed_code"] = repaired if use_edit_mode or use_error_correction_mode or use_debug_mode else raw_json.get("template_completed_code")
                syntax_result = validate_python_syntax(repaired)
                existing_explanation = str(raw_json.get("explanation") or "").strip()
                note = "Automatic syntax repair was applied to the generated code."
                raw_json["explanation"] = f"{existing_explanation} {note}".strip()
        raw_json["syntax_valid"] = syntax_result.valid
        raw_json["syntax_message"] = syntax_result.message
    else:
        raw_json["syntax_valid"] = None
        raw_json["syntax_message"] = None

    try:
        result = GenerateResponse.model_validate(raw_json)
    except ValidationError as exc:
        raise GeminiResponseError(
            "Gemini code generation response did not match the expected schema."
        ) from exc

    # Ensure lists only carry meaningful values for their corresponding modes.
    if result.completion_mode not in {"error_correction"}:
        result.corrections = []
    if result.completion_mode not in {"debug_existing_code"}:
        result.debug_findings = []
    return result


async def improve_python_solution(
    question: str,
    original_code: str,
    client: GeminiClient,
    *,
    test_feedback: List[dict[str, Any]],
    analysis: Optional[AnalyzeResponse] = None,
) -> GenerateResponse:
    """Ask Gemini to fix a solution using concrete test failure feedback."""
    feedback_json = json.dumps(test_feedback, indent=2, ensure_ascii=False)
    prompt_parts = [
        f"Python Programming Question:\n{question}",
        f"Current Python Code:\n```python\n{original_code}\n```",
        f"Automated Test Results (actual failures):\n{feedback_json}",
    ]
    if analysis is not None:
        prompt_parts.append("Structured Analysis:\n" + json.dumps(analysis.model_dump(), indent=2))

    raw_json: Any = await client.generate_json(
        system_instruction=SOLUTION_IMPROVE_SYSTEM_INSTRUCTION,
        user_prompt="\n\n".join(prompt_parts),
    )
    if not isinstance(raw_json, dict):
        raise GeminiResponseError("Gemini improvement response was not a JSON object.")
    raw_json = dict(raw_json)
    if isinstance(raw_json.get("code"), str):
        raw_json["code"] = _strip_python_fences(raw_json["code"])
    raw_json["completion_mode"] = "edit_existing_code"
    raw_json["insertion_row"] = None
    raw_json["blank_answers"] = None
    raw_json["template_completed_code"] = None
    raw_json["is_tested"] = False
    raw_json["corrections"] = []
    raw_json["debug_findings"] = []
    if isinstance(raw_json.get("code"), str) and raw_json["code"].strip():
        syntax = validate_python_syntax(raw_json["code"])
        raw_json["syntax_valid"] = syntax.valid
        raw_json["syntax_message"] = syntax.message
        if not syntax.valid:
            raise GeminiResponseError(
                f"Improved solution failed syntax validation: {syntax.message}"
            )

    try:
        return GenerateResponse.model_validate(raw_json)
    except ValidationError as exc:
        raise GeminiResponseError(
            "Gemini improvement response did not match the expected schema."
        ) from exc
