"""Static Python syntax validator using AST parsing (never executes code)."""

from __future__ import annotations

import ast

from backend.validator.schemas import ValidateResponse


def validate_python_syntax(code: str, *, max_code_length: int = 20000) -> ValidateResponse:
    """Validate Python source code using ast.parse without executing it."""
    if not isinstance(code, str) or not code.strip():
        return ValidateResponse(
            valid=False,
            error_type="empty_code",
            message="Python code cannot be empty.",
        )

    if len(code) > max_code_length:
        return ValidateResponse(
            valid=False,
            error_type="code_too_large",
            message=f"Code exceeds maximum allowed length of {max_code_length} characters.",
        )

    try:
        ast.parse(code, filename="<submission>", mode="exec")
    except SyntaxError as exc:
        line = exc.lineno
        offset = exc.offset
        detail = exc.msg or "Invalid Python syntax"
        location = f"line {line}" if line is not None else "unknown line"
        if offset is not None:
            location = f"{location}, column {offset}"
        return ValidateResponse(
            valid=False,
            error_type="syntax_error",
            message=f"SyntaxError at {location}: {detail}",
            line=line,
            offset=offset,
        )

    return ValidateResponse(
        valid=True,
        error_type=None,
        message="Python syntax is valid.",
    )
