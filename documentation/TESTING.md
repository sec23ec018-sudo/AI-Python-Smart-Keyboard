# Testing Strategy & Verification Record

**Product:** PyKey Companion — AI-Powered Python Smart Keyboard and Coding Companion
**Status:** Implemented test suites + recorded verification (SkillRack-first hardening pass included)
**Last Updated:** 2027-01-01

---

## 1. Testing Principles

1. **Never claim unverified behavior:** A solution is described as *verified* only when the controlled runner executed test cases and every case passed. Otherwise the UI/banner says "Not verified" / "Not execution-verified".
2. **Security & boundary tests are first-class:** Secret leakage, CORS enforcement, execution limits, origin guards, and stale-state isolation are tested alongside functional paths.
3. **Offline-deterministic suites:** Backend AI tests use `httpx.MockTransport`; extension tests run in Node.js `vm` with DOM/chrome mocks. Live Gemini and live Chrome are verified separately and reported distinctly.
4. **Fix the cause, never weaken a test:** Existing assertions are preserved or strengthened; new regression tests accompany each fixed defect.

---

## 2. Test Layers & Suites

| Layer | Suite / Command | Scope |
| --- | --- | --- |
| Backend API & AI unit/integration | `pytest backend/tests/test_api.py` | Health/status, analyze/generate with mocked Gemini, malformed/incomplete/rate-limit/timeout/upstream errors, CORS, Swagger, fill-missing-lines de-duplication, edit mode, blank count mismatch, request validation, secret non-exposure. |
| Validator unit/API | `pytest backend/tests/test_validator.py` | AST validator valid/error/empty/oversized, `/validate`, `/test` pass/fail/runtime/timeout/truncation, env isolation, syntax-error short-circuit, invalid requests. |
| Generation modes & verification | `pytest backend/tests/test_modes_verify.py` | AI classification fields & normalization, error correction, debug mode, canonical `fill_in_the_blank` + placeholder validation, auto-mode resolver (AI-first), syntax repair pass, retry/embedded JSON extraction, `/verify` syntax error / no cases / pass / fail / timeout / runtime error / AI improvement / execution disabled / 413 body guard. |
| End-to-end & security | `pytest backend/tests/test_e2e_security.py` | analyze → generate → validate → test → practice editor; client files free of secrets; manifest host permissions local-only; `.env` gitignore & placeholder hygiene; request size limits. |
| Extension reliability | `node extension/tests/test_extension_reliability.js` | Unofficial localhost rejection, read-only rejection, character-for-character typing fidelity, pause/resume, detached-editor stop, background origin guard & health, tab refresh reset, synchronous Side Panel open, fill-missing-lines UI flow, storage restore race, auto-mode classification, ProgramID change invalidation, CHALLENGE_CHANGED invalidation. |
| SkillRack Ace adapter | `node extension/tests/test_skillrack_adapter.js` | Ace detection, unsupported editor detection, read/insert fidelity (tabs, newlines, quotes, brackets), duplicate typing prevention, reset restore, speeds, pause/resume/stop, editor destruction, SPA navigation, two-world bridge, question extraction & noise filtering, execution-result exclusion, missing-line insertion at position. |
| SkillRack Challenge adapter | `node extension/tests/test_skillrack_challenge_adapter.js` | MFIB blank detection, template reconstruction, question extraction, mismatch rejection, ordered blank insertion with input/change events, no form submission, pause/resume/stop/reset restore, EI textarea detection & extraction. |
| UI modes & verification | `node extension/tests/test_ui_modes_and_verify.js` | Explicit edit/error-correction/debug modes, no silent downgrade, AI-first auto detection vs keyword fallback, Fill-in-the-Blank flow & start payload, verify pipeline (manual + analysis cases, improved-code adoption, non-adoption for fragments, failed/no-test-case states), stale request abort, editor-type/ProgramID/CHALLENGE_CHANGED resets, restart-safe keyboard control. |
| Smart Keyboard safety | `node extension/tests/test_content_safety.js` | Local editor cursor state, reset mid-typing, Start rejected while paused, Resume after detach, restart-after-stop/completion duplication prevention, reset with destroyed editor, runtime messaging failures tolerant, empty code rejected. |
| Package integrity | `node extension/tests/test_manifest_and_html.js` | Manifest V3 validity, referenced files exist, minimal permissions, local-only host permissions, content-script order & MAIN-world bridge, every UI element id present in both HTML views, no inline/remote scripts, no secret literals. |
| SkillRack safe-insertion integration | `node extension/tests/test_skillrack_safe_integration.js` | UI controller wired to the real content script + SkillRack Ace adapter + progress extractor with mocked Ace: edit corrections apply targeted patches only (comments/untouched lines preserved); editor changed after generation cancels insertion, clears stale code/analysis, sends no START_TYPING; missing lines inserted at the right row preserving starter code; whole-program replacement requires two-step approval and Reset restores the original; visible points drive 600-point tracker + prep unlock; prep loads similar practice questions without touching the live editor. |
| SkillRack Challenge/EI Ace (`#ctracktxtCode`) | `node extension/tests/test_skillrack_challenge_ace.js` | Two-world vm harness (isolated content script with NO `window.ace` + real MAIN-world bridge in a separate context): detection of `#ctracktxtCode` as `skillrack_challenge_ace` (`connected:true`, `editorId`), bridge read of existing code/state + question extraction, targeted `replaceLines` patch preserving untouched lines/comments, Reset exact baseline, stale editor content cancellation (patch + append), stale ProgramID (`expectedProgramId`) cancellation, destroyed editor stops typing and re-detects on return, read-only/no-editor unsupported fallback, bridge allowlists (`container_not_allowed`, `unknown_action`, `container_missing`), no `form#code` submission. |
| SkillRack progress extraction | `node extension/tests/test_skillrack_progress.js` | Parses points/milestone/completed/pending/total counts from visible page text only; boundary 600; zero and implausible/out-of-range handling; unavailable/unknown states; derived pending flagged; non-SkillRack pages and non-point labels ignored. |
| Editor detection reliability | `node extension/tests/test_editor_detection.js` | Background accepts SkillRack apex/www/subdomains over HTTPS + locals, rejects lookalike domains and HTTP; editor-less sub-frame stays silent; sub-frame with editor answers; top frame with child frames defers negative; dynamic appearance → READY, disappearance → CHANGED, re-appearance → READY; generic `.ace_editor` container detection. |
| DC/DT preparation backend | `pytest backend/tests/test_prep.py` | Structured prep response (concepts/hints/similar questions/examples), no solution/code field, draft syntax check computed by backend (valid + broken), model feedback preserved, tolerant normalization, incomplete model response → 502, invalid requests → 422, unconfigured key → 503. |
| Live HTTP smoke | `uvicorn` + HTTP calls | Real server startup/shutdown, `/health`, `/status`, `/validate`, `/test`, `/verify` (fail / analysis cases / no cases), `/practice-editor/`, `/docs`. |
| Live Gemini pipeline | `uvicorn` + HTTP calls | Real analyze → generate → verify run and real `POST /api/v1/prep` runs (draft + broken draft) against `.env`-configured Gemini (no secrets printed). |
| Manual authenticated browser checks | Chrome + unpacked extension | See section 5 (not automated; requires real Chrome + optional SkillRack login). |

