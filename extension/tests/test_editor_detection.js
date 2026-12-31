/**
 * Editor detection reliability tests (SkillRack-first):
 * - background origin guard accepts SkillRack apex/www/subdomains, rejects lookalikes
 * - content script stays silent in editor-less sub-frames so the editor frame can answer
 * - top frame with child frames defers a negative answer to give the editor frame time
 * - dynamic editor appearance, disappearance and re-appearance emit the right events
 * - SkillRack Ace editors in non-#ctutortxtCode containers are detected
 *
 * Run with: node extension/tests/test_editor_detection.js
 */

const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

function createBackgroundHarness(initialUrl) {
  let messageListener = null;
  let activeTab = { id: 501, url: initialUrl || "http://127.0.0.1:8000/practice-editor/" };
  const stored = { keyboardState: "idle", activeEditorTabId: null };
  const forwardTargets = [];
  const sandbox = {
    console: { log() {}, debug() {}, warn() {}, error() {} },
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
        sendMessage: async (tabId, msg) => {
          forwardTargets.push({ tabId, type: msg.type });
          return { ok: true, connected: true, editorType: "skillrack" };
        },
        onUpdated: { addListener: () => {} },
        onRemoved: { addListener: () => {} }
      },
      runtime: {
        onInstalled: { addListener: () => {} },
        onMessage: { addListener: (fn) => (messageListener = fn) }
      }
    }
  };
  vm.runInNewContext(fs.readFileSync("extension/background.js", "utf8"), sandbox);
  return {
    setTab: (url, id = 501) => {
      activeTab = { id, url };
    },
    send: (msg) => new Promise((resolve) => messageListener(msg, {}, resolve)),
    forwardTargets
  };
}

function createAceEditorStub() {
  let value = "";
  return {
    getValue: () => value,
    setValue: (v) => {
      value = String(v);
    },
    getReadOnly: () => false,
    getCursorPosition: () => ({ row: 0, column: 0 }),
    moveCursorToPosition: () => {},
    clearSelection: () => {},
    focus: () => {},
    session: {
      getDocument: () => ({ getLength: () => 1, getLine: () => value }),
      insert: (pos, text) => {
        value += text;
        return { row: 0, column: value.length };
      },
      replace: (range, text) => {
        value = text;
        return { row: 0, column: value.length };
      }
    }
  };
}

