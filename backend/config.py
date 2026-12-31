"""Backend configuration loaded strictly from environment variables."""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import List

from dotenv import load_dotenv

from backend.ai.gemini_client import PLACEHOLDER_KEY_VALUES

PROJECT_ROOT = Path(__file__).resolve().parent.parent
load_dotenv(PROJECT_ROOT / ".env")

DEFAULT_LOCAL_ORIGINS: tuple[str, ...] = (
    "http://127.0.0.1:5500",
    "http://localhost:5500",
    "http://127.0.0.1:8000",
    "http://localhost:8000",
)


def _parse_bool(value: str | None, default: bool = False) -> bool:
    if value is None:
        return default
    return value.strip().lower() in {"1", "true", "yes", "on"}


def _parse_origins(raw: str | None) -> List[str]:
    if not raw:
        return list(DEFAULT_LOCAL_ORIGINS)
    origins: List[str] = []
    for item in raw.split(","):
        cleaned = item.strip().rstrip("/")
        # Never allow unrestricted wildcard origins or placeholder extension IDs
        if not cleaned or cleaned == "*" or "YOUR_EXTENSION_ID_PLACEHOLDER" in cleaned:
            continue
        if cleaned not in origins:
            origins.append(cleaned)
    return origins or list(DEFAULT_LOCAL_ORIGINS)


def _resolve_gemini_api_key() -> str:
    return os.getenv("GEMINI_API_KEY") or os.getenv("AI_API_KEY") or ""


def _resolve_gemini_model() -> str:
    model = os.getenv("GEMINI_MODEL") or os.getenv("AI_MODEL") or "gemini-3.5-flash-lite"
    if model.strip().lower() in {"", "your_model_name_placeholder", "unconfigured"}:
        return "gemini-3.5-flash-lite"
    return model.strip()


@dataclass(frozen=True)
class Settings:
    """Application settings sourced from environment variables."""

    app_name: str = "PyKey Companion API"
    app_version: str = "0.7.0"
    app_env: str = field(default_factory=lambda: os.getenv("APP_ENV", "development"))
    app_debug: bool = field(default_factory=lambda: _parse_bool(os.getenv("APP_DEBUG"), False))
    app_host: str = field(default_factory=lambda: os.getenv("APP_HOST", "127.0.0.1"))
    app_port: int = field(default_factory=lambda: int(os.getenv("APP_PORT", "8000")))
    allowed_origins: List[str] = field(
        default_factory=lambda: _parse_origins(os.getenv("ALLOWED_ORIGINS"))
    )
    ai_provider: str = field(default_factory=lambda: os.getenv("AI_PROVIDER", "gemini"))
    gemini_model: str = field(default_factory=_resolve_gemini_model)
    gemini_timeout_seconds: float = field(
        default_factory=lambda: float(
            os.getenv("GEMINI_TIMEOUT_SECONDS") or os.getenv("AI_REQUEST_TIMEOUT_SECONDS") or "30"
        )
    )
    gemini_max_output_tokens: int = field(
        default_factory=lambda: int(
            os.getenv("GEMINI_MAX_OUTPUT_TOKENS") or os.getenv("AI_MAX_OUTPUT_TOKENS") or "2048"
        )
    )
    _gemini_api_key: str = field(default_factory=_resolve_gemini_api_key, repr=False)
    validator_enable_subprocess_execution: bool = field(
        default_factory=lambda: _parse_bool(
            os.getenv("VALIDATOR_ENABLE_SUBPROCESS_EXECUTION"), False
        )
    )
    log_level: str = field(default_factory=lambda: (os.getenv("LOG_LEVEL") or "info").upper())
    max_request_body_bytes: int = field(
        default_factory=lambda: int(os.getenv("MAX_REQUEST_BODY_BYTES", "2000000"))
    )
    validator_timeout_seconds: float = field(
        default_factory=lambda: float(os.getenv("VALIDATOR_TIMEOUT_SECONDS", "3"))
    )
    validator_max_output_bytes: int = field(
        default_factory=lambda: int(os.getenv("VALIDATOR_MAX_OUTPUT_BYTES", "65536"))
    )
    validator_max_code_length: int = field(
        default_factory=lambda: int(os.getenv("VALIDATOR_MAX_CODE_LENGTH", "20000"))
    )

    @property
    def ai_model(self) -> str:
        """Alias for active AI model name."""
        return self.gemini_model

    @property
    def gemini_api_key(self) -> str:
        """Return the configured Gemini API key (backend internal use only)."""
        return self._gemini_api_key

    @property
    def ai_configured(self) -> bool:
        """Return True only when a non-placeholder Gemini API key is set."""
        return self._gemini_api_key.strip().lower() not in PLACEHOLDER_KEY_VALUES


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()

