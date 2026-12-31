# System Architecture

**Product:** PyKey Companion — AI-Powered Python Smart Keyboard and Coding Companion
**Status:** Implemented architecture (backend v0.7.0, extension v0.3.1) — SkillRack-first pass (includes Challenge/EI `#ctracktxtCode` Ace support)
**Last Updated:** 2027-01-01

---

## 1. Architectural Principles

1. **Clear separation of concerns:** UI (`extension/` and `practice-editor/`), API orchestration (`backend/main.py`), AI workflows (`backend/ai/`), code validation (`backend/validator/`), and editor adapters (`extension/adapters/`) live in dedicated modules.
2. **Backend-only secrets:** Only the FastAPI backend reads `.env` and communicates with Gemini. Browser clients hold zero API keys and never call Google endpoints.
3. **Untrusted generated code:** AI-generated Python is parsed with `ast.parse` first; execution happens only on explicit user action in a temporary subprocess (`python -I`) with a stripped environment, timeouts, process-tree termination, and output caps.
4. **Visible, user-controlled automation:** Smart-keyboard actions originate from explicit user clicks, show an on-page status banner (`#pykey-visible-indicator`), and never click Run/Submit/Save controls.
5. **Allowlist-first integration:** The service worker forwards editor commands only for `127.0.0.1` / `localhost` and `skillrack.com` tabs, and never injects into any other site.
6. **Event-driven MV3 service worker:** Important state (keyboard progress, active editor tab id, generated code, blank answers) is persisted in `chrome.storage.local`; service-worker globals are treated as caches only.
7. **Strict question isolation:** Every question/editor identity change bumps a client-side `questionVersion`, aborts in-flight backend requests, resets the content-script typing session, and clears derived state so stale analysis/code can never appear under a new question.

---

## 2. High-Level Component Diagram

```mermaid
flowchart LR
    User(["User"])
    UI["Chrome Extension UI\n(popup.html / sidepanel.html\nshared/companion-ui.js)"]
    BG["MV3 Service Worker\n(background.js)"]
    CS["Content Script\n(content.js)"]
    ADP["Editor Adapters\n(skillrack-adapter.js,\nskillrack-challenge-adapter.js,\nskillrack-progress.js)"]
    BR["MAIN-world Bridge\n(skillrack-page-bridge.js)"]
    API["FastAPI Backend\n(backend/main.py)"]
    AI["AI Pipeline\n(question_analyzer.py,\ncode_generator.py,\nexam_prep.py,\ngemini_client.py)"]
    VAL["Validator & Verifier\n(syntax_validator.py,\ntest_runner.py,\nsolution_verifier.py)"]
    Gemini["Google Gemini API"]
    Editor["Target Editor\n(Local Practice Editor /\nSkillRack Ace / MFIB / EI)"]

    User --> UI
    UI -- "HTTP JSON\n127.0.0.1:8000" --> API
    UI -- "chrome.runtime.sendMessage\n(editor commands)" --> BG
    BG -- "chrome.tabs.sendMessage" --> CS
    CS --> ADP
    ADP -- "synchronous DOM attribute bridge" --> BR
    CS -- "Ace API / input.value writes" --> Editor
    API --> AI
    API --> VAL
    AI -- "x-goog-api-key (backend only)" --> Gemini
    API -. "StaticFiles /practice-editor/" .-> Editor
```

---

## 3. Repository & Module Layout

