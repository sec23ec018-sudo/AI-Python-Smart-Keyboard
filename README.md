# PyKey Companion — AI-Powered Python Smart Keyboard & Coding Companion

An educational Python coding companion that combines a **Chrome Extension (Manifest V3)** with a **dedicated Side Panel**, a **FastAPI backend**, **Google Gemini-powered question analysis and Python 3 code generation**, **static AST syntax validation and controlled subprocess execution**, and a **self-hosted local Python practice editor** with visible, user-controlled smart-keyboard typing.

> **Project Status:** Core milestones complete — backend API, AI analyzer & generator, static AST validator, controlled test runner, Chrome Extension (Popup + Side Panel), and local practice editor are implemented and verified.

---

## Table of Contents

- [1. Overview & Motivation](#1-overview--motivation)
- [Application Screenshots](#application-screenshots)
- [2. Main Features](#2-main-features)
- [3. Technology Stack](#3-technology-stack)
- [4. System Architecture](#4-system-architecture)
- [5. Installation & Setup (Windows PowerShell)](#5-installation--setup-windows-powershell)
- [6. API Documentation](#6-api-documentation)
- [7. Testing & Verification](#7-testing--verification)
- [8. Security & Limitations](#8-security--limitations)
- [9. Repository Structure](#9-repository-structure)
- [10. Screenshots](#10-screenshots)
- [11. Future Improvements](#11-future-improvements)
- [12. Conclusion](#12-conclusion)

---

## 1. Overview & Motivation

### What PyKey Companion Is
**PyKey Companion** is a full-stack local developer and learning assistant built to help users break down Python programming problems, generate clean Python 3 solutions with step-by-step explanations, validate and test code safely, and watch solutions typed out character-by-character inside a dedicated local practice editor.

### The Problem It Solves
Learners and developers practicing Python often switch back and forth between problem statements, AI chat interfaces, syntax checkers, and code editors—losing context and receiving unverified code blocks without structured explanations or controlled test feedback.

### How AI-Assisted Coding & Smart Keyboard Input Work Together
1. **Analyze & Generate:** The user enters a Python problem in the Chrome Extension Popup or Side Panel. The FastAPI backend sends the prompt to Google Gemini and returns structured problem analysis, Python 3 source code, Big-O complexity, and a step-by-step explanation.
2. **Validate & Test:** Before any code is typed or trusted, the user can run static AST syntax validation (`POST /api/v1/validate`) and explicit controlled execution (`POST /api/v1/test`) with custom `stdin` and `expected_output`.
3. **Visible Smart Keyboard Typing:** When the user clicks **Start** in the extension, `content.js` types the generated Python code character-by-character into the local practice editor (`http://127.0.0.1:8000/practice-editor/`) with real-time **Pause**, **Resume**, **Stop**, and **Reset** controls and configurable typing speeds.

### Intended Users & Practical Applications
- **Python learners & students** practicing algorithmic problems with guided explanations and step-by-step code walkthroughs.
- **Technical educators & presenters** demonstrating Python solutions live at controlled typing speeds (`Demo`, `Slow`, `Normal`, `Fast`).
- **Developers** prototyping small Python snippets locally with instant AST checks and isolated `stdin`/`stdout` test runs.

---

## Application Screenshots

![PyKey Companion Overview](screenshots/pykey-overview.png)

*PyKey Companion interface showing the local Python practice editor alongside the Chrome Extension Side Panel with problem analysis, generated code, and Smart Keyboard controls.*

---

## 2. Main Features

- **AI-Powered Programming Question Analysis:** Extracts problem title, description, input/output formats, constraints, sample inputs, expected outputs, edge cases, and implementation requirements (`POST /api/v1/analyze`).
- **Python Code Generation with Google Gemini:** Produces Python 3 source code separately from the algorithmic approach, explanation, time/space complexity, edge-case handling, and assumptions (`POST /api/v1/generate`).
- **Code Explanation:** Displays structured problem breakdowns and step-by-step solution explanations alongside the generated code preview.
- **Static Python Syntax Validation:** Uses Python's `ast.parse` to check syntax without executing code, returning line and column offset diagnostics (`POST /api/v1/validate`).
- **Controlled Python Execution:** Executes Python 3 code only on explicit user request inside an isolated temporary directory (`python -I`) with stripped environment variables, `stdin` support, `expected_output` comparison, wall-clock timeouts, and output-size caps (`POST /api/v1/test`).
- **Local Python Practice Editor:** Self-hosted dark-themed Python editor (`practice-editor/`) featuring syntax highlighting, line numbers, Tab indentation, Validate/Run/Clear/Reset buttons, `stdin` and expected-output inputs, and a live Smart Keyboard status indicator.
- **Chrome Extension (Manifest V3):** Built on MV3 with `sidePanel`, `storage`, and `activeTab` permissions, restricted strictly to `127.0.0.1` and `localhost`.
- **Dedicated Chrome Side Panel:** Opens synchronously from the popup's **Side Panel** button via `chrome.sidePanel.open({ windowId })` using the active tab's `windowId`, sharing state with the popup via `chrome.storage.local`.
- **Smart Keyboard Automatic Typing:** Types generated Python code character-by-character into `#practice-code-editor` with an on-page visible status banner (`#pykey-visible-indicator`) and optional content replacement.
- **Full Playback Controls:** Supports **Start**, **Pause**, **Resume**, **Stop**, and **Reset** with live character progress (`typedChars / totalChars`).
- **Four Typing Speeds:** Configurable presets — **Fast** (`12ms`), **Normal** (`28ms`), **Slow** (`60ms`), and **Demo** (`110ms`).
- **Backend & Editor Connectivity Status:** Live status pills in the extension UI for **Backend** (`Online` / `Offline`), **Local Editor** (`Ready` / `Not Detected`), and **Keyboard** (`Idle` / `Typing...` / `Paused` / `Stopped` / `Completed`), plus manual **Refresh** and automatic focus/visibility recovery.

---

## 3. Technology Stack

| Layer | Technologies & Versions |
| --- | --- |
| **Chrome Extension & UI** | Chrome Extension Manifest V3, HTML5, CSS3, Vanilla JavaScript (ES Modules), Chrome APIs (`sidePanel`, `storage`, `tabs`, `runtime`) |
| **Local Practice Editor** | Vanilla HTML5, CSS3, JavaScript (layered Python syntax highlighter, served via FastAPI `StaticFiles` at `/practice-editor/`) |
| **Backend & API Framework** | Python 3.10+, FastAPI (`>=0.115.0,<1.0.0`), Uvicorn (`>=0.30.0,<1.0.0`), Pydantic v2 (`>=2.7.0,<3.0.0`), `python-dotenv` (`>=1.0.1,<2.0.0`) |
| **AI Model Integration** | Google Gemini REST API (`generativelanguage.googleapis.com`) via async `httpx` (`>=0.27.0,<1.0.0`); configurable model (default fallback `gemini-3.5-flash-lite`, `.env.example` configured with `gemini-2.5-flash`) |
| **Python Validation & Execution** | Python standard library `ast` module (static validation) and `subprocess.Popen` with `python -I` in `tempfile.TemporaryDirectory` |
| **Database** | `backend/database/` package placeholder reserved for future SQLite persistence (`DATABASE_URL` in `.env.example`); extension state currently persisted via `chrome.storage.local` |
| **Testing & Verification** | `pytest` (`>=8.0.0,<9.0.0`), FastAPI `TestClient`, `httpx.MockTransport`, Node.js (`vm`, `assert`, `node --check`) |

---

## 4. System Architecture

PyKey Companion separates responsibilities across three local components:

1. **Chrome Extension (`extension/`):**
   - `popup.html` / `sidepanel.html` and `shared/companion-ui.js` manage user input, call the FastAPI backend over HTTP (`http://127.0.0.1:8000`), persist UI state in `chrome.storage.local`, and dispatch typing commands.
   - `background.js` (MV3 service worker) checks backend health, enforces `127.0.0.1` / `localhost` origin guards before forwarding editor commands, and resets keyboard state on tab navigation or close.
   - `content.js` runs only on verified local practice editor pages and executes visible, user-controlled character-by-character typing.
2. **FastAPI Backend (`backend/`):**
   - Exposes `/health`, `/api/v1/status`, `/api/v1/analyze`, `/api/v1/generate`, `/api/v1/validate`, and `/api/v1/test`, and mounts `practice-editor/` at `/practice-editor/`.
   - Holds `GEMINI_API_KEY` exclusively on the server side (`backend/config.py`) and communicates with the Gemini REST API via `GeminiClient`.
3. **Local Practice Editor (`practice-editor/`):**
   - Provides a self-hosted Python workspace where users can inspect, edit, validate, and execute code against the backend.

```mermaid
flowchart LR
    User(["User"]) --> Ext["Chrome Extension\n(Popup & Side Panel)"]
    Ext -- "HTTP / JSON\n(127.0.0.1:8000)" --> API["FastAPI Backend\n(backend/main.py)"]
    API -- "HTTPS (x-goog-api-key)\nAnalyze & Generate" --> Gemini["Google Gemini API"]
    API -- "Static AST Check\n(ast.parse)" --> Validator["Syntax Validator\n(syntax_validator.py)"]
    API -- "Isolated Subprocess\n(python -I + timeout)" --> Runner["Controlled Test Runner\n(test_runner.py)"]
    Ext -- "chrome.tabs.sendMessage\n(localhost / 127.0.0.1 only)" --> Content["Smart Keyboard Engine\n(content.js)"]
    Content -- "Start / Pause / Resume / Stop / Reset\n(12ms - 110ms)" --> Editor["Local Practice Editor\n(/practice-editor/)"]
    API -. "Serves static UI" .-> Editor
    Editor -- "Validate & Run Test\nHTTP / JSON" --> API
```

---

## 5. Installation & Setup (Windows PowerShell)

### Prerequisites
- **Python 3.10+** (`python --version`)
- **Node.js 18+** (`node --version`) — required for JavaScript syntax checks and extension reliability tests
- **Google Chrome** — for loading the unpacked Manifest V3 extension
- **Google Gemini API Key** — for live AI analysis and code generation

### Step 1: Clone the Repository
```powershell
git clone <your-repository-url>
cd AI-Python-Smart-Keyboard
```

### Step 2: Create and Activate a Virtual Environment
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
```
*(If PowerShell blocks script execution, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` or invoke `.\.venv\Scripts\python.exe` directly.)*

### Step 3: Install Backend Dependencies
```powershell
python -m pip install --upgrade pip
pip install -r backend\requirements.txt
```

### Step 4: Configure Environment Variables (`.env`)
```powershell
Copy-Item .env.example .env
```
Edit `.env` and add your Gemini API key (keep this file strictly local and never commit it):
```dotenv
GEMINI_API_KEY=your_gemini_api_key_here
GEMINI_MODEL=gemini-2.5-flash
```

### Step 5: Start the FastAPI Backend
```powershell
.\.venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```
Verify the API is running by visiting `http://127.0.0.1:8000/health` or Swagger UI at `http://127.0.0.1:8000/docs`.

### Step 6: Load the Unpacked Chrome Extension
1. Open `chrome://extensions` in Google Chrome.
2. Enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `extension\` folder inside this repository.
4. Pin **PyKey Companion** to the Chrome toolbar if desired.

### Step 7: Open the Local Practice Editor
Navigate to:
```text
http://127.0.0.1:8000/practice-editor/
```
Open the **PyKey Companion** popup from the Chrome toolbar (and optionally click **Side Panel** to dock it beside the editor).

---

## 6. API Documentation

Interactive OpenAPI/Swagger documentation is available at `http://127.0.0.1:8000/docs` when the backend is running.

### Endpoints Overview

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/health` | Returns backend health status, app name, version, and environment. |
| `GET` | `/api/v1/status` | Returns sanitized configuration status (`ai_configured`, `ai_model`, `cors_origins_count`) without secrets. |
| `POST` | `/api/v1/analyze` | Analyzes a Python programming question using Gemini. |
| `POST` | `/api/v1/generate` | Generates Python 3 source code, approach, explanation, and complexity analysis. |
| `POST` | `/api/v1/validate` | Performs static Python 3 AST syntax validation without executing code. |
| `POST` | `/api/v1/test` | Executes Python 3 code in a controlled subprocess with optional `stdin_data`, `expected_output`, and `timeout_seconds`. |
| `GET` | `/practice-editor/` | Serves the local Python practice editor web UI. |

---

### `GET /health`
**Example Response (`200 OK`):**
```json
{
  "status": "ok",
  "app_name": "PyKey Companion API",
  "version": "0.6.0",
  "environment": "development"
}
```

### `GET /api/v1/status`
**Example Response (`200 OK`):**
```json
{
  "available": true,
  "version": "0.6.0",
  "environment": "development",
  "ai_configured": true,
  "ai_provider": "gemini",
  "ai_model": "gemini-2.5-flash",
  "validator_execution_enabled": false,
  "cors_origins_count": 4
}
```

### `POST /api/v1/analyze`
**Request Parameters:**
- `question` (`string`, required, 5–10,000 chars, non-whitespace)

**Example Request:**
```json
{
  "question": "Write a Python function to check whether a given integer is a prime number."
}
```

**Example Response (`200 OK`):**
```json
{
  "problem_title": "Prime Number Check",
  "problem_description": "Determine whether a given integer n is prime.",
  "input_format": "An integer n",
  "output_format": "Boolean (True if prime, False otherwise)",
  "constraints": ["n can be negative, zero, or positive"],
  "sample_inputs": ["7", "4"],
  "expected_outputs": ["True", "False"],
  "edge_cases": ["n <= 1 is not prime", "n = 2 is the smallest prime"],
  "required_language": "Python",
  "implementation_requirements": ["Check divisibility up to sqrt(n)"]
}
```

### `POST /api/v1/generate`
**Request Parameters:**
- `question` (`string`, required, 5–10,000 chars)
- `analysis` (`AnalyzeResponse`, optional structured output from `/api/v1/analyze`)

**Example Request:**
```json
{
  "question": "Write a Python function to check whether a given integer is a prime number."
}
```

**Example Response (`200 OK`):**
```json
{
  "code": "def is_prime(n: int) -> bool:\n    if n <= 1:\n        return False\n    for i in range(2, int(n ** 0.5) + 1):\n        if n % i == 0:\n            return False\n    return True\n",
  "approach": "Trial division up to the square root of n.",
  "explanation": "1. Return False for integers <= 1.\n2. Test divisors from 2 to int(n ** 0.5) + 1.",
  "time_complexity": "O(sqrt(n))",
  "space_complexity": "O(1)",
  "edge_case_handling": ["Handles n <= 1", "Handles n = 2"],
  "assumptions": ["Input is an integer"],
  "complexity": {
    "time": "O(sqrt(n))",
    "space": "O(1)"
  },
  "is_tested": false
}
```

### `POST /api/v1/validate`
**Request Parameters:**
- `code` (`string`, required, 1–20,000 chars, non-whitespace)

**Example Request:**
```json
{
  "code": "def add(a, b):\n    return a + b\n"
}
```

**Example Response (`200 OK`):**
```json
{
  "valid": true,
  "error_type": null,
  "message": "Python syntax is valid.",
  "line": null,
  "offset": null
}
```

### `POST /api/v1/test`
**Request Parameters:**
- `code` (`string`, required, 1–20,000 chars, non-whitespace)
- `stdin_data` (`string`, optional, default `""`, max 50,000 chars)
- `expected_output` (`string | null`, optional, max 100,000 chars)
- `timeout_seconds` (`float | null`, optional, clamped between `0.1` and `10.0`)

**Example Request:**
```json
{
  "code": "n = int(input())\nprint(n * 2)",
  "stdin_data": "21\n",
  "expected_output": "42",
  "timeout_seconds": 3.0
}
```

**Example Response (`200 OK`):**
```json
{
  "status": "passed",
  "passed": true,
  "exit_code": 0,
  "actual_output": "42\n",
  "expected_output": "42",
  "stderr": "",
  "output_truncated": false,
  "execution_time_ms": 28.4,
  "security_notice": "Executed in an isolated temporary subprocess with timeout and output limits. Subprocess isolation and timeouts are not a complete security sandbox."
}
```

---

## 7. Testing & Verification

PyKey Companion is verified through both **automated test suites** and **manual functional verification**.

### Automated Test Suites

Run commands from the repository root:

```powershell
# Backend unit, API, validator, E2E, and security tests
.\.venv\Scripts\python.exe -m pytest backend\tests -v

# Extension reliability, typing fidelity, origin guard, and Side Panel tests
node extension\tests\test_extension_reliability.js

# JavaScript syntax checks
node --check extension\background.js
node --check extension\content.js
node --check extension\popup.js
node --check extension\sidepanel.js
node --check extension\shared\companion-ui.js
node --check practice-editor\editor.js
```

| Suite / Check | Scope | Result |
| --- | --- | --- |
| **Backend (`pytest backend\tests`)** | API endpoints, Gemini `MockTransport`, schema validation, AST validator, controlled subprocess runner, CORS, E2E & secret-leakage checks | **34 tests passed** |
| **JavaScript Syntax Checks (`node --check`)** | `background.js`, `content.js`, `popup.js`, `sidepanel.js`, `companion-ui.js`, `editor.js`, and extension test script | **Passed** |
| **Extension Reliability Suite (`test_extension_reliability.js`)** | Official-editor marker guard, character-for-character typing fidelity, Pause/Resume, detached-editor stop, tab-refresh reset, third-party URL blocking, synchronous `sidePanel.open({ windowId })` & error handling | **Passed** |

### Manually Verified Functional Tests

The following end-to-end and edge-case scenarios were manually verified against the running local backend, practice editor, and Chrome Extension:

| Category | Verified Scenarios & Results |
| --- | --- |
| **Algorithmic Programs (via `/api/v1/test`)** | **Prime-number program:** 9 test cases passed<br>**Second-largest-distinct-number program:** 12 test cases passed<br>**Armstrong-number program:** 6 test cases passed |
| **Smart Keyboard & Speeds** | **Start, Pause, Resume, Stop, and Reset** controls verified alongside all four typing speeds (**Fast** `12ms`, **Normal** `28ms`, **Slow** `60ms`, **Demo** `110ms`) |
| **Side Panel & Connectivity** | **Side Panel** opening from the popup verified, along with **Backend** offline/online status recovery via **Refresh** |
| **Error & Timeout Handling** | Static **syntax error** detection, **runtime error** capture (`stderr` + exit code), and **timeout** termination verified |

---

## 8. Security & Limitations

### Security Controls Implemented
- **Backend-Only Secrets:** `GEMINI_API_KEY` is loaded exclusively from `.env` in `backend/config.py`, sent only in `x-goog-api-key` headers to Google's API, and never returned in API responses or logs.
- **Git Hygiene:** `.gitignore` excludes `.env`, `.venv`, Python/pytest caches, logs, and local SQLite database files.
- **Restricted CORS & Extension Permissions:** FastAPI CORS restricts access to explicit local origins (`127.0.0.1` / `localhost` on ports `5500` and `8000`) and unpacked Chrome extension origins (`chrome-extension://[a-p]{32}`). `extension/manifest.json` restricts `host_permissions` to `http://127.0.0.1/*` and `http://localhost/*`.
- **Official-Editor-Only Typing:** `extension/content.js` only runs on `127.0.0.1` / `localhost` when the page carries the official practice editor markers (`meta[name="pykey-editor"]`, `data-pykey-official-editor="true"`, `#practice-code-editor[data-pykey-editor="true"]`).
- **Controlled Subprocess Execution:** `backend/validator/test_runner.py` executes code using `python -I` inside a temporary directory (`tempfile.TemporaryDirectory`) with a stripped environment (`PYTHONIOENCODING`, `PYTHONDONTWRITEBYTECODE`, and `SYSTEMROOT` on Windows only), strict wall-clock timeouts (`0.1s`–`10.0s`, default `3.0s`), code length limits (`20,000` chars), and output byte caps (`65,536` bytes).

### Known Limitations
- **Not a Complete OS-Level Security Sandbox:** Subprocess isolation (`python -I`), stripped environment variables, temporary directories, timeouts, and output caps reduce risk for local educational testing, but **they are NOT a complete OS-level or container security sandbox**. Do not execute untrusted third-party code in production or multi-tenant environments without OS/container isolation.
- **Mocked AI in Automated Tests:** Automated `pytest` suites mock Gemini HTTP calls with `httpx.MockTransport` and test extension scripts in Node.js `vm`; live Gemini calls require a valid `GEMINI_API_KEY` in `.env`.
- **Database Module Placeholder:** `backend/database/__init__.py` is currently a placeholder; `DATABASE_URL` in `.env.example` is reserved for future local SQLite persistence, while extension UI state is stored in `chrome.storage.local`.

---

## 9. Repository Structure

```text
AI-Python-Smart-Keyboard/
├── backend/
│   ├── ai/
│   │   ├── __init__.py
│   │   ├── code_generator.py       # Gemini Python 3 code & explanation generator
│   │   ├── gemini_client.py        # Async Gemini REST client with error mapping
│   │   ├── question_analyzer.py    # Structured Python problem analyzer
│   │   └── schemas.py              # Pydantic models for analyze & generate
│   ├── database/
│   │   └── __init__.py             # Reserved package for future SQLite persistence
│   ├── tests/
│   │   ├── test_api.py             # FastAPI endpoint, CORS, & Gemini mock tests
│   │   ├── test_e2e_security.py    # End-to-end & secret-hygiene tests
│   │   └── test_validator.py       # AST syntax validator & test runner tests
│   ├── validator/
│   │   ├── __init__.py
│   │   ├── schemas.py              # Pydantic models for validate & test
│   │   ├── syntax_validator.py     # Static AST syntax validator
│   │   └── test_runner.py          # Controlled subprocess test runner
│   ├── __init__.py
│   ├── config.py                   # Environment-driven Settings configuration
│   ├── main.py                     # FastAPI app, routes, CORS, static mount
│   └── requirements.txt            # Python dependencies
├── documentation/
│   ├── PRD.md                      # Product Requirements Document
│   ├── SYSTEM_ARCHITECTURE.md      # Detailed architecture specification
│   ├── TESTING.md                  # Testing strategy & verification notes
│   └── USER_STORIES.md             # User stories & acceptance criteria
├── extension/
│   ├── icons/                      # Extension icons (16, 32, 48, 128 px)
│   ├── shared/
│   │   └── companion-ui.js         # Shared popup & side panel UI controller
│   ├── tests/
│   │   └── test_extension_reliability.js # Node.js vm tests for extension scripts
│   ├── background.js               # MV3 service worker & local origin guard
│   ├── content.js                  # Controlled local practice editor typing engine
│   ├── manifest.json               # Chrome Manifest V3 manifest
│   ├── popup.html / popup.js       # Extension popup UI
│   ├── sidepanel.html / sidepanel.js # Extension side panel UI
│   └── styles.css                  # Shared dark UI theme
├── practice-editor/
│   ├── editor.js                   # Syntax highlighting, validate, run, & keyboard listener
│   ├── index.html                  # Local Python practice editor page
│   └── styles.css                  # Editor theme & syntax token styles
├── .env.example                    # Environment variable template
├── .gitignore                      # Excludes .env, .venv, caches, logs, DBs
├── PROGRESS.md                     # Milestone progress log
└── README.md                       # Project documentation
```

---

## 10. Screenshots

> *No image assets are committed yet. Add screenshots under `docs/images/` (or similar) and update the placeholders below before publishing.*

- **Chrome Extension Popup & Side Panel:** `<!-- Placeholder: Extension Popup & Side Panel analyzing a Python problem and displaying Smart Keyboard controls -->`
- **Local Python Practice Editor:** `<!-- Placeholder: Local Practice Editor at /practice-editor/ showing syntax-highlighted Python code and live typing indicator -->`
- **Controlled Test Execution Banner:** `<!-- Placeholder: Pass/Fail test execution output with execution time and security notice -->`

---

## 11. Future Improvements

- **Local SQLite Persistence (`backend/database/`):** Implement session history, saved questions, generated solutions, and test run logs using the reserved `DATABASE_URL` configuration.
- **Multi-Case Batch Test Runner:** Allow users to define and run multiple `stdin`/`expected_output` test cases in a single request from the UI.
- **Stronger Execution Sandboxing:** Run user/generated code inside a Docker container or OS-level sandbox (e.g., seccomp/AppArmor/cgroups on Linux) for stricter filesystem, network, and memory isolation.
- **Configurable Backend URL in Extension UI:** Expose a settings control in the extension UI to override `DEFAULT_BACKEND_URL` (`http://127.0.0.1:8000`) without editing source files.
- **Automated Browser E2E Tests:** Add Playwright or Puppeteer tests to exercise the real Chrome Extension Popup, Side Panel, and Practice Editor DOM end-to-end.

---

## 12. Conclusion

**PyKey Companion** demonstrates a cohesive, security-conscious integration of a **Chrome Manifest V3 Extension**, a **FastAPI + Pydantic v2 backend**, **Google Gemini AI**, **static AST analysis**, and **controlled subprocess execution**. By keeping API credentials strictly on the backend, separating code generation from execution, and restricting smart-keyboard automation to a self-hosted local practice editor, the project provides a clean, practical foundation for AI-assisted Python learning and interactive coding demonstrations.
