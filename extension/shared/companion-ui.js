/**
 * PyKey Companion — Shared Popup & Side Panel UI Controller (Milestone 7)
 *
 * Connects to FastAPI v1 endpoints (/api/v1/analyze, /api/v1/generate,
 * /api/v1/validate, /api/v1/test) and controls visible smart-keyboard typing
 * strictly inside the project's local practice editor.
 */

const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";

const SAMPLE_PREVIEW = {
  question:
    "Given a list of integers nums and an integer target, return indices of the two numbers such that they add up to target.",
  analysis: {
    problem_title: "Two Sum",
    problem_description: "Find indices of two integers in a list that add up to a target value.",
    input_format: "nums: list[int], target: int",
    output_format: "list[int]",
    constraints: ["2 <= len(nums) <= 10^4"],
    sample_inputs: ["nums = [2, 7, 11, 15], target = 9"],
    expected_outputs: ["[0, 1]"],
    edge_cases: ["Duplicate values (e.g. [3, 3], target = 6)", "Negative integers"],
    required_language: "Python",
    implementation_requirements: ["O(n) average time complexity"]
  },
  code: `def two_sum(nums: list[int], target: int) -> list[int]:
    """Return indices of the two numbers adding up to target."""
    seen: dict[int, int] = {}
    for idx, value in enumerate(nums):
        complement = target - value
        if complement in seen:
            return [seen[complement], idx]
        seen[value] = idx
    return []

if __name__ == "__main__":
    print(two_sum([2, 7, 11, 15], 9))`,
  approach: "Single-pass hash map lookup for target complement.",
  explanation:
    "1. Maintain a dictionary `seen` mapping each visited number to its index.\n" +
    "2. For each element, compute `complement = target - value`.\n" +
    "3. If `complement` is already in `seen`, return `[seen[complement], idx]`.",
  time_complexity: "O(n)",
  space_complexity: "O(n)"
};

