/**
 * Integrated SkillRack safety regression tests.
 *
 * The extension UI controller is wired to the real content script + SkillRack Ace
 * adapter running in a vm sandbox with a mocked Ace Editor. This proves, across
 * the actual extension messaging path:
 * - existing SkillRack code is not overwritten (targeted line patches only)
 * - missing lines are inserted at the correct position without touching starter code
 * - editor content changes after generation cancel insertion and discard the stale solution
 * - whole-program replacement requires explicit two-step approval and Reset restores the original
 * - Start types only the approved content; Reset restores the exact baseline
 * - visible SkillRack progress drives the 600-point tracker and DC/DT prep unlock
 * - DC/DT prep loads similar practice questions without generating a final assessment answer
 *
 * Run with: node extension/tests/test_skillrack_safe_integration.js
 */

const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

const EDITOR_COMMAND_TYPES = new Set([
  "PING_EDITOR",
  "GET_EDITOR_STATE",
  "READ_QUESTION",
  "GET_SKILLRACK_PROGRESS",
  "START_TYPING",
  "PAUSE_TYPING",
  "RESUME_TYPING",
  "STOP_TYPING",
  "RESET_TYPING"
]);

function createMockAceEditor(initialValue = "") {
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
    const col = Math.max(0, Math.min(pos.column, lines[row].length));
    return offset + col;
  };
  const cursorAtOffset = (offset) => {
    const before = value.slice(0, offset);
    const parts = before.split("\n");
    return { row: parts.length - 1, column: parts[parts.length - 1].length };
  };
  return {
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
    getReadOnly: () => false,
    getCursorPosition: () => ({ ...cursor }),
    moveCursorToPosition: (pos) => {
      cursor = { ...pos };
    },
    clearSelection: () => {},
    focus: () => {},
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

function createSkillRackContentHarness({ initialCode = "", href, bodyText, programId = "2735" } = {}) {
  let messageListener = null;
  const bannerEl = { id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" };
  const aceContainer = {
    id: "ctutortxtCode",
    isConnected: true,
    classList: { contains: (cls) => cls === "ace_editor" },
    querySelector: (sel) => (sel === ".ace_text-input" ? {} : null)
  };
  const aceEditor = createMockAceEditor(initialCode);
  const state = {
    href: href || "https://www.skillrack.com/faces/candidate/tutorprogram.xhtml",
    programId,
    bodyText: bodyText === undefined ? "" : bodyText
  };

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
    window: {
      get location() {
        return {
          hostname: "www.skillrack.com",
          origin: "https://www.skillrack.com",
          href: state.href,
          pathname: "/faces/candidate/tutorprogram.xhtml"
        };
      },
      ace: {
        edit(id) {
          if (id !== "ctutortxtCode") throw new Error("Container not found");
          return aceEditor;
        }
      },
      dispatchEvent() {},
      addEventListener() {}
    },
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
        get innerText() {
          return `${state.programId ? `ProgramID- ${state.programId} SKILLRACK\n` : ""}${state.bodyText}`;
        },
        appendChild() {}
      },
      getElementById(id) {
        if (id === "ctutortxtCode") return aceContainer;
        return null;
      },
      querySelector(sel) {
        if (sel.includes(".ace_editor")) return aceContainer;
        return null;
      },
      querySelectorAll: () => [],
      createElement: () => bannerEl,
      addEventListener() {},
      dispatchEvent() {}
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

  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-adapter.js", "utf8"), sandbox);
  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-progress.js", "utf8"), sandbox);
  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), sandbox);

  return {
    aceEditor,
    state,
    getValue: () => aceEditor.getValue(),
    setBodyText: (text) => {
      state.bodyText = text;
    },
    setProgramId: (id) => {
      state.programId = id;
    },
    send: (msg) =>
      new Promise((resolve, reject) => {
        if (!messageListener) {
          reject(new Error("No content message listener registered"));
          return;
        }
        let settled = false;
        const timer = setTimeout(() => {
          if (!settled) reject(new Error(`Content script did not respond to ${msg.type}`));
        }, 4000);
        const handled = messageListener(msg, {}, (response) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            resolve(response);
          }
        });
        if (handled === false && !settled) {
          settled = true;
          clearTimeout(timer);
          resolve(false);
        }
      })
  };
}

