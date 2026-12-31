/**
 * PyKey Companion — Controlled Smart Keyboard Content Script
 *
 * Security & Compliance:
 * - Operates strictly on localhost / 127.0.0.1 (official local practice editor)
 *   or SkillRack practice pages with a verified Ace Editor instance (`#ctutortxtCode`).
 * - Prevents typing into unintended elements, detached nodes, or read-only fields.
 * - Uses monotonic session tokens so Stop/Reset/navigation never leave stale timers.
 * - Preserves existing editor content unless replaceExisting is explicitly true.
 */

(() => {
  const ALLOWED_LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);
  const SKILLRACK_HOST_RE = /(^|\.)skillrack\.com$/i;
  const hostname = window.location.hostname;
  const isSkillRackHost = SKILLRACK_HOST_RE.test(String(hostname || ""));

  if (!ALLOWED_LOCAL_HOSTS.has(hostname) && !isSkillRackHost) {
    return;
  }

  const isTopFrame = (() => {
    try {
      return !window.top || window.top === window;
    } catch {
      return true;
    }
  })();

  function hasChildFrames() {
    try {
      return isTopFrame && Boolean(window.frames && window.frames.length > 0);
    } catch {
      return false;
    }
  }

  const state = {
    status: "idle", // idle | typing | paused | stopped | completed
    code: "",
    baseText: "",
    replaceExisting: false,
    index: 0,
    progressTotal: 0,
    speedMs: 28,
    timerId: null,
    sessionToken: 0,
    activeAdapter: null,
    activeUrl: "",
    insertMode: "default",
    cursorPos: null,
    patchEdits: null,
    patchIndex: 0,
    expectedBaseCode: "",
    challengeAnswers: null,
    challengeBaseValues: null,
    challengeBlankIdx: 0,
    challengeCharIdx: 0,
    sessionDirty: false,
    sessionStarted: false
  };

  function normalizeNewlines(text) {
    return String(text ?? "").replace(/\r\n/g, "\n");
  }

  function progressTotalChars() {
    return state.progressTotal || state.code.length;
  }

  function safeRuntimeSend(payload) {
    try {
      const maybe = chrome && chrome.runtime && chrome.runtime.sendMessage
        ? chrome.runtime.sendMessage(payload)
        : null;
      if (maybe && typeof maybe.catch === "function") {
        maybe.catch(() => {});
      }
    } catch {
      // Extension context can be invalidated after an extension reload; ignore.
    }
  }

  function isOfficialLocalPracticeEditor() {
    const bodyMarked = document.body?.dataset?.pykeyOfficialEditor === "true";
    const metaMarked = Boolean(
      document.querySelector('meta[name="pykey-editor"][content="official-local-practice-editor"]')
    );
    return bodyMarked || metaMarked;
  }

  function createLocalEditorAdapter(el) {
    return {
      type: "local",
      label: "Local Practice Editor",
      isEditable() {
        return Boolean(
          el &&
            el.tagName === "TEXTAREA" &&
            !el.disabled &&
            !el.readOnly &&
            el.isConnected !== false
        );
      },
      getValue() {
        return el.value;
      },
      setValue(text) {
        el.value = String(text ?? "");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      },
      replaceLines(startRow, endRow, text) {
        const lines = String(el.value ?? "").split("\n");
        const toInt = (v, fallback) =>
          typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : fallback;
        let start = toInt(startRow, 0);
        let end = toInt(endRow, start);
        start = Math.max(0, Math.min(start, lines.length));
        end = Math.max(start, Math.min(end, lines.length));
        const replacement = String(text ?? "") === "" ? [] : String(text).split("\n");
        lines.splice(start, end - start, ...replacement);
        el.value = lines.join("\n");
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return { ok: true, cursor: { row: start, column: 0 } };
      },
      focus() {
        try {
          if (!document.hidden && typeof el.focus === "function") {
            el.focus({ preventScroll: true });
          }
        } catch {
          // Ignore focus errors when popup holds browser focus.
        }
      },
      getState() {
        const value = String(el.value ?? "");
        let row = 0;
        let column = 0;
        if (typeof el.selectionStart === "number") {
          const before = value.slice(0, el.selectionStart);
          const parts = before.split("\n");
          row = parts.length - 1;
          column = parts[parts.length - 1].length;
        }
        return { value, cursor: { row, column } };
      }
    };
  }

  function detectActiveEditor() {
    if (ALLOWED_LOCAL_HOSTS.has(hostname)) {
      if (!isOfficialLocalPracticeEditor()) {
        const hasAnyEditor = Boolean(document.querySelector?.("textarea, .ace_editor"));
        return hasAnyEditor
          ? { connected: false, editorType: "unsupported", editorLabel: "Unsupported Editor", adapter: null }
          : { connected: false, editorType: "none", editorLabel: "Editor Not Detected", adapter: null };
      }
      const el = document.querySelector('#practice-code-editor[data-pykey-editor="true"]');
      if (!el || el.tagName !== "TEXTAREA" || el.disabled || el.readOnly || el.isConnected === false) {
        return {
          connected: false,
          editorType: el ? "unsupported" : "none",
          editorLabel: el ? "Unsupported Editor" : "Editor Not Detected",
          adapter: null
        };
      }
      return {
        connected: true,
        editorType: "local",
        editorLabel: "Local Practice Editor",
        adapter: createLocalEditorAdapter(el)
      };
    }

    if (isSkillRackHost) {
      let challengeDetection = null;
      const challengeAdapter = window.PyKeySkillRackChallengeAdapter;
      if (challengeAdapter && typeof challengeAdapter.detect === "function") {
        challengeDetection = challengeAdapter.detect();
        if (challengeDetection && challengeDetection.connected) {
          console.debug("[PyKey Content] Challenge detection:", {
            connected: challengeDetection.connected,
            editorType: challengeDetection.editorType,
            blankCount: challengeDetection.blankCount ?? 0
          });
          return challengeDetection;
        }
      }
      const skillRackAdapter = window.PyKeySkillRackAdapter;
      let srDetection = null;
      if (skillRackAdapter && typeof skillRackAdapter.detect === "function") {
        srDetection = skillRackAdapter.detect();
        console.debug("[PyKey Content] SkillRack editor detection:", {
          connected: srDetection.connected,
          editorType: srDetection.editorType
        });
        if (srDetection && srDetection.connected) {
          return srDetection;
        }
      }
      // Prefer the more specific (unsupported) diagnostic when nothing connected.
      if (challengeDetection && challengeDetection.editorType === "unsupported") {
        return challengeDetection;
      }
      if (srDetection) {
        return srDetection;
      }
      return {
        connected: false,
        editorType: "none",
        editorLabel: "Editor Not Detected",
        adapter: null
      };
    }

    return {
      connected: false,
      editorType: "none",
      editorLabel: "Editor Not Detected",
      adapter: null
    };
  }

  function ensureVisibleBanner() {
    let banner = document.getElementById("pykey-visible-indicator");
    if (!banner) {
      banner = document.createElement("div");
      banner.id = "pykey-visible-indicator";
      banner.setAttribute("role", "status");
      banner.setAttribute("aria-live", "polite");
      Object.assign(banner.style, {
        position: "fixed",
        bottom: "16px",
        right: "16px",
        zIndex: "2147483647",
        padding: "8px 12px",
        borderRadius: "8px",
        background: "#0f172a",
        color: "#e2e8f0",
        border: "1px solid #38bdf8",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, Consolas, monospace",
        fontSize: "12px",
        boxShadow: "0 8px 24px rgba(0, 0, 0, 0.35)",
        display: "none",
        alignItems: "center",
        gap: "8px"
      });
      document.body.appendChild(banner);
    }
    return banner;
  }

  function updateVisibleBanner() {
    const banner = ensureVisibleBanner();
    if (state.status === "idle") {
      banner.style.display = "none";
      return;
    }

    const total = progressTotalChars();
    const pct = total > 0 ? Math.round((state.index / total) * 100) : 0;
    const labels = {
      typing: `PyKey Smart Keyboard: Typing (${pct}%)`,
      paused: `PyKey Smart Keyboard: Paused (${pct}%)`,
      stopped: `PyKey Smart Keyboard: Stopped (${pct}%)`,
      completed: `PyKey Smart Keyboard: Completed (100%)`
    };
    banner.textContent = labels[state.status] || `PyKey Smart Keyboard: ${state.status}`;
    banner.style.display = "inline-flex";
  }

  function emitProgress() {
    updateVisibleBanner();
    window.dispatchEvent(
      new CustomEvent("pykey:automation-status", {
        detail: {
          status: state.status,
          typedChars: state.index,
          totalChars: progressTotalChars()
        }
      })
    );
    safeRuntimeSend({
      type: "EDITOR_PROGRESS_EVENT",
      state: state.status,
      typedChars: state.index,
      totalChars: progressTotalChars()
    });
  }

  function buildComposedText(typedSlice) {
    if (state.replaceExisting || !state.baseText) {
      return typedSlice;
    }
    const separator = state.baseText.endsWith("\n") ? "\n" : "\n\n";
    return `${state.baseText}${separator}${typedSlice}`;
  }

  function clearTimer() {
    state.sessionToken += 1;
    if (state.timerId !== null) {
      clearTimeout(state.timerId);
      state.timerId = null;
    }
  }

  function haltForNavigationOrDetach() {
    const wasActive = state.status === "typing" || state.status === "paused";
    clearTimer();
    state.status = wasActive ? "stopped" : "idle";
    state.activeAdapter = null;
    state.code = "";
    state.index = 0;
    state.progressTotal = 0;
    state.baseText = "";
    state.cursorPos = null;
    state.insertMode = "default";
    state.patchEdits = null;
    state.patchIndex = 0;
    state.expectedBaseCode = "";
    state.challengeAnswers = null;
    state.challengeBaseValues = null;
    state.challengeBlankIdx = 0;
    state.challengeCharIdx = 0;
    state.sessionDirty = false;
    state.sessionStarted = false;
    if (wasActive) {
      emitProgress();
    } else {
      updateVisibleBanner();
    }
  }

  function safeIsEditable(adapter) {
    try {
      return Boolean(adapter && typeof adapter.isEditable === "function" && adapter.isEditable());
    } catch {
      return false;
    }
  }

  function stopSession() {
    clearTimer();
    state.status = "stopped";
    state.activeAdapter = null;
    state.sessionDirty = true;
    emitProgress();
  }

  function stepInsertion(adapter, token) {
    if (state.status !== "typing" || token !== state.sessionToken) {
      return;
    }
    if (
      !adapter ||
      (state.activeUrl && window.location.href !== state.activeUrl) ||
      !safeIsEditable(adapter)
    ) {
      stopSession();
      return;
    }
    if (state.insertMode === "patch" && Array.isArray(state.patchEdits)) {
      if (state.patchIndex >= state.patchEdits.length) {
        state.status = "completed";
        clearTimer();
        emitProgress();
        return;
      }
      const edit = state.patchEdits[state.patchIndex];
      let res = null;
      try {
        res =
          typeof adapter.replaceLines === "function"
            ? adapter.replaceLines(edit.startRow, edit.endRow, edit.text)
            : null;
      } catch {
        res = null;
      }
      if (!res || !res.ok) {
        stopSession();
        return;
      }
      state.patchIndex += 1;
      state.sessionDirty = true;
      state.index += Math.max(1, String(edit.text ?? "").length);
      emitProgress();
      if (state.patchIndex >= state.patchEdits.length) {
        state.status = "completed";
        clearTimer();
        emitProgress();
        return;
      }
      if (state.status === "typing" && token === state.sessionToken) {
        state.timerId = setTimeout(() => stepInsertion(adapter, token), state.speedMs);
      }
      return;
    }

    if (state.index >= state.code.length) {
      state.status = "completed";
      clearTimer();
      emitProgress();
      return;
    }

    if (Array.isArray(state.challengeAnswers) && typeof adapter.setBlankValue === "function") {
      if (state.challengeBlankIdx >= state.challengeAnswers.length) {
        state.status = "completed";
        clearTimer();
        emitProgress();
        return;
      }
      const currentAnswer = state.challengeAnswers[state.challengeBlankIdx];
      state.challengeCharIdx += 1;
      state.index += 1;
      state.sessionDirty = true;
      let writeOk = false;
      try {
        writeOk = adapter.setBlankValue(
          state.challengeBlankIdx,
          currentAnswer.slice(0, state.challengeCharIdx)
        );
      } catch {
        writeOk = false;
      }
      if (!writeOk) {
        stopSession();
        return;
      }
      if (state.challengeCharIdx >= currentAnswer.length) {
        state.challengeBlankIdx += 1;
        state.challengeCharIdx = 0;
        if (state.challengeBlankIdx >= state.challengeAnswers.length) {
          state.status = "completed";
          clearTimer();
          emitProgress();
          return;
        }
      }
      emitProgress();
      if (state.status === "typing" && token === state.sessionToken) {
        state.timerId = setTimeout(() => stepInsertion(adapter, token), state.speedMs);
      }
      return;
    }

    state.index += 1;
    state.sessionDirty = true;
    let writeOk = true;
    try {
      if (state.insertMode === "at_position" && typeof adapter.insertAt === "function") {
        const res = adapter.insertAt(state.cursorPos, state.code[state.index - 1]);
        writeOk = Boolean(res?.ok);
        if (writeOk && res?.cursor) {
          state.cursorPos = res.cursor;
        }
      } else if (typeof adapter.appendText === "function") {
        writeOk = adapter.appendText(state.code[state.index - 1]);
      } else {
        writeOk = adapter.setValue(buildComposedText(state.code.slice(0, state.index)));
      }
    } catch {
      writeOk = false;
    }

    if (!writeOk) {
      state.index -= 1;
      stopSession();
      return;
    }

    emitProgress();

    if (state.status === "typing" && token === state.sessionToken) {
      state.timerId = setTimeout(() => stepInsertion(adapter, token), state.speedMs);
    }
  }

  window.addEventListener("pagehide", () => {
    clearTimer();
    state.status = "idle";
    state.activeAdapter = null;
  });
  window.addEventListener("popstate", haltForNavigationOrDetach);
  window.addEventListener("hashchange", haltForNavigationOrDetach);

  function extractProgramIdFromPage() {
    const bodyTxt = String(document.body?.innerText || "");
    const m = bodyTxt.match(/\bProgramID\s*[-:]\s*(\d+)/i);
    return m ? m[1] : null;
  }

  let lastObservedProgramId = null;
  let lastObservedEditorType = null;
  let observedConnected = false;

  if (isSkillRackHost && typeof MutationObserver === "function" && document.body) {
    const initialCheck = detectActiveEditor();
    lastObservedProgramId = initialCheck.programId || extractProgramIdFromPage();
    lastObservedEditorType = initialCheck.editorType;
    observedConnected = Boolean(initialCheck.connected && initialCheck.adapter);

    let observerDebounce = null;
    const observer = new MutationObserver(() => {
      if (observerDebounce) clearTimeout(observerDebounce);
      observerDebounce = setTimeout(() => {
        const nextCheck = detectActiveEditor();
        const nextProgramId = nextCheck.programId || extractProgramIdFromPage();
        const nextConnected = Boolean(nextCheck.connected && nextCheck.adapter);
        const programChanged = Boolean(
          nextProgramId && lastObservedProgramId && nextProgramId !== lastObservedProgramId
        );
        const editorTypeChanged = Boolean(
          nextConnected &&
            observedConnected &&
            lastObservedEditorType &&
            nextCheck.editorType !== lastObservedEditorType
        );
        const editorAppeared = !observedConnected && nextConnected;
        const editorDisappeared = observedConnected && !nextConnected;

        if (programChanged || editorTypeChanged) {
          lastObservedProgramId = nextProgramId;
          lastObservedEditorType = nextCheck.editorType;
          observedConnected = nextConnected;
          haltForNavigationOrDetach();
          safeRuntimeSend({
            type: "CHALLENGE_CHANGED_EVENT",
            programId: nextProgramId,
            editorType: nextCheck.editorType,
            editorLabel: nextCheck.editorLabel,
            blankCount: nextCheck.blankCount ?? null,
            sourceUrl: window.location.href || ""
          });
        } else if (editorAppeared) {
          lastObservedProgramId = nextProgramId;
          lastObservedEditorType = nextCheck.editorType;
          observedConnected = true;
          safeRuntimeSend({
            type: "EDITOR_READY_EVENT",
            programId: nextProgramId,
            editorType: nextCheck.editorType,
            editorLabel: nextCheck.editorLabel,
            blankCount: nextCheck.blankCount ?? null
          });
        } else if (editorDisappeared) {
          observedConnected = false;
          lastObservedEditorType = nextCheck.editorType;
          haltForNavigationOrDetach();
          safeRuntimeSend({
            type: "EDITOR_CHANGED_EVENT",
            connected: false,
            programId: nextProgramId,
            editorType: nextCheck.editorType,
            editorLabel: nextCheck.editorLabel
          });
        } else if (nextConnected) {
          if (nextProgramId) lastObservedProgramId = nextProgramId;
          lastObservedEditorType = nextCheck.editorType;
        }
      }, 220);
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") {
      return false;
    }

    const detection = detectActiveEditor();
    const adapter = detection.adapter;

    // 600-point progress tracker: reads only visible SkillRack page text.
    if (message.type === "GET_SKILLRACK_PROGRESS") {
      const fallback = {
        available: false,
        platform: "skillrack",
        targetPoints: 600,
        points: null,
        milestoneReached: null,
        completedPrograms: null,
        pendingPrograms: null,
        totalPrograms: null,
        pendingProgramsDerived: false,
        evidence: { points: "", programs: "" },
        sourceUrl: window.location.href || "",
        capturedFromVisiblePage: true,
        capturedAt: new Date().toISOString(),
        reason: isSkillRackHost ? "progress_adapter_unavailable" : "not_skillrack_page"
      };
      if (!isSkillRackHost || !window.PyKeySkillRackProgress || typeof window.PyKeySkillRackProgress.extract !== "function") {
        sendResponse(fallback);
        return true;
      }
      try {
        sendResponse(window.PyKeySkillRackProgress.extract());
      } catch {
        fallback.reason = "progress_extract_failed";
        sendResponse(fallback);
      }
      return true;
    }

    // A SkillRack sub-frame without an editor must stay silent so the frame that
    // actually owns the editor can answer chrome.tabs.sendMessage.
    if (!isTopFrame && isSkillRackHost && !(detection.connected && adapter)) {
      return false;
    }

    // In a top frame that embeds child frames, give editor-owning frames a brief
    // window to answer before reporting "no editor in this frame".
    const deferredFrameGrace = isSkillRackHost && isTopFrame && hasChildFrames();
    function respond(payload, connectedFlag) {
      if (deferredFrameGrace && !connectedFlag) {
        setTimeout(() => {
          try {
            sendResponse(payload);
          } catch {
            // Channel may already be closed if another frame answered first.
          }
        }, 650);
        return true;
      }
      try {
        sendResponse(payload);
      } catch {
        // Ignore closed response channels.
      }
      return true;
    }

    function buildPing(d) {
      return {
        ok: true,
        connected: Boolean(d.connected && d.adapter),
        editorType: d.editorType,
        editorLabel: d.editorLabel,
        editorId: d.editorId || d.adapter?.editorId || null,
        reason: d.reason || null,
        blankCount: d.blankCount ?? null,
        programId: d.programId || extractProgramIdFromPage(),
        officialEditor: isOfficialLocalPracticeEditor(),
        skillrackPage: isSkillRackHost,
        origin: window.location.origin,
        state: state.status,
        typedChars: state.index,
        totalChars: progressTotalChars()
      };
    }

    if (message.type === "PING_EDITOR") {
      if (!detection.connected && isSkillRackHost) {
        (async () => {
          let current = detection;
          for (let attempt = 0; attempt < 8 && !current.connected; attempt += 1) {
            await new Promise((r) => setTimeout(r, 200));
            current = detectActiveEditor();
          }
          respond(buildPing(current), Boolean(current.connected && current.adapter));
        })();
        return true;
      }
      return respond(buildPing(detection), Boolean(detection.connected && adapter));
    }

    if (message.type === "GET_EDITOR_STATE") {
      const buildStatePayload = (d, s) => ({
        ok: true,
        editorType: d.editorType,
        editorId: d.editorId || d.adapter?.editorId || null,
        programId: d.programId || extractProgramIdFromPage(),
        code: s?.value ?? "",
        values: Array.isArray(s?.values) ? s.values : null,
        blankCount: s?.blankCount ?? d.blankCount ?? null,
        templateValid: s?.templateValid ?? true,
        cursor: s?.cursor || { row: 0, column: 0 }
      });
      const readWithRetry = async () => {
        const maxAttempts = isSkillRackHost ? 6 : 1;
        let lastDetection = detection;
        let lastState = null;

        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          lastDetection = attempt === 0 ? detection : detectActiveEditor();
          if (lastDetection.connected && lastDetection.adapter) {
            lastState =
              typeof lastDetection.adapter.getState === "function"
                ? lastDetection.adapter.getState()
                : { value: lastDetection.adapter.getValue(), cursor: { row: 0, column: 0 } };
            if (typeof lastState.value === "string" && lastState.value.trim()) {
              respond(buildStatePayload(lastDetection, lastState), true);
              return;
            }
          }
          if (attempt < maxAttempts - 1) {
            await new Promise((r) => setTimeout(r, 160));
          }
        }

        if (!lastDetection.connected || !lastDetection.adapter) {
          respond(
            {
              ok: false,
              editorType: lastDetection.editorType,
              error: "No supported editor detected on this tab."
            },
            false
          );
          return;
        }
        respond(buildStatePayload(lastDetection, lastState), true);
      };

      readWithRetry();
      return true;
    }

    if (message.type === "READ_QUESTION") {
      if (
        (detection.editorType !== "skillrack" &&
          detection.editorType !== "skillrack_textarea" &&
          detection.editorType !== "skillrack_challenge" &&
          detection.editorType !== "skillrack_challenge_ace" &&
          detection.editorType !== "skillrack_challenge_code") ||
        !adapter ||
        typeof adapter.extractQuestion !== "function"
      ) {
        respond(
          {
            ok: false,
            editorType: detection.editorType,
            error: "Question extraction is only available on supported SkillRack problem pages."
          },
          Boolean(detection.connected && adapter)
        );
        return true;
      }
      const extracted = adapter.extractQuestion();
      respond(
        extracted.ok
          ? {
              ok: true,
              editorType: detection.editorType,
              question: extracted.question,
              starterCode: extracted.starterCode || "",
              challengeTemplate: extracted.challengeTemplate || "",
              blankCount: extracted.blankCount ?? null,
              programId: extracted.programId || detection.programId || extractProgramIdFromPage(),
              detectedMode: extracted.detectedMode || "uncertain",
              sourceUrl: extracted.sourceUrl,
              charCount: extracted.charCount
            }
          : {
              ok: false,
              editorType: detection.editorType,
              error: extracted.error || "Could not extract visible question text."
            },
        Boolean(detection.connected && adapter && extracted.ok)
      );
      return true;
    }

    if (!detection.connected || !adapter) {
      const canUseActiveForControl =
        message.type === "RESET_TYPING" ||
        ((message.type === "PAUSE_TYPING" ||
          message.type === "RESUME_TYPING" ||
          message.type === "STOP_TYPING") &&
          state.activeAdapter);
      if (!canUseActiveForControl) {
        respond(
          {
            ok: false,
            editorType: detection.editorType,
            editorLabel: detection.editorLabel,
            error:
              detection.editorType === "unsupported"
                ? "Unsupported editor detected on this page."
                : "Supported Python editor not detected or not editable on this tab."
          },
          false
        );
        return true;
      }
    }

    if (message.type === "START_TYPING") {
      if (state.status === "typing") {
        sendResponse({
          ok: false,
          error: "A smart-keyboard typing session is already active. Pause or Stop it first."
        });
        return true;
      }
      if (state.status === "paused") {
        sendResponse({
          ok: false,
          error: "A smart-keyboard typing session is paused. Resume, Stop, or Reset it first."
        });
        return true;
      }

      // Program identity check: never insert into a different SkillRack program than
      // the one the solution was generated for.
      const pageProgramId = extractProgramIdFromPage();
      if (
        message.expectedProgramId &&
        pageProgramId &&
        String(message.expectedProgramId) !== String(pageProgramId)
      ) {
        sendResponse({
          ok: false,
          error:
            "Program changed since generation. Generate a fresh solution for the active program before inserting."
        });
        return true;
      }

      if (detection.editorType === "skillrack_challenge") {
        const answers = Array.isArray(message.blankAnswers)
          ? message.blankAnswers.map((a) => String(a ?? ""))
          : null;
        const currentBlanks = typeof adapter.getBlankCount === "function" ? adapter.getBlankCount() : 0;
        if (!answers || answers.length === 0 || answers.length !== currentBlanks) {
          sendResponse({
            ok: false,
            error: `Challenge blank count mismatch: expected ${currentBlanks} answers, got ${answers ? answers.length : 0}.`
          });
          return true;
        }
        if (
          state.sessionDirty &&
          (state.status === "stopped" || state.status === "completed") &&
          Array.isArray(state.challengeAnswers) &&
          state.challengeAnswers.length > 0
        ) {
          sendResponse({
            ok: false,
            error:
              "Previous Challenge answers were left in the blanks. Click Reset before starting again so the original blank values can be restored."
          });
          return true;
        }
        if (typeof message.expectedTemplate === "string") {
          const currentTemplate = typeof adapter.getValue === "function" ? adapter.getValue() : "";
          if (normalizeNewlines(currentTemplate) !== normalizeNewlines(message.expectedTemplate)) {
            sendResponse({
              ok: false,
              error: "Editor content changed since generation. Generate fresh answers before inserting."
            });
            return true;
          }
        }
        if (Array.isArray(message.expectedBlankValues) && typeof adapter.getValues === "function") {
          const currentValues = adapter.getValues();
          const expectedValues = message.expectedBlankValues;
          const sameValues =
            Array.isArray(currentValues) &&
            currentValues.length === expectedValues.length &&
            currentValues.every((v, i) => String(v ?? "") === String(expectedValues[i] ?? ""));
          if (!sameValues) {
            sendResponse({
              ok: false,
              error: "Blank values changed since generation. Generate fresh answers before inserting."
            });
            return true;
          }
        }
        clearTimer();
        state.challengeAnswers = answers;
        state.challengeBaseValues = typeof adapter.getValues === "function" ? adapter.getValues() : [];
        state.challengeBlankIdx = 0;
        state.challengeCharIdx = 0;
        state.patchEdits = null;
        state.patchIndex = 0;
        state.expectedBaseCode = "";
        state.code = answers.join("");
        state.progressTotal = state.code.length;
        state.speedMs = Math.max(8, Math.min(200, Number(message.speedMs) || 28));
        state.insertMode = "challenge_blanks";
        state.replaceExisting = false;
        state.baseText = "";
        state.cursorPos = null;
        state.index = 0;
        state.status = "typing";
        state.sessionDirty = false;
        state.sessionStarted = true;
        state.activeAdapter = adapter;
        state.activeUrl = "";

        adapter.focus();
        emitProgress();
        const activeToken = state.sessionToken;
        sendResponse({
          ok: true,
          state: state.status,
          typedChars: 0,
          totalChars: progressTotalChars()
        });
        stepInsertion(adapter, activeToken);
        return true;
      }

      const incomingCode = String(message.code || "");
      if (!incomingCode.trim()) {
        sendResponse({ ok: false, error: "No Python code to type." });
        return true;
      }

      const wantsPatch = message.insertMode === "patch";
      let normalizedPatch = null;
      let patchTotal = 0;
      if (wantsPatch) {
        const rawEdits = Array.isArray(message.patchEdits) ? message.patchEdits : [];
        if (!rawEdits.length || typeof adapter.replaceLines !== "function") {
          sendResponse({
            ok: false,
            error:
              "This editor cannot apply targeted edits safely. Generate the solution again or use the local practice editor."
          });
          return true;
        }
        normalizedPatch = rawEdits
          .filter(
            (e) =>
              e &&
              typeof e.startRow === "number" &&
              Number.isFinite(e.startRow) &&
              typeof e.endRow === "number" &&
              Number.isFinite(e.endRow) &&
              e.startRow >= 0 &&
              e.endRow >= e.startRow
          )
          .map((e) => ({
            startRow: Math.floor(e.startRow),
            endRow: Math.floor(e.endRow),
            text: String(e.text ?? "")
          }))
          .sort((a, b) => b.startRow - a.startRow || b.endRow - a.endRow);
        if (!normalizedPatch.length) {
          sendResponse({ ok: false, error: "No targeted edits were provided to apply." });
          return true;
        }
        if (typeof message.expectedBaseCode !== "string") {
          sendResponse({
            ok: false,
            error: "Missing editor snapshot for the targeted edit. Generate the solution again."
          });
          return true;
        }
        const currentNormalized = normalizeNewlines(adapter.getValue());
        if (currentNormalized !== normalizeNewlines(message.expectedBaseCode)) {
          sendResponse({
            ok: false,
            error:
              "Editor content changed since analysis. Generate a fresh solution before inserting."
          });
          return true;
        }
        patchTotal = normalizedPatch.reduce((sum, e) => sum + Math.max(1, e.text.length), 0);
      } else if (typeof message.expectedBaseCode === "string") {
        const currentNormalized = normalizeNewlines(adapter.getValue());
        if (currentNormalized !== normalizeNewlines(message.expectedBaseCode)) {
          sendResponse({
            ok: false,
            error:
              "Editor content changed since analysis. Generate a fresh solution before inserting."
          });
          return true;
        }
      }

      const usePositionalInsert =
        !wantsPatch &&
        message.insertMode === "at_position" &&
        typeof message.insertRow === "number" &&
        typeof adapter.insertAt === "function";
      const nextReplaceExisting =
        wantsPatch || usePositionalInsert ? false : Boolean(message.replaceExisting);

      if (
        state.sessionDirty &&
        state.index > 0 &&
        (state.status === "stopped" || state.status === "completed") &&
        !nextReplaceExisting
      ) {
        sendResponse({
          ok: false,
          error:
            "A previous smart-keyboard session was left part-way in the editor. Click Reset or enable Replace existing editor content before starting again."
        });
        return true;
      }

      clearTimer();
      state.challengeAnswers = null;
      state.challengeBaseValues = null;
      state.challengeBlankIdx = 0;
      state.challengeCharIdx = 0;
      state.sessionDirty = false;
      state.sessionStarted = true;
      state.speedMs = Math.max(8, Math.min(200, Number(message.speedMs) || 28));

      // Always retain the exact original editor content as the reset baseline.
      const originalValue = String(adapter.getValue() ?? "");
      state.baseText = originalValue;
      state.replaceExisting = nextReplaceExisting;
      state.insertMode = wantsPatch ? "patch" : usePositionalInsert ? "at_position" : "default";
      state.patchEdits = wantsPatch ? normalizedPatch : null;
      state.patchIndex = 0;
      state.expectedBaseCode = wantsPatch ? normalizeNewlines(message.expectedBaseCode) : "";
      state.code = wantsPatch ? "" : incomingCode;
      state.progressTotal = wantsPatch ? patchTotal : incomingCode.length;
      state.cursorPos = usePositionalInsert
        ? {
            row: message.insertRow,
            column: typeof message.insertColumn === "number" ? message.insertColumn : 0
          }
        : null;
      state.index = 0;
      state.status = "typing";
      state.activeAdapter = adapter;
      state.activeUrl = window.location.href || "";

      adapter.focus();
      if (!wantsPatch) {
        if (state.replaceExisting) {
          // Explicit user-approved replacement only; original content is kept in baseText for Reset.
          adapter.setValue("", -1);
        } else if (!usePositionalInsert && typeof adapter.appendText === "function" && state.baseText) {
          const separator = state.baseText.endsWith("\n") ? "\n" : "\n\n";
          adapter.appendText(separator);
        }
      }

      emitProgress();
      const activeToken = state.sessionToken;
      sendResponse({
        ok: true,
        state: state.status,
        typedChars: 0,
        totalChars: progressTotalChars()
      });
      stepInsertion(adapter, activeToken);
      return true;
    }

    if (message.type === "PAUSE_TYPING") {
      if (state.status === "typing") {
        clearTimer();
        state.status = "paused";
        emitProgress();
      }
      sendResponse({
        ok: true,
        state: state.status,
        typedChars: state.index,
        totalChars: progressTotalChars()
      });
      return true;
    }

    if (message.type === "RESUME_TYPING") {
      if (state.status === "paused") {
        const resumeAdapter = state.activeAdapter || adapter;
        const resumeUrlChanged = Boolean(state.activeUrl && window.location.href !== state.activeUrl);
        if (!resumeAdapter || resumeUrlChanged || !safeIsEditable(resumeAdapter)) {
          stopSession();
          sendResponse({
            ok: false,
            state: state.status,
            typedChars: state.index,
            totalChars: progressTotalChars(),
            error:
              "The editor is no longer available for this paused session. Click Reset before starting again."
          });
          return true;
        }
        state.status = "typing";
        try {
          resumeAdapter.focus();
        } catch {
          // Focus failures must not break resuming.
        }
        emitProgress();
        const activeToken = state.sessionToken;
        sendResponse({
          ok: true,
          state: state.status,
          typedChars: state.index,
          totalChars: progressTotalChars()
        });
        stepInsertion(resumeAdapter, activeToken);
        return true;
      }
      sendResponse({
        ok: true,
        state: state.status,
        typedChars: state.index,
        totalChars: progressTotalChars()
      });
      return true;
    }

    if (message.type === "STOP_TYPING") {
      if (state.status === "typing" || state.status === "paused") {
        stopSession();
      } else if (state.status !== "stopped") {
        clearTimer();
      }
      sendResponse({
        ok: true,
        state: state.status,
        typedChars: state.index,
        totalChars: progressTotalChars()
      });
      return true;
    }

    if (message.type === "RESET_TYPING") {
      clearTimer();
      const resetAdapter = state.activeAdapter || adapter;
      const hadSession = Boolean(
        state.sessionStarted ||
          state.sessionDirty ||
          state.status === "typing" ||
          state.status === "paused" ||
          state.status === "stopped" ||
          state.status === "completed" ||
          state.challengeBaseValues !== null
      );
      try {
        if (resetAdapter) {
          if (Array.isArray(state.challengeBaseValues) && typeof resetAdapter.restoreValues === "function") {
            resetAdapter.restoreValues(state.challengeBaseValues);
          } else if (hadSession && typeof resetAdapter.setValue === "function") {
            // Restore the exact original editor baseline captured at session start.
            resetAdapter.setValue(state.baseText, -1);
          }
        }
      } catch {
        // Restoration failures (e.g. editor destroyed) must not leave stale state.
      }
      state.status = "idle";
      state.code = "";
      state.baseText = "";
      state.index = 0;
      state.progressTotal = 0;
      state.activeAdapter = null;
      state.activeUrl = "";
      state.insertMode = "default";
      state.cursorPos = null;
      state.patchEdits = null;
      state.patchIndex = 0;
      state.expectedBaseCode = "";
      state.challengeAnswers = null;
      state.challengeBaseValues = null;
      state.challengeBlankIdx = 0;
      state.challengeCharIdx = 0;
      state.sessionDirty = false;
      state.sessionStarted = false;
      emitProgress();
      sendResponse({ ok: true, state: state.status, typedChars: 0, totalChars: 0 });
      return true;
    }

    return false;
  });
})();
