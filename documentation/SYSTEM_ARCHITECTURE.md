# System Architecture

**Product:** AI-Powered Python Smart Keyboard and Coding Companion
**Status:** Baseline Architecture — Milestone 1
**Last Updated:** 2026-12-28

---

## 1. Architectural Principles

1. **Clear separation of concerns:** UI (`extension/` and `practice-editor/`), API orchestration (`backend/`), AI workflows (`backend/ai/`), code validation (`backend/validator/`), and storage (`backend/database/`) live in dedicated modules.
2. **Backend-only secrets:** Only the FastAPI backend reads `.env` and communicates with external AI providers. Browser clients hold zero API keys.
3. **Zero-trust code handling:** AI-generated Python code is always treated as untrusted input—parsed statically first and only executed under explicit opt-in, timeouts, memory caps, and output truncation.
4. **Visible, user-controlled automation:** Smart-keyboard actions originate from explicit user triggers and visibly announce active state inside the target practice editor.
5. **Allowlist-first integration:** All cross-origin API calls and optional editor integrations operate on explicit origin allowlists, defaulting to the local practice editor.

---

## 2. High-Level Component Diagram

```mermaid
flowchart LR
    User["User (Learner / Developer)"]
    Ext["Chrome Extension (extension/)"]
    Editor["Local Practice Editor (practice-editor/)"]
    API["FastAPI Backend (backend/)"]
    AI["AI Module (backend/ai/)"]
    Val["Validator & Sandbox (backend/validator/)"]
    DB["Local Database (backend/database/)"]
    LLM["External AI Provider API"]

    User --> Ext
    User --> Editor
    Ext -->|"HTTP/JSON (localhost)"| API
    Ext -->|"Visible user-controlled insertion"| Editor
    Editor -->|"HTTP/JSON (optional direct)"| API
    API --> AI
    API --> Val
    API --> DB
    AI -->|"Backend API key (.env)"| LLM
```

---

## 3. Repository & Module Layout

| Path | Responsibility | Milestone |
| --- | --- | --- |
| `extension/` | Chrome Extension Manifest V3: popup/side-panel UI, backend API client, state display, and authorized content script bridge. | M2, M8 |
| `backend/` | FastAPI application entrypoint, settings/env loader, CORS middleware, routers, and Pydantic schemas. | M3 |
| `backend/ai/` | Prompt templates, provider adapter, structured Question Analyzer, Python Code Generator, and Explanation builder. | M4, M5 |
| `backend/validator/` | Python AST syntax checker, static safety checks, and restricted subprocess test runner with timeouts and resource limits. | M6 |
| `backend/database/` | SQLite schema, repository helpers for session history, validation logs, and optional local product analytics. | M3, M9 |
| `practice-editor/` | Self-hosted HTML/CSS/JS practice environment with problem input, Python editor area, visible smart-keyboard toolbar, and status banner. | M7 |
| `documentation/` | PRD, architecture, user stories, and testing specifications. | M1, M10 |

---

## 4. Planned Request Flows

### 4.1 Analyze → Generate → Explain → Validate

```mermaid
sequenceDiagram
    actor U as User
    participant E as Chrome Extension
    participant B as FastAPI Backend
    participant A as AI Module
    participant V as Validator
    participant D as SQLite DB

    U->>E: Paste Python problem & click Analyze
    E->>B: POST /api/analyze
    B->>A: Analyze problem statement
    A-->>B: Structured analysis JSON
    B->>D: Save sanitized metadata (optional)
    B-->>E: Analysis response

    U->>E: Click Generate Solution
    E->>B: POST /api/generate
    B->>A: Generate Python code + explanation
    A-->>B: Code & explanation
    B->>V: Validate AST syntax
    V-->>B: Syntax check result
    B-->>E: Code, explanation, syntax status
```

### 4.2 Controlled Test Execution & Visible Insertion

1. User optionally submits sample test cases and triggers validation via the backend.
2. `backend/validator/` runs syntax checks first; only if explicitly enabled and safe does it execute tests in a restricted subprocess with:
   - Temporary isolated working directory
   - Stripped environment variables (no `.env` / `AI_API_KEY` inherited!)
   - Hard wall-clock timeout (`VALIDATOR_TIMEOUT_SECONDS`)
   - Output size cap (`VALIDATOR_MAX_OUTPUT_BYTES`)
   - Memory cap where supported by the OS (`VALIDATOR_MAX_MEMORY_MB`)
3. Results return to the extension and are reviewed by the user.
4. User clicks **Insert** / **Start Smart Keyboard** targeting the local practice editor (`practice-editor/`).
5. The practice editor displays a visible status indicator (active/paused/stopped) and lets the user pause, resume, or abort immediately.

---

## 5. Planned API Surface (Conceptual — Implemented in M3–M6)

| Method & Path | Purpose | Milestone |
| --- | --- | --- |
| `GET /health` | Service status and version check (never exposes secrets) | M3 |
| `POST /api/analyze` | Parse coding prompt into structured analysis | M4 |
| `POST /api/generate` | Generate Python solution, explanation, and complexity summary | M5 |
| `POST /api/validate/syntax` | Static AST syntax check on Python code | M6 |
| `POST /api/validate/test` | Run restricted test execution with limits (feature-gated) | M6 |
| `GET /api/analytics/summary` | Retrieve local aggregated usage/validation metrics (optional) | M9 |

Exact request/response schemas will be defined with Pydantic in Milestone 3+.

---

## 6. Security & Isolation Design

| Risk | Mitigation |
| --- | --- |
| API key exposure in client | Keys loaded solely in backend from `.env`; extension communicates only with FastAPI endpoints. |
| Malicious/buggy generated code | Static AST check first; subprocess execution disabled by default (`VALIDATOR_ENABLE_SUBPROCESS_EXECUTION=false`) until sandboxed in M6; clean environment with no inherited secrets; strict timeout and output caps. |
| Unauthorized third-party injection | Extension defaults strictly to `practice-editor/` origins; M8 requires explicit allowlist and user-authorized rules compliance. |
| Over-permissive CORS | FastAPI enforces `ALLOWED_ORIGINS` allowlist from environment configuration. |
| Oversized payloads / DoS | Request size validation, code length cap (`VALIDATOR_MAX_CODE_LENGTH`), and AI request timeouts. |
| Hidden/deceptive automation | Smart-keyboard controls are visibly rendered in the editor UI with no anti-detection or stealth mimicry logic. |
| Sensitive data in logs/DB | Structured logs redact credentials and sensitive headers; runtime SQLite DBs are gitignored. |

---

## 7. Configuration Strategy

- `.env.example` documents every expected variable using safe placeholders only.
- Developers copy `.env.example` to `.env` locally (ignored by `.gitignore`).
- Backend startup validates required configuration and fails fast with clear error messages if invalid.
- In production-like or shared local setups, `APP_DEBUG` defaults to `false` and `VALIDATOR_ENABLE_SUBPROCESS_EXECUTION` remains explicit opt-in.

---

## 8. Future Evolution (Post-M1)

- Milestone 2 establishes the Chrome Extension shell and API status UI.
- Milestone 3 builds the FastAPI core, settings validation, CORS, and `/health`.
- Milestones 4–6 implement AI analysis, code generation/explanations, and restricted validation.
- Milestones 7–8 deliver the local practice editor with visible smart-keyboard controls and evaluate strictly authorized integrations.
- Milestones 9–10 add comprehensive end-to-end verification, security audits, local analytics, and final documentation review.