| Path | Responsibility |
| --- | --- |
| `extension/manifest.json` | Manifest V3: `sidePanel`, `storage`, `activeTab`; local `host_permissions` only; content scripts for the local editor and `https://*.skillrack.com/*` (all frames); MAIN-world bridge for SkillRack (all frames). |
| `extension/background.js` | Service worker: seeds storage, checks backend `/health`, guards allowed editor origins (local + SkillRack apex/subdomains, HTTPS only), forwards editor commands (including `GET_SKILLRACK_PROGRESS`) from extension pages only, tracks the active editor tab id in storage, resets keyboard progress on tab reload/navigation/close. |
| `extension/content.js` | Editor contract host: detects the active adapter (local textarea, SkillRack Ace, plain textarea, Challenge MFIB, Challenge EI textarea), extracts questions, runs the timer-based Smart Keyboard (default typing, positional insertion, targeted line patches, MFIB blanks), emits progress, handles frame-aware messaging, and halts safely on navigation/detach/question change. |
| `extension/adapters/skillrack-adapter.js` | SkillRack Ace editor adapter (`#ctutortxtCode` or any visible `.ace_editor`): probe, read state, insert at position, targeted `replaceLines`, set/append, focus, question extraction, mode classification; plain-textarea fallback (`#txtCode` / editor-ish visible textarea) when Ace is unavailable. |
| `extension/adapters/skillrack-challenge-adapter.js` | SkillRack Challenge adapter (`codeprogram.xhtml`): MFIB multi-blank detection/template reconstruction/ordered fill/blank-value restore; **Challenge/EI Ace editor (`#ctracktxtCode`, then `#ctutortxtCode`) detected via the allowlisted MAIN-world bridge** (`skillrack_challenge_ace`, read state / `replaceLines` / `insertAt` / `setValue`); EI textarea fallback with `replaceLines`/insert support; broader editor-panel detection. |
| `extension/adapters/skillrack-progress.js` | Visible-page progress extractor for the 600-point tracker: parses points, milestone, completed/pending/total program counts from visible text only; returns `null`/unavailable when not visible (never fabricates). |
| `extension/adapters/skillrack-page-bridge.js` | MAIN-world bridge exposing a narrow Ace API (`probe`, `getValue`, `getState`, `insertAt`, `setValue`, `appendText`, `replaceLines`, `focus`) to the isolated content script via synchronous DOM attributes. Requests are validated against an action allowlist and container-id allowlist (`ctutortxtCode`, `ctracktxtCode`); an explicitly requested container never falls back to a different Ace editor and missing containers return `container_missing`. |
| `extension/shared/companion-ui.js` | Shared popup/side-panel controller: mode selection, auto-detection, API calls with cancellation, validation/verification UI, editor snapshot capture/verification, LCS line-patch computation, replace approval, Smart Keyboard controls, 600-point progress card, DC/DT preparation UI, state restore/sync. |
| `extension/tests/` | Node.js `vm`-based automated suites (see `documentation/TESTING.md`). |
| `backend/main.py` | FastAPI app factory, lifespan logging, CORS allowlist, request-size guard, exception handlers, routes, static editor mount. |
| `backend/config.py` | Environment-driven `Settings` (no secrets in repr/logs), CORS origin parsing, validator limits. |
| `backend/ai/gemini_client.py` | Async Gemini REST client: retry/backoff on 429/timeout/5xx, error mapping, markdown-fence and embedded-JSON extraction. |
| `backend/ai/question_analyzer.py` | Structured analysis prompt: I/O formats, constraints, samples, edge cases, category, `detected_mode`, sample stdin/stdout test cases. |
| `backend/ai/exam_prep.py` | DC/DT preparation prompt (concepts, hints, similar practice questions, debugging/syntax guidance; no final solution for the submitted question) + static syntax feedback for draft code. |
| `backend/ai/code_generator.py` | Mode-specific prompts (complete program, fill missing lines, edit existing, error correction, debug existing, fill-in-the-blank), mode resolver (AI-first, heuristic fallback), missing-line extraction/assembly, syntax repair pass, solution improvement. |
| `backend/ai/schemas.py` | Pydantic v2 request/response models with tolerant normalization of AI output. |
| `backend/validator/syntax_validator.py` | Static `ast.parse` validator (never executes code). |
| `backend/validator/test_runner.py` | Controlled subprocess runner: temp dir, `python -I`, sanitized env, timeout with process-tree kill, output truncation, expected-output comparison. |
| `backend/validator/solution_verifier.py` | Verification pipeline: syntax check → controlled cases → optional single AI repair → re-verification. |
| `backend/tests/` | Pytest suites (API/AI, validator, modes & verification, end-to-end/security). |
| `practice-editor/` | Self-hosted local Python editor with syntax highlighting, validate/run, and live Smart Keyboard status. |
| `documentation/` | PRD, architecture, testing strategy, user stories. |

---

## 4. Request Flows

### 4.1 Unified Companion Workflow

