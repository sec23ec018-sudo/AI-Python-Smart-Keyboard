# AI-Powered Python Smart Keyboard and Coding Companion (PyKey Companion)

An educational Python coding companion combining a **Chrome Extension (Manifest V3)**, a **FastAPI backend**, **Gemini-powered question analysis and Python 3 code generation**, **static AST syntax validation and controlled subprocess test execution**, and a **local web-based Python practice editor** with visible, user-controlled smart-keyboard controls.

> **Project Status:** **COMPLETE** (Milestones 1–10 implemented and verified; ready for manual Chrome/Gemini verification and GitHub upload). See [`PROGRESS.md`](PROGRESS.md).

---

## Features

- **AI Question Analyzer (`POST /api/v1/analyze`):** Extracts problem title, description, input/output formats, constraints, sample inputs, expected outputs, edge cases, required language, and implementation requirements using Gemini.
- **Python Code Generator (`POST /api/v1/generate`):** Generates Python 3 source code separately from solution approach, algorithm explanation, Big-O time/space complexity, edge-case handling, and assumptions.
- **Static Syntax Validator (`POST /api/v1/validate`):** Parses Python code with `ast.parse` without executing it, returning line-numbered syntax diagnostics and rejecting empty/oversized inputs.
- **Controlled Test Runner (`POST /api/v1/test`):** Runs Python code only when explicitly requested, inside a temporary isolated subprocess (`python -I`) with stripped environment variables, `stdin` support, `expected_output` comparison, wall-clock timeout, and output-size truncation.
- **Local Python Practice Editor (`practice-editor/`):** Self-hosted syntax-highlighted Python editor with line numbers, Tab indentation, Validate/Run/Clear/Reset controls, stdin/expected-output panels, and a live Smart Keyboard status badge.
- **Chrome Extension Popup & Side Panel (`extension/`):** Dark-themed developer UI with backend/editor/keyboard status pills, configurable typing speed, optional content preservation, and visible **Start / Pause / Resume / Stop / Reset** controls restricted strictly to the project's local practice editor.

---

## System Architecture

```text
User ──► Chrome Extension (Popup / Side Panel)
            │                                  ▲
            │ HTTP/JSON (127.0.0.1:8000)       │ Visible, user-controlled
            ▼                                  │ Smart Keyboard (content.js)
      FastAPI Backend (backend/)               ▼
       ├── ai/ (Gemini Question Analyzer & Code Generator)
       ├── validator/ (AST Syntax Check & Controlled Subprocess Runner)
       ├── database/ (Reserved module for local persistence)
       └── /practice-editor/ ──► Local Python Practice Editor (practice-editor/)
```

- **Backend-only secrets:** `GEMINI_API_KEY` is read exclusively by `backend/config.py` from `.env` and never exposed to the browser or extension.
- **Zero-trust code handling:** Generated code is never executed automatically; `POST /api/v1/validate` is purely static, and `POST /api/v1/test` runs in an isolated temporary directory with stripped environment variables.
- **Local-only automation:** `extension/content.js` only activates on `127.0.0.1` / `localhost` when the official practice editor markers (`meta[name="pykey-editor"]`, `data-pykey-official-editor="true"`, `#practice-code-editor[data-pykey-editor="true"]`) are present.

For deeper details, see [System Architecture](documentation/SYSTEM_ARCHITECTURE.md) and [Product Requirements Document](documentation/PRD.md).

---

## Technology Stack

| Layer | Technology |
| --- | --- |
| Browser Extension | Chrome Extension Manifest V3 (HTML5, CSS3, ES Modules) |
| Backend API | Python 3.10+, FastAPI, Uvicorn, Pydantic v2, `httpx`, `python-dotenv` |
| AI Integration | Google Gemini REST API (`generativelanguage.googleapis.com`) via backend `GeminiClient` |
| Validation & Runner | Python `ast` module + `subprocess.Popen` (`python -I`) |
| Practice Editor | Vanilla HTML/CSS/JavaScript with layered Python syntax highlighting |
| Testing | `pytest`, FastAPI `TestClient`, `httpx.MockTransport`, Node.js `vm` / `assert` |

---

## Folder Structure

