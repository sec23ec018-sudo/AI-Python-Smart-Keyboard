/**
 * Smart Keyboard content-script safety regression tests:
 * - deterministic Reset mid-typing (restores baseline, stops timers)
 * - pause/resume state rules (Start rejected while paused, Resume after detach handled)
 * - restart after Stop/Complete cannot duplicate content (Reset required or auto-handled)
 * - Reset still clears state when the editor has been destroyed
 * - local practice editor cursor state reporting
 * - runtime messaging failures never break a typing session
 *
 * Run with: node extension/tests/test_content_safety.js
 */

const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

function createContentHarness({
  initialValue = "",
  sendMessageImpl = () => Promise.resolve(),
  selectionStart = null
} = {}) {
  let messageListener = null;
  const interval = {};

  const bannerEl = { id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" };
  const editorEl = {
    id: "practice-code-editor",
    tagName: "TEXTAREA",
    disabled: false,
    readOnly: false,
    isConnected: true,
    value: initialValue,
    focused: false,
    dispatched: [],
    focus() {
      this.focused = true;
    },
    dispatchEvent(ev) {
      this.dispatched.push(ev.type);
    }
  };
  if (selectionStart !== null) {
    editorEl.selectionStart = selectionStart;
  }

  const sandbox = {
    console,
    setTimeout: (fn, ms) => {
      const handle = setTimeout(fn, ms);
      interval[handle] = true;
      return handle;
    },
    clearTimeout: (handle) => {
      delete interval[handle];
      clearTimeout(handle);
    },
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
    window: {
      location: { hostname: "127.0.0.1", origin: "http://127.0.0.1:8000", href: "http://127.0.0.1:8000/practice-editor/" },
      dispatchEvent() {},
      addEventListener() {}
    },
    document: {
      hidden: false,
      body: {
        dataset: { pykeyOfficialEditor: "true" },
        appendChild() {}
      },
      getElementById(id) {
        if (id === "pykey-visible-indicator") return bannerEl;
        return null;
      },
      querySelector(sel) {
        if (sel.includes("#practice-code-editor")) return editorEl;
        if (sel.includes('meta[name="pykey-editor"]')) return {};
        return null;
      },
      createElement() {
        return bannerEl;
      }
    },
    chrome: {
      runtime: {
        onMessage: {
          addListener(fn) {
            messageListener = fn;
          }
        },
        sendMessage: sendMessageImpl
      }
    }
  };

  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), sandbox);
  return {
    editorEl,
    send: (msg) => new Promise((resolve) => messageListener(msg, {}, resolve)),
    pendingTimers: () => Object.keys(interval).length
  };
}

async function waitForState(h, target, attempts = 120) {
  for (let i = 0; i < attempts; i += 1) {
    await new Promise((r) => setTimeout(r, 20));
    const ping = await h.send({ type: "PING_EDITOR" });
    if (ping.state === target) return ping;
  }
  return h.send({ type: "PING_EDITOR" });
}