```mermaid
sequenceDiagram
    actor U as User
    participant UI as Extension UI
    participant BG as Service Worker
    participant CS as Content Script / Adapter
    participant API as FastAPI
    participant G as Gemini
    participant V as Validator

    U->>UI: Open popup/side panel
    UI->>BG: CHECK_BACKEND_HEALTH / PING_EDITOR
    BG->>API: GET /health
    BG->>CS: PING_EDITOR
    CS-->>BG: editorType, connected, programId, state
    BG-->>UI: sanitized status

    U->>UI: Read Question
    UI->>BG: READ_QUESTION
    BG->>CS: READ_QUESTION
    CS-->>UI: question, starterCode/challengeTemplate, programId, detectedMode
    UI->>UI: resetQuestionDerivedState()

    U->>UI: Analyze Question
    UI->>API: POST /api/v1/analyze {question}
    API->>G: structured analysis request
    G-->>API: title, I/O, constraints, category, detected_mode, sample_test_cases
    API-->>UI: AnalyzeResponse

    U->>UI: Generate Python Code (or Auto)
    UI->>BG: GET_EDITOR_STATE (when starter code/template needed)
    UI->>API: POST /api/v1/generate {mode, existing_code, challenge_template, blank_count, analysis}
    API->>G: mode-specific system instruction + context
    G-->>API: JSON payload
    API->>API: mode-specific post-processing + AST syntax check (+ one syntax repair for whole programs)
    API-->>UI: GenerateResponse {completion_mode, code, blank_answers, template_completed_code, syntax_valid}

    U->>UI: Verify Solution
    UI->>API: POST /api/v1/verify {code, test_cases | analysis, improve_on_failure, question}
    API->>V: AST syntax + controlled subprocess cases
    V-->>API: per-case results
    API-->>UI: VerifyResponse {verified, results, improved code?}

    U->>UI: Start Smart Keyboard
    UI->>BG: RESET_TYPING (if a previous partial session exists)
    UI->>BG: START_TYPING {code | blankAnswers, speedMs, replaceExisting | insertMode}
    BG->>CS: forward
    CS->>CS: timer-driven character insertion + progress events
    U->>UI: Pause / Resume / Stop / Reset
```

### 4.2 Mode Resolution (Auto)

1. If the active editor is the SkillRack Challenge multi-blank editor, the UI requests `challenge_fill_blanks` (canonical alias `fill_in_the_blank`) with the reconstructed `[[BLANK_i]]` template and exact blank count.
2. Otherwise, when the user selects **Auto**, the UI reads the active editor state and chooses a mode:
   - AI `analysis.detected_mode` (when not `uncertain`) takes precedence;
   - keyword heuristics (`classifyQuestionText`) are the fallback;
   - modes that need starter code (`fill_missing_lines`, `edit_existing_code`, `error_correction`, `debug_existing_code`) downgrade to `complete_program` only when the editor has no starter code.
3. The backend also accepts `mode: "auto"` and resolves it independently with the same AI-first policy, returning the actual `completion_mode`.
4. Explicit user-selected modes never silently downgrade: a missing starter code / template returns a clear error to the user.

### 4.3 Generation Mode Rules

| Mode | Request fields | Output | Insertion behaviour |
| --- | --- | --- | --- |
| `complete_program` | question, analysis | Complete Python program | Replaces editor content when Replace is checked, otherwise appends after a blank line. |
| `fill_missing_lines` | + `existing_code`, cursor | Only missing lines + `insertion_row` + assembled `template_completed_code` for testing | `at_position` insertion at the resolved row (existing code preserved). |
| `edit_existing_code` | + `existing_code` | Corrected existing code | Whole-program replacement with corrected code. |
| `error_correction` | + `existing_code` (required) | Corrected code + `corrections[]` | Whole-program replacement. |
| `debug_existing_code` | + `existing_code` (required) | Debugged code + `debug_findings[]` | Whole-program replacement. |
| `fill_in_the_blank` / `challenge_fill_blanks` | + `challenge_template`, `blank_count` | Ordered `blank_answers[]` + `template_completed_code` | Blank-by-blank insertion into MFIB inputs; never submits the form. |

Shared post-processing: markdown fence stripping, missing-line de-duplication against starter code, blank-count/placeholder validation, syntax validation of the assembled program, and one automatic syntax-repair attempt for whole-program modes. `/generate` never claims `is_tested: true`.

### 4.4 Verification Pipeline

`POST /api/v1/verify`:

1. Resolve cases: explicit `test_cases` (manual stdin/expected output) first, else AI-extracted `analysis.sample_test_cases`.
2. Static AST syntax check (`syntax_error` → no execution at all).
3. No cases → `status: "no_test_cases"`, `verified: false` (never described as verified).
4. Execute every case sequentially through `run_controlled_test` (isolated temp dir, `python -I`, sanitized env, timeout, truncated output).
5. `verified: true` only when every case passed.
6. Optional `improve_on_failure: true` with `question`: one Gemini repair call using concrete failure feedback, then the improved program is re-verified against the same cases. The response reports `attempts`, `improved`, `code`, `original_code`, and `improvement_note`.

The UI runs verification against the assembled program (`template_completed_code` when present) rather than a bare missing-line fragment, and only adopts an AI-improved program when it passes verification and the mode represents a whole program.

---

## 5. API Surface (Implemented)

| Method & Path | Purpose |
| --- | --- |
| `GET /health` | Liveness, app name, version, environment. |
| `GET /api/v1/status` | Sanitized config status (`ai_configured`, model, validator execution enabled, CORS origin count). |
| `POST /api/v1/analyze` | Structured AI analysis incl. category, detected exercise type and sample test cases. |
| `POST /api/v1/generate` | Mode-aware Gemini generation with static syntax validation. |
| `POST /api/v1/validate` | Static AST syntax check. |
| `POST /api/v1/test` | Single controlled subprocess execution (`stdin_data`, `expected_output`, `timeout_seconds`). |
| `POST /api/v1/verify` | Full verification pipeline with optional AI repair. |
| `POST /api/v1/prep` | DC/DT preparation: topic concepts, hints, similar practice questions, sample I/O, syntax/debugging assistance. No solution code for the submitted question; never answers/submits assessments. |
| `GET /practice-editor/` | Local practice editor static UI. |
| `GET /docs`, `/redoc`, `/openapi.json` | Interactive API docs. |

All errors use a JSON shape `{ "error": "<code>", "message": "<human readable>" }` (validation errors add `details`).

---

## 6. Editor Adapter Contract

Adapters are plain objects exposed on `window.PyKeySkillRackAdapter` / `window.PyKeySkillRackChallengeAdapter`; `content.js` selects one via `detect()` and wraps it in a uniform runtime contract:

| Member | Purpose |
| --- | --- |
| `type` / `label` | Stable adapter identity shown in the UI (`local`, `skillrack`, `skillrack_textarea`, `skillrack_challenge`, `skillrack_challenge_code`). |
| `isEditable()` | Live editability check (page URL stable, node connected, not read-only). |
| `getValue()` / `setValue(text, cursorPos)` | Full-content read/replace. |
| `getState()` | `{ value, cursor: {row, column}, blankCount?, templateValid? }`. |
| `insertAt(pos, text)` | Positional insertion returning `{ ok, cursor }` (Ace session API). |
| `replaceLines(startRow, endRow, text)` | Targeted line-range replacement (`endRow` exclusive; empty range inserts; empty text deletes) used for correction-mode patches; other lines untouched. |
| `appendText(text)` | Append at document end (Ace session API). |
| `focus()` | Focus editor when the page is visible. |
| `extractQuestion()` | Returns `{ ok, question, starterCode?, challengeTemplate?, blankCount?, programId?, detectedMode? }`. |
| `getBlankCount()` / `getValues()` / `setBlankValue(i, text)` / `restoreValues(values)` | MFIB multi-blank operations in DOM order. |

Detection order on SkillRack: Challenge adapter first (connected MFIB or EI), then the SkillRack adapter (Ace container — including generic `.ace_editor` containers — or a visible plain textarea fallback such as `#txtCode`). An unsupported Challenge result never masks a connected Ace editor. On local origins only the official local practice editor markers are accepted. Unsupported layouts produce `editorType: "unsupported"` and a clear message, with manual copy/paste as the fallback — no fragile forced insertion.

**Frame-aware detection:** SkillRack content scripts and the MAIN-world bridge run in all frames. An editor-less sub-frame returns `false` (no response) so the frame owning the editor answers `chrome.tabs.sendMessage`; a top frame with child frames that has no editor defers its negative answer ~650 ms (after up to 5×160 ms of local retries) so an editor frame can respond first. `PING_EDITOR` also includes `skillrackPage: true` so the UI can refresh progress on SkillRack pages without an editor (e.g. profile/progress pages). A MutationObserver on the page emits `EDITOR_READY_EVENT` on appearance/re-appearance, `EDITOR_CHANGED_EVENT` on disappearance, and `CHALLENGE_CHANGED_EVENT` on ProgramID/editor-type change.

