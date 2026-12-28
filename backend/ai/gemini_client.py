"""Secure Gemini API HTTP client for backend-only AI requests."""

from __future__ import annotations

import json
import re
from typing import Any, Dict, Optional

import httpx

PLACEHOLDER_KEY_VALUES: frozenset[str] = frozenset(
    {"", "your_api_key_placeholder", "your_gemini_api_key_placeholder", "placeholder", "changeme"}
)


class GeminiClientError(Exception):
    """Base exception for Gemini API client errors (never includes API keys)."""

    def __init__(self, message: str, *, status_code: int = 502, error_code: str = "gemini_error") -> None:
        super().__init__(message)
        self.message = message
        self.status_code = status_code
        self.error_code = error_code


class GeminiConfigurationError(GeminiClientError):
    """Raised when the Gemini API key is missing or still a placeholder."""

    def __init__(self, message: str = "Gemini API key is not configured on the backend.") -> None:
        super().__init__(message, status_code=503, error_code="ai_not_configured")


class GeminiRateLimitError(GeminiClientError):
    """Raised when Gemini returns HTTP 429 rate-limit exceeded."""

    def __init__(self, message: str = "Gemini API rate limit exceeded. Please retry shortly.") -> None:
        super().__init__(message, status_code=429, error_code="ai_rate_limited")


class GeminiTimeoutError(GeminiClientError):
    """Raised when the Gemini API request times out."""

    def __init__(self, message: str = "Gemini API request timed out.") -> None:
        super().__init__(message, status_code=504, error_code="ai_timeout")


class GeminiAPIError(GeminiClientError):
    """Raised for upstream Gemini HTTP or network errors."""

    def __init__(self, message: str = "Gemini API request failed.") -> None:
        super().__init__(message, status_code=502, error_code="ai_upstream_error")


class GeminiResponseError(GeminiClientError):
    """Raised when Gemini returns an empty or malformed JSON response."""

    def __init__(self, message: str = "Gemini returned an invalid or malformed response.") -> None:
        super().__init__(message, status_code=502, error_code="ai_invalid_response")


def _strip_markdown_fences(text: str) -> str:
    cleaned = text.strip()
    fence_match = re.match(r"^```(?:json)?\s*\n?(.*?)\n?```$", cleaned, re.DOTALL | re.IGNORECASE)
    if fence_match:
        return fence_match.group(1).strip()
    return cleaned


class GeminiClient:
    """Async Gemini REST client using backend-only credentials."""

    BASE_URL = "https://generativelanguage.googleapis.com/v1beta"

    def __init__(
        self,
        *,
        api_key: str,
        model: str = "gemini-2.5-flash",
        timeout_seconds: float = 30.0,
        max_output_tokens: int = 2048,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self._api_key = api_key.strip()
        self.model = model.strip() or "gemini-2.5-flash"
        self.timeout_seconds = timeout_seconds
        self.max_output_tokens = max_output_tokens
        self._transport = transport

    @property
    def is_configured(self) -> bool:
        return self._api_key.lower() not in PLACEHOLDER_KEY_VALUES

    async def generate_json(self, *, system_instruction: str, user_prompt: str) -> Dict[str, Any]:
        """Send a structured JSON generation request to Gemini and parse the JSON payload."""
        if not self.is_configured:
            raise GeminiConfigurationError()

        url = f"{self.BASE_URL}/models/{self.model}:generateContent"
        headers = {
            "Content-Type": "application/json",
            "x-goog-api-key": self._api_key,
        }
        body: Dict[str, Any] = {
            "systemInstruction": {
                "parts": [{"text": system_instruction}],
            },
            "contents": [
                {
                    "role": "user",
                    "parts": [{"text": user_prompt}],
                }
            ],
            "generationConfig": {
                "temperature": 0.2,
                "maxOutputTokens": self.max_output_tokens,
                "responseMimeType": "application/json",
            },
        }

        try:
            async with httpx.AsyncClient(
                timeout=self.timeout_seconds,
                transport=self._transport,
            ) as client:
                response = await client.post(url, headers=headers, json=body)
        except httpx.TimeoutException as exc:
            raise GeminiTimeoutError() from exc
        except httpx.HTTPError as exc:
            raise GeminiAPIError(f"Network error contacting Gemini API: {type(exc).__name__}") from exc

        if response.status_code == 429:
            raise GeminiRateLimitError()
        if response.status_code in (401, 403):
            raise GeminiAPIError("Gemini API authentication failed. Check backend GEMINI_API_KEY.")
        if response.status_code >= 400:
            raise GeminiAPIError(f"Gemini API returned HTTP {response.status_code}.")

        try:
            payload = response.json()
        except ValueError as exc:
            raise GeminiResponseError("Gemini API returned non-JSON HTTP body.") from exc

        return self._extract_json_text(payload)

    def _extract_json_text(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        candidates = payload.get("candidates")
        if not isinstance(candidates, list) or not candidates:
            raise GeminiResponseError("Gemini response contained no candidates.")

        first_candidate = candidates[0]
        if not isinstance(first_candidate, dict):
            raise GeminiResponseError("Gemini candidate entry had unexpected format.")

        content = first_candidate.get("content")
        if not isinstance(content, dict):
            raise GeminiResponseError("Gemini candidate missing content.")

        parts = content.get("parts")
        if not isinstance(parts, list) or not parts:
            raise GeminiResponseError("Gemini candidate content contained no parts.")

        raw_text = parts[0].get("text") if isinstance(parts[0], dict) else None
        if not isinstance(raw_text, str) or not raw_text.strip():
            raise GeminiResponseError("Gemini candidate part contained empty text.")

        cleaned = _strip_markdown_fences(raw_text)
        try:
            parsed = json.loads(cleaned)
        except ValueError as exc:
            raise GeminiResponseError("Gemini output text was not valid JSON.") from exc

        if not isinstance(parsed, dict):
            raise GeminiResponseError("Gemini JSON output must be a JSON object.")
        return parsed
