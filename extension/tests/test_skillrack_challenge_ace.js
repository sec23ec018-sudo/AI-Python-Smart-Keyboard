/**
 * Regression tests for SkillRack Challenge / EI Ace Editor integration (#ctracktxtCode).
 *
 * Confirmed live-page diagnostics:
 *  - URL: /faces/candidate/codeprogram.xhtml
 *  - Editor: Ace Editor, element id "ctracktxtCode",
 *    class "ace_editor ace-monokai ace_dark", window.ace.edit() available in page context.
 *
 * These tests wire the real isolated-world adapters/content script to the real MAIN-world
 * page bridge in separate vm contexts (so `window.ace` is NOT visible to the isolated
 * content script), mimicking Chrome's isolated worlds.
 *
 * Run with: node extension/tests/test_skillrack_challenge_ace.js
 */

const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

const QUIET_CONSOLE = { log() {}, debug() {}, warn() {}, error() {} };

const BRIDGE_EVENT = "pykey:skillrack-bridge-req";
const REQUEST_ATTR = "data-pykey-skillrack-req";
const RESULT_ATTR = "data-pykey-skillrack-res";

function createMockAceEditor(initialValue = "", { readOnly = false, id = "ctracktxtCode" } = {}) {
  let value = String(initialValue);
  let cursor = { row: 0, column: 0 };
  let undoCount = 0;
  let changeEvents = 0;
  const getLines = () => value.split("\n");
  const offsetOf = (pos) => {
    const lines = getLines();
    const row = Math.max(0, Math.min(pos.row, lines.length - 1));
    let offset = 0;
    for (let r = 0; r < row; r += 1) offset += lines[r].length + 1;
    return offset + Math.max(0, Math.min(pos.column, lines[row].length));
  };
  const cursorAtOffset = (offset) => {
    const parts = value.slice(0, offset).split("\n");
    return { row: parts.length - 1, column: parts[parts.length - 1].length };
  };
  return {
    id,
    getValue: () => value,
    setValue: (nextVal, cursorPos = -1) => {
      value = String(nextVal);
      undoCount += 1;
      changeEvents += 1;
      const lines = getLines();
      cursor =
        cursorPos === 1
          ? { row: lines.length - 1, column: lines[lines.length - 1].length }
          : { row: 0, column: 0 };
    },
    getReadOnly: () => readOnly,
    getCursorPosition: () => ({ ...cursor }),
    moveCursorToPosition: (pos) => {
      cursor = { ...pos };
    },
    clearSelection: () => {},
    focus: () => {
      cursor = { ...cursor };
    },
    session: {
      getDocument: () => ({
        getLength: () => getLines().length,
        getLine: (row) => getLines()[row] ?? ""
      }),
      insert: (pos, text) => {
        const start = offsetOf(pos);
        value = value.slice(0, start) + String(text) + value.slice(start);
        cursor = cursorAtOffset(start + String(text).length);
        undoCount += 1;
        changeEvents += 1;
        return { ...cursor };
      },
      replace: (range, text) => {
        const start = offsetOf(range.start);
        const end = offsetOf(range.end);
        value = value.slice(0, start) + String(text) + value.slice(end);
        cursor = cursorAtOffset(start + String(text).length);
        undoCount += 1;
        changeEvents += 1;
        return { ...cursor };
      }
    },
    _meta: () => ({ undoCount, changeEvents, cursor })
  };
}

function createSharedDocElement() {
  const attrs = {};
  return {
    attrs,
    setAttribute(k, v) {
      attrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(attrs, k) ? attrs[k] : null;
    },
    removeAttribute(k) {
      delete attrs[k];
    }
  };
}

