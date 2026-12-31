"""Automated solution verification pipeline (syntax -> controlled test cases -> optional AI repair)."""

from __future__ import annotations

import asyncio
from typing import Any, Dict, List, Optional

from backend.ai.code_generator import improve_python_solution
from backend.ai.gemini_client import GeminiClient, GeminiClientError
from backend.ai.schemas import AnalyzeResponse
from backend.validator.schemas import (
    TestCaseInput,
    TestCaseResult,
    VerifyResponse,
)
from backend.validator.syntax_validator import validate_python_syntax
from backend.validator.test_runner import SECURITY_NOTICE, run_controlled_test


def resolve_test_cases(
    explicit_cases: Optional[List[TestCaseInput]],
    analysis: Optional[AnalyzeResponse],
) -> List[TestCaseInput]:
    """Return explicit test cases, or fall back to AI-extracted sample test cases."""
    cases: List[TestCaseInput] = []
    for idx, case in enumerate(explicit_cases or []):
        cases.append(
            TestCaseInput(
                name=(case.name or f"Case {idx + 1}").strip() or f"Case {idx + 1}",
                stdin=case.stdin or "",
                expected_output=case.expected_output,
            )
        )
    if cases:
        return cases
    if analysis and analysis.sample_test_cases:
        for idx, sample in enumerate(analysis.sample_test_cases):
            cases.append(
                TestCaseInput(
                    name=sample.name or f"Sample {idx + 1}",
                    stdin=sample.stdin or "",
                    expected_output=sample.expected_output,
                )
            )
    return cases


def _run_cases_sync(
    code: str,
    cases: List[TestCaseInput],
    *,
    timeout_seconds: float,
    max_output_bytes: int,
    max_code_length: int,
) -> List[TestCaseResult]:
    results: List[TestCaseResult] = []
    for case in cases:
        run = run_controlled_test(
            code,
            stdin_data=case.stdin,
            expected_output=case.expected_output,
            timeout_seconds=timeout_seconds,
            max_output_bytes=max_output_bytes,
            max_code_length=max_code_length,
        )
        results.append(
            TestCaseResult(
                name=case.name or "Case",
                stdin=case.stdin,
                expected_output=case.expected_output,
                status=run.status,
                passed=run.passed,
                actual_output=run.actual_output,
                stderr=run.stderr,
                output_truncated=run.output_truncated,
                execution_time_ms=run.execution_time_ms,
            )
        )
    return results


def _summarize(
    results: List[TestCaseResult],
) -> Dict[str, Any]:
    passed = sum(1 for r in results if r.status == "passed")
    total = len(results)
    verified = total > 0 and passed == total
    if verified:
        message = f"All {total} test case(s) passed in the controlled runner."
        status = "verified"
    else:
        failed = total - passed
        failures = [r.name for r in results if r.status != "passed"]
        message = (
            f"{passed}/{total} test case(s) passed; {failed} failed "
            f"({', '.join(failures[:5])}{'...' if len(failures) > 5 else ''})."
        )
        status = "failed"
    return {
        "passed_cases": passed,
        "failed_cases": total - passed,
        "total_cases": total,
        "verified": verified,
        "status": status,
        "message": message,
    }


def _failure_feedback(results: List[TestCaseResult]) -> List[Dict[str, Any]]:
    feedback: List[Dict[str, Any]] = []
    for result in results:
        if result.status == "passed":
            continue
        feedback.append(
            {
                "name": result.name,
                "stdin": result.stdin,
                "expected_output": result.expected_output,
                "actual_output": result.actual_output,
                "status": result.status,
                "stderr": result.stderr,
            }
        )
    return feedback


async def verify_python_solution(
    code: str,
    *,
    test_cases: Optional[List[TestCaseInput]] = None,
    analysis: Optional[AnalyzeResponse] = None,
    timeout_seconds: float = 3.0,
    max_output_bytes: int = 65536,
    max_code_length: int = 20000,
    improve_on_failure: bool = False,
    question: Optional[str] = None,
    client: Optional[GeminiClient] = None,
) -> VerifyResponse:
    """Verify syntax, execute test cases in the controlled runner, and optionally repair failures."""
    cases = resolve_test_cases(test_cases, analysis)
    syntax = validate_python_syntax(code, max_code_length=max_code_length)

    if not syntax.valid:
        return VerifyResponse(
            code=code,
            original_code=code,
            improved=False,
            attempts=1,
            syntax_valid=False,
            syntax_message=syntax.message,
            verified=False,
            status="syntax_error",
            message=f"Syntax validation failed: {syntax.message}",
            total_cases=len(cases),
            passed_cases=0,
            failed_cases=len(cases),
            results=[],
            security_notice=SECURITY_NOTICE,
        )

    if not cases:
        return VerifyResponse(
            code=code,
            original_code=code,
            improved=False,
            attempts=1,
            syntax_valid=True,
            syntax_message=syntax.message,
            verified=False,
            status="no_test_cases",
            message=(
                "Python syntax is valid, but no test cases were provided, so the solution "
                "has NOT been execution-verified."
            ),
            total_cases=0,
            passed_cases=0,
            failed_cases=0,
            results=[],
            security_notice=SECURITY_NOTICE,
        )

    results = await asyncio.to_thread(
        _run_cases_sync,
        code,
        cases,
        timeout_seconds=timeout_seconds,
        max_output_bytes=max_output_bytes,
        max_code_length=max_code_length,
    )
    summary = _summarize(results)
    response = VerifyResponse(
        code=code,
        original_code=code,
        improved=False,
        attempts=1,
        syntax_valid=True,
        syntax_message=syntax.message,
        verified=summary["verified"],
        status=summary["status"],
        message=summary["message"],
        total_cases=summary["total_cases"],
        passed_cases=summary["passed_cases"],
        failed_cases=summary["failed_cases"],
        results=results,
        security_notice=SECURITY_NOTICE,
    )

    if response.verified or not improve_on_failure:
        return response

    if not question or not (question or "").strip():
        response.improvement_note = (
            "Improvement requested but no original question was supplied; skipped AI repair."
        )
        return response
    if client is None:
        response.improvement_note = "Improvement requested but no AI client is available."
        return response

    feedback = _failure_feedback(results)
    try:
        improved = await improve_python_solution(
            question,
            code,
            client,
            test_feedback=feedback,
            analysis=analysis,
        )
    except GeminiClientError as exc:
        response.improvement_note = f"AI improvement attempt failed: {exc.message}"
        return response

    improved_results = await asyncio.to_thread(
        _run_cases_sync,
        improved.code,
        cases,
        timeout_seconds=timeout_seconds,
        max_output_bytes=max_output_bytes,
        max_code_length=max_code_length,
    )
    improved_summary = _summarize(improved_results)
    improved_syntax = validate_python_syntax(improved.code, max_code_length=max_code_length)
    return VerifyResponse(
        code=improved.code,
        original_code=code,
        improved=improved.code != code,
        attempts=2,
        syntax_valid=improved_syntax.valid,
        syntax_message=improved_syntax.message,
        verified=improved_summary["verified"],
        status=improved_summary["status"],
        message=(
            f"AI improvement attempt applied. {improved_summary['message']}"
        ),
        total_cases=improved_summary["total_cases"],
        passed_cases=improved_summary["passed_cases"],
        failed_cases=improved_summary["failed_cases"],
        results=improved_results,
        improvement_note=(
            "The AI-proposed corrected solution was re-verified against the same test cases."
            if improved_summary["verified"]
            else "The AI-proposed corrected solution did not pass all test cases."
        ),
        security_notice=SECURITY_NOTICE,
    )