function createMockElement(tagName = "DIV") {
  const listeners = {};
  const classes = new Set();
  const children = [];
  const el = {
    tagName,
    listeners,
    children,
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
    disabled: false,
    checked: false,
    focus() {},
    appendChild(child) {
      children.push(child);
      child.parentElement = el;
      return child;
    },
    addEventListener(ev, fn) {
      listeners[ev] = fn;
    },
    dispatchEvent() {}
  };
  Object.defineProperty(el, "innerHTML", {
    get() {
      return children.map((c) => c.textContent).join("");
    },
    set(v) {
      if (v === "") children.length = 0;
    }
  });
  return el;
}

function textOf(node) {
  if (!node) return "";
  const own = typeof node.textContent === "string" ? node.textContent : "";
  const kids = Array.isArray(node.children) ? node.children.map(textOf).join(" ") : "";
  return `${own} ${kids}`.trim();
}

function findButtons(node, predicate, out = []) {
  if (!node) return out;
  if (node.tagName === "BUTTON" && node.listeners && node.listeners.click && predicate(node)) {
    out.push(node);
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) findButtons(child, predicate, out);
  }
  return out;
}

function defaultGenerateResponse(body, overrides = {}) {
  const mode = body.mode;
  if (mode === "fill_missing_lines") {
    return {
      code: "ans = a * b",
      completion_mode: "fill_missing_lines",
      insertion_row: 2,
      template_completed_code: "a = int(input())\nb = int(input())\nans = a * b\n\nprint(ans)",
      syntax_valid: true,
      syntax_message: "Python syntax is valid.",
      approach: "Multiply",
      explanation: "Compute product",
      time_complexity: "O(1)",
      space_complexity: "O(1)",
      is_tested: false,
      ...overrides
    };
  }
  if (mode === "edit_existing_code") {
    const corrected = String(body.existing_code || "").replace("a - b", "a + b");
    return {
      code: corrected,
      completion_mode: "edit_existing_code",
      syntax_valid: true,
      syntax_message: "Python syntax is valid.",
      approach: "Fix operator",
      explanation: "Changed - to +",
      time_complexity: "O(1)",
      space_complexity: "O(1)",
      is_tested: false,
      ...overrides
    };
  }
  return {
    code: "print('new program')",
    completion_mode: mode === "auto" ? "complete_program" : mode,
    syntax_valid: true,
    syntax_message: "Python syntax is valid.",
    approach: "Approach",
    explanation: "Explanation",
    time_complexity: "O(1)",
    space_complexity: "O(1)",
    is_tested: false,
    ...overrides
  };
}