---

## 3. Exact Commands

```powershell
# Backend suites (all)
.\.venv\Scripts\python.exe -m pytest backend\tests -v

# Extension suites
node extension\tests\test_extension_reliability.js
node extension\tests\test_skillrack_adapter.js
node extension\tests\test_skillrack_challenge_adapter.js
node extension\tests\test_skillrack_challenge_ace.js
node extension\tests\test_ui_modes_and_verify.js
node extension\tests\test_content_safety.js
node extension\tests\test_manifest_and_html.js
node extension\tests\test_skillrack_safe_integration.js
node extension\tests\test_skillrack_progress.js
node extension\tests\test_editor_detection.js

# JavaScript syntax checks
node --check extension\background.js
node --check extension\content.js
node --check extension\popup.js
node --check extension\sidepanel.js
node --check extension\shared\companion-ui.js
node --check extension\adapters\skillrack-adapter.js
node --check extension\adapters\skillrack-challenge-adapter.js
node --check extension\adapters\skillrack-page-bridge.js
node --check extension\adapters\skillrack-progress.js
node --check practice-editor\editor.js

# Python bytecode compile check
.\.venv\Scripts\python.exe -m compileall -q backend
```

See `README.md` → **Testing & Verification** for the latest recorded results (67 backend tests, 9 extension suites, live `/verify` + `/prep` Gemini runs) and `PROGRESS.md` for the handoff log.

---

## 4. Critical Scenarios Covered