```text
AI-Python-Smart-Keyboard/
├── backend/
│   ├── __init__.py
│   ├── config.py                   # Environment variable configuration
│   ├── main.py                     # FastAPI app, CORS, error handlers, routes, static editor mount
│   ├── requirements.txt            # Backend Python dependencies
│   ├── ai/
│   │   ├── __init__.py
│   │   ├── schemas.py              # Pydantic models for analyze & generate
│   │   ├── gemini_client.py        # Secure async Gemini REST client
│   │   ├── question_analyzer.py    # Structured Python question analyzer
│   │   └── code_generator.py       # Python 3 code & explanation generator
│   ├── validator/
│   │   ├── __init__.py
│   │   ├── schemas.py              # Pydantic models for validate & test
│   │   ├── syntax_validator.py     # AST-based static syntax validator
│   │   └── test_runner.py          # Controlled subprocess test runner
│   ├── database/
│   │   └── __init__.py             # Database package placeholder
│   └── tests/
│       ├── test_api.py             # API, Gemini mock, error handling, CORS, Swagger tests
│       ├── test_validator.py       # Syntax validator & controlled runner tests
│       └── test_e2e_security.py    # Full E2E pipeline & security hygiene tests
├── extension/
│   ├── manifest.json               # Chrome Manifest V3 configuration
│   ├── background.js               # MV3 service worker, local origin guard, tab lifecycle sync
│   ├── content.js                  # Controlled local practice editor typing engine
│   ├── popup.html / popup.js       # Extension popup UI
│   ├── sidepanel.html / sidepanel.js # Extension side panel UI
│   ├── styles.css                  # Shared dark developer theme
│   ├── shared/companion-ui.js      # Shared UI controller for popup & side panel
│   ├── icons/                      # Extension PNG icons (16, 32, 48, 128)
│   └── tests/
│       └── test_extension_reliability.js # Automated Node vm tests for content/background scripts
├── practice-editor/
│   ├── index.html                  # Official local Python practice editor
│   ├── styles.css                  # Editor dark theme & syntax token styles
│   └── editor.js                   # Syntax highlighting, validation, run, and status listener
├── documentation/
│   ├── PRD.md
│   ├── SYSTEM_ARCHITECTURE.md
│   ├── USER_STORIES.md
│   └── TESTING.md
├── .env.example                    # Placeholder environment variables (copy to .env)
├── .gitignore                      # Excludes .env, .venv, caches, logs, DBs
├── PROGRESS.md                     # Milestone tracker & handoff log
└── README.md                       # Project documentation
```

---

## Windows 11 Setup Instructions (PowerShell)

### 1. Prerequisites
- **Python 3.10+** (`python --version`)
- **Node.js 18+** (`node --version`) — for running JS syntax checks and extension reliability tests
- **Google Chrome** — for loading the unpacked Chrome extension

### 2. Python Virtual Environment & Dependencies
```powershell
cd "c:\Users\Jaya Jason F\AI-Python-Smart-Keyboard"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r backend\requirements.txt
```

### 3. Configure Gemini API Key (`.env`)
```powershell
Copy-Item .env.example .env
```
Open `.env` and set your backend-only key:
```dotenv
GEMINI_API_KEY=your_actual_gemini_api_key_here
GEMINI_MODEL=gemini-2.5-flash
```
> **Never** commit `.env` or copy `GEMINI_API_KEY` into `extension/` or `practice-editor/`.

### 4. Start the FastAPI Backend
```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

### 5. Open the Local Practice Editor
Once the backend is running, open:
- **Local Practice Editor:** `http://127.0.0.1:8000/practice-editor/`
- **Swagger UI API Docs:** `http://127.0.0.1:8000/docs`

*(Optionally, you can also serve `practice-editor/` standalone on port 5500 via `python -m http.server 5500 --directory practice-editor`.)*

### 6. Install the Unpacked Chrome Extension
1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `extension/` directory.
4. Navigate to `http://127.0.0.1:8000/practice-editor/` and open **PyKey Companion** from the toolbar (or click **Side Panel** inside the popup).

---

## API Endpoint Documentation

