/**
 * Automated unit & integration tests for the SkillRack Ace Editor Adapter
 * and Smart Keyboard integration (using mocked Ace Editor instances).
 * Run with: node extension/tests/test_skillrack_adapter.js
 */

const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

function createMockAceEditor(initialValue = "", { readOnly = false } = {}) {
  let value = initialValue;
  let undoCount = 0;
  let changeEvents = 0;
  let cursor = { row: 0, column: 0 };
  let focused = false;

  const getLines = () => value.split("\n");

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
    getReadOnly: () => readOnly,
    getCursorPosition: () => ({ ...cursor }),
    focus: () => {
      focused = true;
    },
    clearSelection: () => {},
    moveCursorToPosition: (pos) => {
      cursor = { ...pos };
    },
    session: {
      getDocument: () => ({
        getLength: () => getLines().length,
        getLine: (row) => getLines()[row] ?? ""
      }),
      insert: (pos, text) => {
        const lines = getLines();
        const row = Math.max(0, Math.min(pos.row, lines.length - 1));
        const col = Math.max(0, Math.min(pos.column, lines[row].length));
        const before = lines[row].slice(0, col);
        const after = lines[row].slice(col);
        const insertedLines = String(text).split("\n");
        if (insertedLines.length === 1) {
          lines[row] = before + insertedLines[0] + after;
          cursor = { row, column: col + insertedLines[0].length };
        } else {
          const first = before + insertedLines[0];
          const middle = insertedLines.slice(1, -1);
          const last = insertedLines[insertedLines.length - 1] + after;
          lines.splice(row, 1, first, ...middle, last);
          cursor = {
            row: row + insertedLines.length - 1,
            column: insertedLines[insertedLines.length - 1].length
          };
        }
        value = lines.join("\n");
        undoCount += 1;
        changeEvents += 1;
        return { ...cursor };
      }
    },
    _meta: () => ({ undoCount, changeEvents, cursor, focused })
  };
}

function createSkillRackHarness({
  hostname = "www.skillrack.com",
  href = "https://www.skillrack.com/faces/candidate/code.xhtml?id=101",
  hasContainer = true,
  hasAceClass = true,
  aceAvailable = true,
  hasTxtCodeOnly = false,
  txtCodeInitial = "",
  initialCode = "",
  readOnly = false
} = {}) {
  let messageListener = null;
  const listeners = { pagehide: [], popstate: [], hashchange: [] };
  const bannerEl = { id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" };

  const aceContainer = hasContainer
    ? {
        id: "ctutortxtCode",
        isConnected: true,
        classList: { contains: (cls) => cls === "ace_editor" && hasAceClass },
        querySelector: (sel) => (sel === ".ace_text-input" && hasAceClass ? {} : null)
      }
    : null;

  const txtCodeEl = hasTxtCodeOnly
    ? {
        id: "txtCode",
        tagName: "TEXTAREA",
        isConnected: true,
        disabled: false,
        readOnly: false,
        value: txtCodeInitial,
        dispatched: [],
        focused: false,
        focus() {
          this.focused = true;
        },
        dispatchEvent(ev) {
          this.dispatched.push(ev.type);
        }
      }
    : null;
  const aceEditor = aceAvailable ? createMockAceEditor(initialCode, { readOnly }) : null;

  const windowObj = {
    location: {
      hostname,
      origin: `https://${hostname}`,
      href
    },
    dispatchEvent() {},
    addEventListener(ev, fn) {
      if (listeners[ev]) listeners[ev].push(fn);
    }
  };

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
      body: { dataset: {}, appendChild() {} },
      getElementById(id) {
        if (id === "pykey-visible-indicator") return bannerEl;
        if (id === "ctutortxtCode") return aceContainer;
        if (id === "txtCode") return txtCodeEl;
        return null;
      },
      querySelector(sel) {
        if (sel.includes(".ace_editor") && aceContainer && hasAceClass) return aceContainer;
        if (sel.includes("textarea") && txtCodeEl) return txtCodeEl;
        return null;
      },
      createElement() {
        return bannerEl;
      },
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
        sendMessage() {
          return Promise.resolve();
        }
      }
    }
  };

  if (aceAvailable) {
    windowObj.ace = {
      edit(id) {
        if (id !== "ctutortxtCode" || !aceContainer || aceContainer.isConnected === false) {
          throw new Error("Container not found");
        }
        return aceEditor;
      }
    };
  }

  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-adapter.js", "utf8"), sandbox);
  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), sandbox);

  return {
    windowObj,
    aceContainer,
    aceEditor,
    txtCodeEl,
    triggerEvent: (ev) => (listeners[ev] || []).forEach((fn) => fn()),
    send: (msg) =>
      messageListener
        ? new Promise((resolve) => messageListener(msg, {}, resolve))
        : Promise.resolve(null)
  };
}