function createDetectionHarness({ isSubFrame = false, childFrameCount = 0 } = {}) {
  const events = [];
  let contentListener = null;
  let observerCallback = null;
  const editorStub = createAceEditorStub();
  const state = {
    hasPrimary: false,
    hasGeneric: false,
    connected: false
  };

  const makeContainer = (id) => ({
    id,
    get isConnected() {
      return state.connected;
    },
    classList: { contains: (cls) => cls === "ace_editor" },
    querySelector: (sel) => (sel === ".ace_text-input" ? {} : null)
  });
  const primaryContainer = makeContainer("ctutortxtCode");
  const genericContainer = makeContainer("customSkillRackAce");
  const bannerEl = { id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" };

  const windowObj = {
    location: {
      hostname: "www.skillrack.com",
      origin: "https://www.skillrack.com",
      href: "https://www.skillrack.com/faces/candidate/tutorprogram.xhtml",
      pathname: "/faces/candidate/tutorprogram.xhtml"
    },
    frames: { length: childFrameCount },
    dispatchEvent() {},
    addEventListener() {},
    ace: {
      edit(id) {
        if (id === "ctutortxtCode" && state.hasPrimary && state.connected) return editorStub;
        if (id === "customSkillRackAce" && state.hasGeneric && state.connected) return editorStub;
        throw new Error("Editor not initialized");
      }
    }
  };
  windowObj.top = isSubFrame ? { isTop: true } : windowObj;
  windowObj.self = windowObj;

  const sandbox = {
    console: { log() {}, debug() {}, warn() {}, error() {} },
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
    MutationObserver: class MutationObserver {
      constructor(cb) {
        observerCallback = cb;
      }
      observe() {}
      disconnect() {}
    },
    window: windowObj,
    document: {
      hidden: false,
      documentElement: {
        attrs: {},
        setAttribute(k, v) {
          this.attrs[k] = v;
        },
        getAttribute(k) {
          return this.attrs[k] ?? null;
        },
        removeAttribute(k) {
          delete this.attrs[k];
        }
      },
      body: {
        dataset: {},
        innerText: "ProgramID- 1001 SKILLRACK\nWrite a Python program.",
        appendChild() {}
      },
      getElementById(id) {
        if (id === "pykey-visible-indicator") return bannerEl;
        if (id === "ctutortxtCode") return state.hasPrimary ? primaryContainer : null;
        if (id === "customSkillRackAce") return state.hasGeneric ? genericContainer : null;
        return null;
      },
      querySelector(sel) {
        if (sel.includes(".ace_editor")) {
          if (state.hasGeneric) return genericContainer;
          if (state.hasPrimary) return primaryContainer;
        }
        return null;
      },
      querySelectorAll(sel) {
        if (sel.includes(".ace_editor")) {
          const list = [];
          if (state.hasGeneric) list.push(genericContainer);
          if (state.hasPrimary) list.push(primaryContainer);
          return list;
        }
        return [];
      },
      createElement: () => bannerEl,
      addEventListener() {},
      dispatchEvent() {}
    },
    chrome: {
      runtime: {
        onMessage: {
          addListener(fn) {
            contentListener = fn;
          }
        },
        sendMessage(payload) {
          events.push(payload);
          return Promise.resolve();
        }
      }
    }
  };

  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-adapter.js", "utf8"), sandbox);
  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-progress.js", "utf8"), sandbox);
  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), sandbox);

  return {
    state,
    events,
    editorStub,
    send(msg) {
      return new Promise((resolve) => {
        let done = false;
        const handled = contentListener(msg, {}, (resp) => {
          if (!done) {
            done = true;
            resolve(resp);
          }
        });
        if (handled === false && !done) {
          done = true;
          resolve(false);
        }
      });
    },
    triggerMutations() {
      if (observerCallback) observerCallback([]);
    },
    wait: (ms) => new Promise((r) => setTimeout(r, ms))
  };
}

