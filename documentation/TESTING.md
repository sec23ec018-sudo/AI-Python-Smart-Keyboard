# Testing Strategy

**Product:** AI-Powered Python Smart Keyboard and Coding Companion
**Status:** Baseline Strategy — Milestone 1
**Last Updated:** 2026-12-28

---

## 1. Testing Principles

1. **Test progressively by milestone:** Every milestone adds targeted verification for the code introduced in that milestone.
2. **Never claim unverified behavior:** Only mark a milestone complete in `PROGRESS.md` after running and recording exact verification results.
3. **Security & boundary tests are first-class:** Secret leakage, CORS enforcement, restricted code execution limits, and authorized-origin guards are tested alongside functional paths.
4. **Offline-friendly unit tests:** Backend/AI unit tests mock external AI providers so CI and local checks run deterministically without burning API quota or requiring live keys.

---

## 2. Test Layers

| Layer | Scope | Planned Tools | Target Milestones |
| --- | --- | --- | --- |
| **Structure & Static Checks** | Directory layout, docs presence, `.gitignore` rules, secret scanning, syntax/linting | PowerShell checks, `ruff` / `python -m py_compile` (later) | M1–M10 |
| **Unit Tests** | Config loader, Pydantic schemas, prompt formatting, response parsing, AST validator, DB repositories | `pytest`, `unittest.mock` | M3–M6, M9 |
| **Security & Sandbox Tests** | Subprocess timeout enforcement, output truncation, env var stripping, path/input limits, secret scan in `extension/` | `pytest` + negative test payloads | M6, M9 |
| **API Integration Tests** | FastAPI routes (`/health`, `/api/analyze`, `/api/generate`, `/api/validate/*`), CORS headers, error codes | `pytest` + FastAPI `TestClient` / `httpx` | M3–M6, M9 |
| **UI & Practice Editor Tests** | Extension loading (Manifest V3), backend status display, visible smart-keyboard controls (Start/Pause/Resume/Stop) | Manual checklist + E2E browser verification | M2, M7, M9 |
| **Authorized Origin Tests** | Allowlist enforcement, refusal on unauthorized origins, absence of bypass logic | Automated check + manual verification | M8–M9 |

---

## 3. Milestone 1 Verification Checklist (Current)

- [ ] Required directories exist:
  - `extension/`
  - `backend/ai/`
  - `backend/validator/`
  - `backend/database/`
  - `practice-editor/`
  - `documentation/`
- [ ] Core files exist and are non-empty:
  - `README.md`
  - `documentation/PRD.md`
  - `documentation/SYSTEM_ARCHITECTURE.md`
  - `documentation/USER_STORIES.md`
  - `documentation/TESTING.md`
  - `.gitignore`
  - `.env.example`
  - `PROGRESS.md`
- [ ] `.env.example` contains placeholder values only (no real API keys or secrets).
- [ ] No application functionality or unnecessary dependencies were added in Milestone 1.
- [ ] No existing files were deleted or overwritten destructively.
- [ ] No git commits or pushes were performed.

---

## 4. Planned Critical Test Scenarios (Milestones 2–9)

### Security & Privacy
- **Secret isolation:** Verify `extension/` and `practice-editor/` contain no API keys, bearer tokens, or direct external LLM endpoints.
- **CORS enforcement:** Requests with disallowed `Origin` headers receive no permissive `Access-Control-Allow-Origin` header.
- **Validator environment isolation:** A test snippet inspecting `os.environ` inside the restricted runner must not see `AI_API_KEY` or host secrets.
- **Infinite loop protection:** `while True: pass` terminates within `VALIDATOR_TIMEOUT_SECONDS` and reports a timeout error.
- **Output bomb protection:** Generating output exceeding `VALIDATOR_MAX_OUTPUT_BYTES` is safely capped/truncated.
- **Syntax error rejection:** Malformed Python returns structured syntax diagnostics (line, column, message) without executing the code.
- **Payload limit enforcement:** Oversized prompts or code snippets exceeding `VALIDATOR_MAX_CODE_LENGTH` return HTTP 400/413/422 cleanly.

### Compliance & UX Transparency
- **Visible indicator:** Starting smart-keyboard insertion in `practice-editor/` immediately shows an active state indicator.
- **User interruption:** Clicking Pause, Stop, or Clear halts insertion immediately with predictable editor state.
- **Origin guard (M8):** Non-allowlisted third-party URLs are declined cleanly without injection or fallback bypass attempts.

### Reliability & Error Handling
- **Backend offline:** Extension shows a clear connection error state rather than silent failure or uncaught console exceptions.
- **AI provider timeout/failure:** Backend returns a sanitized error response with appropriate HTTP status and logs no sensitive credentials.
- **Malformed AI response:** Parser validates structure and rejects/reports unexpected formats gracefully.

---

## 5. Recording Verification Results

After each milestone, record in `PROGRESS.md` and the milestone report:
1. Exact commands executed.
2. Summary of pass/fail results.
3. Any known issues, limitations, or deferred checks.
