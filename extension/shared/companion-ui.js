/**
 * PyKey Companion — Shared Popup & Side Panel UI Controller
 *
 * Connects to FastAPI v1 endpoints (/api/v1/analyze, /api/v1/generate,
 * /api/v1/validate, /api/v1/test, /api/v1/verify) and controls visible
 * smart-keyboard typing inside supported editors (local practice editor and
 * authorized SkillRack practice/challenge pages).
 *
 * State ownership:
 * - This controller owns question/editor/UI state for the extension page.
 * - chrome.storage.local mirrors state across popup/side panel and service-worker restarts.
 * - content.js owns the live typing session state; the UI mirrors its reported progress.
 */

const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";
const REQUEST_TIMEOUT_MS = 60000;

const BLANK_MODES = new Set(["challenge_fill_blanks", "fill_in_the_blank"]);
const CODE_MOD_MODE_LIST = [
  "fill_missing_lines",
  "edit_existing_code",
  "error_correction",
  "debug_existing_code"
];
const WHOLE_PROGRAM_REPLACE_MODES = new Set([
  "edit_existing_code",
  "error_correction",
  "debug_existing_code"
]);
const SUPPORTED_MODES = new Set([
  "auto",
  "complete_program",
  "fill_missing_lines",
  "edit_existing_code",
  "fill_in_the_blank",
  "error_correction",
  "debug_existing_code"
]);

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
    implementation_requirements: ["O(n) average time complexity"],
    problem_category: "hashing",
    detected_mode: "complete_program"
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
    activeQuestionBadge: document.getElementById("active-question-badge"),
    solutionStatusBadge: document.getElementById("solution-status-badge"),
    alertBox: document.getElementById("alert-box"),
    alertMessage: document.getElementById("alert-message"),
    alertDismissBtn: document.getElementById("alert-dismiss-btn"),
    loadingBar: document.getElementById("loading-bar"),
    loadingText: document.getElementById("loading-text"),
    questionInput: document.getElementById("question-input"),
    readQuestionBtn: document.getElementById("read-question-btn"),
    generationModeSelect: document.getElementById("generation-mode-select"),
    charCount: document.getElementById("question-char-count"),
    analyzeBtn: document.getElementById("analyze-btn"),
    generateBtn: document.getElementById("generate-btn"),
    validateBtn: document.getElementById("validate-btn"),
    runTestBtn: document.getElementById("run-test-btn"),
    verifyBtn: document.getElementById("verify-btn"),
    improveOnFailureCheckbox: document.getElementById("improve-on-failure-checkbox"),
    loadSampleBtn: document.getElementById("load-sample-btn"),
    copyCodeBtn: document.getElementById("copy-code-btn"),
    codeEmptyState: document.getElementById("code-empty-state"),
    codePreview: document.getElementById("code-preview"),
    validationResultBanner: document.getElementById("validation-result-banner"),
    testStdinInput: document.getElementById("test-stdin-input"),
    testExpectedInput: document.getElementById("test-expected-input"),
    testResultBanner: document.getElementById("test-result-banner"),
    verifyResultBanner: document.getElementById("verify-result-banner"),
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
    progressLabel: document.getElementById("typing-progress-label"),
    skillrackProgressRefreshBtn: document.getElementById("skillrack-progress-refresh-btn"),
    progressPointsLabel: document.getElementById("progress-points-label"),
    progressMilestoneLabel: document.getElementById("progress-milestone-label"),
    progressBarFill: document.getElementById("progress-bar-fill"),
    progressCountsLabel: document.getElementById("progress-counts-label"),
    progressEvidenceLabel: document.getElementById("progress-evidence-label"),
    prepUnlockBtn: document.getElementById("prep-unlock-btn"),
    prepStatusLabel: document.getElementById("prep-status-label"),
    prepBtn: document.getElementById("prep-btn"),
    prepOutput: document.getElementById("prep-output")
  };

  const uiState = {
    backendOnline: false,
    editorConnected: false,
    editorType: "none",
    editorLabel: "Editor Not Detected",
    keyboardState: "idle",
    typedChars: 0,
    totalChars: 0,
    generatedCode: "",
    completedTemplateCode: null,
    explanation: "",
    analysis: null,
    generationMode: "auto",
    completionMode: "complete_program",
    insertionRow: null,
    insertionColumn: 0,
    blankAnswers: null,
    activeWindowId: null,
    isBusy: false,
    keyboardCommandBusy: false,
    modeDirtyByUser: false,
    questionVersion: 0,
    lastQuestionSignature: "",
    activeProgramId: null,
    solutionStatus: "Not validated",
    pendingControllers: new Set(),
    // SkillRack-first safety & tracking state
    editorSnapshot: null,
    awaitingReplaceApproval: false,
    replaceApprovalKey: "",
    skillrackProgress: null,
    prepUnlocked: false,
    prepUnlockSource: null,
    prepResult: null
  };

  function normalizeText(text) {
    return String(text ?? "").replace(/\r\n/g, "\n");
  }

  function makeSnapshotFromState(state) {
    if (!state || state.ok !== true || typeof state.code !== "string") return null;
    let editorType = state.editorType;
    if (!editorType || editorType === "none" || editorType === "unsupported") {
      editorType =
        uiState.editorType && uiState.editorType !== "none" && uiState.editorType !== "unsupported"
          ? uiState.editorType
          : "local";
    }
    return {
      editorType,
      programId: state.programId
        ? String(state.programId)
        : uiState.activeProgramId
          ? String(uiState.activeProgramId)
          : null,
      code: normalizeText(state.code),
      values: Array.isArray(state.values) ? state.values.map((v) => String(v ?? "")) : null,
      blankCount: typeof state.blankCount === "number" ? state.blankCount : null,
      templateValid: state.templateValid !== false,
      cursor: state.cursor && typeof state.cursor.row === "number" ? state.cursor : null,
      capturedAt: new Date().toISOString()
    };
  }

  function snapshotMatches(current, snapshot) {
    if (!current || !snapshot) return false;
    if (current.editorType !== snapshot.editorType) return false;
    if (snapshot.programId && String(current.programId || "") !== String(snapshot.programId)) {
      return false;
    }
    if (normalizeText(current.code) !== normalizeText(snapshot.code)) return false;
    if (snapshot.blankCount !== null && current.blankCount !== snapshot.blankCount) return false;
    if (Array.isArray(snapshot.values)) {
      if (!Array.isArray(current.values) || current.values.length !== snapshot.values.length) return false;
      for (let i = 0; i < snapshot.values.length; i += 1) {
        if (String(current.values[i] ?? "") !== String(snapshot.values[i] ?? "")) return false;
      }
    }
    return true;
  }

  /**
   * Minimal line-level diff (LCS) returning hunks sorted bottom-up so they can
   * be applied with stable original row indices.
   * Each edit: { startRow, endRow (exclusive), text } — all other lines untouched.
   */
  function computeLineEdits(originalText, correctedText) {
    const a = normalizeText(originalText).split("\n");
    const b = normalizeText(correctedText).split("\n");
    let prefix = 0;
    while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix += 1;
    let suffix = 0;
    while (
      suffix < a.length - prefix &&
      suffix < b.length - prefix &&
      a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
    ) {
      suffix += 1;
    }
    const aMid = a.slice(prefix, a.length - suffix);
    const bMid = b.slice(prefix, b.length - suffix);
    if (aMid.length === 0 && bMid.length === 0) return [];
    if (aMid.length === 0) {
      return [{ startRow: prefix, endRow: prefix, text: bMid.join("\n") }];
    }
    if (bMid.length === 0) {
      return [{ startRow: prefix, endRow: prefix + aMid.length, text: "" }];
    }
    const n = aMid.length;
    const m = bMid.length;
    if (n * m > 400000) {
      return [{ startRow: prefix, endRow: prefix + n, text: bMid.join("\n") }];
    }
    const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1) {
      for (let j = m - 1; j >= 0; j -= 1) {
        dp[i][j] = aMid[i] === bMid[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
      }
    }
    const edits = [];
    let i = 0;
    let j = 0;
    let hunk = null;
    const flush = () => {
      if (hunk) {
        edits.push({
          startRow: prefix + hunk.aStart,
          endRow: prefix + hunk.aEnd,
          text: hunk.lines.join("\n")
        });
        hunk = null;
      }
    };
    while (i < n || j < m) {
      if (i < n && j < m && aMid[i] === bMid[j]) {
        flush();
        i += 1;
        j += 1;
        continue;
      }
      if (!hunk) hunk = { aStart: i, aEnd: i, lines: [] };
      if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) {
        hunk.aEnd = i + 1;
        i += 1;
      } else if (j < m) {
        hunk.lines.push(bMid[j]);
        j += 1;
      } else {
        hunk.aEnd = i + 1;
        i += 1;
      }
    }
    flush();
    return edits.sort((x, y) => y.startRow - x.startRow || y.endRow - x.endRow);
  }

  function estimateTypingTotal() {
    if (BLANK_MODES.has(uiState.completionMode) && Array.isArray(uiState.blankAnswers)) {
      return uiState.blankAnswers.join("").length;
    }
    if (WHOLE_PROGRAM_REPLACE_MODES.has(uiState.completionMode) && uiState.editorSnapshot) {
      const edits = computeLineEdits(uiState.editorSnapshot.code, uiState.generatedCode);
      return edits.reduce((sum, e) => sum + Math.max(1, String(e.text ?? "").length), 0);
    }
    return uiState.generatedCode.length;
  }

  function resetReplaceApproval() {
    uiState.awaitingReplaceApproval = false;
    uiState.replaceApprovalKey = "";
    if (el.startBtn) el.startBtn.textContent = "Start";
  }

  // ---------------------------------------------------------------------------
  // Small UI helpers
  // ---------------------------------------------------------------------------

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

  function setResultBanner(node, tone, text) {
    if (!node) return;
    if (!text) {
      node.classList.add("hidden");
      node.textContent = "";
      return;
    }
    node.dataset.tone = tone;
    node.textContent = text;
    node.classList.remove("hidden");
  }

  function updateCharCount() {
    el.charCount.textContent = `${el.questionInput.value.length} chars`;
  }

  function normalizeGenerationMode(modeValue) {
    if (modeValue === "challenge_fill_blanks" || modeValue === "fill_in_the_blank") {
      return "fill_in_the_blank";
    }
    return SUPPORTED_MODES.has(modeValue) ? modeValue : "auto";
  }

  function persistClearedState(extra = {}) {
    chrome.storage.local
      .set({
        analysis: null,
        generatedCode: "",
        completedTemplateCode: null,
        explanation: "",
        completionMode: "complete_program",
        insertionRow: null,
        insertionColumn: 0,
        blankAnswers: null,
        editorSnapshot: null,
        keyboardState: "idle",
        typedChars: 0,
        totalChars: 0,
        ...extra
      })
      .catch(() => {});
  }

  /**
   * Invalidate everything derived from the previous question or editor.
   * Cancels in-flight backend requests and tells the content script to stop/reset
   * any incompatible smart-keyboard session before old results can leak.
   */
  function resetQuestionDerivedState({ clearQuestion = false, reason = "" } = {}) {
    uiState.questionVersion += 1;

    for (const controller of uiState.pendingControllers) {
      controller._pykeyInvalidated = true;
      try {
        controller.abort();
      } catch {
        // Ignore abort errors.
      }
    }
    uiState.pendingControllers.clear();

    const hadEditorSession =
      uiState.keyboardState === "typing" ||
      uiState.keyboardState === "paused" ||
      uiState.keyboardState === "stopped" ||
      uiState.keyboardState === "completed" ||
      uiState.typedChars > 0;
    if (hadEditorSession && chrome?.runtime?.sendMessage) {
      try {
        const resetPromise = chrome.runtime.sendMessage({ type: "RESET_TYPING" });
        if (resetPromise && typeof resetPromise.catch === "function") {
          resetPromise.catch(() => {});
        }
      } catch {
        // Editor tab may be gone; clearing local state still prevents stale data leaking.
      }
    }

    uiState.analysis = null;
    uiState.generatedCode = "";
    uiState.completedTemplateCode = null;
    uiState.explanation = "";
    uiState.completionMode = "complete_program";
    uiState.insertionRow = null;
    uiState.insertionColumn = 0;
    uiState.blankAnswers = null;
    uiState.keyboardState = "idle";
    uiState.typedChars = 0;
    uiState.totalChars = 0;
    uiState.solutionStatus = "Not validated";
    uiState.editorSnapshot = null;
    uiState.prepResult = null;
    resetReplaceApproval();
    renderPrepResult(null);

    if (clearQuestion) {
      el.questionInput.value = "";
      uiState.lastQuestionSignature = "";
      updateCharCount();
    }

    setResultBanner(el.validationResultBanner, "info", "");
    setResultBanner(el.testResultBanner, "info", "");
    setResultBanner(el.verifyResultBanner, "info", "");
    if (reason) {
      showAlert(reason, "info");
    }
    persistClearedState(clearQuestion ? { question: "", activeProgramId: uiState.activeProgramId } : {});
    renderCodeAndExplanation();
    updateStatusPills();
  }

  function abortPendingRequests() {
    for (const controller of uiState.pendingControllers) {
      controller._pykeyInvalidated = true;
      try {
        controller.abort();
      } catch {
        // Ignore.
      }
    }
    uiState.pendingControllers.clear();
  }

  // ---------------------------------------------------------------------------
  // Question classification (client-side hint; backend AI analysis is authoritative)
  // ---------------------------------------------------------------------------

  function classifyQuestionText(questionText) {
    const raw = String(questionText || "");
    if (/---\s*Challenge Template/i.test(raw) || /\[\[BLANK_\d+\]\]/.test(raw)) {
      return "challenge_fill_blanks";
    }
    const withoutStarter = raw.split(/---\s*Starter Code\s*---/i)[0];
    const exerciseParts = withoutStarter.split(/---\s*Exercise\s*---/i);
    const target = (exerciseParts.length > 1 ? exerciseParts[1] : withoutStarter).trim();
    if (!target) {
      return "uncertain";
    }
    const missingLineRe =
      /\b(insert\s+the\s+missing\s+lines?|fill\s+in\s+the\s+(blanks?|missing\s+lines?)|complete\s+the\s+(missing\s+)?(code|lines?|program|function)|missing\s+lines?\s+of\s+code)\b/i;
    const editExistingRe =
      /\b(edit\s+the\s+lines?|modify\s+the\s+(given\s+)?lines?|edit\s+existing\s+code|resolve\s+(the\s+)?errors?|correct\s+the\s+(given\s+)?(program|code)|fix\s+the\s+(errors?|bugs?)|debug\s+the\s+(program|code))\b/i;
    const debugRe =
      /\b(debug|bugs?|not\s+working|wrong\s+output|incorrect\s+output|traceback|runtime\s+error|logical\s+error)\b/i;
    const errorCorrectionRe =
      /\b(error\s+correction|case\s+sensitivity|syntax\s+error|correct\s+the\s+errors?|fix\s+the\s+errors?)\b/i;
    const completeProgramRe =
      /\b(write\s+a\s+(python\s+)?program|develop\s+a\s+(python\s+)?program|create\s+a\s+(python\s+)?program|implement\s+a\s+(python\s+)?program|write\s+a\s+function)\b/i;

    const isEdit = editExistingRe.test(target);
    const isDebug = debugRe.test(target);
    const isErrorCorrection = errorCorrectionRe.test(target);
    const isMissing = missingLineRe.test(target);
    const isComplete = completeProgramRe.test(target);

    if (isEdit && !isMissing && !isComplete && !isDebug) return "edit_existing_code";
    if (isDebug && !isMissing && !isComplete && !isEdit) return "debug_existing_code";
    if (isErrorCorrection && !isMissing && !isComplete && !isEdit && !isDebug) return "error_correction";
    if (isMissing && !isEdit && !isComplete && !isDebug) return "fill_missing_lines";
    if (isComplete && !isMissing && !isEdit && !isDebug) return "complete_program";
    return "uncertain";
  }

  function resolveAutoMode(question, hasExistingCode) {
    const aiMode = uiState.analysis && typeof uiState.analysis.detected_mode === "string"
      ? uiState.analysis.detected_mode
      : "uncertain";
    if (aiMode && aiMode !== "uncertain") {
      if (aiMode === "complete_program") return "complete_program";
      if (BLANK_MODES.has(aiMode) || aiMode === "fill_in_the_blank") {
        return hasExistingCode ? "fill_missing_lines" : "complete_program";
      }
      if (CODE_MOD_MODE_LIST.includes(aiMode)) {
        return hasExistingCode ? aiMode : "complete_program";
      }
    }
    const guessed = classifyQuestionText(question);
    if (CODE_MOD_MODE_LIST.includes(guessed)) {
      return hasExistingCode ? guessed : "complete_program";
    }
    return "complete_program";
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  function getValidationTargetCode() {
    return (uiState.completedTemplateCode && uiState.completedTemplateCode.trim()) || uiState.generatedCode;
  }

  function updateSolutionBadge() {
    if (!el.solutionStatusBadge) return;
    const status = uiState.solutionStatus || "Not validated";
    el.solutionStatusBadge.textContent = `Solution: ${status}`;
    let tone = "info";
    if (/^Verified/i.test(status) || /^Syntax valid/i.test(status)) tone = "success";
    else if (/fail|invalid|error/i.test(status)) tone = "danger";
    el.solutionStatusBadge.dataset.tone = tone;
  }

  function updateActiveQuestionBadge() {
    if (!el.activeQuestionBadge) return;
    const q = el.questionInput.value.trim();
    if (uiState.activeProgramId) {
      el.activeQuestionBadge.textContent = `Question: ProgramID ${uiState.activeProgramId}`;
      el.activeQuestionBadge.dataset.tone = "success";
    } else if (q) {
      el.activeQuestionBadge.textContent = "Question: Custom / pasted";
      el.activeQuestionBadge.dataset.tone = "info";
    } else {
      el.activeQuestionBadge.textContent = "Question: None";
      el.activeQuestionBadge.dataset.tone = "warning";
    }
  }

  // --- SkillRack 600-point progress tracker ---------------------------------

  function skillrackProgressReasonText(reason) {
    switch (reason) {
      case "not_skillrack_page":
        return "open a SkillRack page";
      case "no_visible_text":
        return "no visible page text";
      case "points_not_visible":
        return "points are not visible on this page";
      case "progress_adapter_unavailable":
        return "progress reader not injected on this page (refresh the SkillRack tab)";
      case "unsupported_tab":
        return "active tab is not SkillRack";
      default:
        return reason || "progress unavailable";
    }
  }

  function renderSkillrackProgress() {
    if (!el.progressPointsLabel) return;
    const p = uiState.skillrackProgress;
    const target = p && typeof p.targetPoints === "number" && p.targetPoints > 0 ? p.targetPoints : 600;
    if (!p) {
      el.progressPointsLabel.textContent = `Points: — / ${target}`;
      el.progressMilestoneLabel.textContent = "Milestone: not checked — open SkillRack or click Check Progress";
      el.progressBarFill.style.width = "0%";
      el.progressCountsLabel.textContent = "Completed practice programs: — · Pending programs: —";
      el.progressEvidenceLabel.textContent = "No SkillRack page data captured yet.";
      return;
    }
    const points = typeof p.points === "number" ? p.points : null;
    if (points !== null) {
      const pct = Math.max(0, Math.min(100, Math.round((points / target) * 100)));
      el.progressBarFill.style.width = `${pct}%`;
      el.progressPointsLabel.textContent = `Points: ${points} / ${target} (${pct}%)`;
      if (p.milestoneReached === true) {
        el.progressMilestoneLabel.textContent = `Milestone: ${target}-point milestone REACHED (visible SkillRack points)`;
      } else {
        el.progressMilestoneLabel.textContent = `Milestone: ${Math.max(0, target - points)} points to go`;
      }
    } else {
      el.progressBarFill.style.width = "0%";
      el.progressPointsLabel.textContent = `Points: — / ${target}`;
      el.progressMilestoneLabel.textContent = p.available
        ? "Milestone: unknown — points are not visible on the captured page"
        : `Milestone: unavailable — ${skillrackProgressReasonText(p.reason)}`;
    }
    const completed = typeof p.completedPrograms === "number" ? p.completedPrograms : null;
    const pending = typeof p.pendingPrograms === "number" ? p.pendingPrograms : null;
    const total = typeof p.totalPrograms === "number" ? p.totalPrograms : null;
    const completedText = completed !== null ? String(completed) : "— (not visible)";
    const pendingText =
      pending !== null
        ? `${pending}${p.pendingProgramsDerived ? " (derived from total − completed)" : ""}`
        : "— (not visible)";
    const totalText = total !== null ? ` · Total programs: ${total}` : "";
    el.progressCountsLabel.textContent = `Completed practice programs: ${completedText} · Pending programs: ${pendingText}${totalText}`;
    const ev = p.evidence || {};
    const bits = [];
    if (ev.points) bits.push(`Points evidence: "${ev.points}"`);
    if (ev.programs) bits.push(`Programs evidence: "${ev.programs}"`);
    if (p.sourceUrl) bits.push(`Source: ${p.sourceUrl}`);
    if (p.capturedAt) bits.push(`Captured: ${p.capturedAt}`);
    el.progressEvidenceLabel.textContent = bits.length ? bits.join(" · ") : "No visible evidence snippet captured.";
  }

  // --- DC / DT preparation (unlocked after the 600-point milestone) ---------

  function prepIsUnlocked() {
    const progress = uiState.skillrackProgress;
    return Boolean(uiState.prepUnlocked || (progress && progress.milestoneReached === true));
  }

  function renderPrepState() {
    const unlocked = prepIsUnlocked();
    const progress = uiState.skillrackProgress;
    if (el.prepUnlockBtn) {
      el.prepUnlockBtn.disabled = Boolean(unlocked && uiState.prepUnlockSource === "milestone");
      el.prepUnlockBtn.textContent =
        uiState.prepUnlocked && uiState.prepUnlockSource === "manual"
          ? "600+ points confirmed manually"
          : "Confirm 600+ points manually";
    }
    if (progress && progress.milestoneReached === true) {
      el.prepStatusLabel.textContent = `Unlocked — ${progress.targetPoints || 600}-point milestone detected from visible SkillRack page.`;
    } else if (uiState.prepUnlocked && uiState.prepUnlockSource === "manual") {
      el.prepStatusLabel.textContent = "Unlocked via manual 600+ confirmation (not verified from SkillRack).";
    } else {
      el.prepStatusLabel.textContent =
        "Locked — reach the 600-point milestone (detected from SkillRack) or confirm 600+ points manually.";
    }
    if (el.prepBtn) el.prepBtn.disabled = uiState.isBusy || uiState.keyboardCommandBusy || !unlocked;
  }

  function appendPrepHeading(container, text) {
    const heading = document.createElement("h3");
    heading.className = "prep-heading";
    heading.textContent = text;
    container.appendChild(heading);
  }

  function appendPrepParagraph(container, text) {
    if (!text || !String(text).trim()) return;
    const p = document.createElement("p");
    p.className = "prep-paragraph";
    p.textContent = String(text);
    container.appendChild(p);
  }

  function appendPrepList(container, title, items) {
    if (!Array.isArray(items) || items.length === 0) return;
    appendPrepHeading(container, title);
    const ul = document.createElement("ul");
    ul.className = "prep-list";
    for (const item of items) {
      const li = document.createElement("li");
      li.textContent = String(item);
      ul.appendChild(li);
    }
    container.appendChild(ul);
  }

  function loadSimilarQuestionForPractice(q) {
    if (!q) return;
    const parts = [q.title || "Practice question"];
    if (q.problem_statement) parts.push("", q.problem_statement);
    if (q.input_format) parts.push("", `Input Format: ${q.input_format}`);
    if (q.output_format) parts.push(`Output Format: ${q.output_format}`);
    if (Array.isArray(q.examples) && q.examples.length) {
      for (const ex of q.examples) {
        parts.push("", `Example Input:\n${ex.input}`, `Example Output:\n${ex.output}`);
      }
    }
    if (Array.isArray(q.constraints) && q.constraints.length) {
      parts.push("", `Constraints: ${q.constraints.join("; ")}`);
    }
    const text = parts.join("\n").trim();
    resetQuestionDerivedState();
    uiState.activeProgramId = null;
    el.questionInput.value = text;
    uiState.lastQuestionSignature = text.trim();
    updateCharCount();
    chrome.storage.local.set({ question: text, activeProgramId: null }).catch(() => {});
    updateStatusPills();
    showAlert(
      "Similar practice question loaded into the question box. Generate, verify, and practice it in the local Practice Editor — never paste answers into a live graded assessment.",
      "info"
    );
  }

  function renderPrepResult(data) {
    if (!el.prepOutput) return;
    el.prepOutput.innerHTML = "";
    if (!data) {
      uiState.prepResult = null;
      el.prepOutput.classList.add("hidden");
      return;
    }
    uiState.prepResult = data;
    el.prepOutput.classList.remove("hidden");
    appendPrepHeading(
      el.prepOutput,
      `Topic: ${data.topic || "Unknown"}${data.category ? ` (${data.category})` : ""}`
    );
    appendPrepParagraph(el.prepOutput, `Difficulty: ${data.difficulty || "intermediate"}`);
    appendPrepList(el.prepOutput, "Subtopics", data.subtopics);
    appendPrepParagraph(el.prepOutput, data.concept_summary || "");
    appendPrepParagraph(el.prepOutput, data.concept_explanation || "");
    appendPrepList(el.prepOutput, "Key points", data.key_points);
    appendPrepList(el.prepOutput, "Common mistakes", data.common_mistakes);
    appendPrepList(el.prepOutput, "Approach hints (no final solution provided)", data.approach_hints);
    appendPrepList(el.prepOutput, "Syntax notes", data.syntax_notes);
    appendPrepList(el.prepOutput, "Debugging checklist", data.debugging_checklist);
    if (data.code_syntax_valid !== null && data.code_syntax_valid !== undefined) {
      appendPrepParagraph(
        el.prepOutput,
        `Draft code syntax check: ${data.code_syntax_valid ? "valid" : "invalid"} — ${data.code_syntax_message || ""}`
      );
    }
    appendPrepList(el.prepOutput, "Debugging feedback on your draft", data.debugging_feedback);
    if (Array.isArray(data.sample_io) && data.sample_io.length) {
      appendPrepHeading(el.prepOutput, "Concept examples (sample I/O)");
      for (const ex of data.sample_io) {
        appendPrepParagraph(
          el.prepOutput,
          `Input: ${ex.input || "(none)"}\nOutput: ${ex.output || "(none)"}${ex.explanation ? `\nWhy: ${ex.explanation}` : ""}`
        );
      }
    }
    if (Array.isArray(data.similar_practice_questions) && data.similar_practice_questions.length) {
      appendPrepHeading(el.prepOutput, "Similar practice questions (practice in the local editor)");
      for (const q of data.similar_practice_questions) {
        const box = document.createElement("div");
        box.className = "prep-question";
        const titleEl = document.createElement("h4");
        titleEl.textContent = `${q.title || "Practice question"} — ${q.topic || data.topic || ""} (${q.difficulty || "intermediate"})`;
        box.appendChild(titleEl);
        appendPrepParagraph(box, q.problem_statement || "");
        if (q.input_format || q.output_format) {
          appendPrepParagraph(box, `Input: ${q.input_format || "—"}\nOutput: ${q.output_format || "—"}`);
        }
        if (Array.isArray(q.examples) && q.examples.length) {
          for (const ex of q.examples) {
            appendPrepParagraph(
              box,
              `Example Input: ${ex.input || "(none)"}\nExample Output: ${ex.output || "(none)"}${ex.explanation ? `\nNote: ${ex.explanation}` : ""}`
            );
          }
        }
        appendPrepList(box, "Hints", q.hints);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "btn btn-ghost";
        btn.textContent = "Load this practice question";
        btn.addEventListener("click", () => loadSimilarQuestionForPractice(q));
        box.appendChild(btn);
        el.prepOutput.appendChild(box);
      }
    }
    appendPrepParagraph(
      el.prepOutput,
      data.prep_only_notice || "Preparation only — no solution was generated for the original question."
    );
  }

  async function refreshSkillrackProgress({ silent = false } = {}) {
    try {
      const res = await chrome.runtime.sendMessage({ type: "GET_SKILLRACK_PROGRESS" });
      let progress;
      if (res && typeof res === "object" && res.available !== undefined) {
        progress = res;
      } else if (res && typeof res === "object" && res.ok === false && typeof res.error === "string") {
        if (uiState.skillrackProgress) {
          // Active tab is not SkillRack: keep the last captured SkillRack snapshot.
          renderSkillrackProgress();
          renderPrepState();
          return;
        }
        progress = {
          available: false,
          platform: "skillrack",
          targetPoints: 600,
          points: null,
          milestoneReached: null,
          completedPrograms: null,
          pendingPrograms: null,
          totalPrograms: null,
          pendingProgramsDerived: false,
          evidence: {},
          sourceUrl: "",
          capturedAt: new Date().toISOString(),
          reason: "unsupported_tab"
        };
      } else {
        progress = {
          available: false,
          platform: "skillrack",
          targetPoints: 600,
          points: null,
          milestoneReached: null,
          completedPrograms: null,
          pendingPrograms: null,
          totalPrograms: null,
          pendingProgramsDerived: false,
          evidence: {},
          sourceUrl: "",
          capturedAt: new Date().toISOString(),
          reason: "no_response"
        };
      }
      if (progress.reason === "not_skillrack_page" && uiState.skillrackProgress && uiState.skillrackProgress.available) {
        // Keep the last real SkillRack capture while browsing other tabs.
        renderSkillrackProgress();
        renderPrepState();
        return;
      }
      uiState.skillrackProgress = progress;
      chrome.storage.local.set({ skillrackProgress: progress }).catch(() => {});
      if (progress.milestoneReached === true) {
        if (!uiState.prepUnlocked || uiState.prepUnlockSource !== "milestone") {
          uiState.prepUnlocked = true;
          uiState.prepUnlockSource = "milestone";
          chrome.storage.local.set({ prepUnlocked: true, prepUnlockSource: "milestone" }).catch(() => {});
        }
      }
      renderSkillrackProgress();
      renderPrepState();
    } catch {
      if (!silent) showAlert("Failed to read SkillRack progress from the active tab.", "error");
    }
  }

  function renderCodeAndExplanation() {
    const hasCode = Boolean(uiState.generatedCode.trim());
    el.codeEmptyState.classList.toggle("hidden", hasCode);
    el.codePreview.classList.toggle("hidden", !hasCode);
    el.codePreview.textContent = uiState.generatedCode;
    el.copyCodeBtn.disabled = !hasCode;
    el.validateBtn.disabled = uiState.isBusy || !hasCode;
    el.runTestBtn.disabled = uiState.isBusy || !hasCode;
    if (el.verifyBtn) el.verifyBtn.disabled = uiState.isBusy || !hasCode;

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
      if (a.problem_category) items.push(`Category: ${a.problem_category}`);
      if (a.detected_mode && a.detected_mode !== "uncertain") {
        items.push(`Detected exercise type: ${a.detected_mode.replace(/_/g, " ")}`);
      }
      const samples = Array.isArray(a.sample_test_cases) ? a.sample_test_cases : [];
      if (samples.length) {
        items.push(
          `AI sample tests (${samples.length}): ` +
            samples
              .slice(0, 3)
              .map((c) => `${c.name || "Sample"} (stdin ${JSON.stringify(c.stdin || "")} -> ${JSON.stringify(c.expected_output || "")})`)
              .join("; ")
        );
      }
      for (const item of items) {
        const li = document.createElement("li");
        li.textContent = item;
        el.analysisList.appendChild(li);
      }
    } else {
      el.analysisSection.classList.add("hidden");
    }

    updateSolutionBadge();
    updateButtonStates();
  }

  function updateStatusPills() {
    el.backendStatusPill.dataset.tone = uiState.backendOnline ? "success" : "danger";
    el.backendStatusText.textContent = uiState.backendOnline ? "Backend: Online" : "Backend: Offline";

    if (uiState.editorConnected) {
      el.editorStatusPill.dataset.tone = "success";
      el.editorStatusText.textContent = `Editor: ${uiState.editorLabel || "Local Practice Editor"}`;
    } else {
      el.editorStatusPill.dataset.tone = uiState.editorType === "unsupported" ? "warning" : "danger";
      el.editorStatusText.textContent = `Editor: ${uiState.editorLabel || "Editor Not Detected"}`;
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

    updateActiveQuestionBadge();
    updateSolutionBadge();
  }

  function updateButtonStates() {
    const hasCode = Boolean(uiState.generatedCode.trim());
    const kb = uiState.keyboardState;
    const busy = uiState.isBusy || uiState.keyboardCommandBusy;

    if (el.readQuestionBtn) el.readQuestionBtn.disabled = busy;
    el.analyzeBtn.disabled = busy;
    el.generateBtn.disabled = busy;
    el.validateBtn.disabled = busy || !hasCode;
    el.runTestBtn.disabled = busy || !hasCode;
    if (el.verifyBtn) el.verifyBtn.disabled = busy || !hasCode;
    if (el.loadSampleBtn) el.loadSampleBtn.disabled = busy;
    if (el.prepBtn) el.prepBtn.disabled = busy || !prepIsUnlocked();
    if (el.skillrackProgressRefreshBtn) el.skillrackProgressRefreshBtn.disabled = busy || uiState.keyboardCommandBusy;

    el.startBtn.disabled = busy || !hasCode || kb === "typing" || kb === "paused";
    el.pauseBtn.disabled = busy || kb !== "typing";
    el.resumeBtn.disabled = busy || kb !== "paused";
    el.stopBtn.disabled = busy || (kb !== "typing" && kb !== "paused");
    el.resetBtn.disabled =
      busy ||
      (kb !== "typing" && kb !== "paused" && kb !== "stopped" && kb !== "completed" && uiState.typedChars === 0 && !hasCode);
  }

  // ---------------------------------------------------------------------------
  // Connectivity & editor state
  // ---------------------------------------------------------------------------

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

    const previousConnected = uiState.editorConnected;
    const previousEditorType = uiState.editorType;
    let skillrackPage = false;
    try {
      const ping = await chrome.runtime.sendMessage({ type: "PING_EDITOR" });
      skillrackPage = Boolean(ping?.skillrackPage);
      uiState.editorConnected = Boolean(ping?.ok && ping?.connected);
      uiState.editorType = ping?.editorType || (uiState.editorConnected ? "local" : "none");
      uiState.editorLabel =
        ping?.editorLabel ||
        (uiState.editorConnected ? "Local Practice Editor" : "Editor Not Detected");

      if (ping?.ok && ping?.connected) {
        const pingProgramId = ping.programId ? String(ping.programId) : null;
        const programChanged = Boolean(
          uiState.activeProgramId && pingProgramId && pingProgramId !== uiState.activeProgramId
        );
        const editorTypeChanged = Boolean(
          previousConnected &&
            previousEditorType !== uiState.editorType &&
            previousEditorType !== "none" &&
            previousEditorType !== "unsupported"
        );
        if (programChanged) {
          // Active question changed on the page (e.g. ProgramID 11008 -> 11009).
          uiState.activeProgramId = pingProgramId;
          resetQuestionDerivedState({
            clearQuestion: true,
            reason: `Active problem changed to ProgramID ${pingProgramId}. Click Read Question to load it.`
          });
        } else if (editorTypeChanged) {
          // Editor type changed (MFIB <-> EI, practice <-> challenge). Never reuse old results.
          uiState.activeProgramId = pingProgramId || null;
          resetQuestionDerivedState({
            clearQuestion: true,
            reason: "Editor type changed. Click Read Question to load the new exercise."
          });
        } else if (!uiState.activeProgramId && pingProgramId) {
          uiState.activeProgramId = pingProgramId;
        }
        if (ping.state) {
          uiState.keyboardState = ping.state;
          uiState.typedChars = ping.typedChars || 0;
          uiState.totalChars = ping.totalChars || uiState.generatedCode.length;
        }
      } else {
        // No live editor tab: stored keyboard progress cannot be trusted.
        uiState.keyboardState = "idle";
        uiState.typedChars = 0;
        uiState.totalChars = uiState.generatedCode.length;
      }
    } catch {
      uiState.editorConnected = false;
      uiState.editorType = "none";
      uiState.editorLabel = "Editor Not Detected";
      uiState.keyboardState = "idle";
      uiState.typedChars = 0;
    }

    updateStatusPills();
    updateButtonStates();
    if (skillrackPage && !uiState.isBusy) {
      refreshSkillrackProgress({ silent: true });
    }
  }

  async function requestEditorState() {
    try {
      const state = await chrome.runtime.sendMessage({ type: "GET_EDITOR_STATE" });
      return state || { ok: false, error: "No response from the editor tab." };
    } catch {
      return { ok: false, error: "Failed to read starter code from the active editor." };
    }
  }

  // ---------------------------------------------------------------------------
  // Backend requests (with cancellation for stale question contexts)
  // ---------------------------------------------------------------------------

  async function postJson(endpoint, body, loadingLabel) {
    if (uiState.isBusy) {
      return null;
    }
    hideAlert();
    setLoading(true, loadingLabel);
    const controller = new AbortController();
    const startVersion = uiState.questionVersion;
    uiState.pendingControllers.add(controller);
    let timedOut = false;
    const timeoutId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);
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
      const stale = uiState.questionVersion !== startVersion || controller._pykeyInvalidated;
      if (err?.name === "AbortError") {
        if (timedOut && !stale) {
          showAlert(`Backend request timed out after ${Math.round(REQUEST_TIMEOUT_MS / 1000)} seconds.`, "error");
        }
      } else if (!stale) {
        if (err instanceof TypeError) {
          uiState.backendOnline = false;
          updateStatusPills();
        }
        showAlert(err?.message || "Failed to connect to local FastAPI backend.", "error");
      }
      return null;
    } finally {
      clearTimeout(timeoutId);
      uiState.pendingControllers.delete(controller);
      setLoading(false);
    }
  }

  async function handleKeyboardCommand(type) {
    if (uiState.keyboardCommandBusy || uiState.isBusy) return;
    uiState.keyboardCommandBusy = true;
    updateButtonStates();
    try {
      await runKeyboardCommand(type);
    } finally {
      uiState.keyboardCommandBusy = false;
      updateButtonStates();
    }
  }

  async function runKeyboardCommand(type) {
    hideAlert();
    const speedMs = Number(el.speedSelect?.value) || 28;
    const replaceChecked = Boolean(el.replaceCheckbox?.checked);
    const isBlankMode =
      BLANK_MODES.has(uiState.completionMode) || uiState.editorType === "skillrack_challenge";

    // ---- Non-start commands: forward and mirror the content-script state ----
    if (type !== "START_TYPING") {
      try {
        const res = await chrome.runtime.sendMessage({ type });
        if (!res?.ok) {
          showAlert(res?.error || "Unable to reach the supported editor tab.", "error");
        }
        if (res?.state) uiState.keyboardState = res.state;
        if (typeof res?.typedChars === "number") uiState.typedChars = res.typedChars;
        if (typeof res?.totalChars === "number") uiState.totalChars = res.totalChars;
        updateStatusPills();
        updateButtonStates();
      } catch {
        showAlert("Failed to communicate with extension background service.", "error");
      }
      return;
    }

    // ---- Start typing: approval + safety checks -----------------------------
    if (!uiState.generatedCode.trim() && !isBlankMode) {
      showAlert("No Python code to type.", "error");
      return;
    }

    // A previous stopped/completed partial session must be reset first so the
    // editor baseline is restored and nothing is duplicated.
    const prevKb = uiState.keyboardState;
    if ((prevKb === "stopped" || prevKb === "completed") && uiState.typedChars > 0) {
      try {
        const resetRes = await chrome.runtime.sendMessage({ type: "RESET_TYPING" });
        if (!resetRes?.ok) {
          showAlert(resetRes?.error || "Could not reset the previous typing session.", "error");
          return;
        }
      } catch {
        showAlert("Failed to reset the previous typing session.", "error");
        return;
      }
      uiState.keyboardState = "idle";
      uiState.typedChars = 0;
      uiState.totalChars = estimateTypingTotal();
      updateStatusPills();
    }

    // Compare the live editor against the snapshot captured at generation time.
    let currentState = null;
    try {
      currentState = await requestEditorState();
    } catch {
      currentState = { ok: false, error: "Failed to read the active editor." };
    }
    const currentSnapshot = makeSnapshotFromState(currentState);
    const snapshot = uiState.editorSnapshot;
    const needsExistingCode = isBlankMode || CODE_MOD_MODE_LIST.includes(uiState.completionMode);
    let effectiveSnapshot = snapshot;

    if (snapshot) {
      if (!currentSnapshot || !snapshotMatches(currentSnapshot, snapshot)) {
        resetReplaceApproval();
        resetQuestionDerivedState({
          clearQuestion: false,
          reason:
            "Editor contents changed since analysis. The stale solution was discarded — click Analyze / Generate again."
        });
        return;
      }
    } else if (needsExistingCode) {
      resetReplaceApproval();
      resetQuestionDerivedState({
        clearQuestion: false,
        reason: "The editor snapshot from generation is missing. Click Generate again before inserting."
      });
      return;
    } else if (currentSnapshot) {
      effectiveSnapshot = currentSnapshot;
    }

    let payload = null;
    let willReplaceExisting = false;

    if (isBlankMode) {
      if (!Array.isArray(uiState.blankAnswers) || uiState.blankAnswers.length === 0) {
        showAlert("Generate Challenge blank answers first before starting Smart Keyboard.", "error");
        return;
      }
      if (!effectiveSnapshot || !currentSnapshot) {
        showAlert(
          "The SkillRack Challenge blank template could not be verified. Refresh the Challenge page and generate again.",
          "error"
        );
        return;
      }
      payload = {
        type,
        code: uiState.generatedCode,
        blankAnswers: uiState.blankAnswers,
        speedMs,
        expectedTemplate: effectiveSnapshot.code,
        expectedBlankValues: Array.isArray(effectiveSnapshot.values) ? effectiveSnapshot.values : undefined,
        expectedProgramId: effectiveSnapshot.programId || undefined
      };
    } else if (WHOLE_PROGRAM_REPLACE_MODES.has(uiState.completionMode)) {
      if (!effectiveSnapshot || !currentSnapshot) {
        showAlert(
          "The original editor snapshot is unavailable, so targeted edits cannot be applied safely. Click Generate again.",
          "error"
        );
        return;
      }
      const patchEdits = computeLineEdits(effectiveSnapshot.code, uiState.generatedCode);
      if (!patchEdits.length) {
        showAlert(
          "The generated correction is identical to the current editor content — no changes to apply.",
          "info"
        );
        return;
      }
      payload = {
        type,
        code: uiState.generatedCode,
        speedMs,
        insertMode: "patch",
        patchEdits,
        expectedBaseCode: effectiveSnapshot.code,
        expectedProgramId: effectiveSnapshot.programId || undefined
      };
    } else {
      const effectiveReplace = replaceChecked;
      if (uiState.completionMode === "fill_missing_lines" && !effectiveReplace) {
        if (typeof uiState.insertionRow !== "number") {
          showAlert(
            "No suitable insertion line could be identified automatically. Review the proposed missing code in the preview before inserting.",
            "error"
          );
          return;
        }
        payload = {
          type,
          code: uiState.generatedCode,
          speedMs,
          replaceExisting: false,
          insertMode: "at_position",
          insertRow: uiState.insertionRow,
          insertColumn: uiState.insertionColumn || 0,
          expectedBaseCode: effectiveSnapshot ? effectiveSnapshot.code : undefined,
          expectedProgramId: effectiveSnapshot ? effectiveSnapshot.programId || undefined : undefined
        };
      } else {
        willReplaceExisting = Boolean(
          effectiveReplace && effectiveSnapshot && effectiveSnapshot.code.trim().length > 0
        );
        payload = {
          type,
          code: uiState.generatedCode,
          speedMs,
          replaceExisting: effectiveReplace,
          expectedBaseCode: effectiveSnapshot ? effectiveSnapshot.code : undefined,
          expectedProgramId: effectiveSnapshot ? effectiveSnapshot.programId || undefined : undefined
        };
      }
    }

    // Replacing non-empty existing content with a whole generated program needs
    // explicit two-step user approval (never silently overwrite existing code).
    if (willReplaceExisting) {
      const approvalKey = `${uiState.questionVersion}:${uiState.generatedCode}:${effectiveSnapshot ? effectiveSnapshot.code : ""}`;
      if (!uiState.awaitingReplaceApproval || uiState.replaceApprovalKey !== approvalKey) {
        uiState.awaitingReplaceApproval = true;
        uiState.replaceApprovalKey = approvalKey;
        if (el.startBtn) el.startBtn.textContent = "Approve & Replace";
        showAlert(
          "Replacing existing editor content needs your explicit approval. Click 'Approve & Replace' to confirm, or uncheck 'Replace existing editor content' to append instead.",
          "warning"
        );
        updateButtonStates();
        return;
      }
      resetReplaceApproval();
    }

    try {
      const res = await chrome.runtime.sendMessage(payload);
      if (!res?.ok) {
        showAlert(res?.error || "Unable to reach the supported editor tab.", "error");
        if (res?.state) {
          uiState.keyboardState = res.state;
          if (typeof res.typedChars === "number") uiState.typedChars = res.typedChars;
          if (typeof res.totalChars === "number") uiState.totalChars = res.totalChars;
          updateStatusPills();
        }
        return;
      }
      resetReplaceApproval();
      uiState.keyboardState = res.state || "typing";
      uiState.typedChars = res.typedChars ?? uiState.typedChars;
      uiState.totalChars = res.totalChars ?? estimateTypingTotal();
      updateStatusPills();
      updateButtonStates();
    } catch {
      showAlert("Failed to communicate with extension background service.", "error");
    }
  }

  // ---------------------------------------------------------------------------
  // Event wiring: alert, question input, refresh, read question, side panel
  // ---------------------------------------------------------------------------

  el.alertDismissBtn.addEventListener("click", hideAlert);

  el.questionInput.addEventListener("input", () => {
    updateCharCount();
    const nextQuestion = el.questionInput.value.trim();
    if (nextQuestion !== uiState.lastQuestionSignature) {
      uiState.lastQuestionSignature = nextQuestion;
      resetQuestionDerivedState();
    }
    chrome.storage.local.set({ question: el.questionInput.value }).catch(() => {});
    updateActiveQuestionBadge();
  });

  el.refreshStatusBtn.addEventListener("click", refreshConnectivity);

  if (el.readQuestionBtn) {
    el.readQuestionBtn.addEventListener("click", async () => {
      hideAlert();
      setLoading(true, "Reading question from active tab...");
      const readStartVersion = uiState.questionVersion;
      try {
        const res = await chrome.runtime.sendMessage({ type: "READ_QUESTION" });
        if (uiState.questionVersion !== readStartVersion) {
          return;
        }
        if (!res?.ok || !res.question) {
          showAlert(res?.error || "Could not extract visible question text.", "error");
          return;
        }
        resetQuestionDerivedState();
        uiState.activeProgramId = res.programId ? String(res.programId) : null;
        el.questionInput.value = res.question;
        uiState.lastQuestionSignature = res.question.trim();
        updateCharCount();
        chrome.storage.local
          .set({ question: res.question, activeProgramId: uiState.activeProgramId })
          .catch(() => {});
        updateActiveQuestionBadge();
        const detected = res.detectedMode || classifyQuestionText(res.question);
        if (detected === "challenge_fill_blanks" || res.editorType === "skillrack_challenge") {
          const countLabel = typeof res.blankCount === "number" ? ` (${res.blankCount} blanks)` : "";
          showAlert(`Challenge question & template extracted${countLabel}. Review before generating answers.`, "info");
        } else if (detected === "fill_missing_lines") {
          showAlert("Question & starter code extracted (Detected: Fill Missing Lines).", "info");
        } else if (detected === "edit_existing_code") {
          showAlert("Question & starter code extracted (Detected: Edit Existing Code).", "info");
        } else if (detected === "error_correction") {
          showAlert("Question & starter code extracted (Detected: Error Correction).", "info");
        } else if (detected === "debug_existing_code") {
          showAlert("Question & starter code extracted (Detected: Debug Existing Code).", "info");
        } else if (detected === "complete_program") {
          showAlert("Question extracted (Detected: Complete Program).", "info");
        } else {
          showAlert("Question extracted. Review and generate Python code.", "info");
        }
      } catch {
        showAlert("Failed to read question from the active browser tab.", "error");
      } finally {
        setLoading(false);
      }
    });
  }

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

  // ---------------------------------------------------------------------------
  // Analyze
  // ---------------------------------------------------------------------------

  el.analyzeBtn.addEventListener("click", async () => {
    const question = el.questionInput.value.trim();
    if (question.length < 5) {
      showAlert("Enter a Python question (at least 5 characters).", "error");
      el.questionInput.focus();
      return;
    }
    const requestVersion = uiState.questionVersion;
    const data = await postJson("/api/v1/analyze", { question }, "Analyzing Python question...");
    if (uiState.questionVersion !== requestVersion || el.questionInput.value.trim() !== question) {
      return;
    }
    if (data) {
      uiState.analysis = data;
      chrome.storage.local.set({ analysis: data }).catch(() => {});
      renderCodeAndExplanation();
      const detected = data.detected_mode && data.detected_mode !== "uncertain" ? ` Detected type: ${data.detected_mode.replace(/_/g, " ")}.` : "";
      showAlert(`Question analysis complete.${detected}`, "info");
    }
  });

  // ---------------------------------------------------------------------------
  // Generation mode selection
  // ---------------------------------------------------------------------------

  if (el.generationModeSelect) {
    el.generationModeSelect.addEventListener("change", () => {
      const selected = normalizeGenerationMode(el.generationModeSelect.value);
      uiState.modeDirtyByUser = true;
      uiState.generationMode = selected;
      chrome.storage.local.set({ generationMode: selected }).catch(() => {});
    });
  }

  // ---------------------------------------------------------------------------
  // Generate
  // ---------------------------------------------------------------------------

  el.generateBtn.addEventListener("click", async () => {
    const question = el.questionInput.value.trim();
    if (question.length < 5) {
      showAlert("Enter a Python question (at least 5 characters).", "error");
      el.questionInput.focus();
      return;
    }

    const selectedMode = normalizeGenerationMode(
      el.generationModeSelect?.value || uiState.generationMode
    );
    uiState.generationMode = selectedMode;
    if (el.generationModeSelect) {
      el.generationModeSelect.value = selectedMode;
    }

    const requestVersion = uiState.questionVersion;
    const isStale = () =>
      uiState.questionVersion !== requestVersion || el.questionInput.value.trim() !== question;

    // Capture the live editor state once so the eventual insertion can be verified
    // against the exact content the solution was generated for.
    const preEditorState = await requestEditorState();
    if (isStale()) return;
    const generationSnapshot = makeSnapshotFromState(preEditorState);

    let requestedMode = selectedMode;
    let existingCode = null;
    let cursorRow = null;
    let cursorColumn = null;
    let challengeTemplate = null;
    let blankCount = null;

    if (selectedMode === "fill_in_the_blank" || uiState.editorType === "skillrack_challenge") {
      if (uiState.editorType !== "skillrack_challenge") {
        showAlert(
          "Fill-in-the-Blank mode requires the SkillRack Challenge (multi-blank) editor on the active tab.",
          "error"
        );
        return;
      }
      requestedMode = "challenge_fill_blanks";
      const editorState = preEditorState;
      if (
        !editorState?.ok ||
        editorState.editorType !== "skillrack_challenge" ||
        !editorState.templateValid ||
        !editorState.blankCount ||
        !editorState.code?.trim()
      ) {
        showAlert(
          editorState?.error ||
            "Could not map Challenge editor blanks reliably. Refresh the Challenge page and try again.",
          "error"
        );
        return;
      }
      challengeTemplate = editorState.code;
      blankCount = editorState.blankCount;
    } else if (selectedMode === "auto") {
      const editorState = preEditorState;
      const hasExisting = Boolean(
        editorState?.ok && typeof editorState.code === "string" && editorState.code.trim()
      );
      requestedMode = resolveAutoMode(question, hasExisting);
      if (CODE_MOD_MODE_LIST.includes(requestedMode)) {
        if (!hasExisting) {
          requestedMode = "complete_program";
        } else {
          existingCode = editorState.code;
          cursorRow = typeof editorState.cursor?.row === "number" ? editorState.cursor.row : null;
          cursorColumn = typeof editorState.cursor?.column === "number" ? editorState.cursor.column : 0;
        }
      }
    } else if (CODE_MOD_MODE_LIST.includes(selectedMode)) {
      requestedMode = selectedMode;
      const editorState = preEditorState;
      if (!editorState?.ok) {
        showAlert(
          editorState?.error ||
            "Could not read starter code from the active editor. Click Refresh and try again.",
          "error"
        );
        return;
      }
      if (typeof editorState.code === "string" && editorState.code.trim()) {
        existingCode = editorState.code;
        cursorRow = typeof editorState.cursor?.row === "number" ? editorState.cursor.row : null;
        cursorColumn = typeof editorState.cursor?.column === "number" ? editorState.cursor.column : 0;
      } else if (selectedMode === "fill_missing_lines") {
        showAlert(
          "No starter code found in the active editor. Switch to Complete Program mode or add starter code first.",
          "error"
        );
        return;
      } else {
        showAlert(
          "No existing code found in the active editor for this mode. Add starter code first or switch modes.",
          "error"
        );
        return;
      }
    } else {
      requestedMode = "complete_program";
    }

    if (isStale()) return;

    const requestBody = {
      question,
      analysis: uiState.analysis,
      mode: requestedMode,
      existing_code: existingCode,
      cursor_row: cursorRow,
      cursor_column: cursorColumn,
      challenge_template: challengeTemplate,
      blank_count: blankCount
    };

    const data = await postJson(
      "/api/v1/generate",
      requestBody,
      requestedMode === "challenge_fill_blanks"
        ? `Generating ${blankCount} Challenge blank answers...`
        : requestedMode === "fill_missing_lines"
          ? "Generating missing Python lines..."
          : requestedMode === "edit_existing_code" || requestedMode === "error_correction"
            ? "Correcting existing Python code..."
            : requestedMode === "debug_existing_code"
              ? "Debugging existing Python code..."
              : requestedMode === "auto"
                ? "Detecting exercise type & generating code..."
                : "Generating Python code & explanation..."
    );
    if (isStale()) {
      return;
    }
    if (!data) {
      // Never retain an earlier question's generated solution when the current request fails.
      uiState.generatedCode = "";
      uiState.completedTemplateCode = null;
      uiState.blankAnswers = null;
      uiState.editorSnapshot = null;
      uiState.totalChars = 0;
      uiState.solutionStatus = "Not validated";
      resetReplaceApproval();
      chrome.storage.local.set({ editorSnapshot: null }).catch(() => {});
      renderCodeAndExplanation();
      updateStatusPills();
      return;
    }

    const completionMode = data.completion_mode || requestedMode;
    const isBlankCompletion = BLANK_MODES.has(completionMode);
    if (isBlankCompletion) {
      if (!Array.isArray(data.blank_answers) || data.blank_answers.length !== blankCount) {
        uiState.generatedCode = "";
        uiState.blankAnswers = null;
        uiState.completedTemplateCode = null;
        uiState.editorSnapshot = null;
        renderCodeAndExplanation();
        showAlert(
          `Challenge answer count mismatch: expected ${blankCount}, received ${Array.isArray(data.blank_answers) ? data.blank_answers.length : 0}.`,
          "error"
        );
        return;
      }
      uiState.blankAnswers = data.blank_answers;
    } else {
      uiState.blankAnswers = null;
    }

    uiState.generatedCode = data.code || "";
    uiState.completionMode = completionMode;
    uiState.completedTemplateCode =
      typeof data.template_completed_code === "string" && data.template_completed_code.trim()
        ? data.template_completed_code
        : null;
    uiState.insertionRow =
      completionMode === "fill_missing_lines" && typeof data.insertion_row === "number"
        ? data.insertion_row
        : null;
    uiState.insertionColumn = cursorColumn || 0;
    uiState.solutionStatus = "Not validated";
    uiState.explanation = [
      data.approach ? `Approach: ${data.approach}` : "",
      data.explanation || "",
      data.time_complexity || data.space_complexity
        ? `Complexity: Time ${data.time_complexity || "N/A"} | Space ${data.space_complexity || "N/A"}`
        : "",
      Array.isArray(data.corrections) && data.corrections.length
        ? `Corrections:\n- ${data.corrections.join("\n- ")}`
        : "",
      Array.isArray(data.debug_findings) && data.debug_findings.length
        ? `Debug findings:\n- ${data.debug_findings.join("\n- ")}`
        : ""
    ]
      .filter(Boolean)
      .join("\n\n");
    uiState.keyboardState = "idle";
    uiState.typedChars = 0;
    uiState.editorSnapshot = generationSnapshot;
    resetReplaceApproval();
    uiState.totalChars = isBlankCompletion
      ? uiState.blankAnswers.join("").length
      : estimateTypingTotal();
    setResultBanner(el.validationResultBanner, "info", "");
    setResultBanner(el.testResultBanner, "info", "");
    setResultBanner(el.verifyResultBanner, "info", "");
    chrome.storage.local
      .set({
        generatedCode: uiState.generatedCode,
        completedTemplateCode: uiState.completedTemplateCode,
        explanation: uiState.explanation,
        completionMode: uiState.completionMode,
        insertionRow: uiState.insertionRow,
        insertionColumn: uiState.insertionColumn,
        blankAnswers: uiState.blankAnswers,
        editorSnapshot: uiState.editorSnapshot,
        keyboardState: "idle",
        typedChars: 0,
        totalChars: uiState.totalChars
      })
      .catch(() => {});
    renderCodeAndExplanation();
    updateStatusPills();

    const syntaxNote =
      data.syntax_valid === false
        ? ` Automatic syntax check reported: ${data.syntax_message || "invalid Python syntax"}`
        : data.syntax_valid === true && !isBlankCompletion
          ? " Syntax check: valid Python."
          : "";
    if (completionMode === "challenge_fill_blanks" || completionMode === "fill_in_the_blank") {
      showAlert(
        `Generated ${uiState.blankAnswers?.length || 0} Challenge blank answers. Review them before clicking Start.` +
          syntaxNote,
        data.syntax_valid === false ? "error" : "info"
      );
    } else if (completionMode === "fill_missing_lines") {
      if (typeof uiState.insertionRow === "number") {
        showAlert(
          `Missing Python lines generated (ready to insert at line ${uiState.insertionRow + 1}).` + syntaxNote,
          data.syntax_valid === false ? "error" : "info"
        );
      } else {
        showAlert(
          "Missing lines generated, but no clear insertion position was found. Review the proposed code below." +
            syntaxNote,
          "error"
        );
      }
    } else if (completionMode === "edit_existing_code") {
      showAlert("Corrected Python code generated. Review before starting Smart Keyboard." + syntaxNote, data.syntax_valid === false ? "error" : "info");
    } else if (completionMode === "error_correction") {
      showAlert("Error correction generated. Review the corrections before starting Smart Keyboard." + syntaxNote, data.syntax_valid === false ? "error" : "info");
    } else if (completionMode === "debug_existing_code") {
      showAlert("Debugged Python code generated. Review the findings before starting Smart Keyboard." + syntaxNote, data.syntax_valid === false ? "error" : "info");
    } else {
      showAlert("Python solution generated (not validated/tested yet)." + syntaxNote, "info");
    }
  });

  // ---------------------------------------------------------------------------
  // Validate syntax (static AST check on the assembled solution when available)
  // ---------------------------------------------------------------------------

  el.validateBtn.addEventListener("click", async () => {
    if (!uiState.generatedCode.trim()) return;
    const targetCode = getValidationTargetCode();
    const requestVersion = uiState.questionVersion;
    const data = await postJson(
      "/api/v1/validate",
      { code: targetCode },
      "Validating Python AST syntax..."
    );
    if (!data || uiState.questionVersion !== requestVersion) return;
    uiState.solutionStatus = data.valid ? "Syntax valid" : "Syntax invalid";
    setResultBanner(
      el.validationResultBanner,
      data.valid ? "success" : "danger",
      data.valid ? `Valid Python syntax: ${data.message}` : data.message
    );
    updateSolutionBadge();
  });

  // ---------------------------------------------------------------------------
  // Single controlled test execution (/api/v1/test)
  // ---------------------------------------------------------------------------

  el.runTestBtn.addEventListener("click", async () => {
    if (!uiState.generatedCode.trim()) return;
    const targetCode = getValidationTargetCode();
    const expectedRaw = el.testExpectedInput.value;
    const requestVersion = uiState.questionVersion;
    const data = await postJson(
      "/api/v1/test",
      {
        code: targetCode,
        stdin_data: el.testStdinInput.value,
        expected_output: expectedRaw.trim() ? expectedRaw : null
      },
      "Running controlled test execution..."
    );
    if (!data || uiState.questionVersion !== requestVersion) return;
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
  });

  // ---------------------------------------------------------------------------
  // Solution verification pipeline (/api/v1/verify)
  // ---------------------------------------------------------------------------

  if (el.verifyBtn) {
    el.verifyBtn.addEventListener("click", async () => {
      if (!uiState.generatedCode.trim()) return;
      const targetCode = getValidationTargetCode();
      const requestVersion = uiState.questionVersion;
      const question = el.questionInput.value.trim();
      const manualCases = [];
      if (el.testExpectedInput && el.testExpectedInput.value.trim()) {
        manualCases.push({
          name: "Manual test case",
          stdin: el.testStdinInput ? el.testStdinInput.value : "",
          expected_output: el.testExpectedInput.value
        });
      }
      const analysisForVerify =
        uiState.analysis && typeof uiState.analysis === "object" && uiState.analysis.problem_title
          ? uiState.analysis
          : null;
      const data = await postJson(
        "/api/v1/verify",
        {
          code: targetCode,
          test_cases: manualCases,
          analysis: analysisForVerify,
          improve_on_failure: Boolean(el.improveOnFailureCheckbox?.checked),
          question
        },
        "Verifying solution (syntax + controlled test cases)..."
      );
      if (uiState.questionVersion !== requestVersion) return;
      if (!data) {
        uiState.solutionStatus = "Not verified";
        updateSolutionBadge();
        return;
      }

      const adoptableModes = new Set([
        "complete_program",
        "edit_existing_code",
        "error_correction",
        "debug_existing_code"
      ]);
      let adoptedImproved = false;
      if (
        data.verified &&
        data.improved &&
        typeof data.code === "string" &&
        data.code.trim() &&
        data.code !== uiState.generatedCode &&
        adoptableModes.has(uiState.completionMode)
      ) {
        uiState.generatedCode = data.code;
        uiState.completedTemplateCode = data.code;
        uiState.explanation = `${uiState.explanation}\n\nAI-improved solution applied after failing tests.`;
        uiState.typedChars = 0;
        uiState.totalChars = data.code.length;
        adoptedImproved = true;
        setResultBanner(el.validationResultBanner, "info", "");
        setResultBanner(el.testResultBanner, "info", "");
        chrome.storage.local
          .set({
            generatedCode: uiState.generatedCode,
            completedTemplateCode: uiState.completedTemplateCode,
            explanation: uiState.explanation
          })
          .catch(() => {});
      }

      const statusLabels = {
        verified: "VERIFIED",
        failed: "NOT VERIFIED",
        no_test_cases: "NOT EXECUTION-VERIFIED",
        syntax_error: "SYNTAX ERROR"
      };
      const lines = [`${statusLabels[data.status] || "NOT VERIFIED"}: ${data.message}`];
      if (data.improved && !adoptedImproved) {
        lines.push("An AI-improved full program was produced but not applied to this partial editor mode.");
      }
      if (data.improvement_note) lines.push(`Improvement note: ${data.improvement_note}`);
      if (data.status === "no_test_cases") {
        lines.push(
          "Tip: run Analyze Question first (AI sample tests are used automatically) or fill Optional stdin + Optional expected output to create a manual test case."
        );
      }
      for (const c of Array.isArray(data.results) ? data.results : []) {
        const stderrSnippet = c.stderr ? ` | stderr: ${String(c.stderr).slice(0, 180)}` : "";
        lines.push(
          `- [${c.status}] ${c.name}: expected ${JSON.stringify(c.expected_output)} | got ${JSON.stringify(c.actual_output)}${stderrSnippet}`
        );
      }
      const tone =
        data.status === "verified"
          ? "success"
          : data.status === "failed" || data.status === "no_test_cases"
            ? "warning"
            : "danger";
      setResultBanner(el.verifyResultBanner, tone, lines.join("\n"));

      if (data.status === "verified") {
        uiState.solutionStatus = `Verified (${data.passed_cases}/${data.total_cases} tests)`;
      } else if (data.status === "syntax_error") {
        uiState.solutionStatus = "Syntax invalid";
      } else if (data.status === "failed") {
        uiState.solutionStatus = `Verification failed (${data.passed_cases}/${data.total_cases} passed)`;
      } else {
        uiState.solutionStatus = "Not verified";
      }
      renderCodeAndExplanation();
      updateStatusPills();
      if (adoptedImproved) {
        showAlert("AI improved the solution and it passed verification. Review the updated code before Start.", "info");
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Sample preview, copy, smart keyboard buttons, lifecycle listeners
  // ---------------------------------------------------------------------------

  el.loadSampleBtn.addEventListener("click", () => {
    hideAlert();
    uiState.questionVersion += 1;
    abortPendingRequests();
    uiState.activeProgramId = null;
    uiState.analysis = SAMPLE_PREVIEW.analysis;
    uiState.generatedCode = SAMPLE_PREVIEW.code;
    uiState.completedTemplateCode = SAMPLE_PREVIEW.code;
    uiState.completionMode = "complete_program";
    uiState.insertionRow = null;
    uiState.blankAnswers = null;
    uiState.editorSnapshot = null;
    resetReplaceApproval();
    uiState.solutionStatus = "Not validated";
    uiState.explanation = `${SAMPLE_PREVIEW.approach}\n\n${SAMPLE_PREVIEW.explanation}`;
    uiState.keyboardState = "idle";
    uiState.typedChars = 0;
    uiState.totalChars = SAMPLE_PREVIEW.code.length;
    el.questionInput.value = SAMPLE_PREVIEW.question;
    uiState.lastQuestionSignature = SAMPLE_PREVIEW.question.trim();
    updateCharCount();
    setResultBanner(el.validationResultBanner, "info", "");
    setResultBanner(el.testResultBanner, "info", "");
    setResultBanner(el.verifyResultBanner, "info", "");
    renderCodeAndExplanation();
    updateStatusPills();
    chrome.storage.local
      .set({
        question: SAMPLE_PREVIEW.question,
        analysis: SAMPLE_PREVIEW.analysis,
        generatedCode: SAMPLE_PREVIEW.code,
        completedTemplateCode: SAMPLE_PREVIEW.code,
        explanation: uiState.explanation,
        completionMode: "complete_program",
        insertionRow: null,
        blankAnswers: null,
        editorSnapshot: null,
        activeProgramId: null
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
    resetReplaceApproval();
    uiState.keyboardState = "idle";
    uiState.typedChars = 0;
    uiState.totalChars = estimateTypingTotal();
    chrome.storage.local.set({ keyboardState: "idle", typedChars: 0 }).catch(() => {});
    updateStatusPills();
    updateButtonStates();
  });

  if (el.skillrackProgressRefreshBtn) {
    el.skillrackProgressRefreshBtn.addEventListener("click", () => refreshSkillrackProgress());
  }

  if (el.prepUnlockBtn) {
    el.prepUnlockBtn.addEventListener("click", () => {
      if (prepIsUnlocked() && uiState.prepUnlockSource === "milestone") return;
      uiState.prepUnlocked = true;
      uiState.prepUnlockSource = "manual";
      chrome.storage.local.set({ prepUnlocked: true, prepUnlockSource: "manual" }).catch(() => {});
      renderPrepState();
      showAlert(
        "DC/DT preparation unlocked via manual 600+ confirmation. The progress tracker continues to show only visible SkillRack data.",
        "info"
      );
    });
  }

  if (el.prepBtn) {
    el.prepBtn.addEventListener("click", async () => {
      if (!prepIsUnlocked()) {
        showAlert(
          "DC/DT preparation unlocks after the 600-point milestone is detected (or confirmed manually).",
          "error"
        );
        return;
      }
      const question = el.questionInput.value.trim();
      if (question.length < 5) {
        showAlert("Enter or Read a DC/DT practice question first (at least 5 characters).", "error");
        el.questionInput.focus();
        return;
      }
      let draftCode = "";
      try {
        const st = await requestEditorState();
        if (st?.ok && typeof st.code === "string" && st.code.trim()) draftCode = st.code;
      } catch {
        // Draft code is optional; prep still works from the question alone.
      }
      const requestVersion = uiState.questionVersion;
      const data = await postJson(
        "/api/v1/prep",
        {
          question,
          code: draftCode.trim() ? draftCode : null,
          focus: draftCode.trim() ? "debugging" : "full"
        },
        "Preparing DC/DT concepts, hints & similar practice..."
      );
      if (!data || uiState.questionVersion !== requestVersion) return;
      renderPrepResult(data);
      showAlert(
        `DC/DT preparation ready: ${data.topic}. No final solution was generated for this assessment question.`,
        "info"
      );
      updateButtonStates();
    });
  }

  window.addEventListener("focus", refreshConnectivity);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      refreshConnectivity();
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== "local") return;
    if (changes.generationMode) {
      const nextMode = normalizeGenerationMode(changes.generationMode.newValue);
      uiState.generationMode = nextMode;
      if (el.generationModeSelect) {
        el.generationModeSelect.value = nextMode;
      }
    }
    if (changes.keyboardState) uiState.keyboardState = changes.keyboardState.newValue || "idle";
    if (changes.typedChars) uiState.typedChars = changes.typedChars.newValue || 0;
    if (changes.totalChars) uiState.totalChars = changes.totalChars.newValue || uiState.generatedCode.length;
    if (changes.skillrackProgress && changes.skillrackProgress.newValue) {
      uiState.skillrackProgress = changes.skillrackProgress.newValue;
      renderSkillrackProgress();
    }
    if (changes.prepUnlocked) uiState.prepUnlocked = Boolean(changes.prepUnlocked.newValue);
    if (changes.prepUnlockSource) uiState.prepUnlockSource = changes.prepUnlockSource.newValue || null;
    renderPrepState();
    updateStatusPills();
    updateButtonStates();
  });

  if (chrome?.runtime?.onMessage?.addListener) {
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === "EDITOR_READY_EVENT") {
        refreshConnectivity();
      } else if (message?.type === "CHALLENGE_CHANGED_EVENT") {
        const nextProgramId = message.programId ? String(message.programId) : null;
        const changed = nextProgramId && nextProgramId !== uiState.activeProgramId;
        uiState.activeProgramId = nextProgramId || uiState.activeProgramId;
        if (changed || !nextProgramId) {
          resetQuestionDerivedState({
            clearQuestion: true,
            reason: nextProgramId
              ? `Active problem changed to ProgramID ${nextProgramId}. Click Read Question to load it.`
              : "The active exercise changed. Click Read Question to load it."
          });
        }
        refreshConnectivity();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // Initial draft restore
  // ---------------------------------------------------------------------------

  cacheActiveWindowId();

  chrome.storage.local
    .get([
      "question",
      "analysis",
      "generatedCode",
      "completedTemplateCode",
      "explanation",
      "generationMode",
      "completionMode",
      "insertionRow",
      "insertionColumn",
      "blankAnswers",
      "keyboardState",
      "typedChars",
      "totalChars",
      "activeProgramId",
      "editorSnapshot",
      "skillrackProgress",
      "prepUnlocked",
      "prepUnlockSource"
    ])
    .then((stored) => {
      el.questionInput.value = stored.question || "";
      uiState.lastQuestionSignature = el.questionInput.value.trim();
      uiState.analysis = stored.analysis || null;
      uiState.generatedCode = stored.generatedCode || "";
      uiState.completedTemplateCode =
        typeof stored.completedTemplateCode === "string" && stored.completedTemplateCode.trim()
          ? stored.completedTemplateCode
          : null;
      uiState.explanation = stored.explanation || "";
      if (!uiState.modeDirtyByUser) {
        const restoredMode = normalizeGenerationMode(stored.generationMode);
        uiState.generationMode = restoredMode;
        if (el.generationModeSelect) {
          el.generationModeSelect.value = restoredMode;
        }
      }
      uiState.completionMode = stored.completionMode || "complete_program";
      uiState.insertionRow = typeof stored.insertionRow === "number" ? stored.insertionRow : null;
      uiState.insertionColumn = typeof stored.insertionColumn === "number" ? stored.insertionColumn : 0;
      uiState.blankAnswers = Array.isArray(stored.blankAnswers) ? stored.blankAnswers : null;
      uiState.keyboardState = stored.keyboardState || "idle";
      uiState.typedChars = stored.typedChars || 0;
      uiState.totalChars = stored.totalChars || uiState.generatedCode.length;
      uiState.activeProgramId = stored.activeProgramId ? String(stored.activeProgramId) : null;
      uiState.editorSnapshot =
        stored.editorSnapshot && typeof stored.editorSnapshot === "object" ? stored.editorSnapshot : null;
      uiState.skillrackProgress =
        stored.skillrackProgress && typeof stored.skillrackProgress === "object"
          ? stored.skillrackProgress
          : null;
      uiState.prepUnlocked = Boolean(stored.prepUnlocked);
      uiState.prepUnlockSource = stored.prepUnlockSource || null;
      updateCharCount();
      renderCodeAndExplanation();
      renderSkillrackProgress();
      renderPrepState();
      updateStatusPills();
      refreshConnectivity();
    });
}