### Security & Privacy
- Secret isolation: `extension/` and `practice-editor/` contain no API keys or direct Gemini endpoint references (backend + Node package tests).
- CORS allowlist and extension-origin regex enforcement; disallowed origins get no CORS header.
- Validator environment isolation: server `GEMINI_API_KEY` is absent inside the executed subprocess.
- Infinite loop timeout with process-tree termination; oversized output truncated; syntax errors never executed.
- Oversized request bodies rejected (HTTP 413) in addition to Pydantic field limits.
- Extension pages have no inline scripts, remote scripts, `javascript:` URLs or inline event handlers.

### Stale-State Isolation
- Question edit, Read Question, ProgramID change (PING or event), editor type change, tab refresh: old analysis/code/blank answers are cleared, in-flight requests aborted, old question text cleared for page-problem changes, typing session reset or stopped.
- Stale delayed generation responses cannot populate the preview for a newer question.
- Typing restart cannot duplicate partially typed content.

### Reliability & Error Handling
- Backend offline/online status recovery (`CHECK_BACKEND_HEALTH`), malformed/empty backend responses, 4xx/5xx error messages shown.
- Gemini malformed JSON, fenced JSON, embedded JSON, incomplete schemas, 429 rate limit with retry, timeouts, 5xx, missing key (503).
- Editor detached/destroyed mid-session, SPA navigation, pause-resume race, reset during typing.
- Service worker persistence of active tab id and progress; state restored when popup/side panel reopens.

---

## 5. Manual Verification Checklist (Chrome + SkillRack)

These require a real Chrome instance and (for SkillRack steps) an authenticated account with authorized practice pages. They are **not** covered by the automated suites and must be reported as pending until actually performed.

1. `chrome://extensions` → Developer mode → **Load unpacked** → select `extension/` → confirm no manifest errors and the service worker starts (`service worker (inactive)` is normal). After updates, reload the extension and refresh open SkillRack tabs.
2. Open `http://127.0.0.1:8000/practice-editor/` → popup shows Backend Online, Editor: Local Practice Editor, Question: None. Load Sample → Validate → Run Test (`World` / `Hello, World!`) → Verify Solution → Start/Pause/Resume/Stop/Reset → Start again (no duplicate content).
3. **SkillRack Practice Question (Ace)**: confirm Editor shows `SkillRack Ace Editor` (not "Editor Not Detected"); if not detected, wait for dynamic load, click Refresh, and record whether the page uses another editor implementation/frame. Read Question → Analyze → choose mode → Generate → Verify → Start. For edit/error-correction/debug questions confirm only changed lines are patched (comments/untouched code preserved); Stop/Reset mid-way and confirm exact original restoration.
4. **Snapshot guard**: generate a solution, type/change something in the SkillRack editor manually, then click Start → must cancel with "Editor contents changed since analysis", clear preview/analysis, and send no START_TYPING.
5. **Replace approval**: with non-empty editor content, check "Replace existing editor content", click Start once (button becomes **Approve & Replace**, editor unchanged), click again (replacement types), click Reset → original content restored. Unchecked Replace → appended after blank line.
6. **Challenge MFIB**: Read Question reports blank count; Generate → answers land in the matching blanks in order; change a blank before Start → cancelled; complete → Reset restores original blank values; confirm no Run/Save/Submit click and no `form#code` submission.
7. **Challenge EI** (existing code textarea): Read Question → Generate correction → Verify → Start (targeted patches); Reset restores original; ProgramID change (e.g. 11008 → 11009) and MFIB ↔ EI switch clear stale question/code/answers.
8. **600-point tracker**: on the SkillRack profile/progress page with visible points, click **Check Progress** → confirm points, progress bar, milestone text, completed/pending counts, and evidence/source text match the page. If the real wording is not recognized ("unknown"), record the exact visible label for parser extension — never accept an estimate.
9. **DC/DT preparation**: with ≥600 points detected (or manual 600+ confirmation, clearly labelled), use Prepare Topic on a DC/DT-style question → confirm concepts, hints, similar practice questions, sample I/O, debugging/syntax feedback, and no final solution for that question; paste broken draft code → confirm real syntax error feedback; load a similar practice question → only the question box changes (nothing typed into live editor). Do not use Prep or Smart Keyboard on a live graded assessment.
10. Close/reopen popup and Side Panel mid-operation; confirm progress/status and stored progress/prep data stay consistent.