function createEiAceHarness({
  initialCode = "n = int(input())\nfor i in range(1, N+1):\n    print(i)",
  withAce = true,
  readOnly = false,
  programId: initialProgramId = "11009",
  isChallengeUrl = true
} = {}) {
  const sharedDocElement = createSharedDocElement();
  const mainBridgeListeners = {};
  const state = {
    programId: initialProgramId,
    hasEditor: withAce,
    aceConnected: withAce,
    href: isChallengeUrl
      ? "https://www.skillrack.com/faces/candidate/codeprogram.xhtml"
      : "https://www.skillrack.com/faces/candidate/tutorprogram.xhtml",
    pathname: isChallengeUrl ? "/faces/candidate/codeprogram.xhtml" : "/faces/candidate/tutorprogram.xhtml",
    formSubmitted: false
  };
  const aceEditor = createMockAceEditor(initialCode, { readOnly });
  const bannerEl = { id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" };

  const aceContainer = {
    id: "ctracktxtCode",
    tagName: "DIV",
    get isConnected() {
      return state.aceConnected;
    },
    className: "ace_editor ace-monokai ace_dark",
    classList: {
      contains(cls) {
        return ["ace_editor", "ace-monokai", "ace_dark"].includes(cls);
      }
    },
    querySelector(sel) {
      return sel === ".ace_text-input" ? {} : null;
    }
  };

  const cardContent = {
    tagName: "DIV",
    className: "ui-card-content",
    isConnected: true,
    get innerText() {
      return [
        `ProgramID- ${state.programId} SKILLRACK`,
        "EI - Print from 1 to N",
        "Correct errors in the given program so that it accepts N and prints integers from 1 to N."
      ].join("\n");
    },
    querySelector: () => null
  };

  const formEl = {
    id: "code",
    tagName: "FORM",
    isConnected: true,
    querySelectorAll: () => [],
    submit() {
      state.formSubmitted = true;
    }
  };

  // ---- MAIN world: page context with real `window.ace` (inaccessible to isolated) ----
  const mainSandbox = {
    console: QUIET_CONSOLE,
    window: {
      ace: withAce
        ? {
            edit(target) {
              const id = typeof target === "string" ? target : target && target.id;
              if (id === "ctracktxtCode" && state.hasEditor) {
                return aceEditor;
              }
              throw new Error("No Ace editor with id " + id);
            }
          }
        : undefined
    },
    document: {
      documentElement: sharedDocElement,
      getElementById(id) {
        if (id === "ctracktxtCode" && state.hasEditor) return aceContainer;
        return null;
      },
      addEventListener(type, fn) {
        if (type === BRIDGE_EVENT) mainBridgeListeners[BRIDGE_EVENT] = fn;
      }
    }
  };
  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-page-bridge.js", "utf8"), mainSandbox);

  // ---- ISOLATED world: content script + adapters; `window.ace` is intentionally absent ----
  let messageListener = null;
  const isolatedWindow = {
    location: {
      get hostname() {
        return "www.skillrack.com";
      },
      get origin() {
        return "https://www.skillrack.com";
      },
      get href() {
        return state.href;
      },
      get pathname() {
        return state.pathname;
      }
    },
    dispatchEvent() {},
    addEventListener() {}
  };

  const isolatedSandbox = {
    console: QUIET_CONSOLE,
    setTimeout,
    clearTimeout,
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    window: isolatedWindow,
    document: {
      hidden: false,
      documentElement: sharedDocElement,
      body: {
        dataset: {},
        appendChild() {},
        get innerText() {
          return `ProgramID- ${state.programId} SKILLRACK\nEI - Print from 1 to N\nCorrect errors in the given program.`;
        }
      },
      getElementById(id) {
        if (id === "pykey-visible-indicator") return bannerEl;
        if (id === "ctracktxtCode" && state.hasEditor) return aceContainer;
        if (id === "code") return formEl;
        return null;
      },
      querySelector(sel) {
        if (sel.includes("form#code")) return formEl;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === ".ui-card-content") return [cardContent];
        if (sel.includes(".ace_editor")) return state.hasEditor ? [aceContainer] : [];
        return [];
      },
      createElement: () => bannerEl,
      addEventListener() {},
      dispatchEvent(ev) {
        // Simulate Chrome's isolated -> MAIN CustomEvent delivery (detail is not shared).
        if (ev && ev.type === BRIDGE_EVENT && mainBridgeListeners[BRIDGE_EVENT]) {
          mainBridgeListeners[BRIDGE_EVENT]({ type: BRIDGE_EVENT });
        }
      }
    },
    chrome: {
      runtime: {
        onMessage: {
          addListener(fn) {
            messageListener = fn;
          }
        },
        sendMessage: () => Promise.resolve()
      }
    }
  };

  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-challenge-adapter.js", "utf8"), isolatedSandbox);
  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), isolatedSandbox);

  return {
    state,
    aceEditor,
    isolatedWindow,
    aceContainer,
    send: (msg) =>
      new Promise((resolve) => {
        const handled = messageListener(msg, {}, resolve);
        if (handled === false) resolve(false);
      }),
    setProgramId: (id) => {
      state.programId = id;
    },
    disconnectEditor: () => {
      state.aceConnected = false;
    },
    reconnectEditor: () => {
      state.aceConnected = true;
    },
    rawBridgeRequest: (payload) => {
      sharedDocElement.removeAttribute(RESULT_ATTR);
      sharedDocElement.setAttribute(REQUEST_ATTR, JSON.stringify(payload));
      if (mainBridgeListeners[BRIDGE_EVENT]) {
        mainBridgeListeners[BRIDGE_EVENT]({ type: BRIDGE_EVENT });
      }
      const raw = sharedDocElement.getAttribute(RESULT_ATTR);
      sharedDocElement.removeAttribute(REQUEST_ATTR);
      sharedDocElement.removeAttribute(RESULT_ATTR);
      return raw ? JSON.parse(raw) : null;
    }
  };
}