(async () => {
  // ---------------------------------------------------------------------------
  // 1. Background origin guard: SkillRack apex/www/subdomains allowed; lookalikes blocked
  // ---------------------------------------------------------------------------
  {
    const bg = createBackgroundHarness();
    const allowed = [
      "https://skillrack.com/faces/candidate/code.xhtml",
      "https://www.skillrack.com/faces/candidate/tutorprogram.xhtml",
      "https://practice.skillrack.com/faces/candidate/code.xhtml",
      "http://127.0.0.1:8000/practice-editor/",
      "http://localhost:8000/practice-editor/"
    ];
    for (const url of allowed) {
      bg.setTab(url);
      const res = await bg.send({ type: "PING_EDITOR" });
      assert.strictEqual(res.ok, true, `expected allowed SkillRack/local URL: ${url}`);
    }
    const blocked = [
      "https://skillrack.com.evil.example/faces/candidate/code.xhtml",
      "https://evilskillrack.com/faces/candidate/code.xhtml",
      "https://notskillrack.com/faces/candidate/code.xhtml",
      "http://skillrack.com/faces/candidate/code.xhtml",
      "https://example.com/faces/candidate/code.xhtml",
      "http://localhost.evil.example/practice-editor/"
    ];
    for (const url of blocked) {
      bg.setTab(url);
      const res = await bg.send({ type: "START_TYPING", code: "print(1)" });
      assert.strictEqual(res.ok, false, `expected blocked URL: ${url}`);
    }
    assert.strictEqual(bg.forwardTargets.length, allowed.length, "blocked pages must never be messaged");
  }

  // ---------------------------------------------------------------------------
  // 2. Editor-less SkillRack sub-frame stays silent (returns false, no response)
  // ---------------------------------------------------------------------------
  {
    const sub = createDetectionHarness({ isSubFrame: true });
    await sub.wait(10);
    const handled = await sub.send({ type: "PING_EDITOR" });
    assert.strictEqual(handled, false, "editor-less sub-frame must not answer PING_EDITOR");
    // The sub-frame's progress tracker can still answer (page-level information).
    const progress = await sub.send({ type: "GET_SKILLRACK_PROGRESS" });
    assert.strictEqual(progress.platform, "skillrack");
    assert.strictEqual(progress.targetPoints, 600);
  }

  // ---------------------------------------------------------------------------
  // 3. Sub-frame that owns the editor answers PING immediately
  // ---------------------------------------------------------------------------
  {
    const sub = createDetectionHarness({ isSubFrame: true });
    sub.state.hasPrimary = true;
    sub.state.connected = true;
    const ping = await sub.send({ type: "PING_EDITOR" });
    assert.ok(ping && ping.ok === true);
    assert.strictEqual(ping.connected, true);
    assert.strictEqual(ping.editorType, "skillrack");
    assert.strictEqual(ping.skillrackPage, true);
  }

  // ---------------------------------------------------------------------------
  // 4. Top frame with child frames defers "no editor" so the editor frame can answer first
  // ---------------------------------------------------------------------------
  {
    const top = createDetectionHarness({ isSubFrame: false, childFrameCount: 1 });
    await top.wait(10);
    const started = Date.now();
    const ping = await top.send({ type: "PING_EDITOR" });
    const elapsed = Date.now() - started;
    assert.strictEqual(ping.ok, true);
    assert.strictEqual(ping.connected, false);
    assert.ok(elapsed >= 600, `top-frame negative answer should be deferred for frames (elapsed ${elapsed}ms)`);
  }

  // ---------------------------------------------------------------------------
  // 5. Dynamic editor appearance -> READY, disappearance -> CHANGED, re-appearance -> READY again
  // ---------------------------------------------------------------------------
  {
    const det = createDetectionHarness();
    await det.wait(20);
    const initialPing = await det.send({ type: "PING_EDITOR" });
    // Initially no editor: PING retries (~800ms) then connected false.
    assert.strictEqual(initialPing.connected, false);

    det.events.length = 0;
    det.state.hasPrimary = true;
    det.state.connected = true;
    det.triggerMutations();
    await det.wait(350);
    const ready1 = det.events.filter((e) => e.type === "EDITOR_READY_EVENT");
    assert.strictEqual(ready1.length, 1, "editor appearing dynamically must emit EDITOR_READY_EVENT");
    assert.strictEqual(ready1[0].editorType, "skillrack");
    assert.strictEqual(String(ready1[0].programId), "1001");

    det.events.length = 0;
    det.state.connected = false;
    det.triggerMutations();
    await det.wait(350);
    const changed = det.events.filter((e) => e.type === "EDITOR_CHANGED_EVENT");
    assert.strictEqual(changed.length, 1, "editor disappearing must emit EDITOR_CHANGED_EVENT");
    assert.strictEqual(changed[0].connected, false);

    det.events.length = 0;
    det.state.connected = true;
    det.triggerMutations();
    await det.wait(350);
    const readyAgain = det.events.filter((e) => e.type === "EDITOR_READY_EVENT");
    assert.strictEqual(readyAgain.length, 1, "re-appearing editor must emit EDITOR_READY_EVENT again");
    const pingNow = await det.send({ type: "PING_EDITOR" });
    assert.strictEqual(pingNow.connected, true);
    assert.strictEqual(pingNow.editorType, "skillrack");
  }

  // ---------------------------------------------------------------------------
  // 6. Generic Ace container (no #ctutortxtCode) is detected via fallback scan
  // ---------------------------------------------------------------------------
  {
    const det = createDetectionHarness();
    det.state.hasPrimary = false;
    det.state.hasGeneric = true;
    det.state.connected = true;
    await det.wait(10);
    const ping = await det.send({ type: "PING_EDITOR" });
    assert.strictEqual(ping.connected, true);
    assert.strictEqual(ping.editorType, "skillrack");
    const state = await det.send({ type: "GET_EDITOR_STATE" });
    assert.strictEqual(state.ok, true);
    assert.strictEqual(state.editorType, "skillrack");
  }

  console.log("All editor detection reliability tests PASSED");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});