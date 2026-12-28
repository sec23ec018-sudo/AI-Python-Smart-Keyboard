# User Stories

**Product:** AI-Powered Python Smart Keyboard and Coding Companion
**Status:** Baseline Backlog — Milestone 1
**Last Updated:** 2026-12-28

---

## Personas

- **Learner:** A student or self-taught coder solving Python practice problems locally.
- **Developer:** A programmer quickly prototyping and verifying Python helper functions.
- **Maintainer / Security Reviewer:** A contributor verifying secret hygiene, code safety, and compliance boundaries.

---

## Epic 1 — Extension Interface & Connectivity (Milestone 2)

- **US-1.1:** As a **Learner**, I want to open the Chrome Extension popup/side panel and immediately see whether the local backend is reachable, so that I know if AI features are ready before submitting a problem.
- **US-1.2:** As a **Learner**, I want a clear input area for a Python problem statement and tabs/sections for Analysis, Code, Explanation, and Validation, so that I can follow a structured coding workflow.
- **US-1.3:** As a **Security Reviewer**, I want the extension to contain zero API keys or hardcoded credentials, so that client inspection never exposes secrets.

**Key Acceptance Criteria:**
- Unpacked extension loads cleanly in Chrome with Manifest V3 and minimal permissions.
- Displays clear offline/error feedback when the backend is unavailable.
- No secret strings or external LLM provider URLs appear in `extension/`.

---

## Epic 2 — Backend Foundation (Milestone 3)

- **US-2.1:** As a **Developer**, I want a local FastAPI backend with a `/health` endpoint and typed schemas, so that the extension and practice editor share a reliable contract.
- **US-2.2:** As a **Maintainer**, I want all settings and secrets loaded from environment variables (`.env`), so that configuration stays out of source control.
- **US-2.3:** As a **Security Reviewer**, I want CORS restricted to an explicit `ALLOWED_ORIGINS` allowlist, so that arbitrary websites cannot call the local backend.

**Key Acceptance Criteria:**
- `GET /health` returns HTTP 200 without leaking sensitive configuration.
- Requests from disallowed origins are blocked by CORS policy.
- Missing optional keys degrade gracefully with informative errors on AI endpoints.

---

## Epic 3 — AI Question Analyzer (Milestone 4)

- **US-3.1:** As a **Learner**, I want to submit a Python problem description and receive a structured breakdown (goal, input/output format, constraints, edge cases, recommended approach), so that I understand the problem before reading code.
- **US-3.2:** As a **Learner**, I want vague or empty prompts to return helpful validation errors rather than confusing AI hallucinations.

**Key Acceptance Criteria:**
- Response follows a documented Pydantic schema.
- Handles AI timeouts and provider errors cleanly with user-friendly messages.

---

## Epic 4 — Python Code Generator & Explanations (Milestone 5)

- **US-4.1:** As a **Learner**, I want a clean Python solution accompanied by a plain-English explanation and time/space complexity notes, so that I learn *why* the code works.
- **US-4.2:** As a **Developer**, I want generated code separated cleanly from prose explanation, so that I can validate and insert only the Python code.

**Key Acceptance Criteria:**
- Output distinguishes Python code, explanation, and complexity summary.
- Generated code length obeys configured payload limits.

---

## Epic 5 — Syntax Validation & Controlled Test Execution (Milestone 6)

- **US-5.1:** As a **Developer**, I want every generated or edited snippet checked for Python syntax errors via AST parsing, so that broken code is caught immediately.
- **US-5.2:** As a **Learner**, I want to run sample test cases against generated code and view pass/fail results, truncated output, and execution time.
- **US-5.3:** As a **Security Reviewer**, I want untrusted code executed only inside a restricted environment with no inherited `.env` secrets, hard timeouts, and output/memory caps, so that infinite loops or dangerous code cannot compromise the host.

**Key Acceptance Criteria:**
- Infinite-loop test cases terminate promptly at the configured timeout.
- Excessive stdout/stderr is truncated at the configured byte cap.
- Execution subprocess environment does not include `AI_API_KEY` or host secrets.

---

## Epic 6 — Local Practice Editor & Visible Smart-Keyboard Controls (Milestone 7)

- **US-6.1:** As a **Learner**, I want a local Python practice editor where I can test the smart-keyboard workflow without touching any third-party site.
- **US-6.2:** As a **Learner**, I want visible **Start**, **Pause**, **Resume**, **Stop**, and **Clear** controls plus a clear status badge whenever code is being inserted, so that automation stays completely transparent and under my direct control.
- **US-6.3:** As a **Learner**, I want the ability to review and edit inserted code inside the practice editor before running validation.

**Key Acceptance Criteria:**
- All smart-keyboard actions require explicit user initiation.
- Active state indicator is visibly displayed throughout insertion.
- No stealth or human-mimicry anti-detection mechanisms exist.

---

## Epic 7 — Authorized Editor Integration (Milestone 8)

- **US-7.1:** As a **Developer**, I want optional integration with external editors *only* when those platforms are explicitly allowlisted and permit assistance under their rules and my authorization.
- **US-7.2:** As a **Security Reviewer**, I want the extension to refuse integration on non-allowlisted origins and never attempt to bypass copy/paste restrictions or anti-cheating controls.

**Key Acceptance Criteria:**
- Integration checks an explicit authorized origin allowlist.
- No code bypasses clipboard blocks, proctoring, or monitoring mechanisms.

---

## Epic 8 — Quality, Security & Local Analytics (Milestones 9–10)

- **US-8.1:** As a **Maintainer**, I want end-to-end tests and security checks covering secret hygiene, CORS, timeout enforcement, and extension-to-backend flows, so that regressions are caught before release.
- **US-8.2:** As a **Learner**, I want optional local-only analytics (disabled by default) showing my practice counts and validation pass rate without sending personal data externally.
- **US-8.3:** As a **New Contributor**, I want up-to-date setup, architecture, and testing documentation, so that I can run and verify the entire project smoothly.