| Method & Path | Purpose | Key Notes |
| --- | --- | --- |
| `GET /health` | Backend liveness & version check | Returns `status`, `app_name`, `version`, `environment`. |
| `GET /api/v1/status` | Sanitized configuration status | Reports `ai_configured` boolean without exposing `GEMINI_API_KEY`. |
| `POST /api/v1/analyze` | Gemini question analyzer | Accepts `{ "question": "..." }`; returns structured problem breakdown. |
| `POST /api/v1/generate` | Gemini Python 3 code generator | Accepts `question` and optional `analysis`; returns `code`, `approach`, `explanation`, complexities, and `is_tested: false`. |
| `POST /api/v1/validate` | Static AST syntax check | Accepts `{ "code": "..." }`; returns `valid`, `error_type`, `line`, `offset`, `message`. Never executes code. |
| `POST /api/v1/test` | Controlled subprocess test runner | Accepts `code`, `stdin_data`, `expected_output`, `timeout_seconds`; returns `status`, `passed`, `actual_output`, `stderr`, `execution_time_ms`, and `security_notice`. |
| `GET /practice-editor/` | Local practice editor UI | Serves `practice-editor/index.html` and assets. |

---

## Testing Instructions

Run all automated backend, security, and extension tests from the project root:

```powershell
# 1. Backend unit, API, validator, E2E, and security tests
.\.venv\Scripts\python.exe -m pytest backend\tests -v

# 2. Extension reliability, fidelity, and safety tests
node extension\tests\test_extension_reliability.js

# 3. JavaScript syntax checks
node --check extension\background.js
node --check extension\content.js
node --check extension\popup.js
node --check extension\sidepanel.js
node --check extension\shared\companion-ui.js
node --check practice-editor\editor.js
```

---

## Security Measures & Known Limitations

### Security Measures
- **Backend-only credentials:** `GEMINI_API_KEY` is passed only in backend `x-goog-api-key` headers and never logged or returned by any endpoint.
- **Strict CORS & host permissions:** FastAPI CORS allows only explicit local origins and `chrome-extension://[a-p]{32}`; `extension/manifest.json` restricts host permissions to `127.0.0.1` and `localhost`.
- **Official-editor-only automation:** `content.js` refuses to type unless the page is on `localhost`/`127.0.0.1` and carries the official practice editor markers. No third-party or assessment-platform bypasses exist.
- **Isolated test subprocesses:** `test_runner.py` runs `python -I` in a cleaned temporary directory with stripped environment variables (`GEMINI_API_KEY` is never passed), strict timeouts, and byte-capped output.

### Known Limitations
- **Not a complete OS/container sandbox:** Subprocess isolation (`python -I`), stripped environment variables, temp directories, and timeouts reduce risk for local educational testing, but are not a complete OS/container security sandbox.
- **Manual Chrome & live Gemini verification:** Automated tests mock Gemini via `httpx.MockTransport` and test extension scripts in Node `vm`. Interactive desktop Chrome (`chrome://extensions`) and live Gemini API calls require your local `.env` key and Chrome session.

---

## Troubleshooting Guide

| Symptom | Cause & Fix |
| --- | --- |
| `Backend: Offline` in extension | Start FastAPI with `uvicorn backend.main:app --host 127.0.0.1 --port 8000` and click **Refresh**. |
| `503 ai_not_configured` on Analyze/Generate | Copy `.env.example` to `.env`, set a valid `GEMINI_API_KEY`, and restart `uvicorn`. |
| `Local Editor: Not Detected` | Ensure the active tab is `http://127.0.0.1:8000/practice-editor/` (or port `5500`) and refresh the page after loading the unpacked extension. |
| PowerShell blocks `.venv\Scripts\Activate.ps1` | Run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` or invoke `.\.venv\Scripts\python.exe` directly. |
| `429 ai_rate_limited` or `504 ai_timeout` | Wait briefly and retry, or increase `GEMINI_TIMEOUT_SECONDS` in `.env`. |

---

## Documentation Index

- [Product Requirements Document (PRD)](documentation/PRD.md)
- [System Architecture](documentation/SYSTEM_ARCHITECTURE.md)
- [User Stories](documentation/USER_STORIES.md)
- [Testing Strategy](documentation/TESTING.md)
- [Progress & Handoff Log](PROGRESS.md)