function createIntegratedHarness({ contentHarness, fetchResponder }) {
  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) elements[id] = createMockElement("DIV");
    return elements[id];
  };
  const stored = {};
  const runtimeMessages = [];
  const fetchCalls = [];
  const storageChangedListeners = [];
  const runtimeListeners = [];

  const harness = {
    elements,
    stored,
    runtimeMessages,
    fetchCalls,
    fetchResponder: fetchResponder || (async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/generate")) {
        return { ok: true, status: 200, json: async () => defaultGenerateResponse(body) };
      }
      if (url.endsWith("/api/v1/analyze")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            problem_title: "Topic",
            problem_description: "Desc",
            input_format: "I",
            output_format: "O",
            edge_cases: []
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    }),
    changeQuestion: (text) => {
      elements["question-input"].value = text;
      elements["question-input"].listeners.input();
    },
    selectMode: (mode) => {
      elements["generation-mode-select"].value = mode;
      elements["generation-mode-select"].listeners.change();
    },
    clickRefresh: async () => {
      await elements["refresh-status-btn"].listeners.click();
      await harness.wait(25);
    },
    clickStart: async () => {
      await elements["start-btn"].listeners.click();
      await harness.wait(10);
    },
    clickReset: async () => {
      await elements["reset-btn"].listeners.click();
      await harness.wait(15);
    },
    waitTypingDone: async (maxMs = 4000) => {
      const started = Date.now();
      while (Date.now() - started < maxMs) {
        await harness.wait(25);
        const ping = await contentHarness.send({ type: "PING_EDITOR" });
        if (ping && ping.state === "completed") return ping.state;
      }
      return (await contentHarness.send({ type: "PING_EDITOR" })).state;
    },
    fireStorageChange: (changes) => storageChangedListeners.forEach((fn) => fn(changes, "local")),
    wait: (ms = 10) => new Promise((r) => setTimeout(r, ms))
  };

  const sandbox = {
    console: { log() {}, debug() {}, warn() {}, error() {} },
    setTimeout,
    clearTimeout,
    AbortController,
    fetch: async (url, opts) => {
      fetchCalls.push({ url, body: opts && opts.body ? JSON.parse(opts.body) : null, opts });
      return harness.fetchResponder(url, opts);
    },
    window: { addEventListener() {} },
    document: {
      hidden: false,
      body: createMockElement("BODY"),
      getElementById: getEl,
      createElement(tag) {
        return createMockElement(String(tag || "DIV").toUpperCase());
      },
      addEventListener() {}
    },
    chrome: {
      tabs: { query: async () => [{ id: 101, windowId: 777, url: "https://www.skillrack.com/faces/candidate/tutorprogram.xhtml" }] },
      sidePanel: { open: async () => {} },
      runtime: {
        onMessage: {
          addListener(fn) {
            runtimeListeners.push(fn);
          }
        },
        sendMessage: async (msg) => {
          runtimeMessages.push(msg);
          if (msg.type === "CHECK_BACKEND_HEALTH") return { ok: true, status: "online" };
          if (EDITOR_COMMAND_TYPES.has(msg.type)) return contentHarness.send(msg);
          return { ok: true };
        }
      },
      storage: {
        local: {
          get: async () => ({ ...stored }),
          set: async (obj) => {
            Object.assign(stored, obj);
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
  vm.runInNewContext(`${companionSource}\ninitCompanionUI({ mode: "sidepanel" });`, sandbox);
  harness.sandbox = sandbox;
  return harness;
}

function lastFetch(harness, endpoint) {
  for (let i = harness.fetchCalls.length - 1; i >= 0; i -= 1) {
    if (harness.fetchCalls[i].url.endsWith(endpoint)) return harness.fetchCalls[i];
  }
  return null;
}

(async () => {
  // ---------------------------------------------------------------------------
  // 1. Targeted edit: existing SkillRack code is NOT overwritten; only the buggy line changes
  // ---------------------------------------------------------------------------
  {
    const initialCode = "def solve(a, b):\n    return a - b\n# do not touch this comment\nvalue = 10\n";
    const content = createSkillRackContentHarness({ initialCode });
    const ui = createIntegratedHarness({ contentHarness: content });
    await ui.wait(40);
    await ui.clickRefresh();

    ui.changeQuestion("Correct the error in the given program so that it returns a + b.");
    ui.selectMode("edit_existing_code");
    await ui.elements["generate-btn"].listeners.click();
    const gen = lastFetch(ui, "/api/v1/generate");
    assert.ok(gen, "generate must be called");
    assert.strictEqual(gen.body.mode, "edit_existing_code");
    assert.strictEqual(gen.body.existing_code, initialCode);

    // Generated correction differs in exactly one line.
    await ui.clickStart();
    const startMsg = ui.runtimeMessages.filter((m) => m.type === "START_TYPING").pop();
    assert.ok(startMsg, "START_TYPING must be sent");
    assert.strictEqual(startMsg.insertMode, "patch", "existing-code corrections must use targeted patches");
    assert.strictEqual(startMsg.patchEdits.length, 1, "only the changed line should be patched");
    assert.strictEqual(
      "replaceExisting" in startMsg,
      false,
      "targeted edit must never request whole replacement"
    );

    const expected = "def solve(a, b):\n    return a + b\n# do not touch this comment\nvalue = 10\n";
    assert.strictEqual(content.getValue(), expected, "only the buggy line may change");
    assert.ok(content.getValue().includes("# do not touch this comment"));
    assert.ok(content.getValue().includes("value = 10"));

    // Reset restores the exact original baseline.
    await ui.clickReset();
    assert.strictEqual(content.getValue(), initialCode, "Reset must restore the exact original SkillRack code");
    const afterReset = await content.send({ type: "PING_EDITOR" });
    assert.strictEqual(afterReset.state, "idle");
  }

  // ---------------------------------------------------------------------------
  // 2. Editor content changed after generation -> insertion cancelled, stale solution discarded
  // ---------------------------------------------------------------------------
  {
    const initialCode = "a = int(input())\nb = int(input())\nprint(a + b)\n";
    const content = createSkillRackContentHarness({ initialCode });
    const ui = createIntegratedHarness({ contentHarness: content });
    await ui.wait(40);
    await ui.clickRefresh();
    ui.changeQuestion("Correct the error in the given program.");
    ui.selectMode("edit_existing_code");
    await ui.elements["generate-btn"].listeners.click();
    assert.ok(ui.elements["code-preview"].textContent.includes("print(a + b)") || ui.elements["code-preview"].textContent.length > 0);

    // The user manually edits the SkillRack editor before clicking Start.
    const manuallyEdited = "a = int(input())\nb = int(input())\nprint(a + b)\n# manual edit after generation\n";
    content.aceEditor.setValue(manuallyEdited, 1);
    ui.runtimeMessages.length = 0;
    await ui.clickStart();

    assert.strictEqual(content.getValue(), manuallyEdited, "stale solution must not be inserted over manual edits");
    assert.strictEqual(
      ui.runtimeMessages.filter((m) => m.type === "START_TYPING").length,
      0,
      "START_TYPING must not be sent when editor contents changed"
    );
    assert.strictEqual(ui.elements["code-preview"].textContent, "", "stale generated solution must be cleared");
    assert.ok(
      ui.elements["alert-message"].textContent.includes("Editor contents changed since analysis"),
      "alert must explain why insertion was cancelled"
    );
    assert.strictEqual(ui.stored.generatedCode, "", "stale generated code must be removed from storage");
    assert.strictEqual(ui.stored.analysis, null, "stale analysis must be invalidated for fresh analysis");
  }

  // ---------------------------------------------------------------------------
  // 3. Fill Missing Lines: only missing lines inserted at the right row; starter preserved
  // ---------------------------------------------------------------------------
  {
    const initialCode = "a = int(input())\nb = int(input())\n\nprint(ans)";
    const content = createSkillRackContentHarness({ initialCode });
    const ui = createIntegratedHarness({ contentHarness: content });
    await ui.wait(40);
    await ui.clickRefresh();
    ui.changeQuestion("Insert the missing lines of code so the program prints the product in ans.");
    ui.selectMode("fill_missing_lines");
    await ui.elements["generate-btn"].listeners.click();
    const gen = lastFetch(ui, "/api/v1/generate");
    assert.strictEqual(gen.body.mode, "fill_missing_lines");
    assert.strictEqual(gen.body.existing_code, initialCode);

    await ui.clickStart();
    const done = await ui.waitTypingDone();
    assert.strictEqual(done, "completed");
    assert.strictEqual(
      content.getValue(),
      "a = int(input())\nb = int(input())\nans = a * b\nprint(ans)",
      "missing line must be inserted at the blank row while preserving starter code"
    );
    assert.ok(ui.runtimeMessages.some((m) => m.type === "START_TYPING" && m.insertMode === "at_position"));

    await ui.clickReset();
    assert.strictEqual(content.getValue(), initialCode, "Reset must restore starter code with the blank line");
  }

  // ---------------------------------------------------------------------------
  // 4. Complete Program over existing code requires explicit approval; Reset restores original
  // ---------------------------------------------------------------------------
  {
    const initialCode = "existing = 1";
    const content = createSkillRackContentHarness({ initialCode });
    const ui = createIntegratedHarness({ contentHarness: content });
    await ui.wait(40);
    await ui.clickRefresh();
    ui.changeQuestion("Write a Python program that prints a new program message.");
    ui.selectMode("complete_program");
    await ui.elements["generate-btn"].listeners.click();
    assert.strictEqual(ui.elements["code-preview"].textContent, "print('new program')");

    // With "Replace existing editor content" checked, first Start requires explicit approval.
    ui.elements["replace-existing-checkbox"].checked = true;
    ui.runtimeMessages.length = 0;
    await ui.clickStart();
    assert.strictEqual(content.getValue(), initialCode, "existing code must not be replaced before approval");
    assert.strictEqual(ui.runtimeMessages.filter((m) => m.type === "START_TYPING").length, 0);
    assert.ok(ui.elements["alert-message"].textContent.includes("explicit approval"));
    assert.strictEqual(ui.elements["start-btn"].textContent, "Approve & Replace");

    // Second click is explicit approval -> replacement proceeds.
    await ui.clickStart();
    const done = await ui.waitTypingDone();
    assert.strictEqual(done, "completed");
    assert.strictEqual(content.getValue(), "print('new program')");
    assert.strictEqual(ui.elements["start-btn"].textContent, "Start");

    // Reset restores the exact content that existed before the approved replacement.
    await ui.clickReset();
    assert.strictEqual(content.getValue(), initialCode, "Reset must restore the pre-replacement baseline");

    // Without approval (checkbox unchecked), generated code is appended, never replacing existing lines.
    ui.elements["replace-existing-checkbox"].checked = false;
    await ui.clickStart();
    const done2 = await ui.waitTypingDone();
    assert.strictEqual(done2, "completed");
    assert.strictEqual(content.getValue(), `existing = 1\n\nprint('new program')`);
    await ui.clickReset();
    assert.strictEqual(content.getValue(), initialCode);
  }

  // ---------------------------------------------------------------------------
  // 5. Cancel typing at Start when editor type/content differs + Reset when editor destroyed (UI-level)
  // ---------------------------------------------------------------------------
  {
    const initialCode = "a = int(input())\nprint(a * 2)";
    const content = createSkillRackContentHarness({ initialCode });
    const ui = createIntegratedHarness({ contentHarness: content });
    await ui.wait(40);
    await ui.clickRefresh();
    ui.changeQuestion("Insert the missing lines of code so the program prints the answer.");
    ui.selectMode("fill_missing_lines");
    await ui.elements["generate-btn"].listeners.click();

    // Editor content changes before Start (user types a line).
    content.aceEditor.setValue(initialCode + "\n# changed", 1);
    await ui.clickStart();
    assert.strictEqual(content.getValue(), initialCode + "\n# changed");
    assert.strictEqual(ui.runtimeMessages.filter((m) => m.type === "START_TYPING").length, 0);
    assert.strictEqual(ui.elements["code-preview"].textContent, "");
  }

  // ---------------------------------------------------------------------------
  // 6. 600-point progress tracker from visible page text + DC/DT prep unlock/workflow
  // ---------------------------------------------------------------------------
  {
    const content = createSkillRackContentHarness({
      initialCode: "n = int(input())\nprint(n)",
      programId: "9001",
      bodyText: "SkillRack Profile\nPoints : 450\nPrograms Completed: 120\nPending Programs: 30\n"
    });
    const prepPayload = {
      topic: "Sliding Window",
      subtopics: ["Two pointers"],
      difficulty: "intermediate",
      category: "lists",
      concept_summary: "A window tracks a contiguous range.",
      concept_explanation: "Expand right, shrink left.",
      key_points: ["Maintain state incrementally"],
      common_mistakes: ["Forgetting to remove outgoing element"],
      approach_hints: ["Decide what the window state represents"],
      debugging_checklist: ["Do pointers move forward only?"],
      syntax_notes: ["Use a dict for counts"],
      debugging_feedback: [],
      sample_io: [{ input: "[2,1,5], k=2", output: "6", explanation: "Window [5,1]" }],
      similar_practice_questions: [
        {
          title: "Longest unique substring",
          topic: "Sliding Window",
          difficulty: "intermediate",
          problem_statement: "Find the longest substring without repeating characters.",
          input_format: "A string s",
          output_format: "An integer length",
          examples: [{ input: "abcabcbb", output: "3", explanation: "abc" }],
          constraints: ["0 <= len(s) <= 10^5"],
          hints: ["Use a set for the current window."]
        }
      ],
      code_syntax_valid: true,
      code_syntax_message: "Python syntax is valid.",
      prep_only_notice: "Preparation only: no complete solution is generated for the original question."
    };
    const fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/prep")) {
        return { ok: true, status: 200, json: async () => prepPayload };
      }
      if (url.endsWith("/api/v1/generate")) {
        return { ok: true, status: 200, json: async () => defaultGenerateResponse(body) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    const ui = createIntegratedHarness({ contentHarness: content, fetchResponder });
    await ui.wait(80);

    // Auto progress read from the visible SkillRack page text.
    assert.strictEqual(ui.stored.skillrackProgress.points, 450);
    assert.strictEqual(ui.stored.skillrackProgress.milestoneReached, false);
    assert.strictEqual(ui.stored.skillrackProgress.completedPrograms, 120);
    assert.strictEqual(ui.stored.skillrackProgress.pendingPrograms, 30);
    assert.strictEqual(ui.elements["progress-points-label"].textContent, "Points: 450 / 600 (75%)");
    assert.ok(ui.elements["progress-milestone-label"].textContent.includes("150 points to go"));
    assert.ok(ui.elements["progress-counts-label"].textContent.includes("Completed practice programs: 120"));
    assert.ok(ui.elements["progress-counts-label"].textContent.includes("Pending programs: 30"));
    assert.strictEqual(ui.elements["prep-btn"].disabled, true, "prep must stay locked before the milestone");
    assert.ok(ui.elements["prep-status-label"].textContent.includes("Locked"));

    // Page now shows 600 points -> milestone reached, prep unlocks automatically.
    content.setBodyText("SkillRack Profile\nPoints : 600\nPrograms Completed: 200\nPending Programs: 0\n");
    await ui.elements["skillrack-progress-refresh-btn"].listeners.click();
    await ui.wait(30);
    assert.strictEqual(ui.stored.skillrackProgress.points, 600);
    assert.strictEqual(ui.stored.skillrackProgress.milestoneReached, true);
    assert.strictEqual(ui.stored.skillrackProgress.pendingPrograms, 0);
    assert.ok(ui.elements["progress-milestone-label"].textContent.includes("REACHED"));
    assert.strictEqual(ui.elements["prep-btn"].disabled, false, "prep must unlock after the 600-point milestone");
    assert.ok(ui.elements["prep-status-label"].textContent.includes("600-point milestone detected"));
    assert.strictEqual(ui.stored.prepUnlocked, true);
    assert.strictEqual(ui.stored.prepUnlockSource, "milestone");

    // DC/DT preparation: sends question + current draft code, never receives a final answer.
    ui.changeQuestion("Find the maximum sum of a contiguous subarray of length k.");
    ui.fetchCalls.length = 0;
    await ui.elements["prep-btn"].listeners.click();
    await ui.wait(20);
    const prepCall = lastFetch(ui, "/api/v1/prep");
    assert.ok(prepCall, "Prepare Topic must call /api/v1/prep");
    assert.strictEqual(prepCall.body.question, "Find the maximum sum of a contiguous subarray of length k.");
    assert.strictEqual(prepCall.body.code, "n = int(input())\nprint(n)");
    assert.strictEqual(prepCall.body.focus, "debugging");
    assert.strictEqual("code" in prepPayload, false, "prep payload must not contain a final solution");
    assert.strictEqual(ui.elements["prep-output"].classList.contains("hidden"), false);
    const prepText = textOf(ui.elements["prep-output"]);
    assert.ok(prepText.includes("Sliding Window"));
    assert.ok(prepText.includes("A window tracks a contiguous range."));
    assert.ok(prepText.includes("Similar practice questions"));
    assert.ok(prepText.includes("Longest unique substring"));
    assert.ok(prepText.includes("Preparation only"));

    // Loading a similar practice question for practice must not auto-answer or overwrite the SkillRack editor.
    const practiceButtons = findButtons(
      ui.elements["prep-output"],
      (b) => String(b.textContent).includes("Load this practice question")
    );
    assert.strictEqual(practiceButtons.length, 1);
    const editorBefore = content.getValue();
    practiceButtons[0].listeners.click();
    await ui.wait(10);
    assert.ok(ui.elements["question-input"].value.includes("Longest unique substring"));
    assert.ok(ui.elements["question-input"].value.includes("Example Input:"));
    assert.ok(ui.elements["alert-message"].textContent.includes("Similar practice question loaded"));
    assert.strictEqual(content.getValue(), editorBefore, "loading a similar question must not type into the live editor");
    assert.strictEqual(ui.elements["code-preview"].textContent, "");
  }

  // ---------------------------------------------------------------------------
  // 7. Progress updates do not fabricate values when points are not visible
  // ---------------------------------------------------------------------------
  {
    const content = createSkillRackContentHarness({
      initialCode: "print(1)",
      programId: "9002",
      bodyText: "SkillRack Practice Question\nProgramID- 9002 SKILLRACK\nWrite a program to print 1."
    });
    const ui = createIntegratedHarness({ contentHarness: content });
    await ui.wait(80);
    assert.ok(ui.stored.skillrackProgress);
    assert.strictEqual(ui.stored.skillrackProgress.points, null);
    assert.strictEqual(ui.stored.skillrackProgress.milestoneReached, null);
    assert.strictEqual(ui.stored.skillrackProgress.available, false);
    assert.strictEqual(ui.elements["progress-points-label"].textContent, "Points: — / 600");
    assert.ok(ui.elements["progress-milestone-label"].textContent.includes("unknown") || ui.elements["progress-milestone-label"].textContent.includes("unavailable"));
    assert.strictEqual(ui.elements["prep-btn"].disabled, true, "unknown points must not unlock prep automatically");
  }

  console.log("All SkillRack safe-insertion, progress-tracker, and DC/DT prep integration tests PASSED");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});