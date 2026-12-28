"""Pydantic schemas for Python syntax validation and controlled test execution."""

from __future__ import annotations

from typing import Literal, Optional

from pydantic import BaseModel, Field, field_validator


class ValidateRequest(BaseModel):
    """Request payload for static Python syntax validation."""

    code: str = Field(
        ...,
        min_length=1,
        max_length=20000,
        description="Python 3 source code to validate statically without executing.",
    )

    @field_validator("code")
    @classmethod
    def validate_non_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Python code cannot be empty or whitespace-only.")
        return value


class ValidateResponse(BaseModel):
    """Result of static Python syntax validation."""

    valid: bool
    error_type: Optional[str] = None
    message: str
    line: Optional[int] = None
    offset: Optional[int] = None


class TestRunRequest(BaseModel):
    """Request payload for controlled Python test execution."""

    code: str = Field(
        ...,
        min_length=1,
        max_length=20000,
        description="Python 3 source code to execute in a controlled subprocess.",
    )
    stdin_data: str = Field(
        default="",
        max_length=50000,
        description="Optional standard input passed to the Python script.",
    )
    expected_output: Optional[str] = Field(
        default=None,
        max_length=100000,
        description="Optional expected standard output for pass/fail comparison.",
    )
    timeout_seconds: Optional[float] = Field(
        default=None,
        ge=0.1,
        le=10.0,
        description="Optional execution timeout override (clamped between 0.1s and 10.0s).",
    )

    @field_validator("code")
    @classmethod
    def validate_non_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Python code cannot be empty or whitespace-only.")
        return value


class TestRunResponse(BaseModel):
    """Result of controlled subprocess Python test execution."""

    status: Literal[
        "passed",
        "failed",
        "completed",
        "syntax_error",
        "runtime_error",
        "timeout",
    ]
    passed: Optional[bool] = None
    exit_code: Optional[int] = None
    actual_output: str
    expected_output: Optional[str] = None
    stderr: str
    output_truncated: bool = False
    execution_time_ms: float
    security_notice: str
