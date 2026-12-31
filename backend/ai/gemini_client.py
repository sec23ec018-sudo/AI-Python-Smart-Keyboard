"""Secure Gemini API HTTP client for backend-only AI requests."""

from __future__ import annotations

import asyncio
import json
import re
from typing import Any, Dict, List, Optional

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


def _extract_first_json_object(text: str) -> Optional[str]:
    """Return the first balanced JSON object embedded in text, if any."""
    start = text.find("{")
    if start == -1:
        return None
    depth = 0
    in_string = False
    escaped = False
    for idx in range(start, len(text)):
        ch = text[idx]
        if in_string:
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[start : idx + 1]
    return None


def _collect_text_parts(content: Dict[str, Any]) -> List[str]:
    parts = content.get("parts")
    if not isinstance(parts, list):
        return []
    collected: List[str] = []
    for part in parts:
        if not isinstance(part, dict):
            continue
        text = part.get("text")
        if isinstance(text, str) and text.strip():
            collected.append(text)
    return collected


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
        max_retries: int = 2,
        retry_backoff_seconds: float = 0.25,
    ) -> None:
        self._api_key = api_key.strip()
        self.model = model.strip() or "gemini-2.5-flash"
        self.timeout_seconds = timeout_seconds
        self.max_output_tokens = max_output_tokens
        self._transport = transport
        self.max_retries = max(0, int(max_retries))
        self.retry_backoff_seconds = max(0.0, float(retry_backoff_seconds))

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

        last_error: Optional[GeminiClientError] = None
        attempts = self.max_retries + 1
        for attempt in range(attempts):
            try:
                return await self._request_once(url, headers, body)
            except GeminiRateLimitError as exc:
                last_error = exc
            except GeminiTimeoutError as exc:
                last_error = exc
            except GeminiAPIError as exc:
                # Authentication and client errors should not be retried.
                if exc.message.startswith("Gemini API authentication failed") or "HTTP 4" in exc.message:
                    raise
                last_error = exc
            if attempt < attempts - 1 and self.retry_backoff_seconds > 0:
                await asyncio.sleep(self.retry_backoff_seconds * (2**attempt))

        assert last_error is not None
        raise last_error

    async def _request_once(
        self, url: str, headers: Dict[str, str], body: Dict[str, Any]
    ) -> Dict[str, Any]:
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
        candidates = payload.get("candidates") if isinstance(payload, dict) else None
        if not isinstance(candidates, list) or not candidates:
            raise GeminiResponseError("Gemini response contained no candidates.")

        first_candidate = candidates[0]
        if not isinstance(first_candidate, dict):
            raise GeminiResponseError("Gemini candidate entry had unexpected format.")

        content = first_candidate.get("content")
        if not isinstance(content, dict):
            block_reason = first_candidate.get("finishReason")
            if isinstance(block_reason, str) and block_reason.upper() in {"SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT"}:
                raise GeminiResponseError("Gemini blocked the response for safety reasons.")
            raise GeminiResponseError("Gemini candidate missing content.")

        text_parts = _collect_text_parts(content)
        if not text_parts:
            raise GeminiResponseError("Gemini candidate content contained no usable text.")

        raw_text = "\n".join(text_parts).strip()
        cleaned = _strip_markdown_fences(raw_text)
        parsed: Any = None
        try:
            parsed = json.loads(cleaned)
        except ValueError:
            candidate_json = _extract_first_json_object(cleaned)
            if candidate_json:
                try:
                    parsed = json.loads(candidate_json)
                except ValueError:
                    parsed = None
            if parsed is None:
                raise GeminiResponseError("Gemini output text was not valid JSON.")

        if not isinstance(parsed, dict):
            raise GeminiResponseError("Gemini JSON output must be a JSON object.")
        return parsed
