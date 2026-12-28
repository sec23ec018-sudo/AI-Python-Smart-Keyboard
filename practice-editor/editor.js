/**
 * PyKey Local Practice Editor Controller
 *
 * Provides syntax-highlighted Python editing, local FastAPI validation/testing,
 * and visible status updates when the Chrome extension smart keyboard runs.
 */

(() => {
  const BACKEND_URL = "http://127.0.0.1:8000";
  const STARTER_CODE = [
    "def greet(name: str) -> str:",
    '    return f"Hello, {name}!"',
    "",
    'if __name__ == "__main__":',
    '    user = input().strip() or "Python"',
    "    print(greet(user))",
    ""
  ].join("\n");

  const editor = document.getElementById("practice-code-editor");
  const highlightContent = document.getElementById("code-highlight-content");
  const highlightLayer = document.getElementById("code-highlight-layer");
  const lineNumbers = document.getElementById("line-numbers");
  const charCount = document.getElementById("editor-char-count");
  const stdinInput = document.getElementById("stdin-input");
  const expectedInput = document.getElementById("expected-output-input");
  const stdoutOutput = document.getElementById("stdout-output");
  const stderrOutput = document.getElementById("stderr-output");
  const resultMeta = document.getElementById("result-meta");
  const resultBadge = document.getElementById("result-badge");
  const resultBadgeText = document.getElementById("result-badge-text");
  const securityNotice = document.getElementById("security-notice");
  const backendPill = document.getElementById("backend-pill");
  const backendPillText = document.getElementById("backend-pill-text");
  const automationPill = document.getElementById("automation-pill");
  const automationPillText = document.getElementById("automation-pill-text");

  const btnValidate = document.getElementById("btn-validate");
  const btnRun = document.getElementById("btn-run");
  const btnClear = document.getElementById("btn-clear");
  const btnReset = document.getElementById("btn-reset");

  const PYTHON_KEYWORDS = new Set([
    "False", "None", "True", "and", "as", "assert", "async", "await", "break",
    "class", "continue", "def", "del", "elif", "else", "except", "finally",
    "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal",
    "not", "or", "pass", "raise", "return", "try", "while", "with", "yield"
  ]);
  const PYTHON_BUILTINS = new Set([
    "abs", "all", "any", "bool", "dict", "enumerate", "float", "input", "int",
    "len", "list", "map", "max", "min", "print", "range", "set", "sorted", "str",
    "sum", "tuple", "type", "zip"
  ]);

  function escapeHtml(text) {
    return text
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
  }

  function highlightPython(code) {
    const tokenRegex = /(#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_][A-Za-z0-9_]*\b)/gm;
    let lastIndex = 0;
    let out = "";
    let match;

    while ((match = tokenRegex.exec(code)) !== null) {
      if (match.index > lastIndex) {
        out += escapeHtml(code.slice(lastIndex, match.index));
      }
      const tok = match[0];
      const escaped = escapeHtml(tok);
      if (tok.startsWith("#")) {
        out += `<span class="tok-comment">${escaped}</span>`;
      } else if (tok.startsWith('"') || tok.startsWith("'")) {
        out += `<span class="tok-str">${escaped}</span>`;
      } else if (/^\d/.test(tok)) {
        out += `<span class="tok-num">${escaped}</span>`;
      } else if (PYTHON_KEYWORDS.has(tok)) {
        out += `<span class="tok-kw">${escaped}</span>`;
      } else if (PYTHON_BUILTINS.has(tok)) {
        out += `<span class="tok-builtin">${escaped}</span>`;
      } else {
        out += escaped;
      }
      lastIndex = tokenRegex.lastIndex;
    }

    if (lastIndex < code.length) {
      out += escapeHtml(code.slice(lastIndex));
    }
    if (code.endsWith("\n")) {
      out += " ";
    }
    return out;
  }

  function syncEditorView() {
    const value = editor.value;
    highlightContent.innerHTML = highlightPython(value);
    const lines = value.split("\n").length;
    lineNumbers.textContent = Array.from({ length: lines }, (_, i) => String(i + 1)).join("\n");
    charCount.textContent = `${value.length} chars`;
  }

  function setResultStatus(tone, label, meta) {
    resultBadge.dataset.tone = tone;
    resultBadgeText.textContent = label;
    resultMeta.textContent = meta;
  }

  async function checkBackend() {
    try {
      const res = await fetch(`${BACKEND_URL}/health`);
      if (!res.ok) throw new Error("Offline");
      backendPill.dataset.tone = "success";
      backendPillText.textContent = "Backend: Online";
    } catch {
      backendPill.dataset.tone = "danger";
      backendPillText.textContent = "Backend: Offline";
    }
  }

  async function validateCode() {
    const code = editor.value;
    if (!code.trim()) {
      setResultStatus("danger", "Empty", "Enter Python code before validating.");
      return;
    }
    setResultStatus("info", "Validating...", "Checking Python AST syntax...");
    stderrOutput.classList.add("hidden");

    try {
      const res = await fetch(`${BACKEND_URL}/api/v1/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code })
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || `HTTP ${res.status}`);
      }
      if (data.valid) {
        setResultStatus("success", "Valid Syntax", data.message);
        stdoutOutput.textContent = "No syntax errors detected.";
      } else {
        setResultStatus("danger", "Syntax Error", data.message);
        stderrOutput.textContent = data.message;
        stderrOutput.classList.remove("hidden");
      }
    } catch (err) {
      setResultStatus("danger", "Error", err.message || "Failed to reach backend.");
    }
  }

  async function runCode() {
    const code = editor.value;
    if (!code.trim()) {
      setResultStatus("danger", "Empty", "Enter Python code before running.");
      return;
    }
    setResultStatus("info", "Running...", "Executing in controlled local subprocess...");
    stderrOutput.classList.add("hidden");
    securityNotice.classList.add("hidden");

    const payload = {
      code,
      stdin_data: stdinInput.value,
      expected_output: expectedInput.value.trim() ? expectedInput.value : null
    };

    try {
      const res = await fetch(`${BACKEND_URL}/api/v1/test`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || `HTTP ${res.status}`);
      }

      const toneMap = {
        passed: "success",
        completed: "success",
        failed: "warning",
        syntax_error: "danger",
        runtime_error: "danger",
        timeout: "danger"
      };
      setResultStatus(
        toneMap[data.status] || "info",
        data.status.replace("_", " ").toUpperCase(),
        `Duration: ${data.execution_time_ms} ms` +
          (data.output_truncated ? " (output truncated)" : "")
      );

      stdoutOutput.textContent = data.actual_output || "(no stdout)";
      if (data.stderr) {
        stderrOutput.textContent = data.stderr;
        stderrOutput.classList.remove("hidden");
      }
      if (data.security_notice) {
        securityNotice.textContent = data.security_notice;
        securityNotice.classList.remove("hidden");
      }
    } catch (err) {
      setResultStatus("danger", "Error", err.message || "Failed to reach backend.");
    }
  }

  editor.addEventListener("input", syncEditorView);
  editor.addEventListener("scroll", () => {
    highlightLayer.scrollTop = editor.scrollTop;
    highlightLayer.scrollLeft = editor.scrollLeft;
  });

  editor.addEventListener("keydown", (event) => {
    if (event.key === "Tab") {
      event.preventDefault();
      const start = editor.selectionStart;
      const end = editor.selectionEnd;
      editor.value = editor.value.slice(0, start) + "    " + editor.value.slice(end);
      editor.selectionStart = editor.selectionEnd = start + 4;
      syncEditorView();
    }
  });

  btnValidate.addEventListener("click", validateCode);
  btnRun.addEventListener("click", runCode);
  btnClear.addEventListener("click", () => {
    editor.value = "";
    stdoutOutput.textContent = "Cleared.";
    stderrOutput.classList.add("hidden");
    securityNotice.classList.add("hidden");
    setResultStatus("info", "Ready", "Editor cleared.");
    syncEditorView();
  });
  btnReset.addEventListener("click", () => {
    editor.value = STARTER_CODE;
    stdinInput.value = "World\n";
    expectedInput.value = "Hello, World!\n";
    stdoutOutput.textContent = "No output yet.";
    stderrOutput.classList.add("hidden");
    securityNotice.classList.add("hidden");
    setResultStatus("info", "Ready", "Reset to starter template.");
    syncEditorView();
  });

  window.addEventListener("pykey:automation-status", (event) => {
    const detail = event.detail || {};
    const status = detail.status || "idle";
    const pct = detail.totalChars > 0 ? Math.round((detail.typedChars / detail.totalChars) * 100) : 0;
    const toneMap = {
      idle: "info",
      typing: "info",
      paused: "warning",
      stopped: "danger",
      completed: "success"
    };
    const labelMap = {
      idle: "Smart Keyboard: Idle",
      typing: `Smart Keyboard: Typing (${pct}%)`,
      paused: `Smart Keyboard: Paused (${pct}%)`,
      stopped: `Smart Keyboard: Stopped (${pct}%)`,
      completed: "Smart Keyboard: Completed (100%)"
    };
    automationPill.dataset.tone = toneMap[status] || "info";
    automationPillText.textContent = labelMap[status] || `Smart Keyboard: ${status}`;
  });

  editor.value = STARTER_CODE;
  stdinInput.value = "World\n";
  expectedInput.value = "Hello, World!\n";
  syncEditorView();
  checkBackend();
})();