async function waitForState(h, target, attempts = 150) {
  for (let i = 0; i < attempts; i += 1) {
    await new Promise((r) => setTimeout(r, 20));
    const ping = await h.send({ type: "PING_EDITOR" });
    if (ping.state === target) return ping;
  }
  return h.send({ type: "PING_EDITOR" });
}

(async () => {
  // ---------------------------------------------------------------------------
  // 1. Detection: #ctracktxtCode Ace editor is connected (no plain textarea required)
  // ---------------------------------------------------------------------------
  {
    const h = createEiAceHarness();
    // Isolated context has no direct window.ace access.
    assert.strictEqual(h.isolatedWindow.ace, undefined, "isolated content script must not assume window.ace");
    const ping = await h.send({ type: "PING_EDITOR" });
    assert.strictEqual(ping.ok, true);
    assert.strictEqual(ping.connected, true);
    assert.strictEqual(ping.editorType, "skillrack_challenge_ace");
    assert.strictEqual(ping.editorLabel, "SkillRack Challenge Ace Editor");
    assert.strictEqual(ping.editorId, "ctracktxtCode");
    assert.strictEqual(String(ping.programId), "11009");
    assert.strictEqual(ping.skillrackPage, true);
  }

  // ---------------------------------------------------------------------------
  // 2. Reading existing editor contents and state through the bridge
  // ---------------------------------------------------------------------------
  {
    const initialCode = "n = int(input())\nfor i in range(1, N+1):\n    print(i)\n# keep this comment";
    const h = createEiAceHarness({ initialCode });
    const state = await h.send({ type: "GET_EDITOR_STATE" });
    assert.strictEqual(state.ok, true);
    assert.strictEqual(state.editorType, "skillrack_challenge_ace");
    assert.strictEqual(state.editorId, "ctracktxtCode");
    assert.strictEqual(String(state.programId), "11009");
    assert.strictEqual(state.code, initialCode, "existing Ace code must be read verbatim");
    assert.ok(state.cursor && typeof state.cursor.row === "number");

    const read = await h.send({ type: "READ_QUESTION" });
    assert.strictEqual(read.ok, true);
    assert.strictEqual(read.editorType, "skillrack_challenge_ace");
    assert.strictEqual(String(read.programId), "11009");
    assert.ok(read.question.includes("EI - Print from 1 to N"));
    assert.ok(read.question.includes("Correct errors in the given program"));
    assert.strictEqual(read.starterCode, initialCode);
    assert.strictEqual(read.detectedMode, "edit_existing_code");
  }

  // ---------------------------------------------------------------------------
  // 3. Arbitrary Ace read-only instance -> unsupported fallback (no blind edits)
  // ---------------------------------------------------------------------------
  {
    const h = createEiAceHarness({ readOnly: true });
    const ping = await h.send({ type: "PING_EDITOR" });
    assert.strictEqual(ping.connected, false);
    assert.strictEqual(ping.editorType, "unsupported");
    const state = await h.send({ type: "GET_EDITOR_STATE" });
    assert.strictEqual(state.ok, false);
  }

  // ---------------------------------------------------------------------------
  // 4. No Ace + no textarea on Challenge page -> unsupported fallback
  // ---------------------------------------------------------------------------
  {
    const h = createEiAceHarness({ withAce: false });
    const ping = await h.send({ type: "PING_EDITOR" });
    assert.strictEqual(ping.ok, true);
    assert.strictEqual(ping.connected, false);
    assert.strictEqual(ping.editorType, "unsupported");
    assert.strictEqual(ping.editorLabel, "Unsupported Editor");
    assert.strictEqual(ping.reason, "no_supported_editor");
    const read = await h.send({ type: "READ_QUESTION" });
    assert.strictEqual(read.ok, false);
  }

  // ---------------------------------------------------------------------------
  // 5. Targeted editing preserves existing code; Reset restores the exact baseline
  // ---------------------------------------------------------------------------
  {
    const initialCode =
      "# header comment stays\nn = int(input())\nfor i in range(1, n):\n    print(i)\ntrailer = 42";
    const h = createEiAceHarness({ initialCode });

    const staleWrongProgram = await h.send({
      type: "START_TYPING",
      code: "unused",
      speedMs: 8,
      insertMode: "patch",
      patchEdits: [{ startRow: 2, endRow: 3, text: "for i in range(1, n + 1):" }],
      expectedBaseCode: initialCode,
      expectedProgramId: "99999"
    });
    assert.strictEqual(staleWrongProgram.ok, false);
    assert.ok(staleWrongProgram.error.includes("Program changed"));
    assert.strictEqual(h.aceEditor.getValue(), initialCode);

    const start = await h.send({
      type: "START_TYPING",
      code: "unused",
      speedMs: 8,
      insertMode: "patch",
      patchEdits: [{ startRow: 2, endRow: 3, text: "for i in range(1, n + 1):" }],
      expectedBaseCode: initialCode,
      expectedProgramId: "11009"
    });
    assert.strictEqual(start.ok, true);
    const done = await waitForState(h, "completed");
    assert.strictEqual(done.state, "completed");
    assert.strictEqual(
      h.aceEditor.getValue(),
      "# header comment stays\nn = int(input())\nfor i in range(1, n + 1):\n    print(i)\ntrailer = 42",
      "only the targeted line may change; comments and untouched lines must remain"
    );
    assert.ok(h.aceEditor._meta().changeEvents > 0);

    // Reset restores the exact original Ace content.
    const reset = await h.send({ type: "RESET_TYPING" });
    assert.strictEqual(reset.ok, true);
    assert.strictEqual(h.aceEditor.getValue(), initialCode);
    assert.strictEqual(h.state.formSubmitted, false, "form#code must never be submitted");
  }

  // ---------------------------------------------------------------------------
  // 6. Stale editor content cancels insertion (both targeted and append modes)
  // ---------------------------------------------------------------------------
  {
    const initialCode = "a = 1\nprint(a)";
    const h = createEiAceHarness({ initialCode });

    // User edits the Ace editor after generation.
    const manuallyEdited = "a = 1\nprint(a)\n# manual edit";
    h.aceEditor.setValue(manuallyEdited, 1);

    const stalePatch = await h.send({
      type: "START_TYPING",
      code: "unused",
      speedMs: 8,
      insertMode: "patch",
      patchEdits: [{ startRow: 0, endRow: 1, text: "a = 2" }],
      expectedBaseCode: initialCode,
      expectedProgramId: "11009"
    });
    assert.strictEqual(stalePatch.ok, false);
    assert.ok(stalePatch.error.toLowerCase().includes("changed"));
    assert.strictEqual(h.aceEditor.getValue(), manuallyEdited, "stale patch must not modify the editor");

    const staleAppend = await h.send({
      type: "START_TYPING",
      code: "print('generated')",
      speedMs: 8,
      replaceExisting: false,
      expectedBaseCode: initialCode,
      expectedProgramId: "11009"
    });
    assert.strictEqual(staleAppend.ok, false);
    assert.strictEqual(h.aceEditor.getValue(), manuallyEdited);
    assert.strictEqual((await h.send({ type: "PING_EDITOR" })).state, "idle");
  }

  // ---------------------------------------------------------------------------
  // 7. Stale program identity cancels insertion even if editor content is unchanged
  // ---------------------------------------------------------------------------
  {
    const initialCode = "x = int(input())\nprint(x)";
    const h = createEiAceHarness({ initialCode, programId: "11009" });
    h.setProgramId("11010");

    const staleProgram = await h.send({
      type: "START_TYPING",
      code: "print('should not be typed')",
      speedMs: 8,
      replaceExisting: false,
      expectedBaseCode: initialCode,
      expectedProgramId: "11009"
    });
    assert.strictEqual(staleProgram.ok, false);
    assert.ok(staleProgram.error.includes("Program changed"));
    assert.strictEqual(h.aceEditor.getValue(), initialCode);
    assert.strictEqual((await h.send({ type: "PING_EDITOR" })).state, "idle");

    // The read path also reports the current (new) program id for the next generation.
    const state = await h.send({ type: "GET_EDITOR_STATE" });
    assert.strictEqual(String(state.programId), "11010");
  }

  // ---------------------------------------------------------------------------
  // 8. Destroyed editor stops typing and is reported disconnected; re-appearance recovers
  // ---------------------------------------------------------------------------
  {
    const initialCode = "starter = 0";
    const h = createEiAceHarness({ initialCode });
    const start = await h.send({
      type: "START_TYPING",
      code: "print('typing should stop when the editor disappears')",
      speedMs: 12,
      replaceExisting: false,
      expectedBaseCode: initialCode,
      expectedProgramId: "11009"
    });
    assert.strictEqual(start.ok, true);
    await new Promise((r) => setTimeout(r, 60));
    h.disconnectEditor();
    const stopped = await waitForState(h, "stopped");
    assert.strictEqual(stopped.state, "stopped");
    const valueAtStop = h.aceEditor.getValue();
    await new Promise((r) => setTimeout(r, 60));
    assert.strictEqual(h.aceEditor.getValue(), valueAtStop, "no stale timer may write after editor destruction");

    // On the next detection cycle the editor is gone -> unsupported, not a stale connected state.
    const pingGone = await h.send({ type: "PING_EDITOR" });
    assert.strictEqual(pingGone.connected, false);
    assert.strictEqual(pingGone.editorType, "unsupported");

    // Editor re-appears -> detected again.
    h.reconnectEditor();
    const pingBack = await h.send({ type: "PING_EDITOR" });
    assert.strictEqual(pingBack.connected, true);
    assert.strictEqual(pingBack.editorType, "skillrack_challenge_ace");
    assert.strictEqual(pingBack.editorId, "ctracktxtCode");
  }

  // ---------------------------------------------------------------------------
  // 9. Narrow bridge contract: allowlist-only container ids/actions, no cross-editor reads
  // ---------------------------------------------------------------------------
  {
    const initialCode = "line0 = 0\nline1 = 1\nline2 = 2";
    const h = createEiAceHarness({ initialCode });

    const probe = h.rawBridgeRequest({ action: "probe", containerId: "ctracktxtCode" });
    assert.strictEqual(probe.ok, true);
    assert.strictEqual(probe.containerId, "ctracktxtCode");
    assert.strictEqual(probe.readOnly, false);
    assert.strictEqual(probe.hasSessionReplace, true);

    const notAllowed = h.rawBridgeRequest({ action: "probe", containerId: "someOtherEditor" });
    assert.strictEqual(notAllowed.ok, false);
    assert.strictEqual(notAllowed.reason, "container_not_allowed");

    const badAction = h.rawBridgeRequest({ action: "executeScript", containerId: "ctracktxtCode" });
    assert.strictEqual(badAction.ok, false);
    assert.strictEqual(badAction.reason, "unknown_action");

    const read = h.rawBridgeRequest({ action: "getValue", containerId: "ctracktxtCode" });
    assert.strictEqual(read.ok, true);
    assert.strictEqual(read.value, initialCode);

    const patch = h.rawBridgeRequest({
      action: "replaceLines",
      containerId: "ctracktxtCode",
      startRow: 1,
      endRow: 2,
      text: "line1 = 100"
    });
    assert.strictEqual(patch.ok, true);
    assert.strictEqual(h.aceEditor.getValue(), "line0 = 0\nline1 = 100\nline2 = 2");

    const getState = h.rawBridgeRequest({ action: "getState", containerId: "ctracktxtCode" });
    assert.strictEqual(getState.ok, true);
    assert.strictEqual(getState.value, "line0 = 0\nline1 = 100\nline2 = 2");

    // If the target element disappears, the bridge must not fall back to another editor.
    h.disconnectEditor();
    const missing = h.rawBridgeRequest({ action: "probe", containerId: "ctracktxtCode" });
    assert.strictEqual(missing.ok, false);
    assert.strictEqual(missing.reason, "container_missing");
  }

  console.log("All SkillRack Challenge/EI Ace (#ctracktxtCode) detection, bridge, and safe-editing tests PASSED");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});