(async () => {
  // 1. SkillRack Ace Editor detection
  const sr = createSkillRackHarness({ initialCode: 'print("Hello from PyKey")' });
  const pingOk = await sr.send({ type: "PING_EDITOR" });
  assert.strictEqual(pingOk.ok, true);
  assert.strictEqual(pingOk.connected, true);
  assert.strictEqual(pingOk.editorType, "skillrack");
  assert.strictEqual(pingOk.editorLabel, "SkillRack Ace Editor");

  // 2a. SkillRack pages that use a plain visible #txtCode textarea (no Ace) are now supported
  const txtOnly = createSkillRackHarness({
    hasContainer: false,
    hasAceClass: false,
    aceAvailable: false,
    hasTxtCodeOnly: true,
    txtCodeInitial: "print('existing textarea code')"
  });
  const pingTxtOnly = await txtOnly.send({ type: "PING_EDITOR" });
  assert.strictEqual(pingTxtOnly.connected, true);
  assert.strictEqual(pingTxtOnly.editorType, "skillrack_textarea");
  assert.strictEqual(pingTxtOnly.editorLabel, "SkillRack Code Editor (textarea)");
  const txtState = await txtOnly.send({ type: "GET_EDITOR_STATE" });
  assert.strictEqual(txtState.ok, true);
  assert.strictEqual(txtState.editorType, "skillrack_textarea");
  assert.strictEqual(txtState.code, "print('existing textarea code')");
  const txtStart = await txtOnly.send({
    type: "START_TYPING",
    code: "print(2)",
    speedMs: 8,
    replaceExisting: true
  });
  assert.strictEqual(txtStart.ok, true);
  for (let i = 0; i < 60; i += 1) {
    await new Promise((r) => setTimeout(r, 20));
    const st = await txtOnly.send({ type: "PING_EDITOR" });
    if (st.state === "completed") break;
  }
  assert.strictEqual(txtOnly.txtCodeEl.value, "print(2)");
  assert.ok(txtOnly.txtCodeEl.dispatched.includes("input"));
  assert.ok(txtOnly.txtCodeEl.dispatched.includes("change"));
  // Reset restores the exact original textarea baseline.
  const txtReset = await txtOnly.send({ type: "RESET_TYPING" });
  assert.strictEqual(txtReset.ok, true);
  assert.strictEqual(txtOnly.txtCodeEl.value, "print('existing textarea code')");

  // 2b. Ace container present but Ace API unavailable and no textarea fallback -> unsupported
  const noAce = createSkillRackHarness({ aceAvailable: false });
  const pingNoAce = await noAce.send({ type: "PING_EDITOR" });
  assert.strictEqual(pingNoAce.connected, false);
  assert.strictEqual(pingNoAce.editorType, "unsupported");

  // 3, 4, 5, 11. Reading existing code, inserting Python code, preserving indentation/newlines/special chars, Replace Existing Content = false
  const appendHarness = createSkillRackHarness({ initialCode: "# existing user code" });
  const pythonSnippet = [
    "def solve(nums: list[int]) -> dict[str, int]:",
    '\t"""Tab + spaces + quotes + brackets check."""',
    "    return {'count': len(nums), 'sum': sum(nums)}",
    ""
  ].join("\n");

  const startAppend = await appendHarness.send({
    type: "START_TYPING",
    code: pythonSnippet,
    speedMs: 8,
    replaceExisting: false
  });
  assert.strictEqual(startAppend.ok, true);

  // 14. Prevention of duplicate typing operations
  const dupStart = await appendHarness.send({ type: "START_TYPING", code: "x = 1", speedMs: 8 });
  assert.strictEqual(dupStart.ok, false);

  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 25));
    const st = await appendHarness.send({ type: "PING_EDITOR" });
    if (st.state === "completed") break;
  }
  const finalAppend = await appendHarness.send({ type: "PING_EDITOR" });
  assert.strictEqual(finalAppend.state, "completed");
  assert.strictEqual(
    appendHarness.aceEditor.getValue(),
    `# existing user code\n\n${pythonSnippet}`
  );
  assert.ok(appendHarness.aceEditor._meta().changeEvents > 0, "Ace change events must fire");
  assert.ok(appendHarness.aceEditor._meta().undoCount > 0, "Ace undo history must record edits");

  // 9. Reset restores initial user code without deleting it when replaceExisting is false
  const resetKeep = await appendHarness.send({ type: "RESET_TYPING" });
  assert.strictEqual(resetKeep.ok, true);
  assert.strictEqual(resetKeep.state, "idle");
  assert.strictEqual(appendHarness.aceEditor.getValue(), "# existing user code");

  // 6, 7, 8, 10, 11. Replace Existing Content = true + Start / Pause / Resume / Stop + speed modes
  for (const speedMs of [12, 28, 60, 110]) {
    const speedHarness = createSkillRackHarness({ initialCode: "old = 1" });
    const res = await speedHarness.send({
      type: "START_TYPING",
      code: "x = 1",
      speedMs,
      replaceExisting: true
    });
    assert.strictEqual(res.ok, true);
    await speedHarness.send({ type: "STOP_TYPING" });
  }

  const ctrlHarness = createSkillRackHarness({ initialCode: "old = 1" });
  await ctrlHarness.send({
    type: "START_TYPING",
    code: "for i in range(5):\n    print(i)\n",
    speedMs: 12,
    replaceExisting: true
  });
  await new Promise((r) => setTimeout(r, 40));
  const paused = await ctrlHarness.send({ type: "PAUSE_TYPING" });
  assert.strictEqual(paused.state, "paused");
  const pausedChars = paused.typedChars;
  assert.ok(pausedChars > 0, "Pause should preserve non-zero progress");

  const resumed = await ctrlHarness.send({ type: "RESUME_TYPING" });
  assert.strictEqual(resumed.state, "typing");
  await new Promise((r) => setTimeout(r, 35));
  const stopped = await ctrlHarness.send({ type: "STOP_TYPING" });
  assert.strictEqual(stopped.state, "stopped");
  const valueAtStop = ctrlHarness.aceEditor.getValue();
  await new Promise((r) => setTimeout(r, 45));
  assert.strictEqual(ctrlHarness.aceEditor.getValue(), valueAtStop, "Stop must halt further typing");

  // 12. Editor unavailable or destroyed mid-typing
  const destroyHarness = createSkillRackHarness({ initialCode: "" });
  await destroyHarness.send({
    type: "START_TYPING",
    code: "print('destroy test')",
    speedMs: 12,
    replaceExisting: true
  });
  destroyHarness.aceContainer.isConnected = false;
  await new Promise((r) => setTimeout(r, 35));
  const afterDestroy = await destroyHarness.send({ type: "PING_EDITOR" });
  assert.strictEqual(afterDestroy.state, "stopped");

  // 13. Navigation to another problem stops typing and avoids modifying new editor
  const navHarness = createSkillRackHarness({
    href: "https://www.skillrack.com/faces/candidate/code.xhtml?id=101",
    initialCode: ""
  });
  await navHarness.send({
    type: "START_TYPING",
    code: "print('problem 101 long text')",
    speedMs: 15,
    replaceExisting: true
  });
  navHarness.windowObj.location.href = "https://www.skillrack.com/faces/candidate/code.xhtml?id=102";
  navHarness.triggerEvent("popstate");
  const valueAfterNav = navHarness.aceEditor.getValue();
  await new Promise((r) => setTimeout(r, 45));
  const pingAfterNav = await navHarness.send({ type: "PING_EDITOR" });
  assert.strictEqual(pingAfterNav.state, "stopped");
  assert.strictEqual(navHarness.aceEditor.getValue(), valueAfterNav);

  // 15. Regression: Two-world bridge (ISOLATED content script <-> MAIN world page bridge)
  // Simulates Chrome MV3 where window.ace is ONLY in MAIN world and Event.detail does not cross worlds.
  const sharedAttrs = {};
  const bridgeListeners = {};
  const sharedDocElement = {
    setAttribute(k, v) {
      sharedAttrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(sharedAttrs, k) ? sharedAttrs[k] : null;
    },
    removeAttribute(k) {
      delete sharedAttrs[k];
    }
  };
  const bridgeAceContainer = {
    id: "ctutortxtCode",
    isConnected: true,
    classList: { contains: (cls) => cls === "ace_editor" },
    querySelector: () => ({})
  };
  const bridgeAceEditor = createMockAceEditor("");
  const mainWorldSandbox = {
    console,
    window: {
      ace: {
        edit: (id) => (id === "ctutortxtCode" ? bridgeAceEditor : null)
      }
    },
    document: {
      documentElement: sharedDocElement,
      getElementById: (id) => (id === "ctutortxtCode" ? bridgeAceContainer : null),
      addEventListener(ev, fn) {
        bridgeListeners[ev] = fn;
      }
    }
  };
  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-page-bridge.js", "utf8"), mainWorldSandbox);

  let isolatedMsgListener = null;
  const isolatedBanner = { id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" };
  const isolatedSandbox = {
    console,
    setTimeout,
    clearTimeout,
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    CustomEvent: class CustomEvent {
      constructor(type) {
        this.type = type;
        this.detail = undefined;
      }
    },
    window: {
      location: {
        hostname: "skillrack.com",
        origin: "https://skillrack.com",
        href: "https://skillrack.com/faces/candidate/tutorprogram.xhtml"
      },
      dispatchEvent() {},
      addEventListener() {}
    },
    document: {
      hidden: false,
      documentElement: sharedDocElement,
      body: { dataset: {}, appendChild() {} },
      getElementById: (id) => {
        if (id === "pykey-visible-indicator") return isolatedBanner;
        if (id === "ctutortxtCode") return bridgeAceContainer;
        return null;
      },
      querySelector: () => null,
      createElement: () => isolatedBanner,
      dispatchEvent(ev) {
        if (bridgeListeners[ev.type]) {
          // Strip detail to simulate Chrome's ISOLATED -> MAIN CustomEvent isolation
          bridgeListeners[ev.type]({ type: ev.type });
        }
      }
    },
    chrome: {
      runtime: {
        onMessage: { addListener: (fn) => (isolatedMsgListener = fn) },
        sendMessage: () => Promise.resolve()
      }
    }
  };
  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-adapter.js", "utf8"), isolatedSandbox);
  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), isolatedSandbox);

  const sendIsolated = (msg) => new Promise((resolve) => isolatedMsgListener(msg, {}, resolve));
  const twoWorldPing = await sendIsolated({ type: "PING_EDITOR" });
  assert.strictEqual(twoWorldPing.ok, true);
  assert.strictEqual(twoWorldPing.connected, true);
  assert.strictEqual(twoWorldPing.editorType, "skillrack");
  assert.strictEqual(twoWorldPing.editorLabel, "SkillRack Ace Editor");

  await sendIsolated({
    type: "START_TYPING",
    code: "print(42)",
    speedMs: 8,
    replaceExisting: true
  });
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 25));
    const st = await sendIsolated({ type: "PING_EDITOR" });
    if (st.state === "completed") break;
  }
  assert.strictEqual(bridgeAceEditor.getValue(), "print(42)");

  // 16. Question Extraction: valid SkillRack problem DOM, ignoring editor & hidden elements
  let currentQuestionText =
    "Program: Sum of Even Digits\nInput Format: An integer N\nOutput Format: Sum of even digits\nConstraints: 1 <= N <= 10^9\nSample Input: 2451\nSample Output: 6";
  const questionPanel = {
    id: "problemDescription",
    tagName: "DIV",
    isConnected: true,
    hidden: false,
    innerText: currentQuestionText,
    querySelector: () => null
  };
  const hiddenPanel = {
    id: "hiddenQuestion",
    tagName: "DIV",
    isConnected: true,
    hidden: true,
    innerText: "Hidden text should never be extracted.",
    querySelector: () => null
  };

  const qHarness = createSkillRackHarness({ initialCode: "" });
  const qRes = await (async () => {
    const qSandbox = {
      ...qHarness,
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
      window: qHarness.windowObj,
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
        body: { dataset: {}, appendChild() {} },
        getElementById: (id) => (id === "ctutortxtCode" ? qHarness.aceContainer : null),
        querySelector: () => null,
        querySelectorAll: (sel) => {
          if (sel.includes("problem")) return [hiddenPanel, questionPanel];
          return [];
        },
        createElement: () => ({ id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" }),
        addEventListener() {},
        dispatchEvent() {}
      },
      chrome: {
        runtime: {
          onMessage: {
            addListener(fn) {
              qSandbox._msgListener = fn;
            }
          },
          sendMessage: () => Promise.resolve()
        }
      }
    };
    vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-adapter.js", "utf8"), qSandbox);
    vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), qSandbox);
    const sendQ = (msg) => new Promise((resolve) => qSandbox._msgListener(msg, {}, resolve));

    const extracted = await sendQ({ type: "READ_QUESTION" });
    assert.strictEqual(extracted.ok, true);
    assert.ok(extracted.question.includes("Sum of Even Digits"));
    assert.ok(extracted.question.includes("Constraints: 1 <= N <= 10^9"));
    assert.ok(!extracted.question.includes("Hidden text"));

    // Page change updates extracted question and sourceUrl
    qHarness.windowObj.location.href = "https://skillrack.com/faces/candidate/tutorprogram.xhtml?id=202";
    questionPanel.innerText = "Program: Reverse String\nInput Format: A string S\nOutput Format: Reversed string";
    const extracted2 = await sendQ({ type: "READ_QUESTION" });
    assert.strictEqual(extracted2.ok, true);
    assert.ok(extracted2.question.includes("Reverse String"));
    assert.ok(extracted2.sourceUrl.includes("id=202"));

    // Empty / missing question text handled gracefully
    questionPanel.innerText = "";
    const emptyQ = await sendQ({ type: "READ_QUESTION" });
    assert.strictEqual(emptyQ.ok, false);
    assert.ok(emptyQ.error.length > 0);
    return true;
  })();
  assert.strictEqual(qRes, true);

  // 17. Confirmed SkillRack tutorprogram.xhtml layout (#codediv + lesson + ProgramID + Exercise + Execution Limit + body fallback)
  const tutorLessonText = [
    "Python Programming",
    "Python3-H001 Basics",
    "Reading input - int datatype",
    "In Python, input() reads a string and int() converts it to an integer.",
    "Example:",
    "a = int(input())",
    "print(a + 1)",
    "ProgramID- 2732 SKILLRACK",
    "Insert the missing lines of code so that the program accepts two integer values and prints their product as the output.",
    "Max Execution Time Limit: 5000 millisecs"
  ].join("\n");

  const codeDiv = {
    id: "codediv",
    tagName: "DIV",
    isConnected: true,
    children: [qHarness.aceContainer]
  };
  const saveButton = { tagName: "BUTTON", isConnected: true, innerText: "Save", textContent: "Save" };
  const runButton = { tagName: "BUTTON", isConnected: true, innerText: "Run", textContent: "Run" };
  const lessonBlock = {
    id: "tutorLessonContent",
    tagName: "DIV",
    isConnected: true,
    innerText: tutorLessonText,
    querySelector: () => null
  };
  const sharedLayout = {
    id: "mainContainer",
    tagName: "DIV",
    isConnected: true,
    children: [lessonBlock, codeDiv, saveButton, runButton],
    querySelector: (sel) => (sel.includes("codediv") || sel.includes("ctutortxtCode") ? codeDiv : null)
  };
  codeDiv.parentElement = sharedLayout;

  const tutorSandbox = {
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
      location: {
        hostname: "skillrack.com",
        origin: "https://skillrack.com",
        href: "https://skillrack.com/faces/candidate/tutorprogram.xhtml"
      },
      ace: {
        edit: (id) => (id === "ctutortxtCode" ? createMockAceEditor("a = int(input())\n") : null)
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
        innerText: `${tutorLessonText}\nSave\nRun`,
        appendChild() {}
      },
      getElementById: (id) => {
        if (id === "ctutortxtCode") return qHarness.aceContainer;
        if (id === "codediv") return codeDiv;
        return null;
      },
      querySelector: () => null,
      querySelectorAll: () => [],
      createElement: () => ({ id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" }),
      addEventListener() {},
      dispatchEvent() {}
    },
    chrome: {
      runtime: {
        onMessage: {
          addListener(fn) {
            tutorSandbox._msgListener = fn;
          }
        },
        sendMessage: () => Promise.resolve()
      }
    }
  };
  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-adapter.js", "utf8"), tutorSandbox);
  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), tutorSandbox);
  const sendTutor = (msg) => new Promise((resolve) => tutorSandbox._msgListener(msg, {}, resolve));

  const tutorRes = await sendTutor({ type: "READ_QUESTION" });
  assert.strictEqual(tutorRes.ok, true);
  assert.ok(tutorRes.question.includes("Python3-H001 Basics"));
  assert.ok(tutorRes.question.includes("Reading input - int datatype"));
  assert.ok(tutorRes.question.includes("--- Exercise ---"));
  assert.ok(tutorRes.question.includes("ProgramID- 2732 SKILLRACK"));
  assert.ok(tutorRes.question.includes("accepts two integer values and prints their product"));
  assert.ok(tutorRes.question.includes("Max Execution Time Limit: 5000 millisecs"));
  assert.ok(!/\bSave\b/.test(tutorRes.question), "Save button text must be excluded");
  assert.ok(!/\bRun\b/.test(tutorRes.question), "Run button text must be excluded");

  // Different SkillRack question + body fallback when #codediv is missing from DOM
  lessonBlock.innerText = "";
  codeDiv.parentElement = null;
  tutorSandbox.document.body.innerText = [
    "Python Programming",
    "Loops - For Loop",
    "ProgramID- 4105 SKILLRACK",
    "Write a Python program to print the first N natural numbers.",
    "Max Execution Time Limit: 3000 millisecs",
    "Save",
    "Run"
  ].join("\n");
  const fallbackRes = await sendTutor({ type: "READ_QUESTION" });
  assert.strictEqual(fallbackRes.ok, true);
  assert.ok(fallbackRes.question.includes("ProgramID- 4105 SKILLRACK"));
  assert.ok(fallbackRes.question.includes("print the first N natural numbers"));

  // Empty body and missing selectors return graceful error
  tutorSandbox.document.body.innerText = "";
  const missingRes = await sendTutor({ type: "READ_QUESTION" });
  assert.strictEqual(missingRes.ok, false);
  assert.strictEqual(missingRes.error, "No exercise question found on this SkillRack page.");

  // 18. Regression: Noise removal (account/email, Reports/Help, ui-button, Ace themes, duplicate Python3 & repeated titles)
  tutorSandbox.document.body.innerText = [
    "Reports",
    "Help",
    "Welcome Student",
    "student@example.edu",
    "Profile",
    "Python Programming",
    "Python3-H001 Basics",
    "Python3",
    "Reading input - int datatype",
    "Python3-H001 Basics",
    "Reading input - int datatype",
    "In Python, input() reads a string and int() converts it to an integer.",
    "Example:",
    "a = int(input())",
    "print(a + 1)",
    "ProgramID- 2732 SKILLRACK",
    "Insert the missing lines of code so that the program accepts two integer values and prints their product as the output.",
    "Sample Input:",
    "3",
    "4",
    "Sample Output:",
    "12",
    "Max Execution Time Limit: 5000 millisecs",
    "Python 3",
    "ui-button",
    "Ambiance",
    "Monokai",
    "Clouds",
    "Solarized Dark",
    "Save",
    "Run"
  ].join("\n");

  const cleanRes = await sendTutor({ type: "READ_QUESTION" });
  assert.strictEqual(cleanRes.ok, true);
  assert.ok(!cleanRes.question.includes("student@example.edu"), "Email must be removed");
  assert.ok(!cleanRes.question.includes("Welcome Student"), "Account welcome must be removed");
  assert.ok(!/\bReports\b/.test(cleanRes.question), "Reports nav item must be removed");
  assert.ok(!/\bHelp\b/.test(cleanRes.question), "Help nav item must be removed");
  assert.ok(!cleanRes.question.includes("ui-button"), "ui-button text must be removed");
  assert.ok(!/\b(Ambiance|Monokai|Clouds|Solarized Dark)\b/.test(cleanRes.question), "Ace themes must be removed");
  assert.ok(!/^Python\s*3$/m.test(cleanRes.question), "Standalone Python3 labels must be removed");
  assert.strictEqual(
    cleanRes.question.match(/Reading input - int datatype/g)?.length,
    1,
    "Repeated lesson title must appear only once"
  );
  assert.strictEqual(
    cleanRes.question.match(/Python3-H001 Basics/g)?.length,
    1,
    "Repeated topic heading must appear only once"
  );
  assert.ok(cleanRes.question.includes("Python Programming"));
  assert.ok(cleanRes.question.includes("In Python, input() reads a string"));
  assert.ok(cleanRes.question.includes("print(a + 1)"));
  assert.ok(cleanRes.question.includes("--- Exercise ---"));
  assert.ok(cleanRes.question.includes("ProgramID- 2732 SKILLRACK"));
  assert.ok(cleanRes.question.includes("Sample Output:\n12"));
  assert.ok(cleanRes.question.includes("Max Execution Time Limit: 5000 millisecs"));

  // 19. Smart Missing-Line Completion: GET_EDITOR_STATE & positional insertion (float addition + middle blank line)
  const floatHarness = createSkillRackHarness({
    initialCode: "x = float(input())\ny = float(input())"
  });
  const editorStateRes = await floatHarness.send({ type: "GET_EDITOR_STATE" });
  assert.strictEqual(editorStateRes.ok, true);
  assert.strictEqual(editorStateRes.code, "x = float(input())\ny = float(input())");
  assert.strictEqual(typeof editorStateRes.cursor.row, "number");

  await floatHarness.send({
    type: "START_TYPING",
    code: "print(round(x + y, 3))",
    speedMs: 8,
    replaceExisting: false,
    insertMode: "at_position",
    insertRow: 2,
    insertColumn: 0
  });
  for (let i = 0; i < 80; i++) {
    await new Promise((r) => setTimeout(r, 20));
    const st = await floatHarness.send({ type: "PING_EDITOR" });
    if (st.state === "completed") break;
  }
  assert.strictEqual(
    floatHarness.aceEditor.getValue(),
    "x = float(input())\ny = float(input())\nprint(round(x + y, 3))",
    "Float addition missing line must append cleanly without duplicating starter lines"
  );

  // Missing line in the middle (blank line at row 2)
  const midHarness = createSkillRackHarness({
    initialCode: "a = int(input())\nb = int(input())\n\nprint(ans)"
  });
  await midHarness.send({
    type: "START_TYPING",
    code: "ans = a * b",
    speedMs: 8,
    replaceExisting: false,
    insertMode: "at_position",
    insertRow: 2,
    insertColumn: 0
  });
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 20));
    const st = await midHarness.send({ type: "PING_EDITOR" });
    if (st.state === "completed") break;
  }
  assert.strictEqual(
    midHarness.aceEditor.getValue(),
    "a = int(input())\nb = int(input())\nans = a * b\nprint(ans)",
    "Missing line in middle must insert at blank row without deleting or duplicating surrounding code"
  );

  // Reset restores exact starter code
  await midHarness.send({ type: "RESET_TYPING" });
  assert.strictEqual(
    midHarness.aceEditor.getValue(),
    "a = int(input())\nb = int(input())\n\nprint(ans)"
  );

  // 20. Execution result panel exclusion & starter code inclusion
  const execResultOnlyText = [
    "Input: 5.5156, 7.5002",
    "Expected Output: 13.016",
    "Your Program Output: EOFError",
    "Traceback (most recent call last):",
    '  File "solution.py", line 2, in <module>',
    "    y = float(input())",
    "EOFError: EOF when reading a line"
  ].join("\n");

  // 20a. When ONLY execution result panel is present (question missing), reject it cleanly
  tutorSandbox.document.body.innerText = execResultOnlyText;
  const execOnlyRes = await sendTutor({ type: "READ_QUESTION" });
  assert.strictEqual(execOnlyRes.ok, false);
  assert.strictEqual(execOnlyRes.error, "No exercise question found on this SkillRack page.");

  // 20b. When exercise + starter code + execution result panel are all on the page,
  // extract exercise & starter code while excluding execution results
  tutorSandbox.document.body.innerText = [
    "Python Programming",
    "Float Addition Basics",
    "ProgramID- 3100 SKILLRACK",
    "Insert the missing lines of code to read two floats and print their sum rounded to 3 decimal places.",
    "Constraints: -1000.0 <= x, y <= 1000.0",
    "Max Execution Time Limit: 5000 millisecs",
    "",
    execResultOnlyText
  ].join("\n");
  const withExecAndStarter = await sendTutor({ type: "READ_QUESTION" });
  assert.strictEqual(withExecAndStarter.ok, true);
  assert.ok(withExecAndStarter.question.includes("Float Addition Basics"));
  assert.ok(withExecAndStarter.question.includes("ProgramID- 3100 SKILLRACK"));
  assert.ok(withExecAndStarter.question.includes("Constraints: -1000.0 <= x, y <= 1000.0"));
  assert.ok(withExecAndStarter.question.includes("--- Starter Code ---"));
  assert.ok(withExecAndStarter.question.includes("a = int(input())"));
  assert.ok(!withExecAndStarter.question.includes("Your Program Output"));
  assert.ok(!withExecAndStarter.question.includes("EOFError"));
  assert.ok(!withExecAndStarter.question.includes("Traceback"));
  assert.ok(!withExecAndStarter.question.includes("5.5156"));
  assert.strictEqual(withExecAndStarter.detectedMode, "fill_missing_lines");
  assert.ok(withExecAndStarter.starterCode.includes("a = int(input())"));

  // 21. Question-type classification (missing-line vs complete-program vs uncertain)
  assert.strictEqual(
    tutorSandbox.window.PyKeySkillRackAdapter.classifyQuestion(
      "Insert the missing lines of code to print the sum."
    ),
    "fill_missing_lines"
  );
  assert.strictEqual(
    tutorSandbox.window.PyKeySkillRackAdapter.classifyQuestion(
      "Fill in the blanks to compute factorial."
    ),
    "fill_missing_lines"
  );
  assert.strictEqual(
    tutorSandbox.window.PyKeySkillRackAdapter.classifyQuestion(
      "Write a Python program to check if N is prime."
    ),
    "complete_program"
  );
  assert.strictEqual(
    tutorSandbox.window.PyKeySkillRackAdapter.classifyQuestion(
      "Develop a program to reverse a string."
    ),
    "complete_program"
  );
  assert.strictEqual(
    tutorSandbox.window.PyKeySkillRackAdapter.classifyQuestion(
      "The following program has errors caused due to case sensitivity of Python. Edit the lines to resolve the error."
    ),
    "edit_existing_code"
  );
  assert.strictEqual(
    tutorSandbox.window.PyKeySkillRackAdapter.classifyQuestion(
      "Given N integers, output their sum."
    ),
    "uncertain"
  );

  // 22. Delayed Ace Editor initialization retry on SkillRack refresh
  let delayedReadCount = 0;
  const delayedEditor = {
    getValue: () => {
      delayedReadCount += 1;
      return delayedReadCount >= 3 ? "x = float(input())\ny = float(input())" : "";
    },
    setValue: () => {},
    getReadOnly: () => false,
    getCursorPosition: () => ({ row: 1, column: 18 }),
    focus: () => {},
    clearSelection: () => {}
  };
  tutorSandbox.window.ace = {
    edit: (id) => (id === "ctutortxtCode" ? delayedEditor : null)
  };
  const delayedState = await sendTutor({ type: "GET_EDITOR_STATE" });
  assert.strictEqual(delayedState.ok, true);
  assert.strictEqual(delayedState.code, "x = float(input())\ny = float(input())");
  assert.ok(delayedReadCount >= 3, "GET_EDITOR_STATE must retry when Ace initially returns empty");

  // 23. Regression: ace.edit('ctutortxtCode').getValue() is empty, but secondary .ace_editor holds starter code
  const emptyPrimaryAce = createMockAceEditor("");
  const secondaryStarterAce = createMockAceEditor("x = float(input())\ny = float(input())");
  const secondaryAceEl = {
    id: "secondaryAceEditor",
    isConnected: true,
    classList: { contains: (cls) => cls === "ace_editor" },
    querySelector: () => ({}),
    querySelectorAll: () => []
  };
  const multiAceContainer = {
    id: "ctutortxtCode",
    isConnected: true,
    classList: { contains: (cls) => cls === "ace_editor" },
    querySelector: () => ({}),
    querySelectorAll: () => []
  };
  const multiAceSandbox = {
    ...tutorSandbox,
    window: {
      location: {
        hostname: "skillrack.com",
        origin: "https://skillrack.com",
        href: "https://skillrack.com/faces/candidate/tutorprogram.xhtml"
      },
      ace: {
        edit: (idOrEl) => {
          if (idOrEl === "ctutortxtCode" || idOrEl === multiAceContainer) return emptyPrimaryAce;
          if (idOrEl === "secondaryAceEditor" || idOrEl === secondaryAceEl) return secondaryStarterAce;
          return null;
        }
      },
      dispatchEvent() {},
      addEventListener() {}
    },
    document: {
      ...tutorSandbox.document,
      getElementById: (id) => (id === "ctutortxtCode" ? multiAceContainer : null),
      querySelectorAll: (sel) => (sel === ".ace_editor" ? [multiAceContainer, secondaryAceEl] : [])
    },
    chrome: {
      runtime: {
        onMessage: {
          addListener(fn) {
            multiAceSandbox._msgListener = fn;
          }
        },
        sendMessage: () => Promise.resolve()
      }
    }
  };
  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-adapter.js", "utf8"), multiAceSandbox);
  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), multiAceSandbox);
  const sendMultiAce = (msg) => new Promise((resolve) => multiAceSandbox._msgListener(msg, {}, resolve));
  const multiState = await sendMultiAce({ type: "GET_EDITOR_STATE" });
  assert.strictEqual(multiState.ok, true);
  assert.strictEqual(multiState.code, "x = float(input())\ny = float(input())");

  // 24. Regression: ace.edit('ctutortxtCode').getValue() is empty, but .ace_text-layer .ace_line has visible lines
  multiAceContainer.querySelectorAll = (sel) =>
    sel === ".ace_text-layer .ace_line"
      ? [{ innerText: "x = float(input())" }, { innerText: "y = float(input())" }]
      : [];
  multiAceSandbox.document.querySelectorAll = (sel) => (sel === ".ace_editor" ? [multiAceContainer] : []);
  const layerState = await sendMultiAce({ type: "GET_EDITOR_STATE" });
  assert.strictEqual(layerState.ok, true);
  assert.strictEqual(layerState.code, "x = float(input())\ny = float(input())");

  // 25. Regression: el.env.editor takes precedence over empty ace.edit(id)
  multiAceContainer.env = { editor: createMockAceEditor("a = int(input())\nb = int(input())") };
  const envState = await sendMultiAce({ type: "GET_EDITOR_STATE" });
  assert.strictEqual(envState.ok, true);
  assert.strictEqual(envState.code, "a = int(input())\nb = int(input())");

  console.log("All SkillRack Ace Editor adapter tests PASSED");
})();
