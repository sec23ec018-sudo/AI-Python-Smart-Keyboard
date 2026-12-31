"""Pydantic schemas for Python syntax validation and controlled test execution."""

from __future__ import annotations

from typing import List, Literal, Optional

from pydantic import BaseModel, Field, field_validator

from backend.ai.schemas import AnalyzeResponse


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


class TestCaseInput(BaseModel):
    """A single stdin/expected-stdout verification case."""

    name: Optional[str] = Field(default=None, max_length=120)
    stdin: str = Field(default="", max_length=50000)
    expected_output: str = Field(..., max_length=100000)


class VerifyRequest(BaseModel):
    """Request payload for the automated solution verification pipeline."""

    code: str = Field(
        ...,
        min_length=1,
        max_length=20000,
        description="Python 3 source code to verify.",
    )
    test_cases: List[TestCaseInput] = Field(
        default_factory=list,
        max_length=20,
        description="Explicit stdin/expected_output cases to execute in the controlled runner.",
    )
    analysis: Optional[AnalyzeResponse] = Field(
        default=None,
        description="Optional structured analysis whose sample_test_cases may be used when no explicit cases are given.",
    )
    timeout_seconds: Optional[float] = Field(
        default=None,
        ge=0.1,
        le=10.0,
        description="Optional per-case timeout override (clamped between 0.1s and 10.0s).",
    )
    improve_on_failure: bool = Field(
        default=False,
        description="When tests fail, ask Gemini once for a corrected solution and re-verify it.",
    )
    question: Optional[str] = Field(
        default=None,
        max_length=10000,
        description="Original programming question (required when improve_on_failure is true).",
    )

    @field_validator("code")
    @classmethod
    def validate_non_blank(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Python code cannot be empty or whitespace-only.")
        return value


class TestCaseResult(BaseModel):
    """Result of one verification test case."""

    name: str
    stdin: str
    expected_output: str
    status: Literal["passed", "failed", "runtime_error", "timeout", "syntax_error", "completed"]
    passed: Optional[bool] = None
    actual_output: str
    stderr: str
    output_truncated: bool = False
    execution_time_ms: float


class VerifyResponse(BaseModel):
    """Aggregate result of the solution verification pipeline."""

    code: str
    original_code: str
    improved: bool = False
    attempts: int = 1
    syntax_valid: bool
    syntax_message: str
    verified: bool
    status: Literal["verified", "failed", "no_test_cases", "syntax_error"]
    message: str
    total_cases: int
    passed_cases: int
    failed_cases: int
    results: List[TestCaseResult] = Field(default_factory=list)
    improvement_note: Optional[str] = None
    security_notice: str
