"""FastAPI backend for PyKey Companion (Milestone 4: AI Question Analyzer)."""

from __future__ import annotations

import logging
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend.ai.code_generator import generate_python_solution
from backend.ai.gemini_client import GeminiClient, GeminiClientError
from backend.ai.question_analyzer import analyze_question as run_question_analysis
from backend.ai.schemas import (
    AnalyzeRequest,
    AnalyzeResponse,
    GenerateRequest,
    GenerateResponse,
)
from backend.config import Settings, get_settings
from backend.validator.schemas import (
    TestRunRequest,
    TestRunResponse,
    ValidateRequest,
    ValidateResponse,
)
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


def create_app(
    settings: Optional[Settings] = None,
    gemini_client: Optional[GeminiClient] = None,
) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    cfg = settings or get_settings()
    ai_client = gemini_client or GeminiClient(
        api_key=cfg.gemini_api_key,
        model=cfg.gemini_model,
        timeout_seconds=cfg.gemini_timeout_seconds,
        max_output_tokens=cfg.gemini_max_output_tokens,
    )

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
        return await run_question_analysis(payload.question, ai_client)

    @application.post("/api/v1/generate", response_model=GenerateResponse, tags=["Companion"])
    async def generate_code(payload: GenerateRequest) -> GenerateResponse:
        """Generate Python 3 source code and explanations using Gemini."""
        return await generate_python_solution(
            payload.question,
            ai_client,
            analysis=payload.analysis,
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

    practice_editor_dir = Path(__file__).resolve().parent.parent / "practice-editor"
    if practice_editor_dir.is_dir():
        application.mount(
            "/practice-editor",
            StaticFiles(directory=str(practice_editor_dir), html=True),
            name="practice-editor",
        )

    return application


app = create_app()