(async () => {
  // 1. GET_EDITOR_STATE reports cursor row/column for the local textarea editor
  {
    const value = "line0\nline1\nline2";
    const h = createContentHarness({ initialValue: value, selectionStart: value.indexOf("line2") + 3 });
    const state = await h.send({ type: "GET_EDITOR_STATE" });
    assert.strictEqual(state.ok, true);
    assert.strictEqual(state.editorType, "local");
    assert.strictEqual(state.code, value);
    assert.strictEqual(state.cursor.row, 2);
    assert.strictEqual(state.cursor.column, 3);

    // READ_QUESTION is not applicable to the local practice editor
    const read = await h.send({ type: "READ_QUESTION" });
    assert.strictEqual(read.ok, false);
    assert.ok(read.error.includes("SkillRack"));
  }

  // 2. Reset mid-typing restores the original editor baseline and leaves no active timers
  {
    const h = createContentHarness({ initialValue: "base = 1" });
    const start = await h.send({
      type: "START_TYPING",
      code: "print('a long line of code for reset testing')",
      speedMs: 12,
      replaceExisting: false
    });
    assert.strictEqual(start.ok, true);
    await new Promise((r) => setTimeout(r, 70));
    assert.notStrictEqual(h.editorEl.value, "base = 1", "typing should have started");
    const reset = await h.send({ type: "RESET_TYPING" });
    assert.strictEqual(reset.ok, true);
    assert.strictEqual(reset.state, "idle");
    assert.strictEqual(h.editorEl.value, "base = 1", "Reset must restore the original editor content");
    const ping = await h.send({ type: "PING_EDITOR" });
    assert.strictEqual(ping.state, "idle");
    assert.strictEqual(ping.typedChars, 0);
    await new Promise((r) => setTimeout(r, 60));
    assert.strictEqual(h.editorEl.value, "base = 1", "no stale timer may write after Reset");
  }

  // 3. Start is rejected while paused; Resume continues without losing or duplicating characters
  {
    const code = "abcdefghijklmnopqrstuvwxyz";
    const h = createContentHarness({ initialValue: "" });
    await h.send({ type: "START_TYPING", code, speedMs: 10, replaceExisting: true });
    await new Promise((r) => setTimeout(r, 45));
    const paused = await h.send({ type: "PAUSE_TYPING" });
    assert.strictEqual(paused.state, "paused");
    const snapshot = h.editorEl.value;
    const blockedStart = await h.send({ type: "START_TYPING", code: "other()", speedMs: 10, replaceExisting: true });
    assert.strictEqual(blockedStart.ok, false);
    assert.ok(blockedStart.error.toLowerCase().includes("paused"));
    await new Promise((r) => setTimeout(r, 40));
    assert.strictEqual(h.editorEl.value, snapshot, "nothing may be written while paused");
    const resumed = await h.send({ type: "RESUME_TYPING" });
    assert.strictEqual(resumed.state, "typing");
    const done = await waitForState(h, "completed");
    assert.strictEqual(done.state, "completed");
    assert.strictEqual(h.editorEl.value, code, "resumed session must finish with exact content");
  }

  // 4. Restart after Stop cannot duplicate content: rejected until Reset, then completes cleanly
  {
    const h = createContentHarness({ initialValue: "orig = 1" });
    const code = "print('done') # after reset";
    await h.send({ type: "START_TYPING", code, speedMs: 10, replaceExisting: false });
    await new Promise((r) => setTimeout(r, 50));
    const stopped = await h.send({ type: "STOP_TYPING" });
    assert.strictEqual(stopped.state, "stopped");
    const partialValue = h.editorEl.value;
    const rejected = await h.send({ type: "START_TYPING", code, speedMs: 10, replaceExisting: false });
    assert.strictEqual(rejected.ok, false);
    assert.ok(rejected.error.toLowerCase().includes("reset"));
    assert.strictEqual(h.editorEl.value, partialValue, "rejected restart must not modify the editor");
    const reset = await h.send({ type: "RESET_TYPING" });
    assert.strictEqual(reset.ok, true);
    assert.strictEqual(h.editorEl.value, "orig = 1");
    const restart = await h.send({ type: "START_TYPING", code, speedMs: 10, replaceExisting: false });
    assert.strictEqual(restart.ok, true);
    const done = await waitForState(h, "completed");
    assert.strictEqual(done.state, "completed");
    assert.strictEqual(h.editorEl.value, `orig = 1\n\n${code}`, "content must appear exactly once");
  }

  // 5. Completed session cannot be appended again without replaceExisting
  {
    const h = createContentHarness({ initialValue: "" });
    await h.send({ type: "START_TYPING", code: "x = 1", speedMs: 8, replaceExisting: true });
    const done = await waitForState(h, "completed");
    assert.strictEqual(done.state, "completed");
    assert.strictEqual(h.editorEl.value, "x = 1");
    const reappend = await h.send({ type: "START_TYPING", code: "x = 1", speedMs: 8, replaceExisting: false });
    assert.strictEqual(reappend.ok, false, "completed content must not be appended again");
    assert.strictEqual(h.editorEl.value, "x = 1");
    const replace = await h.send({ type: "START_TYPING", code: "y = 2", speedMs: 8, replaceExisting: true });
    assert.strictEqual(replace.ok, true);
    const done2 = await waitForState(h, "completed");
    assert.strictEqual(done2.state, "completed");
    assert.strictEqual(h.editorEl.value, "y = 2");
  }

  // 6. Reset still clears state with ok:true after the editor is destroyed
  {
    const h = createContentHarness({ initialValue: "orig = 1" });
    await h.send({ type: "START_TYPING", code: "print('abcdefghijk')", speedMs: 10, replaceExisting: false });
    await new Promise((r) => setTimeout(r, 40));
    await h.send({ type: "STOP_TYPING" });
    h.editorEl.isConnected = false;
    const reset = await h.send({ type: "RESET_TYPING" });
    assert.strictEqual(reset.ok, true);
    assert.strictEqual(reset.state, "idle");
    assert.strictEqual(reset.typedChars, 0);
    const ping = await h.send({ type: "PING_EDITOR" });
    assert.strictEqual(ping.connected, false);
    assert.strictEqual(ping.state, "idle");
  }

  // 7. Resume after the editor is destroyed fails safely and stops the session
  {
    const h = createContentHarness({ initialValue: "" });
    await h.send({ type: "START_TYPING", code: "print('abcdefghijklmnop')", speedMs: 10, replaceExisting: true });
    await new Promise((r) => setTimeout(r, 40));
    const paused = await h.send({ type: "PAUSE_TYPING" });
    assert.strictEqual(paused.state, "paused");
    h.editorEl.isConnected = false;
    const resumed = await h.send({ type: "RESUME_TYPING" });
    assert.strictEqual(resumed.ok, false);
    assert.strictEqual(resumed.state, "stopped");
    const ping = await h.send({ type: "PING_EDITOR" });
    assert.strictEqual(ping.state, "stopped");
  }

  // 8. runtime.sendMessage failures (e.g. extension context invalidated) never break typing
  {
    const h = createContentHarness({
      initialValue: "",
      sendMessageImpl: () => {
        throw new Error("Extension context invalidated.");
      }
    });
    const start = await h.send({ type: "START_TYPING", code: "print(42)", speedMs: 8, replaceExisting: true });
    assert.strictEqual(start.ok, true);
    const done = await waitForState(h, "completed");
    assert.strictEqual(done.state, "completed");
    assert.strictEqual(h.editorEl.value, "print(42)");
  }

  // 9. Empty code start is rejected and leaves state idle
  {
    const h = createContentHarness({ initialValue: "keep = 1" });
    const res = await h.send({ type: "START_TYPING", code: "   ", speedMs: 8, replaceExisting: true });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(h.editorEl.value, "keep = 1");
    const ping = await h.send({ type: "PING_EDITOR" });
    assert.strictEqual(ping.state, "idle");
  }

  // 10. Targeted patch mode: stale snapshot rejected; only changed lines touched; Reset restores baseline
  {
    const original = "a = 1\nb = 2\nc = 3\nd = 4";
    const h = createContentHarness({ initialValue: original });

    // Snapshot mismatch -> START rejected before any edit.
    const stale = await h.send({
      type: "START_TYPING",
      code: "unused",
      speedMs: 8,
      insertMode: "patch",
      patchEdits: [{ startRow: 1, endRow: 2, text: "b = 20" }],
      expectedBaseCode: "a = 1\nb = 999\nc = 3\nd = 4"
    });
    assert.strictEqual(stale.ok, false);
    assert.ok(stale.error.toLowerCase().includes("changed"));
    assert.strictEqual(h.editorEl.value, original, "rejected patch must not modify the editor");

    // Snapshot match -> apply replacement hunk + pure insertion hunk bottom-up.
    const apply = await h.send({
      type: "START_TYPING",
      code: "unused",
      speedMs: 8,
      insertMode: "patch",
      patchEdits: [
        { startRow: 3, endRow: 3, text: "extra = 1" },
        { startRow: 1, endRow: 3, text: "B = 20\nC = 30" }
      ],
      expectedBaseCode: original
    });
    assert.strictEqual(apply.ok, true);
    let st = await h.send({ type: "PING_EDITOR" });
    for (let i = 0; i < 80 && st.state !== "completed"; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      st = await h.send({ type: "PING_EDITOR" });
    }
    assert.strictEqual(st.state, "completed");
    assert.strictEqual(
      h.editorEl.value,
      "a = 1\nB = 20\nC = 30\nextra = 1\nd = 4",
      "only the targeted line ranges may change"
    );
    const reset = await h.send({ type: "RESET_TYPING" });
    assert.strictEqual(reset.ok, true);
    assert.strictEqual(h.editorEl.value, original, "Reset must restore the exact baseline after patches");
  }

  // 11. Non-patch insertion also rejects stale expectedBaseCode (Start types only approved content)
  {
    const h = createContentHarness({ initialValue: "starter = 1" });
    const stale = await h.send({
      type: "START_TYPING",
      code: "print(1)",
      speedMs: 8,
      replaceExisting: false,
      expectedBaseCode: "different = 2"
    });
    assert.strictEqual(stale.ok, false);
    assert.strictEqual(h.editorEl.value, "starter = 1");
    assert.strictEqual((await h.send({ type: "PING_EDITOR" })).state, "idle");
  }

  // 12. Approved replacement keeps the original content as Reset baseline
  {
    const h = createContentHarness({ initialValue: "original = 42" });
    const start = await h.send({
      type: "START_TYPING",
      code: "print('replacement')",
      speedMs: 8,
      replaceExisting: true,
      expectedBaseCode: "original = 42"
    });
    assert.strictEqual(start.ok, true);
    let st = await h.send({ type: "PING_EDITOR" });
    for (let i = 0; i < 100 && st.state !== "completed"; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
      st = await h.send({ type: "PING_EDITOR" });
    }
    assert.strictEqual(st.state, "completed");
    assert.strictEqual(h.editorEl.value, "print('replacement')");
    const reset = await h.send({ type: "RESET_TYPING" });
    assert.strictEqual(reset.ok, true);
    assert.strictEqual(
      h.editorEl.value,
      "original = 42",
      "Reset after an approved replacement must restore the original content"
    );
  }

  console.log("All Smart Keyboard content-safety tests PASSED");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});