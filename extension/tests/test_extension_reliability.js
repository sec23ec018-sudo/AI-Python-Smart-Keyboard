/**
 * Automated reliability, compatibility, and safety tests for extension/content.js and background.js.
 * Run with: node extension/tests/test_extension_reliability.js
 */

const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

function createContentHarness({
  hostname = "127.0.0.1",
  officialEditor = true,
  editorPresent = true,
  disabled = false,
  readOnly = false,
  initialValue = ""
} = {}) {
  let messageListener = null;
  const pagehideListeners = [];
  const bannerEl = { id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" };
  const editorEl = editorPresent
    ? {
        id: "practice-code-editor",
        tagName: "TEXTAREA",
        disabled,
        readOnly,
        isConnected: true,
        value: initialValue,
        focused: false,
        focus() {
          this.focused = true;
        },
        dispatchEvent() {}
      }
    : null;

  const sandbox = {
    console,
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
    window: {
      location: { hostname, origin: `http://${hostname}:8000` },
      dispatchEvent() {},
      addEventListener(ev, fn) {
        if (ev === "pagehide") pagehideListeners.push(fn);
      }
    },
    document: {
      hidden: false,
      body: {
        dataset: officialEditor ? { pykeyOfficialEditor: "true" } : {},
        appendChild() {}
      },
      getElementById(id) {
        return id === "pykey-visible-indicator" ? bannerEl : null;
      },
      querySelector(sel) {
        if (sel.includes('meta[name="pykey-editor"]')) {
          return officialEditor ? {} : null;
        }
        if (sel.includes("#practice-code-editor")) {
          return editorEl;
        }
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
        sendMessage() {
          return Promise.resolve();
        }
      }
    }
  };

  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), sandbox);
  return {
    editorEl,
    triggerPageHide: () => pagehideListeners.forEach((fn) => fn()),
    send: (msg) =>
      messageListener
        ? new Promise((resolve) => messageListener(msg, {}, resolve))
        : Promise.resolve(null)
  };
}

function createBackgroundHarness() {
  let messageListener = null;
  let tabUpdatedListener = null;
  let tabRemovedListener = null;
  let activeTab = { id: 101, url: "http://127.0.0.1:8000/practice-editor/" };
  const stored = { keyboardState: "typing", typedChars: 5, totalChars: 10 };

  const sandbox = {
    console,
    URL,
    setTimeout,
    clearTimeout,
    AbortController,
    fetch: async () => ({ ok: true, json: async () => ({ status: "ok" }) }),
    chrome: {
      sidePanel: { setPanelBehavior: async () => {} },
      storage: {
        local: {
          get: async () => ({ ...stored }),
          set: async (obj) => Object.assign(stored, obj)
        }
      },
      tabs: {
        query: async () => [activeTab],
        sendMessage: async () => ({ ok: true, connected: true }),
        onUpdated: { addListener: (fn) => (tabUpdatedListener = fn) },
        onRemoved: { addListener: (fn) => (tabRemovedListener = fn) }
      },
      runtime: {
        onInstalled: { addListener: () => {} },
        onMessage: { addListener: (fn) => (messageListener = fn) }
      }
    }
  };

  vm.runInNewContext(fs.readFileSync("extension/background.js", "utf8"), sandbox);
  return {
    stored,
    setActiveTab: (tab) => {
      activeTab = tab;
    },
    send: (msg) => new Promise((resolve) => messageListener(msg, {}, resolve)),
    fireTabUpdated: (id, changeInfo) => tabUpdatedListener(id, changeInfo),
    fireTabRemoved: (id) => tabRemovedListener(id)
  };
}

(async () => {
  // 1. Reject unintended non-official localhost pages & read-only fields
  const unofficial = createContentHarness({ officialEditor: false });
  const pingUnofficial = await unofficial.send({ type: "PING_EDITOR" });
  assert.strictEqual(pingUnofficial.connected, false);
  const startUnofficial = await unofficial.send({ type: "START_TYPING", code: "print(1)" });
  assert.strictEqual(startUnofficial.ok, false);

  const readonly = createContentHarness({ readOnly: true });
  const startReadonly = await readonly.send({ type: "START_TYPING", code: "print(1)" });
  assert.strictEqual(startReadonly.ok, false);

  // 2. Exact character-for-character transfer with Pause/Resume
  const sampleCode = [
    "def solve(items: list[int]) -> int:",
    '    """Sum positive values — exact fidelity check."""',
    "    return sum(x for x in items if x > 0)",
    ""
  ].join("\n");

  const h = createContentHarness({ initialValue: "" });
  const resStart = await h.send({
    type: "START_TYPING",
    code: sampleCode,
    speedMs: 8,
    replaceExisting: true
  });
  assert.strictEqual(resStart.ok, true);
  assert.strictEqual(h.editorEl.focused, true);

  // Duplicate session rejected
  const dup = await h.send({ type: "START_TYPING", code: "x = 1", speedMs: 8 });
  assert.strictEqual(dup.ok, false);

  await new Promise((r) => setTimeout(r, 45));
  const paused = await h.send({ type: "PAUSE_TYPING" });
  assert.strictEqual(paused.state, "paused");

  const resumed = await h.send({ type: "RESUME_TYPING" });
  assert.strictEqual(resumed.state, "typing");

  // Wait for completion (Windows timer resolution ~15.6ms/char)
  let finalState = "";
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 30));
    const status = await h.send({ type: "PING_EDITOR" });
    finalState = status.state;
    if (finalState === "completed") break;
  }
  assert.strictEqual(finalState, "completed", "Typing session should complete within timeout");
  assert.strictEqual(h.editorEl.value, sampleCode, "Transferred code must match character-for-character");

  // 3. Detached editor mid-typing halts safely
  const detachHarness = createContentHarness({ initialValue: "" });
  await detachHarness.send({ type: "START_TYPING", code: "abcdefghij", speedMs: 12, replaceExisting: true });
  detachHarness.editorEl.isConnected = false;
  await new Promise((r) => setTimeout(r, 30));
  const postDetach = await detachHarness.send({ type: "PING_EDITOR" });
  assert.strictEqual(postDetach.state, "stopped");

  // 4. Background origin guard & tab refresh reset
  const bg = createBackgroundHarness();
  const okPing = await bg.send({ type: "PING_EDITOR" });
  assert.strictEqual(okPing.ok, true);
  bg.fireTabUpdated(101, { status: "loading" });
  assert.strictEqual(bg.stored.keyboardState, "idle");
  assert.strictEqual(bg.stored.typedChars, 0);

  bg.setActiveTab({ id: 202, url: "https://www.skillrack.com/faces/candidate/code.xhtml" });
  const blockedThirdParty = await bg.send({ type: "START_TYPING", code: "print(1)" });
  assert.strictEqual(blockedThirdParty.ok, false);

  console.log("All Milestone 8 extension reliability & compatibility tests PASSED");
})();
