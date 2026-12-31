"""Pydantic schemas for AI question analysis and Python code generation."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator, model_validator

AnalyzeMode = Literal[
    "complete_program",
    "fill_missing_lines",
    "edit_existing_code",
    "error_correction",
    "debug_existing_code",
    "fill_in_the_blank",
    "uncertain",
]

# ``challenge_fill_blanks`` is the legacy SkillRack Challenge mode name and is
# accepted as an alias alongside the canonical ``fill_in_the_blank`` mode.
CompletionMode = Literal[
    "complete_program",
    "fill_missing_lines",
    "edit_existing_code",
    "error_correction",
    "debug_existing_code",
    "fill_in_the_blank",
    "challenge_fill_blanks",
]

RequestMode = Literal[
    "complete_program",
    "fill_missing_lines",
    "edit_existing_code",
    "error_correction",
    "debug_existing_code",
    "fill_in_the_blank",
    "challenge_fill_blanks",
    "auto",
]

_MODE_ALIASES = {
    "auto": "uncertain",
    "auto_detect": "uncertain",
    "fill_blank": "fill_in_the_blank",
    "fill_blanks": "fill_in_the_blank",
    "fill_in_the_blanks": "fill_in_the_blank",
    "challenge_fill_blanks": "fill_in_the_blank",
    "fill_missing_line": "fill_missing_lines",
    "edit_existing": "edit_existing_code",
    "edit_code": "edit_existing_code",
    "error_fix": "error_correction",
    "debug": "debug_existing_code",
    "complete": "complete_program",
}


def _string_list(value: Any) -> List[str]:
    if value is None:
        return []
    if isinstance(value, str):
        cleaned = value.strip()
        return [cleaned] if cleaned else []
    if isinstance(value, (list, tuple)):
        out: List[str] = []
        for item in value:
            if item is None:
                continue
            text = str(item).strip()
            if text:
                out.append(text)
        return out
    return [str(value).strip()]


class SampleTestCase(BaseModel):
    """A concrete stdin/stdout test case produced by the question analyzer."""

    name: str = "Sample"
    stdin: str = ""
    expected_output: str = ""

    @field_validator("name", "stdin", "expected_output", mode="before")
    @classmethod
    def _coerce_text(cls, value: Any) -> str:
        if value is None:
            return ""
        return str(value)

    @model_validator(mode="after")
    def _default_name(self) -> "SampleTestCase":
        if not self.name.strip():
            self.name = "Sample"
        return self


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
    # Optional AI-assisted classification fields (backward compatible defaults).
    problem_category: str = Field(default="general")
    detected_mode: AnalyzeMode = Field(default="uncertain")
    solution_pattern: str = Field(default="")
    expected_function_signature: str = Field(default="")
    complexity_expectation: str = Field(default="")
    sample_test_cases: List[SampleTestCase] = Field(default_factory=list)

    @field_validator(
        "constraints",
        "sample_inputs",
        "expected_outputs",
        "edge_cases",
        "implementation_requirements",
        mode="before",
    )
    @classmethod
    def _coerce_string_lists(cls, value: Any) -> List[str]:
        return _string_list(value)

    @field_validator("problem_category", "solution_pattern", "expected_function_signature", "complexity_expectation", mode="before")
    @classmethod
    def _coerce_optional_text(cls, value: Any) -> str:
        if value is None:
            return ""
        return str(value)

    @field_validator("problem_category", mode="after")
    @classmethod
    def _default_category(cls, value: str) -> str:
        return value.strip() or "general"

    @field_validator("detected_mode", mode="before")
    @classmethod
    def _normalize_detected_mode(cls, value: Any) -> str:
        if value is None:
            return "uncertain"
        cleaned = str(value).strip().lower().replace("-", "_").replace(" ", "_")
        cleaned = _MODE_ALIASES.get(cleaned, cleaned)
        allowed = {
            "complete_program",
            "fill_missing_lines",
            "edit_existing_code",
            "error_correction",
            "debug_existing_code",
            "fill_in_the_blank",
            "uncertain",
        }
        return cleaned if cleaned in allowed else "uncertain"

    @field_validator("sample_test_cases", mode="before")
    @classmethod
    def _normalize_sample_cases(cls, value: Any) -> List[Dict[str, Any]]:
        if not isinstance(value, (list, tuple)):
            return []
        cases: List[Dict[str, Any]] = []
        for item in value:
            if not isinstance(item, dict):
                continue
            stdin = item.get("stdin", item.get("input", ""))
            expected = item.get("expected_output", item.get("output", ""))
            if expected is None or not str(expected).strip():
                continue
            name = item.get("name") or f"Sample {len(cases) + 1}"
            cases.append(
                {
                    "name": str(name),
                    "stdin": "" if stdin is None else str(stdin),
                    "expected_output": str(expected),
                }
            )
        return cases


class PracticeExample(BaseModel):
    """Sample input/output example for exam preparation."""

    input: str = ""
    output: str = ""
    explanation: str = ""

    @field_validator("input", "output", "explanation", mode="before")
    @classmethod
    def _coerce_text(cls, value: Any) -> str:
        if value is None:
            return ""
        if isinstance(value, (list, tuple)):
            return "\n".join(str(v) for v in value)
        return str(value)


class SimilarPracticeQuestion(BaseModel):
    """A practice question similar to the assessed topic (never the exact live item)."""

    title: str = "Practice question"
    topic: str = ""
    difficulty: str = "intermediate"
    problem_statement: str = ""
    input_format: str = ""
    output_format: str = ""
    examples: List[PracticeExample] = Field(default_factory=list)
    constraints: List[str] = Field(default_factory=list)
    hints: List[str] = Field(default_factory=list)

    @field_validator("title", "topic", "difficulty", "problem_statement", "input_format", "output_format", mode="before")
    @classmethod
    def _coerce_optional_text(cls, value: Any) -> str:
        if value is None:
            return ""
        return str(value)

    @field_validator("constraints", "hints", mode="before")
    @classmethod
    def _coerce_string_lists(cls, value: Any) -> List[str]:
        return _string_list(value)

    @field_validator("examples", mode="before")
    @classmethod
    def _coerce_examples(cls, value: Any) -> List[Any]:
        if not isinstance(value, (list, tuple)):
            return []
        examples: List[Any] = []
        for item in value:
            if isinstance(item, dict):
                inp = item.get("input", item.get("stdin", ""))
                out = item.get("output", item.get("expected_output", ""))
                explanation = item.get("explanation", "")
                examples.append({"input": inp, "output": out, "explanation": explanation})
        return examples[:6]

    @model_validator(mode="after")
    def _ensure_required_text(self) -> "SimilarPracticeQuestion":
        if not self.title.strip():
            self.title = "Practice question"
        if not self.problem_statement.strip():
            self.problem_statement = self.title
        if not self.difficulty.strip():
            self.difficulty = "intermediate"
        return self


class PrepRequest(BaseModel):
    """Request payload for DC/DT exam preparation (learning-only workflow)."""

    question: str = Field(
        ...,
        min_length=5,
        max_length=10000,
        description="Practice/assessment question text to understand (never auto-answered).",
    )
    code: Optional[str] = Field(
        default=None,
        max_length=20000,
        description="Optional user code for static syntax checking and debugging guidance.",
    )
    focus: Literal["full", "concepts", "debugging"] = Field(
        default="full",
        description="Preparation focus: full, concepts, or debugging.",
    )

    @field_validator("question")
    @classmethod
    def validate_non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("Question must contain at least 5 non-whitespace characters.")
        return cleaned


class PrepResponse(BaseModel):
    """Structured DC/DT preparation output: concepts, hints, similar practice, and syntax help."""

    topic: str = Field(..., min_length=1)
    subtopics: List[str] = Field(default_factory=list)
    difficulty: str = "intermediate"
    category: str = "general"
    concept_summary: str = ""
    concept_explanation: str = ""
    key_points: List[str] = Field(default_factory=list)
    common_mistakes: List[str] = Field(default_factory=list)
    approach_hints: List[str] = Field(default_factory=list)
    debugging_checklist: List[str] = Field(default_factory=list)
    syntax_notes: List[str] = Field(default_factory=list)
    debugging_feedback: List[str] = Field(default_factory=list)
    similar_practice_questions: List[SimilarPracticeQuestion] = Field(default_factory=list)
    sample_io: List[PracticeExample] = Field(default_factory=list)
    code_syntax_valid: Optional[bool] = None
    code_syntax_message: Optional[str] = None
    prep_only_notice: str = (
        "Preparation only: no complete solution is generated for the original question, "
        "and live graded assessments are never auto-answered or submitted."
    )

    @field_validator(
        "subtopics",
        "key_points",
        "common_mistakes",
        "approach_hints",
        "debugging_checklist",
        "syntax_notes",
        "debugging_feedback",
        mode="before",
    )
    @classmethod
    def _coerce_string_lists(cls, value: Any) -> List[str]:
        return _string_list(value)

    @field_validator("difficulty", "category", "concept_summary", "concept_explanation", mode="before")
    @classmethod
    def _coerce_optional_text(cls, value: Any) -> str:
        if value is None:
            return ""
        return str(value)

    @field_validator("sample_io", mode="before")
    @classmethod
    def _coerce_sample_io(cls, value: Any) -> List[Any]:
        if not isinstance(value, (list, tuple)):
            return []
        out: List[Any] = []
        for item in value:
            if isinstance(item, dict):
                out.append(
                    {
                        "input": item.get("input", item.get("stdin", "")),
                        "output": item.get("output", item.get("expected_output", "")),
                        "explanation": item.get("explanation", ""),
                    }
                )
        return out[:8]

    @field_validator("similar_practice_questions", mode="before")
    @classmethod
    def _coerce_similar(cls, value: Any) -> List[Any]:
        if not isinstance(value, (list, tuple)):
            return []
        return [item for item in value if isinstance(item, dict)][:5]

    @model_validator(mode="after")
    def _ensure_core_fields(self) -> "PrepResponse":
        if not self.difficulty.strip():
            self.difficulty = "intermediate"
        if not self.category.strip():
            self.category = "general"
        if not self.concept_summary.strip() and self.concept_explanation.strip():
            self.concept_summary = self.concept_explanation.strip().split("\n\n")[0][:400]
        if not self.concept_explanation.strip() and self.concept_summary.strip():
            self.concept_explanation = self.concept_summary
        return self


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
    mode: RequestMode = Field(
        default="complete_program",
        description=(
            "Generation mode: complete_program, fill_missing_lines, edit_existing_code, "
            "error_correction, debug_existing_code, fill_in_the_blank (alias challenge_fill_blanks), or auto."
        ),
    )
    existing_code: Optional[str] = Field(
        default=None,
        max_length=20000,
        description="Existing starter code in the editor (used in code-modification modes).",
    )
    challenge_template: Optional[str] = Field(
        default=None,
        max_length=20000,
        description="Fill-in-the-blank program template with [[BLANK_i]] placeholders.",
    )
    blank_count: Optional[int] = Field(
        default=None,
        ge=1,
        le=100,
        description="Exact number of blanks expected in fill_in_the_blank mode.",
    )
    cursor_row: Optional[int] = Field(
        default=None,
        ge=0,
        description="Optional 0-based cursor row in the editor.",
    )
    cursor_column: Optional[int] = Field(
        default=None,
        ge=0,
        description="Optional 0-based cursor column in the editor.",
    )

    @field_validator("question")
    @classmethod
    def validate_non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if len(cleaned) < 5:
            raise ValueError("Question must contain at least 5 non-whitespace characters.")
        return cleaned

    @model_validator(mode="after")
    def validate_mode_requirements(self) -> "GenerateRequest":
        if self.mode in {"error_correction", "debug_existing_code"}:
            if not (self.existing_code or "").strip():
                raise ValueError(
                    f"Mode '{self.mode}' requires non-empty existing_code from the editor."
                )
        return self


class GenerateResponse(BaseModel):
    """Structured Python code and explanation response (validation status reported separately)."""

    code: str = Field(..., min_length=1)
    approach: str = Field(..., min_length=1)
    explanation: str = Field(..., min_length=1)
    time_complexity: str = Field(..., min_length=1)
    space_complexity: str = Field(..., min_length=1)
    edge_case_handling: List[str] = Field(default_factory=list)
    assumptions: List[str] = Field(default_factory=list)
    complexity: Dict[str, str] = Field(default_factory=dict)
    completion_mode: CompletionMode = Field(
        default="complete_program",
        description="Actual mode used to generate the code.",
    )
    blank_answers: Optional[List[str]] = Field(
        default=None,
        description="Ordered list of answers for fill_in_the_blank mode.",
    )
    template_completed_code: Optional[str] = Field(
        default=None,
        description="Template with blank answers substituted (fill_in_the_blank mode).",
    )
    insertion_row: Optional[int] = Field(
        default=None,
        description="Suggested 0-based line index for inserting missing lines, or null if ambiguous.",
    )
    corrections: List[str] = Field(
        default_factory=list,
        description="List of corrections applied in error_correction mode.",
    )
    debug_findings: List[str] = Field(
        default_factory=list,
        description="Root causes / findings reported in debug_existing_code mode.",
    )
    syntax_valid: Optional[bool] = Field(
        default=None,
        description="Result of the backend AST syntax check on the assembled solution, when applicable.",
    )
    syntax_message: Optional[str] = Field(
        default=None,
        description="Human-readable syntax check message, when available.",
    )
    is_tested: bool = Field(
        default=False,
        description="Always False for /generate; use /api/v1/verify to execute test cases.",
    )

    @field_validator("edge_case_handling", "assumptions", "corrections", "debug_findings", mode="before")
    @classmethod
    def _coerce_lists(cls, value: Any) -> List[str]:
        return _string_list(value)

    @model_validator(mode="after")
    def populate_complexity_map(self) -> "GenerateResponse":
        if not self.complexity:
            self.complexity = {
                "time": self.time_complexity,
                "space": self.space_complexity,
            }
        return self
