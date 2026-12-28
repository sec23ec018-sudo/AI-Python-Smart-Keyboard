"""Pydantic schemas for AI question analysis and Python code generation."""

from __future__ import annotations

from typing import Dict, List, Optional

from pydantic import BaseModel, Field, field_validator, model_validator


class AnalyzeRequest(BaseModel):
    """Request payload for Python programming question analysis."""

    question: str = Field(
        ...,
        min_length=5,
        max_length=10000,
        description="Python programming question explicitly submitted by the user.",
    )

    @field_validator("question")
    @classmethod
    def validate_non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("Question must contain at least 5 non-whitespace characters.")
        return cleaned


class AnalyzeResponse(BaseModel):
    """Structured programming question analysis returned by the AI analyzer."""

    problem_title: str = Field(..., min_length=1)
    problem_description: str = Field(..., min_length=1)
    input_format: str = Field(..., min_length=1)
    output_format: str = Field(..., min_length=1)
    constraints: List[str] = Field(default_factory=list)
    sample_inputs: List[str] = Field(default_factory=list)
    expected_outputs: List[str] = Field(default_factory=list)
    edge_cases: List[str] = Field(default_factory=list)
    required_language: str = Field(default="Python", min_length=1)
    implementation_requirements: List[str] = Field(default_factory=list)


class GenerateRequest(BaseModel):
    """Request payload for AI-powered Python code generation."""

    question: str = Field(
        ...,
        min_length=5,
        max_length=10000,
        description="Python programming question or analyzed prompt.",
    )
    analysis: Optional[AnalyzeResponse] = Field(
        default=None,
        description="Optional structured analysis from /api/v1/analyze.",
    )

    @field_validator("question")
    @classmethod
    def validate_non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("Question must contain at least 5 non-whitespace characters.")
        return cleaned


class GenerateResponse(BaseModel):
    """Structured Python code and explanation response (not executed/tested yet)."""

    code: str = Field(..., min_length=1)
    approach: str = Field(..., min_length=1)
    explanation: str = Field(..., min_length=1)
    time_complexity: str = Field(..., min_length=1)
    space_complexity: str = Field(..., min_length=1)
    edge_case_handling: List[str] = Field(default_factory=list)
    assumptions: List[str] = Field(default_factory=list)
    complexity: Dict[str, str] = Field(default_factory=dict)
    is_tested: bool = Field(
        default=False,
        description="Always False until Milestone 6 validation/test execution runs.",
    )

    @model_validator(mode="after")
    def populate_complexity_map(self) -> "GenerateResponse":
        if not self.complexity:
            self.complexity = {
                "time": self.time_complexity,
                "space": self.space_complexity,
            }
        # Milestone 5 never executes generated code; ensure is_tested is never overstated.
        self.is_tested = False
        return self
