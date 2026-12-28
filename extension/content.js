/**
 * PyKey Companion — Controlled Local Practice Editor Content Script (Milestone 8)
 *
 * Security & Compliance:
 * - Operates strictly on localhost / 127.0.0.1 AND only inside the project's
 *   official local practice editor marked with official metadata.
 * - Prevents typing into unintended elements, detached nodes, or read-only fields.
 * - Uses monotonic session tokens so Stop/Reset/pagehide never leave stale timers.
 * - Preserves existing editor content unless replaceExisting is explicitly true.
 */

(() => {
  const ALLOWED_HOSTS = new Set(["127.0.0.1", "localhost"]);
  if (!ALLOWED_HOSTS.has(window.location.hostname)) {
    return;
  }

  const state = {
    status: "idle", // idle | typing | paused | stopped | completed
    code: "",
    baseText: "",
    replaceExisting: false,
    index: 0,
    speedMs: 28,
    timerId: null,
    sessionToken: 0
  };

  function isOfficialLocalPracticeEditor() {
    const bodyMarked = document.body?.dataset?.pykeyOfficialEditor === "true";
    const metaMarked = Boolean(
      document.querySelector('meta[name="pykey-editor"][content="official-local-practice-editor"]')
    );
    return bodyMarked || metaMarked;
  }

  function findPracticeEditorTarget() {
    if (!isOfficialLocalPracticeEditor()) {
      return null;
    }
    const el = document.querySelector('#practice-code-editor[data-pykey-editor="true"]');
    if (!el || el.tagName !== "TEXTAREA" || el.disabled || el.readOnly || el.isConnected === false) {
      return null;
    }
    return el;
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

    const total = state.code.length;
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
          totalChars: state.code.length
        }
      })
    );
    chrome.runtime
      .sendMessage({
        type: "EDITOR_PROGRESS_EVENT",
        state: state.status,
        typedChars: state.index,
        totalChars: state.code.length
      })
      .catch(() => {});
  }

  function writeValueToTarget(target, text) {
    target.value = text;
    target.dispatchEvent(new Event("input", { bubbles: true }));
    target.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function focusEditorSafely(target) {
    try {
      if (!document.hidden && typeof target.focus === "function") {
        target.focus({ preventScroll: true });
      }
    } catch {
      // Ignore focus errors when popup holds browser focus.
    }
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

  function stepInsertion(target, token) {
    if (state.status !== "typing" || token !== state.sessionToken) {
      return;
    }
    if (target.isConnected === false || target.disabled || target.readOnly) {
      clearTimer();
      state.status = "stopped";
      emitProgress();
      return;
    }
    if (state.index >= state.code.length) {
      state.status = "completed";
      clearTimer();
      emitProgress();
      return;
    }

    state.index += 1;
    writeValueToTarget(target, buildComposedText(state.code.slice(0, state.index)));
    emitProgress();

    if (state.status === "typing" && token === state.sessionToken) {
      state.timerId = setTimeout(() => stepInsertion(target, token), state.speedMs);
    }
  }

  window.addEventListener("pagehide", () => {
    clearTimer();
    state.status = "idle";
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string") {
      return false;
    }

    const target = findPracticeEditorTarget();

    if (message.type === "PING_EDITOR") {
      sendResponse({
        ok: true,
        connected: Boolean(target),
        officialEditor: isOfficialLocalPracticeEditor(),
        origin: window.location.origin,
        state: state.status,
        typedChars: state.index,
        totalChars: state.code.length
      });
      return true;
    }

    if (!target) {
      sendResponse({
        ok: false,
        error: "Official local practice editor not detected or not editable on this tab."
      });
      return true;
    }

    if (message.type === "START_TYPING") {
      if (state.status === "typing") {
        sendResponse({
          ok: false,
          error: "A smart-keyboard typing session is already active. Pause or Stop it first."
        });
        return true;
      }

      clearTimer();
      const incomingCode = String(message.code || "");
      if (!incomingCode.trim()) {
        sendResponse({ ok: false, error: "No Python code to type." });
        return true;
      }

      state.code = incomingCode;
      state.speedMs = Math.max(8, Math.min(200, Number(message.speedMs) || 28));
      state.replaceExisting = Boolean(message.replaceExisting);
      state.baseText = state.replaceExisting ? "" : target.value;
      state.index = 0;
      state.status = "typing";

      focusEditorSafely(target);
      if (state.replaceExisting) {
        writeValueToTarget(target, "");
      }
      emitProgress();
      const activeToken = state.sessionToken;
      sendResponse({
        ok: true,
        state: state.status,
        typedChars: 0,
        totalChars: state.code.length
      });
      stepInsertion(target, activeToken);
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
        totalChars: state.code.length
      });
      return true;
    }

    if (message.type === "RESUME_TYPING") {
      if (state.status === "paused") {
        state.status = "typing";
        focusEditorSafely(target);
        emitProgress();
        const activeToken = state.sessionToken;
        sendResponse({
          ok: true,
          state: state.status,
          typedChars: state.index,
          totalChars: state.code.length
        });
        stepInsertion(target, activeToken);
        return true;
      }
      sendResponse({
        ok: true,
        state: state.status,
        typedChars: state.index,
        totalChars: state.code.length
      });
      return true;
    }

    if (message.type === "STOP_TYPING") {
      clearTimer();
      state.status = "stopped";
      emitProgress();
      sendResponse({
        ok: true,
        state: state.status,
        typedChars: state.index,
        totalChars: state.code.length
      });
      return true;
    }

    if (message.type === "RESET_TYPING") {
      clearTimer();
      if (!state.replaceExisting && state.baseText) {
        writeValueToTarget(target, state.baseText);
      } else if (state.replaceExisting) {
        writeValueToTarget(target, "");
      }
      state.status = "idle";
      state.code = "";
      state.baseText = "";
      state.index = 0;
      emitProgress();
      sendResponse({ ok: true, state: state.status, typedChars: 0, totalChars: 0 });
      return true;
    }

    return false;
  });
})();
