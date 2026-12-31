# PyKey Companion — AI-Powered Python Smart Keyboard & Coding Companion

An integrated Python coding companion that combines a **Chrome Extension (Manifest V3)** with a **dedicated Side Panel**, a **FastAPI backend**, **Google Gemini–powered question analysis and Python 3 code generation**, a **verification pipeline (AST syntax check → controlled test execution → optional AI repair)**, and **editor adapters with a visible, user-controlled Smart Keyboard** for the local practice editor and authorized SkillRack practice pages.

> **Project Status:** Backend **v0.7.0**, Extension **v0.3.1** — SkillRack-first workflow (including Challenge/EI `#ctracktxtCode` Ace editor support via the page bridge) with safe insertion (targeted edits, explicit replace approval, snapshot checks), a 600-point progress tracker, DC/DT preparation, and automated suites passing; live Gemini pipeline verified; real-Chrome / authenticated SkillRack interaction remains a documented manual verification step (see [Known Limitations](#11-known-limitations)).

---

## Table of Contents

- [1. Overview & Motivation](#1-overview--motivation)
- [Application Screenshots](#application-screenshots)
- [2. Main Features](#2-main-features)
- [3. Technology Stack](#3-technology-stack)
- [4. System Architecture](#4-system-architecture)
- [5. AI & Code Generation Workflow](#5-ai--code-generation-workflow)
- [6. Editor Integration & Smart Keyboard](#6-editor-integration--smart-keyboard)
- [7. Installation & Setup (Windows PowerShell)](#7-installation--setup-windows-powershell)
- [8. API Documentation](#8-api-documentation)
- [9. Testing & Verification](#9-testing--verification)
- [10. Security](#10-security)
- [11. Known Limitations](#11-known-limitations)
- [12. Repository Structure](#12-repository-structure)
- [13. Future Improvements](#13-future-improvements)
- [14. Resume-Ready Technical Summary](#14-resume-ready-technical-summary)
- [15. Conclusion](#15-conclusion)

---

## 1. Overview & Motivation

### Project Overview

**PyKey Companion** is a full-stack local developer/learning assistant built around one contiguous workflow:

**Detect Editor → Read Question → Understand Problem → Classify Problem → Generate Code → Validate/Verify Solution → Review Code → Insert Code → Monitor Progress**

- The **Chrome Extension** (Popup + Side Panel) reads the active programming question from a supported editor, manages question identity, calls the FastAPI backend, displays analysis/code/validation/verification results, and controls Smart Keyboard typing.
- The **FastAPI backend** holds the Gemini API key exclusively server-side, analyzes questions, generates mode-specific Python solutions, statically validates code, executes controlled test cases in an isolated subprocess, and optionally asks Gemini to repair a failing solution before re-verifying it.
- The **Local Practice Editor** (`practice-editor/`, served at `/practice-editor/`) is a self-hosted Python workspace with syntax highlighting, validate/run controls, and a live Smart Keyboard status pill.

### Problem Statement

Learners and developers practicing Python move between problem statements, AI chat interfaces, syntax checkers, and code editors — losing context, receiving unverified code, and often having to retype solutions. Existing exercise platforms use different editor technologies (Ace Editor, plain textareas, multi-blank input fields, error-correction editors), so a single hard-coded typing script cannot work reliably across them.

### Main Objectives

1. One integrated pipeline where every stage passes structured, validated data to the next.
2. AI generation that follows the *actual* exercise type (complete program, missing lines, edit existing code, error correction, debug code, fill-in-the-blank) instead of inserting a full program into a partial exercise.
3. Reliable question/editor identity tracking so old analysis, code, or answers never leak into a new question.
4. Clean editor adapter architecture preserving separate adapters per editor implementation (Local Practice Editor, SkillRack Ace Practice Question, SkillRack Challenge MFIB multi-blank, SkillRack Challenge EI code editor).
5. Visible, user-controlled Smart Keyboard (Start / Pause / Resume / Stop / Reset, speeds, replace option, progress) that never auto-submits assessments.
6. Honest validation: a solution is described as *verified* only when controlled test cases actually executed and passed.
7. Security: backend-only credentials, allowlisted origins, restricted execution, no secrets in client code, no unsafe DOM injection.
8. Professional documentation, automated tests, and a resume-ready portfolio demonstration.

---

## Application Screenshots

![PyKey Companion Overview](screenshots/pykey-overview.png)

*PyKey Companion interface showing the local Python practice editor alongside the Chrome Extension Side Panel with problem analysis, generated code, and Smart Keyboard controls (earlier UI revision; current UI adds mode selection, verification controls and status badges).*

---

## 2. Main Features

### Question & AI pipeline
- **Question extraction** — Read the visible question, starter code / blank template, ProgramID, and detected exercise type directly from supported editors (SkillRack Ace practice pages, Challenge MFIB, Challenge EI); pasted/custom questions work on any tab.
- **AI Question Analysis** (`POST /api/v1/analyze`) — problem title/description, input & output formats, constraints, sample inputs/outputs, edge cases, required language, implementation requirements, **problem category**, **AI-detected exercise mode**, intended solution pattern, function signature, complexity expectation, and **concrete sample stdin/stdout test cases**.
- **Seven generation modes** (`POST /api/v1/generate`):
  1. **Complete Program** — full Python 3 solution.
  2. **Fill Missing Lines** — only the missing lines, de-duplicated against starter code, with a deterministic insertion row and assembled program.
  3. **Edit Existing Code** — preserves correct code and structure, edits only necessary lines.
  4. **Fill-in-the-Blank** (`fill_in_the_blank`, legacy alias `challenge_fill_blanks`) — exactly one ordered answer per `[[BLANK_i]]` placeholder, template-completion check, and assembled program.
  5. **Error Correction** — identifies and corrects actual errors, returns a `corrections[]` list without rewriting unrelated code.
  6. **Debug Existing Code** — diagnoses bugs, returns a `debug_findings[]` list and a fixed program preserving intended behavior.
  7. **Automatic Detection** (`auto`) — AI-first (`analysis.detected_mode`), heuristic fallback, never silently downgrades an explicit user choice.
- **Structured AI output hardening** — markdown-fence stripping, embedded-JSON extraction fallback, tolerant normalization (null lists → `[]`, mode aliases, missing optional fields), strict Pydantic validation, 502 `ai_invalid_response` on schema mismatch, retry/backoff on rate limits/timeouts/5xx.
- **Static AST validation** (`POST /api/v1/validate`) — `ast.parse` only, never executes code; returns line/column diagnostics. Generated whole programs are syntax-checked automatically and get one automatic AI syntax-repair attempt if invalid.
- **Controlled test execution** (`POST /api/v1/test`) — temporary directory, `python -I`, sanitized environment (no server secrets), wall-clock timeout with process-tree termination, output-byte cap, expected-output comparison.
- **Verification pipeline** (`POST /api/v1/verify`) — syntax check → controlled cases (explicit manual cases, otherwise AI analysis sample cases) → per-case results → optional single AI repair using concrete failure feedback → re-verification. Reports `verified: false` and `status: "no_test_cases"` when nothing was executed.

### Extension & UI
- **Chrome Extension Manifest V3** — Popup + docked Side Panel sharing state through `chrome.storage.local`; `sidePanel`, `storage`, `activeTab` permissions only; local `host_permissions` only.
- **Clear status & transparency** — Backend Online/Offline, Editor detected (type + blank count), Keyboard state, active Question badge (ProgramID / Custom / None), generation mode selector, Solution status badge (`Not validated` / `Syntax valid` / `Verified (n/n tests)` / `Verification failed` / `Not verified`), character progress bar, explicit alert messages with real causes.
- **Question lifecycle isolation** — editing the question, Read Question, ProgramID change, editor-type change (MFIB ↔ EI ↔ Practice), tab navigation/refresh: aborts in-flight requests, clears analysis/code/blank answers, clears stale question text for page changes, resets the Smart Keyboard session.
- **Smart Keyboard controls** — Start, Pause, Resume, Stop, Reset, typing speeds (`12 / 28 / 60 / 110 ms`), Replace existing content option, live progress (`typed / total chars`, percentage), blank-by-blank progress for MFIB.
- **Testing & verification panel** — manual `stdin` / expected output fields, one-off Run Test, and Verify Solution with an optional "Ask AI to fix the solution if tests fail" checkbox.
- **Never overwrite existing code** — a snapshot of the live editor is captured at generation time and re-checked at Start: if editor contents, blank values, template, or editor type changed, insertion is cancelled, the stale solution is discarded and fresh analysis is requested. Edit/error-correction/debug modes apply **targeted line patches** (LCS diff hunks) instead of replacing the program. Whole-program replacement of non-empty content requires a **two-step explicit user approval** (`Start` → `Approve & Replace`). Reset restores the exact original editor baseline.
- **600-point SkillRack progress tracker** — reads only visible SkillRack page text to show `Points: X / 600`, progress bar, milestone status, and completed vs pending practice program counts with evidence snippets; values are never estimated or fabricated (unknown stays "—/unknown"). Inactive tab keeps the last real SkillRack capture.
- **DC & DT preparation (after the 600-point milestone)** — unlocks automatically when the milestone is detected (or via a clearly-labelled manual 600+ confirmation). Calls `POST /api/v1/prep` for topic identification, concept explanation, key points, common mistakes, approach hints, syntax notes, debugging checklist/feedback on a draft, sample I/O examples, and similar practice questions with examples/hints. It never generates a final solution for the assessment question, never auto-answers/submits live graded assessments, and similar questions can be loaded into the question box for practice in the local editor.

### Editor support
- **SkillRack-first**: **Practice Question Ace editor** (`#ctutortxtCode`, `#ctracktxtCode`, or any visible `.ace_editor` container via a MAIN-world bridge), **SkillRack Challenge/EI Ace editor** (`#ctracktxtCode` on `/faces/candidate/codeprogram.xhtml`, confirmed live), **SkillRack plain-textarea code editor** (`#txtCode` fallback when Ace is unavailable), **SkillRack Challenge MFIB** (dynamic multi-blank input fields with ordered template reconstruction), **SkillRack Challenge EI** (textarea fallback), plus the **Local Practice Editor** (official marker guarded).
- **Detection reliability** — content scripts run in **all SkillRack frames** (`all_frames: true`, `https://*.skillrack.com/*`); editor-less sub-frames stay silent so the editor-owning frame answers; top frames with child frames defer negative answers briefly; PING/GET_EDITOR_STATE retry on dynamic page loads; a MutationObserver emits `EDITOR_READY_EVENT` / `EDITOR_CHANGED_EVENT` / `CHALLENGE_CHANGED_EVENT` on editor appearance, disappearance, re-appearance, type change, or ProgramID change.
- **Adapter contract** — detection, state read, positional/append/targeted line replace/full replacement, focus, question extraction, blank operations; unsupported layouts return an accurate "Unsupported Editor" state with manual copy/paste fallback. No adapter ever clicks SkillRack Run/Save/Submit or submits `form#code`.

---

## 3. Technology Stack

| Layer | Technologies |
| --- | --- |
| **Backend** | Python 3.10+, FastAPI (`>=0.115,<1.0`), Uvicorn (`>=0.30,<1.0`), Pydantic v2 (`>=2.7,<3.0`), `python-dotenv`, `httpx` async client |
| **AI** | Google Gemini REST API (`generativelanguage.googleapis.com/v1beta`, `generateContent` with `responseMimeType: application/json`) via backend-only `x-goog-api-key` |
| **Validation & execution** | stdlib `ast`, `subprocess` (`python -I`), `tempfile`, timeouts, output caps, process-tree kill |
| **Extension** | Chrome Extension Manifest V3, HTML5, CSS3, vanilla JavaScript (ES modules), Chrome APIs (`sidePanel`, `storage`, `tabs`, `runtime`), MAIN-world content script bridge |
| **Local Practice Editor** | Vanilla HTML/CSS/JS, served via FastAPI `StaticFiles` |
| **Testing** | `pytest`, FastAPI `TestClient`, `httpx.MockTransport`, Node.js `vm`/`assert`, `node --check` |
| **Persistence** | Extension state in `chrome.storage.local`; SQLite reserved (`backend/database/` placeholder, `DATABASE_URL` in `.env.example`) |

---

## 4. System Architecture

```mermaid
flowchart LR
    User(["User"])
    UI["Extension UI\n(popup / Side Panel\nshared/companion-ui.js)"]
    BG["MV3 Service Worker\n(background.js)"]
    CS["Content Script\n(content.js)"]
    ADP["Adapters\n(skillrack-adapter.js\nskillrack-challenge-adapter.js\nskillrack-progress.js)"]
    BR["MAIN-world Bridge\n(skillrack-page-bridge.js)"]
    API["FastAPI Backend\n(backend/main.py)"]
    AI["AI Pipeline\n(question_analyzer.py\ncode_generator.py\nexam_prep.py\ngemini_client.py)"]
    VAL["Validator & Verifier\n(syntax_validator.py\ntest_runner.py\nsolution_verifier.py)"]
    Gemini["Google Gemini API"]
    Local["Local Practice Editor\n(/practice-editor/)"]
    SR["SkillRack Editor\n(Ace / MFIB / EI)"]

    User --> UI
    UI -- "HTTP JSON 127.0.0.1:8000" --> API
    UI -- "runtime.sendMessage\n(editor commands)" --> BG
    BG -- "tabs.sendMessage" --> CS
    CS --> ADP
    ADP -- "DOM attribute bridge" --> BR
    CS --> Local
    ADP --> SR
    API --> AI
    API --> VAL
    AI -- "x-goog-api-key (backend only)" --> Gemini
    API -. "StaticFiles" .-> Local
```

**Architecture highlights**

- **Backend** (`backend/main.py`): app factory with lifespan logging, explicit CORS allowlist + unpacked-extension origin regex, request-size guard (HTTP 413), unified JSON error handlers, routes for health/status/analyze/generate/prep/validate/test/verify, static mount for the practice editor.
- **Service worker** (`extension/background.js`): event-driven MV3 worker; seeds storage defaults, checks backend `/health`, allows editor commands only from extension pages and only for local/SkillRack tabs (apex + any `*.skillrack.com` subdomain, HTTPS only), persists the active editor tab id and progress in `chrome.storage.local` (memory cache only), resets keyboard state on tab reload/URL change/close.
- **Content script** (`extension/content.js`): adapter host + Smart Keyboard state machine (`idle → typing ↔ paused → completed/stopped → idle`), session tokens to invalidate stale timers, visible on-page banner, progress events, frame-aware messaging, and snapshot/baseText preservation for safe Reset.
- **UI controller** (`extension/shared/companion-ui.js`): single controller for popup and side panel; owns question/editor state, `questionVersion` invalidation, `AbortController` request tracking, mode routing, editor snapshot verification, LCS line-patch computation, replace approval, validation/verification rendering, 600-point progress card, and DC/DT preparation UI.

A detailed architecture reference (adapter contract, state ownership, Smart Keyboard state machine, security design) lives in [`documentation/SYSTEM_ARCHITECTURE.md`](documentation/SYSTEM_ARCHITECTURE.md).

---

## 5. AI & Code Generation Workflow

### 5.1 End-to-end flow

1. **Detect editor** — UI pings the service worker → content script → adapter; receives `editorType`, label, blank count, ProgramID, keyboard state.
2. **Read question** — on supported SkillRack pages the adapter extracts the cleaned visible question (noise/nav/execution-result blocks removed), starter code or challenge template, ProgramID and mode hint. On the local editor or any other tab, the user pastes the question.
3. **Analyze** — `POST /api/v1/analyze` → Gemini returns structured analysis including `problem_category` (fundamentals, strings/lists/dicts/sets, number theory, mathematics, patterns, searching/sorting, recursion, matrix, stacks/queues, linked lists, trees, graphs, hashing, DP, greedy, OOP, exceptions, comprehensions, iterators/generators, lambdas, I/O, general), `detected_mode`, and `sample_test_cases`.
4. **Classify** — `auto` mode prefers `analysis.detected_mode`; keyword heuristics are only a fallback. Modes needing starter code downgrade to `complete_program` only if the editor has no starter code. Challenge multi-blank editors always use `challenge_fill_blanks`; explicit modes never silently downgrade.
5. **Generate** — `POST /api/v1/generate` selects a mode-specific system instruction, injects the question, analysis, existing code/cursor or blank template, and post-processes the response:
   - fill-in-the-blank: validates exact answer count and placeholder presence, builds `template_completed_code`;
   - fill-missing-lines: strips duplicated starter lines / re-declared `input()` variables, resolves a deterministic insertion row, assembles the completed program;
   - whole programs: validates syntax via AST and attempts one AI syntax-repair pass if invalid;
   - always returns `is_tested: false` (generation never claims execution verification).
6. **Verify** — `POST /api/v1/verify` runs syntax → controlled cases → optional single AI repair → re-verification. The UI only adopts an AI-improved whole program when it passes verification.
7. **Insert** — Smart Keyboard types the reviewed code or blank answers into the editor, visibly and under user control.

### 5.2 Failure handling

| Failure | Behaviour |
| --- | --- |
| Missing/placeholder key | HTTP 503 `ai_not_configured` |
| HTTP 429 rate limit | Retried with backoff (up to 2 retries), then HTTP 429 `ai_rate_limited` |
| Timeout | Retried, then HTTP 504 `ai_timeout` |
| Network/5xx | Retried for 5xx, then HTTP 502 `ai_upstream_error` |
| Auth failure (401/403) | HTTP 502 `ai_upstream_error` (not retried) |
| Malformed JSON / fenced JSON / prose-wrapped JSON | Fences stripped; first balanced JSON object extracted; otherwise HTTP 502 `ai_invalid_response` |
| Incomplete schema | Pydantic validation error → HTTP 502 `ai_invalid_response` |
| Invalid generated syntax | Reported as `syntax_valid: false` with message after one repair attempt |
| Blank count / placeholder mismatch | HTTP 502 `ai_invalid_response` |
| Stale response after question change | Request aborted client-side and ignored by `questionVersion` check |

### 5.3 DC / DT preparation workflow (after the 600-point milestone)

`POST /api/v1/prep` powers an exam-preparation workflow that is deliberately **learning-only**:

1. The **SkillRack 600-Point Progress** card reads only visible SkillRack page text (`GET_SKILLRACK_PROGRESS` → `skillrack-progress.js`) and reports `points`, `milestoneReached`, `completedPrograms`, `pendingPrograms`, `totalPrograms`, evidence snippets, source URL, and capture time. Values that are not visible are returned as `null` — never estimated.
2. When `milestoneReached === true` (points ≥ 600), the **DC & DT Preparation** card unlocks automatically (or the user can explicitly confirm 600+ points manually, clearly labelled as not verified from SkillRack).
3. **Prepare Topic** sends the question plus the current draft code (if any) to `/api/v1/prep`. The backend asks Gemini for: topic/subtopics/difficulty/category, concept summary & explanation, key points, common mistakes, approach hints, syntax notes, debugging checklist, feedback on the draft, sample concept I/O, and 3 similar practice questions with examples/hints. The system prompt explicitly forbids a complete solution/final code for the submitted question; the response schema has **no solution/code field** for the original question. Draft code syntax is verified locally with `ast.parse` (never executed by `/prep`).
4. **Load this practice question** puts a similar practice question into the question box for the normal Generate → Verify → practice loop in the local Practice Editor. It never types into the live editor on its own.
5. The UI carries an explicit notice and the extension never auto-answers, auto-completes, or submits live graded assessments (no Run/Save/Submit clicks anywhere in production code — asserted by a static test).

---

## 6. Editor Integration & Smart Keyboard

### 6.1 Supported editors

| Editor | Detection | Read question | Insertion |
| --- | --- | --- | --- |
| **SkillRack Practice Question Ace Editor** (`tutorprogram.xhtml` and other Ace pages) | `#ctutortxtCode` or any visible `.ace_editor` container + verified Ace instance via MAIN-world bridge (all frames) | Visible question extraction with noise/execution-result filtering, starter code, ProgramID, mode hint | Ace session `insert` / `replace` / `setValue`; positional `insertAt` for missing lines; targeted `replaceLines` patches for corrections; undo/change events preserved |
| **SkillRack plain-textarea code editor** (`#txtCode` fallback) | Visible editable `#txtCode` / `#txtProgram` / `#txtAnswer` / editor-ish textarea when Ace is unavailable | Same extraction pipeline | Textarea value / selection-aware insertion / targeted `replaceLines`; `input`+`change` events |
| **SkillRack Challenge MFIB** (`codeprogram.xhtml`, multiple blanks) | `#codeeditorpanel` / `#multifibpanel` (or visible fallback editor panel) with visible text blanks | `.ui-card-content` question + reconstructed template with `[[BLANK_i]]` in DOM order + current blank values | Each blank input filled in order with `input`/`change` events after template & blank-value snapshot match; never submits `form#code` |
| **SkillRack Challenge / EI Ace Editor** (`codeprogram.xhtml`) | `#ctracktxtCode` (confirmed live id, class `ace_editor ace-monokai ace_dark`) or `#ctutortxtCode`; requires verified Ace instance via the allowlisted MAIN-world bridge (`containerId` validated; no cross-editor fallback) | `.ui-card-content` question + starter code read through bridge; `edit_existing_code` mode hint when edit wording is present; generic SkillRack extraction fallback | Ace session `replaceLines` targeted patches / `insertAt` / `setValue` through the bridge; never submits the form |
| **SkillRack Challenge EI (textarea fallback)** (`codeprogram.xhtml`) | Visible non-Ace textarea in editor panel / `form#code` / `#txtCode` with zero blanks | `.ui-card-content` question + starter code; mode hint `edit_existing_code` when edit wording is present | Textarea targeted `replaceLines` patches (correction modes) or insertion; never submits the form |
| **Local Practice Editor** | Official markers (`meta[name="pykey-editor"]`, `body[data-pykey-official-editor]`, `#practice-code-editor[data-pykey-editor="true"]`) on `127.0.0.1` / `localhost` only | Not applicable (paste question) | Textarea value updates with `input`/`change` events; cursor state from selection |
| **Unsupported layouts** | `editorType: "unsupported"` | — | Clear message + manual copy/paste fallback (never forced insertion) |

### 6.2 Safe insertion guarantees (never overwrite existing code by default)

1. **Snapshot at generation** — before calling `/api/v1/generate`, the UI reads the live editor state (`code`, `editorType`, `blankCount`, MFIB blank values, template validity) and stores it with the generated result.
2. **Re-check at Start** — clicking Start re-reads the editor and compares it with the snapshot. If anything changed (manual edits, typed blank values, template change, editor-type switch MFIB ↔ EI ↔ Ace, missing snapshot for a starter-code mode), insertion is **cancelled**, the stale solution is discarded, and the user is asked to Analyze / Generate again. The content script independently validates `expectedBaseCode` / `expectedTemplate` / `expectedBlankValues` as a second line of defence.
3. **Mode-specific insertion** —
   - `fill_missing_lines`: only the missing lines are typed at the resolved row (`at_position`); starter code stays untouched.
   - `edit_existing_code`, `error_correction`, `debug_existing_code`: a line-level LCS diff (computed between the original snapshot and corrected code) is applied as **targeted line patches** (`replaceLines` per hunk, bottom-up). Unchanged lines are never rewritten or cleared.
   - `fill_in_the_blank` / MFIB: only the corresponding blank inputs are filled, in DOM order, one answer per blank.
   - `complete_program`: appended after a blank line unless the user explicitly requests replacement.
4. **Explicit approval for full replacement** — when `Replace existing editor content` is checked and the editor is non-empty, the first Start only shows a warning and changes the button to **Approve & Replace**; a second explicit click is required. Even then the original content is kept as the Reset baseline.
5. **Reset restores the exact baseline** — every session stores the original editor content (or original MFIB blank values) at start; Reset restores it verbatim, even after an approved replacement or partial patches.
6. **Never auto-run/save/submit** — production extension code contains no `.click()`, `.submit()`, `requestSubmit()`, or synthesized mouse/pointer events; adapters write values only and dispatch `input`/`change` events.

### 6.3 Smart Keyboard workflow

1. Review the generated code (and verification status). Start inserts at the resolved row for missing lines, applies patches for correction modes, fills blanks for MFIB, or appends/replaces (with approval) for complete programs.
2. Click **Start** — the extension focuses the target editor and types/patches at the selected speed. A visible page banner (`#pykey-visible-indicator`) and the practice editor pill show progress.
3. **Pause** stops the timer immediately; **Resume** continues from the exact character; **Stop** halts and marks the session stopped; **Reset** restores the editor's original baseline content (or original blank values).
4. Restarting after Stop/Complete is safe: the UI resets the previous session first (including MFIB), and the content script rejects a non-reset restart that could duplicate content or lose the original blank baseline.
5. If the editor is destroyed, the URL changes, or the problem identity changes: typing stops, stale state is cleared, and the user is told to reload/reset.
6. **Blank mode** fills each blank sequentially so every field eventually contains exactly its answer; progress counts all answer characters.
7. The extension never clicks Run, Submit, Save, or any assessment control.

---

## 7. Installation & Setup (Windows PowerShell)

### Prerequisites

- **Python 3.10+** (`python --version`)
- **Node.js 18+** (`node --version`) — for JS syntax checks and extension tests
- **Google Chrome** — for the unpacked Manifest V3 extension
- **Google Gemini API key** — from Google AI Studio, for live AI analysis/generation
- **Git** (optional, for cloning)

### Step 1 — Get the project

```powershell
git clone https://github.com/sec23ec018-sudo/AI-Python-Smart-Keyboard.git
cd AI-Python-Smart-Keyboard
```
(or open the existing local project folder `C:\Users\Jaya Jason F\AI-Python-Smart-Keyboard`)

### Step 2 — Create and activate a virtual environment

```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```
If PowerShell blocks script execution, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` or call `.\.venv\Scripts\python.exe` directly.

### Step 3 — Install backend dependencies

```powershell
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

### Step 4 — Configure `.env` (backend configuration & Gemini setup)

```powershell
Copy-Item .env.example .env
```
Edit `.env` (never commit it):

```dotenv
APP_ENV=development
APP_HOST=127.0.0.1
APP_PORT=8000
LOG_LEVEL=info

# Gemini (backend only — never put this key in the extension)
AI_PROVIDER=gemini
GEMINI_API_KEY=your_real_gemini_api_key
GEMINI_MODEL=gemini-2.5-flash
GEMINI_TIMEOUT_SECONDS=30
GEMINI_MAX_OUTPUT_TOKENS=2048

# CORS / allowed origins (optional; extension origins are allowed by regex)
ALLOWED_ORIGINS=http://127.0.0.1:5500,http://localhost:5500,http://127.0.0.1:8000,http://localhost:8000

# Controlled execution / verification
VALIDATOR_ENABLE_SUBPROCESS_EXECUTION=true
VALIDATOR_TIMEOUT_SECONDS=3
VALIDATOR_MAX_OUTPUT_BYTES=65536
VALIDATOR_MAX_CODE_LENGTH=20000
```
- Use **your own** model name if your Google account does not expose the default; any Gemini model that supports `generateContent` with JSON response MIME type works. If your installed `.env` uses a different model (for example a preview/lite model), keep that value — it is the model actually verified against.
- Set `VALIDATOR_ENABLE_SUBPROCESS_EXECUTION=false` to disable all execution (syntax-only validation/verification).
- Without a key, `/health` and `/practice-editor/` still work; AI endpoints return HTTP 503 `ai_not_configured`.

### Step 5 — Start the FastAPI backend

```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```
Check `http://127.0.0.1:8000/health`, `http://127.0.0.1:8000/api/v1/status`, Swagger UI `http://127.0.0.1:8000/docs`. Stop with `Ctrl+C`; restart is safe (stateless backend, no startup/shutdown side effects beyond logging).

### Step 6 — Load the Chrome extension (exact instructions)

1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** (top-right).
3. Click **Load unpacked** and select the `extension` folder inside the project (`...\AI-Python-Smart-Keyboard\extension`).
4. Pin **PyKey Companion** to the toolbar.
5. If you reload the extension after code changes, also refresh any open editor tabs so the content script is re-injected.
6. In Chrome's extension details, `Site access` should show localhost/127.0.0.1 only; SkillRack content scripts are declared in `manifest.json` and run only on SkillRack pages.

### Step 7 — Open the local practice editor & use the companion

```text
http://127.0.0.1:8000/practice-editor/
```
Open the **PyKey Companion** popup → (optionally) click **Side Panel** → paste a question or, on a supported SkillRack page, click **Read Question** → **Analyze Question** → choose a mode (or Auto) → **Generate Python Code** → **Validate** / **Run Test** / **Verify Solution** → **Start**.

---

## 8. API Documentation

Interactive OpenAPI docs: `http://127.0.0.1:8000/docs` and `/redoc`.

### Endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | Liveness, app name, version, environment. |
| `GET` | `/api/v1/status` | Sanitized config status (`ai_configured`, `ai_model`, `validator_execution_enabled`, `cors_origins_count`). |
| `POST` | `/api/v1/analyze` | Structured AI question analysis. |
| `POST` | `/api/v1/generate` | Mode-aware Python code / blank-answer generation with AST syntax check. |
| `POST` | `/api/v1/prep` | DC/DT preparation: topic concepts, hints, debugging/syntax guidance and similar practice questions (never a final solution for the submitted question). |
| `POST` | `/api/v1/validate` | Static AST syntax validation (no execution). |
| `POST` | `/api/v1/test` | Controlled subprocess run with optional stdin/expected output. |
| `POST` | `/api/v1/verify` | Syntax + multi-case controlled verification + optional AI repair. |
| `GET` | `/practice-editor/` | Local practice editor static UI. |

All error responses: `{ "error": "<code>", "message": "<text>" }`; validation errors use HTTP 422 with `{"error": "validation_error", "message": ..., "details": [...]}`.

### `GET /health`
```json
{ "status": "ok", "app_name": "PyKey Companion API", "version": "0.7.0", "environment": "development" }
```

### `GET /api/v1/status`
```json
{
  "available": true,
  "version": "0.7.0",
  "environment": "development",
  "ai_configured": true,
  "ai_provider": "gemini",
  "ai_model": "gemini-2.5-flash",
  "validator_execution_enabled": true,
  "cors_origins_count": 4
}
```

### `POST /api/v1/analyze`
Request: `{ "question": "string (5–10000 chars, non-blank)" }`

```json
{
  "problem_title": "Prime Number Check",
  "problem_description": "Determine whether a given integer n is prime.",
  "input_format": "An integer n on stdin",
  "output_format": "Print True or False",
  "constraints": ["n can be negative, zero, or positive"],
  "sample_inputs": ["7"],
  "expected_outputs": ["True"],
  "edge_cases": ["n <= 1 is not prime", "n = 2 is the smallest prime"],
  "required_language": "Python",
  "implementation_requirements": ["Check divisibility up to sqrt(n)"],
  "problem_category": "number_theory",
  "detected_mode": "complete_program",
  "solution_pattern": "trial division",
  "expected_function_signature": "",
  "complexity_expectation": "O(sqrt(n))",
  "sample_test_cases": [
    { "name": "prime", "stdin": "7\n", "expected_output": "True" }
  ]
}
```
`detected_mode` is one of `complete_program`, `fill_missing_lines`, `edit_existing_code`, `error_correction`, `debug_existing_code`, `fill_in_the_blank`, `uncertain`.

### `POST /api/v1/generate`
Request fields:

| Field | Type | Notes |
| --- | --- | --- |
| `question` | string (5–10000) | Required. |
| `analysis` | `AnalyzeResponse \| null` | Optional; enables AI-first auto mode and richer prompts. |
| `mode` | enum | `complete_program`, `fill_missing_lines`, `edit_existing_code`, `error_correction`, `debug_existing_code`, `fill_in_the_blank` (alias `challenge_fill_blanks`), `auto`. |
| `existing_code` | string \| null (≤20000) | Required for `error_correction` and `debug_existing_code`; used by `fill_missing_lines` and `edit_existing_code`. |
| `challenge_template` / `blank_count` | string / int (1–100) | Required for `fill_in_the_blank`/`challenge_fill_blanks`; template must contain every `[[BLANK_i]]` placeholder. |
| `cursor_row` / `cursor_column` | int ≥ 0 \| null | Optional cursor hint for code-modification modes. |

Example request:
```json
{
  "question": "Correct the errors in the given program caused due to case sensitivity.",
  "mode": "error_correction",
  "existing_code": "print (fruitName)\nprint (vegetableName)\nprint (moviename)",
  "cursor_row": 2,
  "cursor_column": 0
}
```
Example response fields (mode = `error_correction`):
```json
{
  "code": "print (fruitName)\nprint (vegetableName)\nprint (movieName)",
  "approach": "Fix the variable name typo.",
  "explanation": "moviename was corrected to movieName to match the defined variable.",
  "time_complexity": "O(1)",
  "space_complexity": "O(1)",
  "edge_case_handling": [],
  "assumptions": [],
  "complexity": { "time": "O(1)", "space": "O(1)" },
  "completion_mode": "error_correction",
  "blank_answers": null,
  "template_completed_code": null,
  "insertion_row": null,
  "corrections": ["moviename -> movieName"],
  "debug_findings": [],
  "syntax_valid": true,
  "syntax_message": "Python syntax is valid.",
  "is_tested": false
}
```
Additional mode-specific fields:
- `fill_missing_lines`: `insertion_row` (0-based, or null if ambiguous), `template_completed_code` = starter + missing lines (when row resolved).
- `fill_in_the_blank` / `challenge_fill_blanks`: `blank_answers` (ordered, exact count), `code` = `[[BLANK_i]] -> answer` lines, `template_completed_code` = template with answers substituted.
- `debug_existing_code`: `debug_findings`.
- `syntax_valid`/`syntax_message` describe the AST check of the assembled program (null for partial modes without an assembled program).

### `POST /api/v1/validate`
Request `{ "code": "..." }` → `{ "valid": true, "error_type": null, "message": "Python syntax is valid.", "line": null, "offset": null }` or `{ "valid": false, "error_type": "syntax_error", "message": "SyntaxError at line 3, column 5: ...", "line": 3, "offset": 5 }`.

### `POST /api/v1/test`
Request: `code` (required), `stdin_data` (default `""`), `expected_output` (optional), `timeout_seconds` (0.1–10.0, default `VALIDATOR_TIMEOUT_SECONDS`).

Response: `{ status, passed, exit_code, actual_output, expected_output, stderr, output_truncated, execution_time_ms, security_notice }` with `status` ∈ `passed | failed | completed | syntax_error | runtime_error | timeout`. Returns HTTP 503 if execution is disabled.

### `POST /api/v1/verify`
Request:

| Field | Type | Notes |
| --- | --- | --- |
| `code` | string (required) | Program to verify. |
| `test_cases` | array ≤20 | `{ name?, stdin, expected_output }`; explicit cases win over analysis cases. |
| `analysis` | `AnalyzeResponse \| null` | Its `sample_test_cases` are used when `test_cases` is empty. |
| `timeout_seconds` | float 0.1–10 | Per-case timeout override. |
| `improve_on_failure` | bool (default false) | One AI repair attempt on failures; requires `question`. |
| `question` | string \| null | Original question for AI repair. |

Response: `{ code, original_code, improved, attempts, syntax_valid, syntax_message, verified, status, message, total_cases, passed_cases, failed_cases, results[], improvement_note, security_notice }` where `status` ∈ `verified | failed | no_test_cases | syntax_error`. `verified` is `true` only when at least one case ran and all passed.

### `POST /api/v1/prep` (DC / DT preparation — learning only)
Request:

| Field | Type | Notes |
| --- | --- | --- |
| `question` | string (5–10000) | Required; assessment-style question to understand (never auto-answered). |
| `code` | string \| null (≤20000) | Optional draft code for static AST syntax check + debugging guidance (never executed by `/prep`). |
| `focus` | `full \| concepts \| debugging` | Default `full`. |

Response (`PrepResponse`) fields: `topic`, `subtopics[]`, `difficulty`, `category`, `concept_summary`, `concept_explanation`, `key_points[]`, `common_mistakes[]`, `approach_hints[]`, `debugging_checklist[]`, `syntax_notes[]`, `debugging_feedback[]`, `similar_practice_questions[]` (`title`, `topic`, `difficulty`, `problem_statement`, `input_format`, `output_format`, `examples[{input,output,explanation}]`, `constraints[]`, `hints[]`), `sample_io[{input,output,explanation}]`, `code_syntax_valid`, `code_syntax_message`, `prep_only_notice`.

**There is no solution/code field for the original question.** Draft syntax validity is computed by `ast.parse` on the backend (not by the model); a syntax failure is prepended to `debugging_feedback`. Errors follow the same JSON error shape (503 when AI is unconfigured, 422 on invalid payload, 502 on malformed model output).

---

## 9. Testing & Verification

### Automated suites (all run from the repository root)

```powershell
# Backend unit, API, validator, modes/verification, DC-DT prep, E2E & security tests (67 tests)
.\.venv\Scripts\python.exe -m pytest backend\tests -v

# Extension suites (9)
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

### Test categories

- **Backend unit & integration tests** (`pytest`, mocked Gemini via `httpx.MockTransport`): `test_api.py` (23 tests), `test_validator.py` (13), `test_modes_verify.py` (20), `test_e2e_security.py` (4), `test_prep.py` (7 — prep schema/normalization, syntax feedback, no-solution-code guarantees, unconfigured key, invalid requests).
- **Extension unit/component tests** (Node.js `vm`, mocked DOM/chrome): adapter suites, UI controller suite, content-script safety suite, package integrity/no-auto-submit suite, SkillRack progress extraction suite, editor detection reliability suite.
- **SkillRack integration-in-vm suite** (`test_skillrack_safe_integration.js`) — the real UI controller wired to the real content script + SkillRack Ace adapter + progress extractor with a mocked Ace Editor, proving end-to-end: targeted edit patches preserve untouched SkillRack code, stale editor changes cancel insertion, missing lines insert at the right row, replacement needs two-step approval, Reset restores the exact baseline, visible points drive the 600-point tracker and prep unlock, and prep loads similar practice questions without touching the live editor.
- **Live HTTP smoke test** (real `uvicorn` server): `/health`, `/status`, `/validate`, `/test`, `/verify` (failing case sets, AI-analysis sample cases, no cases), `/practice-editor/`, `/docs`.
- **Live Gemini pipeline** (real `uvicorn` + `.env`-configured Gemini): `analyze → generate → verify` — "Print Square of an Integer", `detected_mode=complete_program`, 1 sample case, `syntax_valid=true`, verify `1/1 passed`, manual case `n=5` → verified. Also live `POST /api/v1/prep` (Sliding Window topic, `category=lists`, 3 similar practice questions with examples, 1 concept example, 3 hints, 2 debugging feedback items on the draft, **no solution/code field**; broken draft returned `code_syntax_valid=false` with the real `SyntaxError` prepended to feedback).
- **Manual Chrome / authenticated SkillRack checks**: **not performed automatically** — checklist below and in `documentation/TESTING.md` §5.

### Recorded results (2027-01-01, SkillRack-first hardening pass)

| Suite / check | Result |
| --- | --- |
| `pytest backend\tests` | **67 passed** (2 third-party deprecation warnings) |
| `test_extension_reliability.js` | **Passed** |
| `test_skillrack_adapter.js` | **Passed** (now includes plain `#txtCode` textarea support) |
| `test_skillrack_challenge_adapter.js` | **Passed** (now includes MFIB snapshot-mismatch rejection, ordered blank mapping, restart/reset baseline test) |
| `test_skillrack_challenge_ace.js` | **Passed** (9 scenarios: isolated-world `#ctracktxtCode` detection, bridge reads, targeted editing preserving existing code, Reset baseline, stale editor/program cancellation, destroyed editor stop/recover, read-only/unsupported fallbacks, allowlisted bridge contract) |
| `test_ui_modes_and_verify.js` | **Passed** (12 scenario groups) |
| `test_content_safety.js` | **Passed** (12 safety scenarios incl. patch diffs, stale snapshot rejection, replacement baseline reset) |
| `test_manifest_and_html.js` | **Passed** (incl. `https://*.skillrack.com/*`, `all_frames`, progress script, and no-auto-click/submit static check) |
| `test_skillrack_safe_integration.js` | **Passed** (7 integrated SkillRack scenarios) |
| `test_skillrack_progress.js` | **Passed** (8 progress-extraction scenarios incl. no-fabrication checks) |
| `test_editor_detection.js` | **Passed** (6 scenarios: subdomain guard, sub-frame silence, sub-frame editor, top-frame deferral, dynamic appear/disappear/re-appear, generic Ace container) |
| `node --check` on all extension + adapters + editor JS files | **Passed** |
| `python -m compileall -q backend` | **Passed** |
| Live HTTP smoke test | **Passed** |
| Live Gemini `analyze → generate → verify` | **Passed** (1/1 verified) |
| Live Gemini `POST /api/v1/prep` (with draft code + broken draft) | **Passed** (no solution code field; real syntax error reported from draft) |
| Real-Chrome SkillRack UI (Ace / MFIB / EI / progress page / DC-DT prep unlock) | **Pending — requires interactive browser/login** |

### Manual verification steps (real Chrome + SkillRack)

1. `chrome://extensions` → Developer mode → **Load unpacked** → `extension/` → no errors. Reload the extension after updates and refresh open SkillRack tabs.
2. Open `http://127.0.0.1:8000/practice-editor/` → popup shows **Backend: Online**, **Editor: Local Practice Editor**, **Question: None**. Load Sample → Validate → Run Test (`World` / `Hello, World!`) → Verify Solution → Start/Pause/Resume/Stop/Reset → Start again (no duplicate content).
3. **SkillRack Practice Question (Ace)**: open an authorized practice program; popup should show `Editor: SkillRack Ace Editor` (if it shows "Editor Not Detected", wait for the editor to load, click Refresh, and note the console/editor panels — this is the remaining live check for detection). Click **Read Question** → Analyze → choose mode → Generate → Verify → Start. For a correction/edit question confirm only the changed line is patched and other lines (comments, untouched statements) remain; use Stop/Reset mid-way and confirm the original program is restored exactly.
4. **Snapshot guard**: generate a solution, manually edit the SkillRack editor, then click Start → insertion must be cancelled with "Editor contents changed since analysis", the preview must clear, and you must Analyze/Generate again.
5. **Complete program with existing editor code**: check "Replace existing editor content", click Start once → button becomes **Approve & Replace** and nothing changes; click again → replacement types; click Reset → original content restored.
6. **Challenge MFIB** (`codeprogram.xhtml` with multiple blanks): Read Question should report the blank count; Generate → verify each answer lands in its matching blank in order; modify a blank manually before Start → insertion must be cancelled; after completion use Reset → original blank values restored; confirm no Run/Save/Submit button is clicked and the form is not submitted.
7. **Challenge EI** (existing code textarea): Read Question → Generate correction → Verify → Start; confirm targeted patch on only changed lines; Reset restores the original; ProgramID switch (e.g. 11008 → 11009) clears old question/code/answers; MFIB ↔ EI switch clears state.
8. **600-point tracker**: open your SkillRack profile/progress page (where points are visible) → click **Check Progress** (or refresh status) → confirm `Points: X / 600`, progress bar, milestone text, completed/pending program counts, evidence/source text match exactly what the page shows. If the page shows points in a different format and the tracker shows "unknown", capture the visible label wording so the pattern parser can be extended — never expect an estimate.
9. **DC/DT preparation**: once points ≥ 600 are detected (or click "Confirm 600+ points manually" and note the manual label), paste/read a DC/DT-style question → **Prepare Topic** → confirm concepts, hints, similar practice questions, sample I/O and debugging guidance appear with no final solution for the question; optionally paste broken draft code and confirm the syntax error is reported. Click **Load this practice question** on a similar question and confirm it only fills the question box (nothing is typed into the live editor automatically).
10. Close/reopen popup and Side Panel mid-operation; confirm progress/status and stored progress/prep data stay consistent. Test an editor in an iframe (if any SkillRack page uses one) and confirm detection still works after refresh.

---

## 10. Security

- **Credentials** — `GEMINI_API_KEY` lives only in backend `.env`; `.env` is gitignored and was never committed; keys are never logged, returned by `/status`, or present in `extension/` or `practice-editor/` (asserted by backend and Node tests). Rotate the key if it was ever shared.
- **CORS** — explicit local origins + `chrome-extension://[a-p]{32}`; wildcards/placeholders rejected.
- **Extension permissions** — `sidePanel`, `storage`, `activeTab`; `host_permissions` limited to `http://127.0.0.1/*` and `http://localhost/*`; content scripts match only local origins and `https://*.skillrack.com/*`; the service worker accepts editor commands only from extension pages and only for local legacy tabs or HTTPS SkillRack apex/subdomains (lookalike domains rejected by test).
- **Official editor guard** — local typing requires the official practice editor markers; SkillRack typing requires a verified adapter (Ace instance, MFIB blanks, EI/plain textarea) and the page's own `input`/`change` events only.
- **No overwriting / no auto-submit** — editor snapshot verification at Start, targeted line patches for correction modes, two-step approval for full replacement, baseline-preserving Reset, and a static test asserting production code has no `.click()`, `.submit()`, `requestSubmit()`, or synthesized mouse/pointer events.
- **Progress tracker integrity** — SkillRack points/progress are parsed only from currently visible page text; missing/implausible values stay `null` ("unknown"), no requests are sent to SkillRack, and no scoring system is touched.
- **DC/DT preparation integrity** — the prep prompt forbids solutions for the submitted assessment question, the response schema contains no solution/code field, draft code is only statically parsed, and no prep control writes to any editor or submits any assessment.
- **Controlled execution** — `python -I`, temporary directory, minimal environment (no inherited secrets), 0.1–10 s wall-clock timeout with process-tree kill, 64 KB output cap, 20,000 char code cap, execution-disable switch.
- **Input validation** — Pydantic field limits + `MAX_REQUEST_BODY_BYTES` (HTTP 413).
- **DOM safety** — all dynamic UI text uses `textContent`/`createElement`; HTML has no inline scripts, remote scripts, `javascript:` URLs or inline handlers.
- **AI output treated as untrusted** — strict schema validation before use; generated code is never executed without explicit user verification and is sandbox-restricted when it is.
- **State hygiene** — no stale AI answer may appear under a new question (request abort + version checks + content reset).
- **Service worker** — no critical state in worker globals; persisted activity resets on navigation.

---

## 11. Known Limitations

- **Real-Chrome and SkillRack live verification is manual.** All adapter logic, iframe/deferral behaviour, dynamic editor events, targeted patches, MFIB snapshot checks, and the progress extractor are covered by Node.js `vm` tests with mocked Ace/DOM structures; real Chrome popup/side panel/SkillRack DOM behaviour (including PrimeFaces dynamic updates, authenticated layouts, real profile-page point labels, and actual cross-frame messaging) has **not** been exercised by an automated browser in this environment. Screenshots reflect an earlier UI revision.
- **600-point progress labels are heuristic.** Points/count parsing recognizes common visible patterns such as `Points : 450`, `Total Points = 600`, `450 points`, `Programs Completed: 120`, `Pending: 30`, `18 / 50 programs`. If the real SkillRack profile/progress page uses different wording or renders those values only behind an API that is not visible text, the tracker reports `available: false` / `points: null` ("unknown") rather than guessing. It must be validated on the user's live SkillRack progress/profile page.
- **DC/DT prep unlock** requires either visible SkillRack points ≥ 600 or an explicitly labelled manual 600+ confirmation. There is no URL-level detection of live DC/DT assessment pages; instead the extension never auto-answers/submits, `/prep` never returns a solution for the submitted question, and the UI warns not to paste answers into a live graded assessment.
- **Subprocess isolation is not an OS-level sandbox.** `python -I`, temp directories, stripped env, timeouts and process-tree kill reduce risk for local educational use but do not provide container/OS isolation. Do not execute untrusted third-party code in production or multi-tenant setups.
- **Not every SkillRack exercise layout is supported.** Pages without an Ace container, a visible editor textarea, Challenge panels, or the EI textarea report "Unsupported Editor" and rely on manual copy/paste. Multi-frame detection is best-effort: editor-less sub-frames stay silent and top frames defer negative answers, but unusual frame topologies may still need a page refresh.
- **AI quality depends on Gemini and the prompt.** Automated tests validate structure, retries, fallbacks, and pipeline behaviour; live Gemini was verified on a sample problem. Generated solutions for arbitrary problems still require user review/verification.
- **Model naming drift.** Gemini model availability changes; if the configured model is rejected by Google, update `GEMINI_MODEL` in `.env`. `.env.example` uses `gemini-2.5-flash`; the local `.env` was verified with its own configured model.
- **Local pasted questions on third-party pages** work for analysis/generation, but Smart Keyboard insertion only runs on supported editors (local practice editor and SkillRack adapters).
- **No persistent history/database.** `backend/database/` is a reserved placeholder; extension UI state lives in `chrome.storage.local`.
- **No batch multi-case test authoring UI** — verification uses manual stdin/expected input(s) and/or AI-extracted sample cases.
- **Default auto-reset on restart** restores the editor baseline before re-typing; any manual edits made between Stop and Start are overwritten by that reset (a deliberate anti-duplication trade-off; Reset/Replace semantics are surfaced in the UI).

---

## 12. Repository Structure

```text
AI-Python-Smart-Keyboard/
├── backend/
│   ├── ai/
│   │   ├── code_generator.py       # Mode prompts, resolver, missing-line logic, syntax repair, improve
│   │   ├── gemini_client.py        # Async Gemini REST client (retries, JSON extraction, error mapping)
│   │   ├── question_analyzer.py    # Structured analysis incl. category, detected_mode, sample tests
│   │   ├── exam_prep.py            # DC/DT prep prompt + syntax feedback (no assessment solutions)
│   │   └── schemas.py              # Pydantic v2 models (tolerant normalization)
│   ├── database/
│   │   └── __init__.py             # Reserved for future SQLite persistence
│   ├── validator/
│   │   ├── schemas.py              # Validate/Test/Verify schemas
│   │   ├── syntax_validator.py     # Static AST validator
│   │   ├── test_runner.py          # Controlled subprocess runner
│   │   └── solution_verifier.py    # Syntax -> cases -> optional AI repair pipeline
│   ├── tests/
│   │   ├── test_api.py             # API, AI mocking, modes, CORS, validation
│   │   ├── test_validator.py       # AST validator & runner limits
│   │   ├── test_modes_verify.py    # Expanded modes & verification pipeline
│   │   ├── test_prep.py            # DC/DT prep endpoint & no-solution guarantees
│   │   └── test_e2e_security.py    # End-to-end & secret hygiene
│   ├── config.py                   # Environment-driven Settings
│   ├── main.py                     # FastAPI app, routes, CORS, guards, static mount
│   └── requirements.txt
├── documentation/
│   ├── PRD.md                      # Product requirements
│   ├── SYSTEM_ARCHITECTURE.md      # Implemented architecture reference
│   ├── TESTING.md                  # Strategy, suites, manual checklist
│   └── USER_STORIES.md
├── extension/
│   ├── adapters/
│   │   ├── skillrack-adapter.js            # SkillRack Ace + textarea fallback + targeted replaceLines
│   │   ├── skillrack-challenge-adapter.js  # Challenge MFIB + EI adapter (patch/insert support)
│   │   ├── skillrack-progress.js           # Visible-page 600-point / program-count extractor
│   │   └── skillrack-page-bridge.js        # MAIN-world Ace bridge (insert/replaceLines)

│   ├── shared/companion-ui.js      # Popup + Side Panel controller
│   ├── tests/
│   │   ├── test_extension_reliability.js
│   │   ├── test_skillrack_adapter.js
│   │   ├── test_skillrack_challenge_adapter.js
│   │   ├── test_ui_modes_and_verify.js
│   │   ├── test_content_safety.js
│   │   ├── test_manifest_and_html.js
│   │   ├── test_skillrack_safe_integration.js
│   │   ├── test_skillrack_progress.js
│   │   └── test_editor_detection.js
│   ├── icons/                      # 16/32/48/128 px icons
│   ├── background.js               # MV3 service worker
│   ├── content.js                  # Adapter host + Smart Keyboard engine
│   ├── manifest.json               # Manifest V3
│   ├── popup.html / popup.js
│   ├── sidepanel.html / sidepanel.js
│   └── styles.css
├── practice-editor/
│   ├── editor.js
│   ├── index.html
│   └── styles.css
├── screenshots/pykey-overview.png
├── .env.example
├── .gitignore
├── PROGRESS.md
└── README.md
```

---

## 13. Future Improvements

- **Local SQLite persistence** (`backend/database/`): session history, saved questions, verification logs.
- **Multi-case batch verification UI** for authoring and running several stdin/expected cases at once.
- **Stronger execution sandboxing** (container/OS isolation, memory cgroups) for stricter untrusted-code guarantees.
- **Automated real-browser E2E tests** (Playwright loading the unpacked extension against the local editor and mocked SkillRack layouts).
- **Configurable backend URL** and model selection in the extension UI.
- **Streaming AI responses/progress** and richer explanation rendering.
- **Additional editor adapters** built on the existing adapter contract.

---

## 14. Resume-Ready Technical Summary

**PyKey Companion — AI-Powered Python Smart Keyboard & Coding Companion** (Python, FastAPI, Google Gemini, JavaScript, Chrome Extension MV3)

- Built an end-to-end developer assistant integrating a **Manifest V3 Chrome extension** (Popup + Side Panel) with a **FastAPI/Pydantic v2 backend** and the **Gemini REST API**, covering editor detection → question extraction → AI analysis → classification → code generation → validation/verification → user-controlled insertion.
- Designed a **7-mode code generation pipeline** (complete program, fill missing lines, edit existing, fill-in-the-blank, error correction, debug existing, AI-first auto detection) with mode-specific prompts, deterministic post-processing (starter-code de-duplication, insertion-row resolution, placeholder/answer-count validation), AST syntax validation, and an automatic single-pass syntax repair.
- Implemented a **solution verification pipeline**: static `ast.parse` validation, isolated subprocess execution (`python -I`, temp dir, sanitized env, timeout with process-tree kill, output caps), multi-case pass/fail reporting, explicit `no_test_cases`/`failed` states (never falsely verified), and one AI repair attempt using concrete failure feedback followed by re-verification.
- Engineered **four editor integrations** behind a clean adapter contract: local practice editor, SkillRack Ace Editor through a MAIN-world page bridge, SkillRack Challenge multi-blank (MFIB) fields with ordered template reconstruction, and SkillRack Challenge EI textarea — all without clicking Run/Submit/Save or submitting platform forms.
- Built a **Smart Keyboard engine** with Start/Pause/Resume/Stop/Reset, configurable speeds, replace-vs-append-vs-positional insertion, session-token invalidation of stale timers, visible on-page progress, blank-by-blank progress, and anti-duplication restart rules.
- Implemented **safe insertion for SkillRack**: editor snapshots captured at generation and re-verified at Start (cancel + discard stale solution on any change), targeted LCS line-patch edits for edit/error-correction/debug modes, two-step approval for whole-program replacement, exact-baseline Reset, and a static guarantee that production code never clicks/submits Run/Save/Submit.
- Added a **600-point SkillRack progress tracker** that reads only visible page text (points, milestone, completed vs pending programs, evidence snippets; unknown values stay unknown) and a **DC/DT preparation workflow** (`POST /api/v1/prep`) with concept explanations, hints, sample I/O, debugging/syntax feedback and similar practice questions — never a final answer for the assessed question.
- Improved **SkillRack editor detection** with all-frame SkillRack content scripts, sub-frame silence/deferred top-frame negatives, dynamic editor appear/disappear/re-appear events, generic Ace-container detection, and a plain `#txtCode` textarea fallback.
- Solved **stale-state and lifecycle defects**: question/ProgramID/editor-type changes abort in-flight requests (`AbortController` + version checks), clear derived state, and reset the content-script session; MV3 service-worker state is event-driven and persisted in `chrome.storage.local` instead of globals.
- Hardened the system: backend-only API keys, CORS allowlists, request-size guards, origin-guarded messaging, no inline scripts or unsafe DOM injection, tolerant-but-strict validation of AI JSON, and retry/backoff for rate limits/timeouts.
- Verified with **67 pytest tests** and **9 Node.js extension test suites** (adapter, reliability, UI mode/verification, content safety, package integrity/no-auto-submit, SkillRack safe-insertion integration, progress extraction, editor detection), plus live-server and live-Gemini runs for `analyze → generate → verify` and `prep`; real-Chrome/authenticated SkillRack checks remain documented manual steps.

---

## 15. Conclusion

PyKey Companion demonstrates a cohesive, security-conscious integration of a Chrome Manifest V3 extension, a FastAPI + Pydantic v2 backend, Gemini AI, static AST analysis, controlled execution, and a verification loop that feeds real test failures back into AI repair. By keeping credentials on the backend, separating code generation from execution, enforcing mode-specific rules, isolating question state, and restricting automation to user-authorized editors with visible controls, it provides a practical, portfolio-ready foundation for AI-assisted Python learning and live coding demonstrations.