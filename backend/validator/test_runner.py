"""Controlled subprocess Python test runner with timeouts and output limits.

Security note:
Subprocess isolation (`python -I`), stripped environment variables, temporary
directories, and wall-clock timeouts reduce risk for local educational testing,
but they are NOT a complete OS/container security sandbox.
"""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Dict, Optional, Tuple

from backend.validator.schemas import TestRunResponse
from backend.validator.syntax_validator import validate_python_syntax

SECURITY_NOTICE = (
    "Executed in an isolated temporary subprocess with timeout and output limits. "
    "Subprocess isolation and timeouts are not a complete security sandbox."
)


def _sanitized_env() -> Dict[str, str]:
    """Build a minimal environment that never exposes backend/server secrets."""
    env: Dict[str, str] = {
        "PYTHONIOENCODING": "utf-8",
        "PYTHONDONTWRITEBYTECODE": "1",
    }
    if os.name == "nt" and "SYSTEMROOT" in os.environ:
        env["SYSTEMROOT"] = os.environ["SYSTEMROOT"]
    return env


def _truncate_text(text: str, max_bytes: int) -> Tuple[str, bool]:
    encoded = text.encode("utf-8", errors="replace")
    if len(encoded) <= max_bytes:
        return text, False
    truncated = encoded[:max_bytes].decode("utf-8", errors="ignore")
    return truncated, True


def _normalize_output(text: str) -> str:
    return text.replace("\r\n", "\n").rstrip()


def _terminate_process_tree(proc: subprocess.Popen) -> None:
    """Best-effort termination of the subprocess (and its children) after a timeout."""
    try:
        if os.name == "nt":
            subprocess.run(
                ["taskkill", "/F", "/T", "/PID", str(proc.pid)],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=5,
                check=False,
            )
        else:
            try:
                os.killpg(os.getpgid(proc.pid), signal.SIGKILL)
            except Exception:
                proc.kill()
    except Exception:
        try:
            proc.kill()
        except Exception:
            pass
    try:
        if proc.poll() is None:
            proc.kill()
    except Exception:
        pass


def run_controlled_test(
    code: str,
    *,
    stdin_data: str = "",
    expected_output: Optional[str] = None,
    timeout_seconds: float = 3.0,
    max_output_bytes: int = 65536,
    max_code_length: int = 20000,
) -> TestRunResponse:
    """Execute Python code in a temporary isolated subprocess with strict limits."""
    syntax_result = validate_python_syntax(code, max_code_length=max_code_length)
    if not syntax_result.valid:
        return TestRunResponse(
            status="syntax_error",
            passed=False if expected_output is not None else None,
            exit_code=None,
            actual_output="",
            expected_output=expected_output,
            stderr=syntax_result.message,
            output_truncated=False,
            execution_time_ms=0.0,
            security_notice=SECURITY_NOTICE,
        )

    effective_timeout = max(0.1, min(10.0, float(timeout_seconds)))
    start = time.perf_counter()

    with tempfile.TemporaryDirectory(prefix="pykey_test_") as tmp_dir:
        script_path = Path(tmp_dir) / "solution.py"
        script_path.write_text(code, encoding="utf-8")

        proc = subprocess.Popen(
            [sys.executable, "-I", str(script_path)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            cwd=tmp_dir,
            env=_sanitized_env(),
            text=True,
            encoding="utf-8",
            errors="replace",
            start_new_session=(os.name != "nt"),
        )

        try:
            raw_stdout, raw_stderr = proc.communicate(
                input=stdin_data,
                timeout=effective_timeout,
            )
            elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
            actual_out, out_trunc = _truncate_text(raw_stdout or "", max_output_bytes)
            err_out, err_trunc = _truncate_text(raw_stderr or "", max_output_bytes)
            truncated = out_trunc or err_trunc

            if proc.returncode != 0:
                return TestRunResponse(
                    status="runtime_error",
                    passed=False if expected_output is not None else None,
                    exit_code=proc.returncode,
                    actual_output=actual_out,
                    expected_output=expected_output,
                    stderr=err_out or f"Process exited with code {proc.returncode}.",
                    output_truncated=truncated,
                    execution_time_ms=elapsed_ms,
                    security_notice=SECURITY_NOTICE,
                )

            if expected_output is not None:
                is_match = _normalize_output(actual_out) == _normalize_output(expected_output)
                return TestRunResponse(
                    status="passed" if is_match else "failed",
                    passed=is_match,
                    exit_code=proc.returncode,
                    actual_output=actual_out,
                    expected_output=expected_output,
                    stderr=err_out,
                    output_truncated=truncated,
                    execution_time_ms=elapsed_ms,
                    security_notice=SECURITY_NOTICE,
                )

            return TestRunResponse(
                status="completed",
                passed=None,
                exit_code=proc.returncode,
                actual_output=actual_out,
                expected_output=None,
                stderr=err_out,
                output_truncated=truncated,
                execution_time_ms=elapsed_ms,
                security_notice=SECURITY_NOTICE,
            )

        except subprocess.TimeoutExpired:
            _terminate_process_tree(proc)
            try:
                partial_out, partial_err = proc.communicate(timeout=2.0)
            except subprocess.TimeoutExpired:
                proc.kill()
                partial_out, partial_err = "", ""
            elapsed_ms = round((time.perf_counter() - start) * 1000.0, 2)
            actual_out, out_trunc = _truncate_text(partial_out or "", max_output_bytes)
            err_out, err_trunc = _truncate_text(partial_err or "", max_output_bytes)
            timeout_msg = f"Execution timed out after {effective_timeout:.2f}s."
            combined_err = f"{err_out}\n{timeout_msg}".strip() if err_out else timeout_msg
            return TestRunResponse(
                status="timeout",
                passed=False if expected_output is not None else None,
                exit_code=None,
                actual_output=actual_out,
                expected_output=expected_output,
                stderr=combined_err,
                output_truncated=out_trunc or err_trunc,
                execution_time_ms=elapsed_ms,
                security_notice=SECURITY_NOTICE,
            )