---

## 7. Question Lifecycle & State Ownership

| Concern | Owner | Persistence |
| --- | --- | --- |
| Question text, analysis, generated code, completion mode, insertion row, blank answers, `activeProgramId`, `editorSnapshot`, `skillrackProgress`, `prepUnlocked`/`prepUnlockSource` | `companion-ui.js` | `chrome.storage.local` (shared popup/side panel) |
| `questionVersion` invalidation, in-flight `AbortController`s | `companion-ui.js` | memory only |
| Backend health, allowed-tab guard, active editor tab id, progress mirror | `background.js` | `chrome.storage.local` (active tab id) + memory cache |
| Active typing session (`code`, `index`, timers, cursor, exact original `baseText` baseline, patch hunks, blank answers & original blank values, expected snapshot) | `content.js` | memory only (page lifetime) |

Invalidation triggers: question text edit, Read Question, Load Sample, ProgramID change (via `CHALLENGE_CHANGED_EVENT` or `PING_EDITOR`), editor type change, editor disappearance/replacement, tab reload/removal, and Start-time editor snapshot mismatch (contents/blank values/template/editor type changed since generation → stale solution discarded, fresh analysis requested). On invalidation the UI aborts pending requests, clears all derived state, clears the question text when the page problem changed, and asks the content script to `RESET_TYPING` (restoring the original editor baseline). The content script independently halts on URL change, editor detach, and program change.

---

## 8. Smart Keyboard State Machine

```
idle ──START──▶ typing ──PAUSE──▶ paused ──RESUME──▶ typing
                  │                  │
                  ├── complete ──▶ completed
                  ├── STOP / editor lost / navigation ──▶ stopped
                  └── RESET ──▶ idle (restores editor baseline)
```

Safety rules enforced by `content.js`:

- `START_TYPING` is rejected while `typing` or `paused`, for empty code, for blank-count mismatch, or when a previous session left partial content and neither `Reset` nor `replaceExisting: true` is used.
- The UI automatically sends `RESET_TYPING` before restarting a stopped/completed partial session (except blank mode, where each field is fully overwritten per character).
- Every timer callback verifies the session token and live editability; a stale timer can never write after Pause/Stop/Reset.
- `RESUME_TYPING` after navigation or editor destruction stops the session and reports an error.
- `RESET_TYPING` always clears state (`ok: true`) even if the editor is gone, so stale progress cannot persist.
- Progress events (`typedChars / totalChars`, state) are broadcast to the page (visible banner + practice editor pill) and to the extension via `chrome.runtime.sendMessage`, with failures tolerated when the extension context is invalidated.
- No Run/Submit/Save button is ever clicked and PrimeFaces forms are never submitted (static test asserts production code has no `.click()`, `.submit()`, `requestSubmit()` or synthesized mouse/pointer events).
- **Insertion modes:** `default` (character typing / append), `at_position` (fill-missing-lines insertion at the resolved row), `patch` (targeted line hunks applied bottom-up via `replaceLines`, with progress counted by replacement characters), `challenge_blanks` (one answer per MFIB blank in DOM order).
- **Snapshot validation at Start:** UI re-reads the editor and compares against the snapshot captured at generation (`editorType`, exact code/template, blank count, blank values); the content script independently checks `expectedBaseCode`, `expectedTemplate`, and `expectedBlankValues`. Any mismatch cancels insertion and discards stale generated results (`resetQuestionDerivedState` + `RESET_TYPING`).
- **Replace approval:** whole-program replacement of non-empty existing content requires a first Start click to enter an explicit approval state (`Approve & Replace`) and a second click to proceed; unapproved replacement never clears the editor.
- **Exact Reset baseline:** every session stores the full original editor content (even for approved replacements and patches) and/or original MFIB blank values; Reset restores them verbatim. Restart after Stop/Complete auto-resets first; direct content-script restart without Reset is rejected (including MFIB) to prevent duplication/baseline loss.
- **Safe patch semantics:** line-level LCS diff hunks are applied with original row indices bottom-up; only changed/inserted/deleted lines are touched, unchanged lines are never rewritten.

