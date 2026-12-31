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

  // 4. Background origin guard, health check, & tab refresh reset
  const bg = createBackgroundHarness();
  const okHealth = await bg.send({ type: "CHECK_BACKEND_HEALTH", backendUrl: "http://127.0.0.1:8000" });
  assert.strictEqual(okHealth.ok, true);
  const blockedHealth = await bg.send({ type: "CHECK_BACKEND_HEALTH", backendUrl: "https://example.com" });
  assert.strictEqual(blockedHealth.ok, false);

  const okPing = await bg.send({ type: "PING_EDITOR" });
  assert.strictEqual(okPing.ok, true);
  bg.fireTabUpdated(101, { status: "loading" });
  assert.strictEqual(bg.stored.keyboardState, "idle");
  assert.strictEqual(bg.stored.typedChars, 0);

  bg.setActiveTab({ id: 202, url: "https://www.skillrack.com/faces/candidate/code.xhtml" });
  const allowedSkillRack = await bg.send({ type: "PING_EDITOR" });
  assert.strictEqual(allowedSkillRack.ok, true);

  bg.setActiveTab({ id: 203, url: "https://example.com/problem" });
  const blockedThirdParty = await bg.send({ type: "START_TYPING", code: "print(1)" });
  assert.strictEqual(blockedThirdParty.ok, false);

  // 5. Side Panel button calls chrome.sidePanel.open synchronously inside click handler
  function createMockElement() {
    const listeners = {};
    const classes = new Set();
    return {
      listeners,
      classList: {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        contains: (c) => classes.has(c),
        toggle: (c, force) => {
          const shouldAdd = force !== undefined ? Boolean(force) : !classes.has(c);
          if (shouldAdd) classes.add(c);
          else classes.delete(c);
          return shouldAdd;
        }
      },
      dataset: {},
      style: {},
      value: "",
      textContent: "",
      innerHTML: "",
      disabled: false,
      checked: false,
      focus() {},
      appendChild() {},
      addEventListener(ev, fn) {
        listeners[ev] = fn;
      }
    };
  }

  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) elements[id] = createMockElement();
    return elements[id];
  };

  let sidePanelOpenCalls = [];
  let runtimeMessages = [];
  let sidePanelShouldReject = false;
  let fetchCalls = [];
  const uiStoredState = {};
  const storageChangedListeners = [];
  const uiRuntimeListeners = [];
  let mockEditorStateResponse = {
    ok: true,
    code: "x = float(input())\ny = float(input())",
    cursor: { row: 1, column: 18 }
  };

  let mockReadQuestionResponse = {
    ok: true,
    question:
      "ProgramID- 2735 SKILLRACK\nThe following program has errors caused due to case sensitivity of Python. Edit the lines to resolve the error.",
    detectedMode: "edit_existing_code"
  };

  const uiSandbox = {
    console,
    setTimeout,
    clearTimeout,
    AbortController,
    fetch: async (url, opts) => {
      fetchCalls.push({ url, opts });
      if (url.endsWith("/api/v1/analyze")) {
        return {
          ok: true,
          json: async () => ({
            problem_title: "Float Addition 2734",
            problem_description: "Add two floats",
            input_format: "Two floats",
            output_format: "Sum",
            edge_cases: []
          })
        };
      }
      return {
        ok: true,
        json: async () => ({
          code: "print(round(x + y, 3))",
          completion_mode: "fill_missing_lines",
          insertion_row: 2,
          approach: "Round sum",
          explanation: "Prints round(x + y, 3)",
          time_complexity: "O(1)",
          space_complexity: "O(1)"
        })
      };
    },
    window: { addEventListener() {} },
    document: {
      hidden: false,
      body: createMockElement(),
      getElementById: getEl,
      createElement: () => createMockElement(),
      addEventListener() {}
    },
    chrome: {
      tabs: {
        query: async () => [{ id: 101, windowId: 777, url: "http://127.0.0.1:8000/practice-editor/" }]
      },
      sidePanel: {
        open(opts) {
          sidePanelOpenCalls.push(opts);
          if (sidePanelShouldReject) {
            return Promise.reject(new Error("Simulated sidePanel failure"));
          }
          return Promise.resolve();
        }
      },
      runtime: {
        onMessage: {
          addListener(fn) {
            uiRuntimeListeners.push(fn);
          }
        },
        sendMessage: async (msg) => {
          runtimeMessages.push(msg);
          if (msg.type === "GET_EDITOR_STATE") {
            return mockEditorStateResponse;
          }
          if (msg.type === "READ_QUESTION") {
            return mockReadQuestionResponse;
          }
          return { ok: true };
        }
      },
      storage: {
        local: {
          get: async () => ({ ...uiStoredState }),
          set: async (obj) => {
            Object.assign(uiStoredState, obj);
          }
        },
        onChanged: {
          addListener(fn) {
            storageChangedListeners.push(fn);
          }
        }
      }
    }
  };

  const companionSource = fs
    .readFileSync("extension/shared/companion-ui.js", "utf8")
    .replace(/^export\s+/m, "");
  vm.runInNewContext(`${companionSource}\ninitCompanionUI({ mode: "popup" });`, uiSandbox);

  // Allow initial cacheActiveWindowId() microtask to resolve before user clicks
  await new Promise((r) => setTimeout(r, 20));

  const clickHandler = elements["open-sidepanel-btn"].listeners.click;
  assert.strictEqual(typeof clickHandler, "function", "Side Panel button must have a click handler");

  // Synchronous check: sidePanel.open must be called immediately within clickHandler()
  clickHandler();
  assert.strictEqual(sidePanelOpenCalls.length, 1, "sidePanel.open must be called synchronously on click");
  assert.strictEqual(sidePanelOpenCalls[0].windowId, 777);
  assert.strictEqual(
    runtimeMessages.some((m) => m.type === "OPEN_SIDE_PANEL"),
    false,
    "Must not delegate OPEN_SIDE_PANEL via runtime.sendMessage"
  );

  // Error handling check: rejected promise from sidePanel.open shows alert
  sidePanelShouldReject = true;
  clickHandler();
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(elements["alert-message"].textContent, "Simulated sidePanel failure");
  assert.strictEqual(elements["alert-box"].classList.contains("hidden"), false);

  // 6. Fill Missing Lines UI flow: repeated generation, fresh GET_EDITOR_STATE, and no silent downgrade
  elements["question-input"].value =
    "Insert missing lines to print sum of two floats rounded to 3 decimals.";
  elements["generation-mode-select"].value = "fill_missing_lines";
  elements["generation-mode-select"].listeners.change();
  assert.strictEqual(uiStoredState.generationMode, "fill_missing_lines");

  // First generation attempt
  fetchCalls = [];
  await elements["generate-btn"].listeners.click();
  const genCall = fetchCalls.find((c) => c.url.endsWith("/api/v1/generate"));
  assert.ok(genCall, "Generate button must call /api/v1/generate");
  const genBody = JSON.parse(genCall.opts.body);
  assert.strictEqual(genBody.mode, "fill_missing_lines");
  assert.strictEqual(genBody.existing_code, "x = float(input())\ny = float(input())");
  assert.strictEqual(elements["code-preview"].textContent, "print(round(x + y, 3))");

  // Second generation attempt with updated editor content must stay fill_missing_lines and fetch fresh code
  mockEditorStateResponse = {
    ok: true,
    code: "a = int(input())\nb = int(input())",
    cursor: { row: 1, column: 16 }
  };
  fetchCalls = [];
  await elements["generate-btn"].listeners.click();
  const genBody2 = JSON.parse(fetchCalls[0].opts.body);
  assert.strictEqual(genBody2.mode, "fill_missing_lines");
  assert.strictEqual(genBody2.existing_code, "a = int(input())\nb = int(input())");

  // Storage sync between Popup & Side Panel via chrome.storage.onChanged
  storageChangedListeners.forEach((fn) =>
    fn({ generationMode: { newValue: "complete_program" } }, "local")
  );
  assert.strictEqual(elements["generation-mode-select"].value, "complete_program");

  // Complete Program mode works normally when selected
  fetchCalls = [];
  await elements["generate-btn"].listeners.click();
  const completeBody = JSON.parse(fetchCalls[0].opts.body);
  assert.strictEqual(completeBody.mode, "complete_program");
  assert.strictEqual(completeBody.existing_code, null);

  // Switch back to fill_missing_lines and test empty editor & editor read failure (must NOT silently downgrade)
  elements["generation-mode-select"].value = "fill_missing_lines";
  elements["generation-mode-select"].listeners.change();

  mockEditorStateResponse = { ok: true, code: "   ", cursor: { row: 0, column: 0 } };
  fetchCalls = [];
  await elements["generate-btn"].listeners.click();
  assert.strictEqual(fetchCalls.length, 0, "Must not silently downgrade when editor is empty");
  assert.ok(elements["alert-message"].textContent.includes("No starter code found"));

  mockEditorStateResponse = { ok: false, error: "Editor unreachable" };
  fetchCalls = [];
  await elements["generate-btn"].listeners.click();
  assert.strictEqual(fetchCalls.length, 0, "Must not silently generate complete_program when editor read fails");
  assert.strictEqual(elements["alert-message"].textContent, "Editor unreachable");

  // 7. Storage restoration race: user changes dropdown before storage.local.get resolves -> user choice wins
  let resolveSlowGet = null;
  const raceElements = {};
  const getRaceEl = (id) => {
    if (!raceElements[id]) raceElements[id] = createMockElement();
    return raceElements[id];
  };
  const raceSandbox = {
    ...uiSandbox,
    document: {
      hidden: false,
      body: createMockElement(),
      getElementById: getRaceEl,
      createElement: () => createMockElement(),
      addEventListener() {}
    },
    chrome: {
      ...uiSandbox.chrome,
      storage: {
        local: {
          get: () =>
            new Promise((resolve) => {
              resolveSlowGet = resolve;
            }),
          set: async () => {}
        },
        onChanged: { addListener() {} }
      }
    }
  };
  vm.runInNewContext(`${companionSource}\ninitCompanionUI({ mode: "sidepanel" });`, raceSandbox);
  raceElements["generation-mode-select"].value = "fill_missing_lines";
  raceElements["generation-mode-select"].listeners.change();
  resolveSlowGet({ generationMode: "complete_program" });
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(
    raceElements["generation-mode-select"].value,
    "fill_missing_lines",
    "Stale storage restoration must not overwrite user's selected mode"
  );

  // 8. Auto mode: classifies missing-line vs complete-program and falls back when uncertain
  mockEditorStateResponse = {
    ok: true,
    code: "x = float(input())\ny = float(input())",
    cursor: { row: 1, column: 18 }
  };
  elements["generation-mode-select"].value = "auto";
  elements["generation-mode-select"].listeners.change();
  elements["question-input"].value =
    "Insert the missing lines of code so that the program prints x + y.";
  fetchCalls = [];
  await elements["generate-btn"].listeners.click();
  const autoMissingBody = JSON.parse(fetchCalls[0].opts.body);
  assert.strictEqual(autoMissingBody.mode, "fill_missing_lines");
  assert.strictEqual(autoMissingBody.existing_code, "x = float(input())\ny = float(input())");

  elements["question-input"].value = "Write a Python program to find the factorial of N.";
  fetchCalls = [];
  await elements["generate-btn"].listeners.click();
  const autoCompleteBody = JSON.parse(fetchCalls[0].opts.body);
  assert.strictEqual(autoCompleteBody.mode, "complete_program");
  assert.strictEqual(autoCompleteBody.existing_code, null);

  // 9. Regression: Switching from ProgramID 2734 to ProgramID 2735 invalidates stale analysis & generated code
  elements["question-input"].value =
    "ProgramID- 2734 SKILLRACK\nInsert the missing lines to add two floats.";
  elements["question-input"].listeners.input();
  await elements["analyze-btn"].listeners.click();
  assert.strictEqual(
    elements["analysis-section"].classList.contains("hidden"),
    false,
    "ProgramID 2734 analysis should be populated"
  );

  // Now switch to ProgramID 2735 via Read Question without restarting extension
  mockEditorStateResponse = {
    ok: true,
    code: "print (fruitName)\nprint (vegetableName)\nprint (moviename)",
    cursor: { row: 2, column: 0 }
  };
  await elements["read-question-btn"].listeners.click();
  assert.strictEqual(
    elements["analysis-section"].classList.contains("hidden"),
    true,
    "Previous ProgramID 2734 analysis must be cleared on new Read Question"
  );
  assert.strictEqual(
    elements["code-preview"].textContent,
    "",
    "Previous generated code must be cleared on new Read Question"
  );

  fetchCalls = [];
  await elements["generate-btn"].listeners.click();
  const gen2735 = JSON.parse(fetchCalls[0].opts.body);
  assert.strictEqual(gen2735.mode, "edit_existing_code");
  assert.strictEqual(gen2735.analysis, null, "Stale 2734 analysis must NOT be sent for 2735");
  assert.ok(gen2735.question.includes("ProgramID- 2735"));
  assert.strictEqual(
    gen2735.existing_code,
    "print (fruitName)\nprint (vegetableName)\nprint (moviename)"
  );

  // 10. Regression: CHALLENGE_CHANGED_EVENT (ProgramID 11008 -> 11009) invalidates previous answers & analysis
  await elements["analyze-btn"].listeners.click();
  assert.strictEqual(elements["analysis-section"].classList.contains("hidden"), false);
  uiRuntimeListeners.forEach((fn) =>
    fn({
      type: "CHALLENGE_CHANGED_EVENT",
      programId: "11009",
      editorType: "skillrack_challenge_code",
      editorLabel: "SkillRack Challenge Code Editor"
    })
  );
  assert.strictEqual(
    elements["analysis-section"].classList.contains("hidden"),
    true,
    "CHALLENGE_CHANGED_EVENT must clear previous ProgramID analysis"
  );
  assert.strictEqual(
    elements["code-preview"].textContent,
    "",
    "CHALLENGE_CHANGED_EVENT must clear previous ProgramID generated code"
  );

  console.log("All Milestone 8 extension reliability & compatibility tests PASSED");
})();