export function initCompanionUI({ mode }) {
  document.body.classList.add(`mode-${mode}`);

  const el = {
    openSidePanelBtn: document.getElementById("open-sidepanel-btn"),
    refreshStatusBtn: document.getElementById("refresh-status-btn"),
    backendStatusPill: document.getElementById("backend-status-pill"),
    backendStatusText: document.getElementById("backend-status-text"),
    editorStatusPill: document.getElementById("editor-status-pill"),
    editorStatusText: document.getElementById("editor-status-text"),
    keyboardStatusPill: document.getElementById("keyboard-status-pill"),
    keyboardStatusText: document.getElementById("keyboard-status-text"),
    alertBox: document.getElementById("alert-box"),
    alertMessage: document.getElementById("alert-message"),
    alertDismissBtn: document.getElementById("alert-dismiss-btn"),
    loadingBar: document.getElementById("loading-bar"),
    loadingText: document.getElementById("loading-text"),
    questionInput: document.getElementById("question-input"),
    charCount: document.getElementById("question-char-count"),
    analyzeBtn: document.getElementById("analyze-btn"),
    generateBtn: document.getElementById("generate-btn"),
    validateBtn: document.getElementById("validate-btn"),
    runTestBtn: document.getElementById("run-test-btn"),
    loadSampleBtn: document.getElementById("load-sample-btn"),
    copyCodeBtn: document.getElementById("copy-code-btn"),
    codeEmptyState: document.getElementById("code-empty-state"),
    codePreview: document.getElementById("code-preview"),
    validationResultBanner: document.getElementById("validation-result-banner"),
    testStdinInput: document.getElementById("test-stdin-input"),
    testExpectedInput: document.getElementById("test-expected-input"),
    testResultBanner: document.getElementById("test-result-banner"),
    analysisSection: document.getElementById("analysis-section"),
    analysisList: document.getElementById("analysis-list"),
    explanationEmptyState: document.getElementById("explanation-empty-state"),
    explanationBox: document.getElementById("explanation-box"),
    speedSelect: document.getElementById("typing-speed-select"),
    replaceCheckbox: document.getElementById("replace-existing-checkbox"),
    startBtn: document.getElementById("start-btn"),
    pauseBtn: document.getElementById("pause-btn"),
    resumeBtn: document.getElementById("resume-btn"),
    stopBtn: document.getElementById("stop-btn"),
    resetBtn: document.getElementById("reset-btn"),
    progressFill: document.getElementById("typing-progress-fill"),
    progressLabel: document.getElementById("typing-progress-label")
  };

  const uiState = {
    backendOnline: false,
    editorConnected: false,
    keyboardState: "idle",
    typedChars: 0,
    totalChars: 0,
    generatedCode: "",
    explanation: "",
    analysis: null,
    activeWindowId: null,
    isBusy: false
  };

  async function cacheActiveWindowId() {
    if (!chrome?.tabs?.query) return;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab && typeof tab.windowId === "number") {
        uiState.activeWindowId = tab.windowId;
      }
    } catch {
      // Ignore prefetch errors; handled on click if unavailable.
    }
  }

  function showAlert(message, tone = "error") {
    el.alertMessage.textContent = message;
    el.alertBox.className = `alert alert-${tone}`;
    el.alertBox.classList.remove("hidden");
  }

  function hideAlert() {
    el.alertBox.classList.add("hidden");
  }

  function setLoading(active, text = "Processing request...") {
    uiState.isBusy = active;
    el.loadingText.textContent = text;
    el.loadingBar.classList.toggle("hidden", !active);
    updateButtonStates();
  }

  function updateCharCount() {
    el.charCount.textContent = `${el.questionInput.value.length} chars`;
  }

  function setResultBanner(node, tone, text) {
    if (!text) {
      node.classList.add("hidden");
      return;
    }
    node.dataset.tone = tone;
    node.textContent = text;
    node.classList.remove("hidden");
  }

  function renderCodeAndExplanation() {
    const hasCode = Boolean(uiState.generatedCode.trim());
    el.codeEmptyState.classList.toggle("hidden", hasCode);
    el.codePreview.classList.toggle("hidden", !hasCode);
    el.codePreview.textContent = uiState.generatedCode;
    el.copyCodeBtn.disabled = !hasCode;
    el.validateBtn.disabled = uiState.isBusy || !hasCode;
    el.runTestBtn.disabled = uiState.isBusy || !hasCode;

    const hasExplanation = Boolean(uiState.explanation.trim());
    el.explanationEmptyState.classList.toggle("hidden", hasExplanation);
    el.explanationBox.classList.toggle("hidden", !hasExplanation);
    el.explanationBox.textContent = uiState.explanation;

    if (uiState.analysis) {
      el.analysisSection.classList.remove("hidden");
      el.analysisList.innerHTML = "";
      const a = uiState.analysis;
      const items = [
        `Title: ${a.problem_title || "N/A"}`,
        `Description: ${a.problem_description || "N/A"}`,
        `Input: ${a.input_format || "N/A"}`,
        `Output: ${a.output_format || "N/A"}`,
        `Edge cases: ${Array.isArray(a.edge_cases) && a.edge_cases.length ? a.edge_cases.join("; ") : "None listed"}`
      ];
      for (const item of items) {
        const li = document.createElement("li");
        li.textContent = item;
        el.analysisList.appendChild(li);
      }
    } else {
      el.analysisSection.classList.add("hidden");
    }

    updateButtonStates();
  }

  function updateStatusPills() {
    if (uiState.backendOnline) {
      el.backendStatusPill.dataset.tone = "success";
      el.backendStatusText.textContent = "Backend: Online";
    } else {
      el.backendStatusPill.dataset.tone = "danger";
      el.backendStatusText.textContent = "Backend: Offline";
    }

    if (uiState.editorConnected) {
      el.editorStatusPill.dataset.tone = "success";
      el.editorStatusText.textContent = "Local Editor: Ready";
    } else {
      el.editorStatusPill.dataset.tone = "danger";
      el.editorStatusText.textContent = "Local Editor: Not Detected";
    }

    const stateToneMap = {
      idle: "info",
      typing: "info",
      paused: "warning",
      stopped: "danger",
      completed: "success"
    };
    const labelMap = {
      idle: "Idle",
      typing: "Typing...",
      paused: "Paused",
      stopped: "Stopped",
      completed: "Completed"
    };
    el.keyboardStatusPill.dataset.tone = stateToneMap[uiState.keyboardState] || "info";
    el.keyboardStatusText.textContent = `Keyboard: ${labelMap[uiState.keyboardState] || uiState.keyboardState}`;

    const total = uiState.totalChars || uiState.generatedCode.length;
    const pct = total > 0 ? Math.min(100, Math.round((uiState.typedChars / total) * 100)) : 0;
    el.progressFill.style.width = `${pct}%`;
    el.progressLabel.textContent = `${uiState.typedChars} / ${total} chars (${pct}%)`;
  }

  function updateButtonStates() {
    const hasCode = Boolean(uiState.generatedCode.trim());
    const kb = uiState.keyboardState;

    el.analyzeBtn.disabled = uiState.isBusy;
    el.generateBtn.disabled = uiState.isBusy;
    el.validateBtn.disabled = uiState.isBusy || !hasCode;
    el.runTestBtn.disabled = uiState.isBusy || !hasCode;

    el.startBtn.disabled = uiState.isBusy || !hasCode || kb === "typing";
    el.pauseBtn.disabled = uiState.isBusy || kb !== "typing";
    el.resumeBtn.disabled = uiState.isBusy || kb !== "paused";
    el.stopBtn.disabled = uiState.isBusy || (kb !== "typing" && kb !== "paused");
    el.resetBtn.disabled = uiState.isBusy || (!hasCode && kb === "idle" && uiState.typedChars === 0);
  }

  async function refreshConnectivity() {
    cacheActiveWindowId();

    try {
      const health = await chrome.runtime.sendMessage({
        type: "CHECK_BACKEND_HEALTH",
        backendUrl: DEFAULT_BACKEND_URL
      });
      uiState.backendOnline = Boolean(health?.ok);
    } catch {
      uiState.backendOnline = false;
    }

    try {
      const ping = await chrome.runtime.sendMessage({ type: "PING_EDITOR" });
      uiState.editorConnected = Boolean(ping?.ok && ping?.connected);
      if (ping?.ok && ping?.state) {
        uiState.keyboardState = ping.state;
        uiState.typedChars = ping.typedChars || 0;
        uiState.totalChars = ping.totalChars || uiState.generatedCode.length;
      }
    } catch {
      uiState.editorConnected = false;
    }

    updateStatusPills();
    updateButtonStates();
  }

  async function postJson(endpoint, body, loadingLabel) {
    if (uiState.isBusy) {
      return null;
    }
    hideAlert();
    setLoading(true, loadingLabel);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 30000);
    try {
      const response = await fetch(`${DEFAULT_BACKEND_URL}${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: controller.signal
      });
      const data = await response.json().catch(() => null);
      if (!data || typeof data !== "object") {
        throw new Error(`Malformed response from backend (HTTP ${response.status}).`);
      }
      if (!response.ok) {
        throw new Error(data.message || `Backend returned HTTP ${response.status}`);
      }
      uiState.backendOnline = true;
      updateStatusPills();
      return data;
    } catch (err) {
      if (err?.name === "AbortError") {
        showAlert("Backend request timed out after 30 seconds.", "error");
      } else {
        if (err instanceof TypeError) {
          uiState.backendOnline = false;
          updateStatusPills();
        }
        showAlert(err?.message || "Failed to connect to local FastAPI backend.", "error");
      }
      return null;
    } finally {
      clearTimeout(timeoutId);
      setLoading(false);
    }
  }

  async function handleKeyboardCommand(type) {
    hideAlert();
    const speedMs = Number(el.speedSelect?.value) || 28;
    const replaceExisting = Boolean(el.replaceCheckbox?.checked);
    const payload =
      type === "START_TYPING"
        ? { type, code: uiState.generatedCode, speedMs, replaceExisting }
        : { type };

    try {
      const res = await chrome.runtime.sendMessage(payload);
      if (!res?.ok) {
        showAlert(res?.error || "Unable to reach the local practice editor.", "error");
        return;
      }
      uiState.keyboardState = res.state || uiState.keyboardState;
      uiState.typedChars = res.typedChars ?? uiState.typedChars;
      uiState.totalChars = res.totalChars ?? uiState.generatedCode.length;
      updateStatusPills();
      updateButtonStates();
    } catch {
      showAlert("Failed to communicate with extension background service.", "error");
    }
  }

  el.alertDismissBtn.addEventListener("click", hideAlert);

  el.questionInput.addEventListener("input", () => {
    updateCharCount();
    chrome.storage.local.set({ question: el.questionInput.value }).catch(() => {});
  });

  el.refreshStatusBtn.addEventListener("click", refreshConnectivity);

  if (el.openSidePanelBtn) {
    el.openSidePanelBtn.addEventListener("click", () => {
      if (!chrome?.sidePanel?.open) {
        showAlert("Side panel API is unavailable in this browser context.", "error");
        return;
      }
      if (typeof uiState.activeWindowId !== "number") {
        cacheActiveWindowId();
        showAlert("Active Chrome window is not ready yet. Please click Side Panel again.", "error");
        return;
      }
      try {
        const openResult = chrome.sidePanel.open({ windowId: uiState.activeWindowId });
        if (openResult && typeof openResult.catch === "function") {
          openResult.catch((err) => {
            showAlert(err?.message || "Could not open side panel.", "error");
          });
        }
      } catch (err) {
        showAlert(err?.message || "Could not open side panel.", "error");
      }
    });
  }

  el.analyzeBtn.addEventListener("click", async () => {
    const question = el.questionInput.value.trim();
    if (question.length < 5) {
      showAlert("Enter a Python question (at least 5 characters).", "error");
      el.questionInput.focus();
      return;
    }
    const data = await postJson("/api/v1/analyze", { question }, "Analyzing Python question...");
    if (data) {
      uiState.analysis = data;
      chrome.storage.local.set({ analysis: data }).catch(() => {});
      renderCodeAndExplanation();
      showAlert("Question analysis complete.", "info");
    }
  });

  el.generateBtn.addEventListener("click", async () => {
    const question = el.questionInput.value.trim();
    if (question.length < 5) {
      showAlert("Enter a Python question (at least 5 characters).", "error");
      el.questionInput.focus();
      return;
    }
    const data = await postJson(
      "/api/v1/generate",
      { question, analysis: uiState.analysis },
      "Generating Python code & explanation..."
    );
    if (data) {
      uiState.generatedCode = data.code || "";
      uiState.explanation = [
        data.approach ? `Approach: ${data.approach}` : "",
        data.explanation || "",
        data.time_complexity || data.space_complexity
          ? `Complexity: Time ${data.time_complexity || "N/A"} | Space ${data.space_complexity || "N/A"}`
          : ""
      ]
        .filter(Boolean)
        .join("\n\n");
      uiState.keyboardState = "idle";
      uiState.typedChars = 0;
      uiState.totalChars = uiState.generatedCode.length;
      setResultBanner(el.validationResultBanner, "info", "");
      setResultBanner(el.testResultBanner, "info", "");
      chrome.storage.local
        .set({
          generatedCode: uiState.generatedCode,
          explanation: uiState.explanation,
          keyboardState: "idle",
          typedChars: 0,
          totalChars: uiState.totalChars
        })
        .catch(() => {});
      renderCodeAndExplanation();
      updateStatusPills();
      showAlert("Python solution generated (not validated/tested yet).", "info");
    }
  });

  el.validateBtn.addEventListener("click", async () => {
    if (!uiState.generatedCode.trim()) return;
    const data = await postJson(
      "/api/v1/validate",
      { code: uiState.generatedCode },
      "Validating Python AST syntax..."
    );
    if (data) {
      setResultBanner(
        el.validationResultBanner,
        data.valid ? "success" : "danger",
        data.valid ? `Valid Python syntax: ${data.message}` : data.message
      );
    }
  });

  el.runTestBtn.addEventListener("click", async () => {
    if (!uiState.generatedCode.trim()) return;
    const expectedRaw = el.testExpectedInput.value;
    const data = await postJson(
      "/api/v1/test",
      {
        code: uiState.generatedCode,
        stdin_data: el.testStdinInput.value,
        expected_output: expectedRaw.trim() ? expectedRaw : null
      },
      "Running controlled test execution..."
    );
    if (data) {
      const tone =
        data.status === "passed" || data.status === "completed"
          ? "success"
          : data.status === "failed"
          ? "warning"
          : "danger";
      const lines = [
        `Status: ${data.status.toUpperCase()} (${data.execution_time_ms} ms)`,
        data.actual_output ? `Output:\n${data.actual_output}` : "Output: (empty)",
        data.stderr ? `Stderr:\n${data.stderr}` : ""
      ].filter(Boolean);
      setResultBanner(el.testResultBanner, tone, lines.join("\n"));
    }
  });

  el.loadSampleBtn.addEventListener("click", () => {
    hideAlert();
    el.questionInput.value = SAMPLE_PREVIEW.question;
    uiState.analysis = SAMPLE_PREVIEW.analysis;
    uiState.generatedCode = SAMPLE_PREVIEW.code;
    uiState.explanation = `${SAMPLE_PREVIEW.approach}\n\n${SAMPLE_PREVIEW.explanation}`;
    uiState.keyboardState = "idle";
    uiState.typedChars = 0;
    uiState.totalChars = SAMPLE_PREVIEW.code.length;
    updateCharCount();
    renderCodeAndExplanation();
    updateStatusPills();
    chrome.storage.local
      .set({
        question: SAMPLE_PREVIEW.question,
        analysis: SAMPLE_PREVIEW.analysis,
        generatedCode: SAMPLE_PREVIEW.code,
        explanation: uiState.explanation
      })
      .catch(() => {});
  });

  el.copyCodeBtn.addEventListener("click", async () => {
    if (!uiState.generatedCode) return;
    try {
      await navigator.clipboard.writeText(uiState.generatedCode);
      showAlert("Python code copied to clipboard.", "info");
    } catch {
      showAlert("Clipboard write permission unavailable.", "error");
    }
  });

  el.startBtn.addEventListener("click", () => handleKeyboardCommand("START_TYPING"));
  el.pauseBtn.addEventListener("click", () => handleKeyboardCommand("PAUSE_TYPING"));
  el.resumeBtn.addEventListener("click", () => handleKeyboardCommand("RESUME_TYPING"));
  el.stopBtn.addEventListener("click", () => handleKeyboardCommand("STOP_TYPING"));

  el.resetBtn.addEventListener("click", async () => {
    await handleKeyboardCommand("RESET_TYPING");
    uiState.keyboardState = "idle";
    uiState.typedChars = 0;
    chrome.storage.local.set({ keyboardState: "idle", typedChars: 0 }).catch(() => {});
    updateStatusPills();
    updateButtonStates();
  });

  window.addEventListener("focus", refreshConnectivity);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      refreshConnectivity();
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes.keyboardState) uiState.keyboardState = changes.keyboardState.newValue || "idle";
    if (changes.typedChars) uiState.typedChars = changes.typedChars.newValue || 0;
    if (changes.totalChars) uiState.totalChars = changes.totalChars.newValue || uiState.generatedCode.length;
    updateStatusPills();
    updateButtonStates();
  });

  cacheActiveWindowId();

  chrome.storage.local
    .get(["question", "analysis", "generatedCode", "explanation", "keyboardState", "typedChars", "totalChars"])
    .then((stored) => {
      el.questionInput.value = stored.question || "";
      uiState.analysis = stored.analysis || null;
      uiState.generatedCode = stored.generatedCode || "";
      uiState.explanation = stored.explanation || "";
      uiState.keyboardState = stored.keyboardState || "idle";
      uiState.typedChars = stored.typedChars || 0;
      uiState.totalChars = stored.totalChars || uiState.generatedCode.length;
      updateCharCount();
      renderCodeAndExplanation();
      updateStatusPills();
      refreshConnectivity();
    });
}