---

## 9. Security & Isolation Design

| Risk | Mitigation |
| --- | --- |
| API key exposure | Key read only in `backend/config.py`; sent only as `x-goog-api-key` header; excluded from repr, logs, `/status`, and tests asserting absence in client files. |
| Malicious/buggy generated code | AST check first; execution only via `/api/v1/test` / `/api/v1/verify` on explicit user request; temp dir; `python -I`; sanitized env; 0.1–10 s timeout with process-tree kill; 64 KB output cap; `VALIDATOR_ENABLE_SUBPROCESS_EXECUTION` gate. |
| Unauthorized site injection | Manifest content scripts limited to local origins + SkillRack; background rejects other tabs; the content script re-verifies host and official editor markers. |
| Untrusted AI JSON | Markdown fence stripping, embedded-JSON extraction fallback, strict Pydantic validation, tolerant normalization of lists/missing optional fields, 502 `ai_invalid_response` on schema mismatch. |
| Stale AI results | Question-version checks, request abortion, content-script reset, storage clearing on identity changes. |
| Over-permissive CORS | Explicit `ALLOWED_ORIGINS` plus `chrome-extension://[a-p]{32}` regex only. |
| Oversized bodies / DoS | Pydantic length limits + `MAX_REQUEST_BODY_BYTES` guard returning HTTP 413. |
| XSS in extension UI | All dynamic text set via `textContent` / `createElement`; HTML pages contain no inline scripts or inline event handlers. |
| Service-worker eviction | No critical state relies on worker globals; active tab id, progress, and all UI data are persisted. |
| Subprocess child processes | Process-tree termination (`taskkill /T` on Windows, process group kill on POSIX) on timeout. |
| Overwriting existing SkillRack code | Snapshot comparison at Start; patch-only correction modes; two-step approval for full replacement; baseline-preserving Reset; content-script expectedBaseCode/template/blank-value validation. |
| Automatic assessment actions | No `.click`/`.submit`/`requestSubmit`/MouseEvent in production extension code (static test); adapters only set values and dispatch `input`/`change`; PrimeFaces form submission never triggered. |
| Fabricated progress / scoring manipulation | Progress extracted only from visible SkillRack page text, missing values stay `null`, no SkillRack requests, no scoring APIs. |
| Auto-answering live graded assessments | `/api/v1/prep` forbids/omits solution code for the submitted question; prep unlocks only via detected ≥600 points or an explicitly labelled manual confirmation; prep UI never types into an editor; similar questions are practice-only in the local editor. |
| Cross-frame/unauthorized messaging | Sub-frames only respond when they own a verified editor; top frames defer negatives briefly; origin guard accepts only HTTPS SkillRack apex/subdomains and local origins; lookalike domains rejected by test. |

**Stated limitation:** subprocess isolation is not an OS/container security sandbox. Do not run hostile third-party code in production or multi-tenant environments without container/OS isolation.

---

## 10. Configuration Strategy

- `.env.example` documents every variable with safe placeholders; `.env` is gitignored (`.env.*` ignored, `!.env.example` allowed).
- `GEMINI_API_KEY` (or `AI_API_KEY`) and `GEMINI_MODEL` configure the AI provider; `PLAYWRIGHT`-free local use needs nothing else.
- `ALLOWED_ORIGINS` controls CORS; wildcard and placeholder extension IDs are ignored.
- Validator limits: `VALIDATOR_TIMEOUT_SECONDS`, `VALIDATOR_MAX_OUTPUT_BYTES`, `VALIDATOR_MAX_CODE_LENGTH`, `VALIDATOR_ENABLE_SUBPROCESS_EXECUTION` (default enabled; set to `false` to require syntax-only verification).
- `LOG_LEVEL` controls backend logger verbosity.

---

## 11. Future Evolution

- Local SQLite persistence for session history, saved questions, and verification logs (`backend/database/` is a reserved package; `DATABASE_URL` exists in `.env.example`).
- Batch multi-case test authoring UI.
- Container/OS-level sandbox for stricter execution isolation.
- Configurable backend URL in the extension UI.
- Playwright-based real-Chrome E2E tests for popup, side panel, and SkillRack layouts.