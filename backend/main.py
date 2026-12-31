"""FastAPI backend for PyKey Companion."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

from backend.ai.code_generator import generate_python_solution
from backend.ai.exam_prep import prepare_exam_topic
from backend.ai.gemini_client import GeminiClient, GeminiClientError
from backend.ai.question_analyzer import analyze_question as run_question_analysis
from backend.ai.schemas import (
    AnalyzeRequest,
    AnalyzeResponse,
    GenerateRequest,
    GenerateResponse,
    PrepRequest,
    PrepResponse,
)
from backend.config import Settings, get_settings
from backend.validator.schemas import (
    TestRunRequest,
    TestRunResponse,
    ValidateRequest,
    ValidateResponse,
    VerifyRequest,
    VerifyResponse,
)
from backend.validator.solution_verifier import resolve_test_cases, verify_python_solution
from backend.validator.syntax_validator import validate_python_syntax
from backend.validator.test_runner import run_controlled_test

logger = logging.getLogger("pykey.backend")


class HealthResponse(BaseModel):
    """Health check response schema."""

    status: str
    app_name: str
    version: str
    environment: str


class StatusResponse(BaseModel):
    """Backend availability and sanitized configuration status."""

    available: bool
    version: str
    environment: str
    ai_configured: bool
    ai_provider: str
    ai_model: str
    validator_execution_enabled: bool
    cors_origins_count: int


def _configure_logging(settings: Settings) -> None:
    level = getattr(logging, settings.log_level.upper(), logging.INFO)
    pykey_logger = logging.getLogger("pykey")
    pykey_logger.setLevel(level)
    if not pykey_logger.handlers:
        handler = logging.StreamHandler()
        handler.setFormatter(logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s"))
        pykey_logger.addHandler(handler)
        pykey_logger.propagate = False


def create_app(
    settings: Optional[Settings] = None,
    gemini_client: Optional[GeminiClient] = None,
) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    cfg = settings or get_settings()
    _configure_logging(cfg)
    ai_client = gemini_client or GeminiClient(
        api_key=cfg.gemini_api_key,
        model=cfg.gemini_model,
        timeout_seconds=cfg.gemini_timeout_seconds,
        max_output_tokens=cfg.gemini_max_output_tokens,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        logger.info("PyKey Companion backend starting (environment=%s)", cfg.app_env)
        try:
            yield
        finally:
            logger.info("PyKey Companion backend shutting down")

    application = FastAPI(
        title=cfg.app_name,
        version=cfg.app_version,
        description=(
            "Backend API for AI-Powered Python Smart Keyboard and Coding Companion. "
            "Swagger UI is available at /docs."
        ),
        docs_url="/docs",
        redoc_url="/redoc",
        openapi_url="/openapi.json",
        lifespan=lifespan,
    )

    # Restrict CORS to explicit local development origins and unpacked Chrome extensions.
    application.add_middleware(
        CORSMiddleware,
        allow_origins=cfg.allowed_origins,
        allow_origin_regex=r"^chrome-extension://[a-p]{32}$",
        allow_credentials=False,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Accept"],
    )

    @application.middleware("http")
    async def request_size_guard(request: Request, call_next):
        content_length = request.headers.get("content-length")
        if content_length:
            try:
                if int(content_length) > cfg.max_request_body_bytes:
                    return JSONResponse(
                        status_code=status.HTTP_413_CONTENT_TOO_LARGE,
                        content={
                            "error": "request_too_large",
                            "message": "Request body exceeds the configured maximum size.",
                        },
                    )
            except ValueError:
                pass
        return await call_next(request)

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        _request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            content={
                "error": "validation_error",
                "message": "Invalid request payload.",
                "details": jsonable_encoder(exc.errors()),
            },
        )

    @application.exception_handler(StarletteHTTPException)
    async def http_exception_handler(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": "http_error",
                "message": str(exc.detail),
            },
        )

    @application.exception_handler(GeminiClientError)
    async def gemini_exception_handler(_request: Request, exc: GeminiClientError) -> JSONResponse:
        logger.warning("Gemini client error (%s): %s", exc.error_code, exc.message)
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": exc.error_code,
                "message": exc.message,
            },
        )

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(_request: Request, exc: Exception) -> JSONResponse:
        logger.exception("Unhandled backend error: %s", type(exc).__name__)
        return JSONResponse(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            content={
                "error": "internal_server_error",
                "message": "An unexpected internal error occurred.",
            },
        )

    def _execution_disabled_message() -> str:
        return (
            "Code execution is disabled by backend configuration. "
            "Set VALIDATOR_ENABLE_SUBPROCESS_EXECUTION=true to enable controlled test execution."
        )

    @application.get("/health", response_model=HealthResponse, tags=["System"])
    async def health_check() -> HealthResponse:
        """Return backend health status and application version."""
        return HealthResponse(
            status="ok",
            app_name=cfg.app_name,
            version=cfg.app_version,
            environment=cfg.app_env,
        )

    @application.get("/api/v1/status", response_model=StatusResponse, tags=["System"])
    async def get_status() -> StatusResponse:
        """Return backend availability and sanitized configuration status (no secrets)."""
        return StatusResponse(
            available=True,
            version=cfg.app_version,
            environment=cfg.app_env,
            ai_configured=cfg.ai_configured,
            ai_provider=cfg.ai_provider,
            ai_model=cfg.ai_model,
            validator_execution_enabled=cfg.validator_enable_subprocess_execution,
            cors_origins_count=len(cfg.allowed_origins),
        )

    @application.post("/api/v1/analyze", response_model=AnalyzeResponse, tags=["Companion"])
    async def analyze_question(payload: AnalyzeRequest) -> AnalyzeResponse:
        """Analyze a Python programming question using the Gemini AI analyzer."""
        logger.info("Analyze request: question_len=%d", len(payload.question))
        return await run_question_analysis(payload.question, ai_client)

    @application.post("/api/v1/generate", response_model=GenerateResponse, tags=["Companion"])
    async def generate_code(payload: GenerateRequest) -> GenerateResponse:
        """Generate Python 3 code/explanations or mode-specific code fragments using Gemini."""
        logger.info(
            "Generate request: mode=%s existing_code_len=%d cursor_row=%s",
            payload.mode,
            len(payload.existing_code or ""),
            payload.cursor_row,
        )
        result = await generate_python_solution(
            payload.question,
            ai_client,
            analysis=payload.analysis,
            mode=payload.mode,
            existing_code=payload.existing_code,
            cursor_row=payload.cursor_row,
            cursor_column=payload.cursor_column,
            challenge_template=payload.challenge_template,
            blank_count=payload.blank_count,
        )
        logger.info(
            "Generate response: completion_mode=%s insertion_row=%s code_len=%d syntax_valid=%s",
            result.completion_mode,
            result.insertion_row,
            len(result.code),
            result.syntax_valid,
        )
        return result

    @application.post("/api/v1/prep", response_model=PrepResponse, tags=["Companion"])
    async def prepare_dc_dt(payload: PrepRequest) -> PrepResponse:
        """DC/DT exam preparation: concepts, hints, similar practice questions and syntax help.

        Never returns a complete solution for the submitted question and never
        answers/submits live graded assessments.
        """
        logger.info(
            "Prep request: question_len=%d code_len=%d focus=%s",
            len(payload.question),
            len(payload.code or ""),
            payload.focus,
        )
        return await prepare_exam_topic(
            payload.question,
            ai_client,
            code=payload.code,
            focus=payload.focus,
        )

    @application.post("/api/v1/validate", response_model=ValidateResponse, tags=["Validator"])
    async def validate_code(payload: ValidateRequest) -> ValidateResponse:
        """Validate Python 3 syntax statically using AST parsing (no code execution)."""
        return validate_python_syntax(
            payload.code,
            max_code_length=cfg.validator_max_code_length,
        )

    @application.post("/api/v1/test", response_model=TestRunResponse, tags=["Validator"])
    async def test_code(payload: TestRunRequest) -> TestRunResponse:
        """Execute Python 3 code in a controlled subprocess with timeouts and output limits."""
        if not cfg.validator_enable_subprocess_execution:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=_execution_disabled_message(),
            )
        timeout = payload.timeout_seconds or cfg.validator_timeout_seconds
        return await run_in_threadpool(
            run_controlled_test,
            payload.code,
            stdin_data=payload.stdin_data,
            expected_output=payload.expected_output,
            timeout_seconds=timeout,
            max_output_bytes=cfg.validator_max_output_bytes,
            max_code_length=cfg.validator_max_code_length,
        )

    @application.post("/api/v1/verify", response_model=VerifyResponse, tags=["Validator"])
    async def verify_code(payload: VerifyRequest) -> VerifyResponse:
        """Run the validation pipeline: AST syntax check, controlled test cases, optional AI repair."""
        resolved_cases = resolve_test_cases(payload.test_cases, payload.analysis)
        if resolved_cases and not cfg.validator_enable_subprocess_execution:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail=_execution_disabled_message(),
            )
        timeout = payload.timeout_seconds or cfg.validator_timeout_seconds
        logger.info(
            "Verify request: code_len=%d cases=%d improve=%s",
            len(payload.code),
            len(resolved_cases),
            payload.improve_on_failure,
        )
        return await verify_python_solution(
            payload.code,
            test_cases=payload.test_cases,
            analysis=payload.analysis,
            timeout_seconds=timeout,
            max_output_bytes=cfg.validator_max_output_bytes,
            max_code_length=cfg.validator_max_code_length,
            improve_on_failure=payload.improve_on_failure,
            question=payload.question,
            client=ai_client,
        )

    practice_editor_dir = Path(__file__).resolve().parent.parent / "practice-editor"
    if practice_editor_dir.is_dir():
        application.mount(
            "/practice-editor",
            StaticFiles(directory=str(practice_editor_dir), html=True),
            name="practice-editor",
        )

    return application


app = create_app()
