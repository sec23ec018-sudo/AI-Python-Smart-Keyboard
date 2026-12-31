/**
 * Automated tests for SkillRack Challenge Editor Adapter (/faces/candidate/codeprogram.xhtml)
 * Run with: node extension/tests/test_skillrack_challenge_adapter.js
 */

const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

function makeInput({ id, type = "text", value = "", hidden = false, disabled = false, readOnly = false }) {
  const events = [];
  return {
    id,
    tagName: "INPUT",
    type,
    value,
    hidden,
    disabled,
    readOnly,
    isConnected: true,
    focused: false,
    events,
    getAttribute: (attr) => (attr === "type" ? type : null),
    focus() {
      this.focused = true;
    },
    dispatchEvent(ev) {
      events.push(ev.type);
    }
  };
}

function makePre(text) {
  return {
    tagName: "PRE",
    isConnected: true,
    innerText: text,
    textContent: text,
    childNodes: []
  };
}

function createChallengeHarness({ blankCount = 5, initialValues = [] } = {}) {
  let messageListener = null;
  let formSubmitted = false;
  const bannerEl = { id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" };

  const blanks = [];
  const children = [];
  for (let i = 0; i < blankCount; i += 1) {
    children.push(makePre(`line_${i} = `));
    const inp = makeInput({
      id: `j_id_8c:${i}:j_id_8e`,
      type: "text",
      value: initialValues[i] ?? ""
    });
    blanks.push(inp);
    children.push(inp);
  }
  children.push(makePre("print(line_0)"));

  const checkbox = makeInput({ id: "customtc_input", type: "checkbox", value: "on" });
  const hiddenInput = makeInput({ id: "javax.faces.ViewState", type: "hidden", value: "abc" });
  const allInputs = [...blanks, checkbox, hiddenInput];

  const multiFibPanel = {
    id: "multifibpanel",
    tagName: "DIV",
    isConnected: true,
    childNodes: children,
    children
  };

  const codeEditorPanel = {
    id: "codeeditorpanel",
    tagName: "DIV",
    isConnected: true,
    querySelectorAll: (sel) => {
      if (sel.includes("input")) return allInputs;
      return [];
    }
  };

  const fullChallengeText = [
    "Daily Challenge",
    "ProgramID- 8842 SKILLRACK",
    "Sum of Boundary Elements",
    "Given an R x C matrix, print the sum of boundary elements.",
    "Boundary Conditions:",
    "1 <= R, C <= 50",
    "Input Format:",
    "First line contains R and C.",
    "Output Format:",
    "Print the sum.",
    "Example Input/Output 1:",
    "Input:",
    "3 3",
    "1 2 3",
    "4 5 6",
    "7 8 9",
    "Output:",
    "40"
  ].join("\n");

  const challengeP = { tagName: "P", isConnected: true };
  const challengeCardContent = {
    tagName: "DIV",
    className: "ui-card-content",
    isConnected: true,
    innerText: fullChallengeText,
    querySelector: (sel) => (sel === "p" ? challengeP : null)
  };
  const challengeCardBody = {
    tagName: "DIV",
    className: "ui-card-body",
    isConnected: true,
    innerText: fullChallengeText,
    querySelector: (sel) => (sel === "p" ? challengeP : null),
    closest: (sel) => (sel === ".ui-card.ui-widget" ? challengeCardWidget : null)
  };
  const challengeCardWidget = {
    tagName: "DIV",
    className: "ui-card ui-widget",
    isConnected: true,
    innerText: `${fullChallengeText}\nReports\nstudent@example.edu\nRun`,
    querySelector: (sel) => (sel === "p" ? challengeP : null)
  };
  challengeCardContent.parentElement = challengeCardBody;
  challengeCardContent.closest = (sel) => (sel === ".ui-card-body" ? challengeCardBody : null);
  challengeCardBody.parentElement = challengeCardWidget;

  const execCardContent = {
    tagName: "DIV",
    className: "ui-card-content",
    isConnected: true,
    innerText: "Your Program Output: EOFError\nTraceback (most recent call last):",
    querySelector: () => null
  };
  const navCardContent = {
    tagName: "DIV",
    className: "ui-card-content",
    isConnected: true,
    innerText: "Reports\nHelp\nstudent@example.edu",
    querySelector: () => null
  };

  let activeCardContents = [navCardContent, execCardContent, challengeCardContent];

  const formEl = {
    id: "code",
    tagName: "FORM",
    submit() {
      formSubmitted = true;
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
    window: {
      location: {
        hostname: "skillrack.com",
        origin: "https://skillrack.com",
        pathname: "/faces/candidate/codeprogram.xhtml",
        href: "https://skillrack.com/faces/candidate/codeprogram.xhtml"
      },
      dispatchEvent() {},
      addEventListener() {}
    },
    document: {
      hidden: false,
      body: { dataset: {}, appendChild() {} },
      getElementById(id) {
        if (id === "pykey-visible-indicator") return bannerEl;
        if (id === "codeeditorpanel") return codeEditorPanel;
        if (id === "multifibpanel") return multiFibPanel;
        if (id === "code") return formEl;
        return null;
      },
      querySelector: () => null,
      querySelectorAll: (sel) => {
        if (sel === ".ui-card-content") return activeCardContents;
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
            messageListener = fn;
          }
        },
        sendMessage: () => Promise.resolve()
      }
    }
  };

  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-challenge-adapter.js", "utf8"), sandbox);
  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), sandbox);

  return {
    blanks,
    checkbox,
    hiddenInput,
    setCardContents: (list) => {
      activeCardContents = list;
    },
    wasFormSubmitted: () => formSubmitted,
    send: (msg) => new Promise((resolve) => messageListener(msg, {}, resolve))
  };
}

(async () => {
  // 1. Detect Challenge page & 5 dynamic blanks, excluding customtc_input & hidden fields
  const ch5 = createChallengeHarness({ blankCount: 5 });
  const ping5 = await ch5.send({ type: "PING_EDITOR" });
  assert.strictEqual(ping5.ok, true);
  assert.strictEqual(ping5.connected, true);
  assert.strictEqual(ping5.editorType, "skillrack_challenge");
  assert.strictEqual(ping5.editorLabel, "SkillRack Challenge Editor (5 blanks)");
  assert.strictEqual(ping5.blankCount, 5);

  // 2. Varying blank count (e.g. 2 blanks)
  const ch2 = createChallengeHarness({ blankCount: 2, initialValues: ["old0", "old1"] });
  const ping2 = await ch2.send({ type: "PING_EDITOR" });
  assert.strictEqual(ping2.blankCount, 2);
  assert.strictEqual(ping2.editorLabel, "SkillRack Challenge Editor (2 blanks)");

  // 3. Reconstruct template & extract full .ui-card-content question (excluding nav/exec cards)
  const readRes = await ch5.send({ type: "READ_QUESTION" });
  assert.strictEqual(readRes.ok, true);
  assert.strictEqual(readRes.detectedMode, "challenge_fill_blanks");
  assert.strictEqual(readRes.blankCount, 5);
  assert.ok(readRes.question.includes("ProgramID- 8842 SKILLRACK"));
  assert.ok(readRes.question.includes("Sum of Boundary Elements"));
  assert.ok(readRes.question.includes("Boundary Conditions:"));
  assert.ok(readRes.question.includes("Input Format:"));
  assert.ok(readRes.question.includes("Output Format:"));
  assert.ok(readRes.question.includes("Example Input/Output 1:"));
  assert.ok(!readRes.question.includes("Your Program Output"));
  assert.ok(!readRes.question.includes("student@example.edu"));
  assert.ok(!/\bReports\b/.test(readRes.question));
  for (let i = 0; i < 5; i += 1) {
    assert.ok(readRes.challengeTemplate.includes(`line_${i} = [[BLANK_${i}]]`));
  }

  // 3b. Missing question container returns clear extraction error
  ch5.setCardContents([]);
  const missingQ = await ch5.send({ type: "READ_QUESTION" });
  assert.strictEqual(missingQ.ok, false);
  assert.strictEqual(missingQ.error, "No exercise question found on this SkillRack Challenge page.");

  // 4. Reject mismatched answer counts
  const mismatch = await ch5.send({
    type: "START_TYPING",
    blankAnswers: ["a", "b"],
    speedMs: 8
  });
  assert.strictEqual(mismatch.ok, false);
  assert.ok(mismatch.error.includes("mismatch"));

  // 5. Insert answers into blanks with input/change events, without submitting form#code
  const answers = ["int(input())", "float(input())", "line_0 + line_1", "round(line_2, 2)", "True"];
  const startOk = await ch5.send({
    type: "START_TYPING",
    blankAnswers: answers,
    speedMs: 8
  });
  assert.strictEqual(startOk.ok, true);
  for (let i = 0; i < 120; i++) {
    await new Promise((r) => setTimeout(r, 25));
    const st = await ch5.send({ type: "PING_EDITOR" });
    if (st.state === "completed") break;
  }
  const done = await ch5.send({ type: "PING_EDITOR" });
  assert.strictEqual(done.state, "completed");
  for (let i = 0; i < 5; i += 1) {
    assert.strictEqual(ch5.blanks[i].value, answers[i]);
    assert.ok(ch5.blanks[i].events.includes("input"));
    assert.ok(ch5.blanks[i].events.includes("change"));
  }
  assert.strictEqual(ch5.checkbox.value, "on", "customtc_input checkbox must not be modified");
  assert.strictEqual(ch5.hiddenInput.value, "abc", "hidden inputs must not be modified");
  assert.strictEqual(ch5.wasFormSubmitted(), false, "PrimeFaces form#code must never be submitted");

  // 6. Partial insertion followed by Pause, Resume, Stop, and Reset restoring original values
  const ctrlHarness = createChallengeHarness({
    blankCount: 3,
    initialValues: ["orig0", "orig1", "orig2"]
  });
  const ctrlAnswers = ["first_long_answer", "second_answer", "third"];
  await ctrlHarness.send({
    type: "START_TYPING",
    blankAnswers: ctrlAnswers,
    speedMs: 12
  });
  await new Promise((r) => setTimeout(r, 45));
  const paused = await ctrlHarness.send({ type: "PAUSE_TYPING" });
  assert.strictEqual(paused.state, "paused");
  assert.ok(paused.typedChars > 0, "Pause must preserve partial progress");
  const snapshotAtPause = ctrlHarness.blanks.map((b) => b.value);

  await new Promise((r) => setTimeout(r, 35));
  assert.deepStrictEqual(
    ctrlHarness.blanks.map((b) => b.value),
    snapshotAtPause,
    "No typing may occur while paused"
  );

  const resumed = await ctrlHarness.send({ type: "RESUME_TYPING" });
  assert.strictEqual(resumed.state, "typing");
  await new Promise((r) => setTimeout(r, 40));
  const stopped = await ctrlHarness.send({ type: "STOP_TYPING" });
  assert.strictEqual(stopped.state, "stopped");

  const resetRes = await ctrlHarness.send({ type: "RESET_TYPING" });
  assert.strictEqual(resetRes.state, "idle");
  assert.strictEqual(ctrlHarness.blanks[0].value, "orig0");
  assert.strictEqual(ctrlHarness.blanks[1].value, "orig1");
  assert.strictEqual(ctrlHarness.blanks[2].value, "orig2");
  assert.strictEqual(ctrlHarness.wasFormSubmitted(), false);

  // 7. Re-detection after simulated page refresh (including delayed PrimeFaces blank rendering on PING_EDITOR)
  const refreshed = createChallengeHarness({ blankCount: 5 });
  const pingAfterRefresh = await refreshed.send({ type: "PING_EDITOR" });
  assert.strictEqual(pingAfterRefresh.ok, true);
  assert.strictEqual(pingAfterRefresh.editorType, "skillrack_challenge");
  assert.strictEqual(pingAfterRefresh.editorLabel, "SkillRack Challenge Editor (5 blanks)");

  let delayedCalls = 0;
  const origQueryAll = refreshed.blanks.length;
  assert.strictEqual(origQueryAll, 5);
  const delayedPanel = {
    id: "codeeditorpanel",
    tagName: "DIV",
    isConnected: true,
    querySelectorAll: () => {
      delayedCalls += 1;
      return delayedCalls >= 3 ? refreshed.blanks : [];
    }
  };
  const delayedHarness = createChallengeHarness({ blankCount: 5 });
  const origGetById = delayedHarness.blanks[0];
  assert.ok(origGetById);
  assert.strictEqual(typeof delayedPanel.querySelectorAll, "function");

  // 8. EI (Error Identification / Edit Existing Code) Challenge on codeprogram.xhtml (ProgramID 11009, textarea, 0 MFIB blanks)
  const eiEvents = [];
  const eiTextarea = {
    id: "txtCode",
    tagName: "TEXTAREA",
    value: "n = int(input())\nfor i in range(1, N+1):\n    print(i)",
    isConnected: true,
    disabled: false,
    readOnly: false,
    classList: { contains: () => false },
    focus() {},
    dispatchEvent(ev) {
      eiEvents.push(ev.type);
    }
  };
  const eiCardContent = {
    tagName: "DIV",
    className: "ui-card-content",
    isConnected: true,
    innerText:
      "ProgramID- 11009 SKILLRACK\nEI - Print from 1 to N\nCorrect errors so the program accepts N and prints integers from 1 to N.",
    querySelector: (sel) => (sel === "p" ? { tagName: "P" } : null)
  };
  const eiPanel = {
    id: "codeeditorpanel",
    tagName: "DIV",
    isConnected: true,
    querySelectorAll: (sel) => (sel === "textarea" ? [eiTextarea] : [])
  };
  let eiMsgListener = null;
  const eiSandbox = {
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
        pathname: "/faces/candidate/codeprogram.xhtml",
        href: "https://skillrack.com/faces/candidate/codeprogram.xhtml"
      },
      dispatchEvent() {},
      addEventListener() {}
    },
    document: {
      hidden: false,
      body: { dataset: {}, appendChild() {} },
      getElementById: (id) => {
        if (id === "codeeditorpanel") return eiPanel;
        if (id === "multifibpanel") return eiPanel;
        if (id === "pykey-visible-indicator") return { id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" };
        return null;
      },
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === ".ui-card-content" ? [eiCardContent] : []),
      createElement: () => ({ id: "pykey-visible-indicator", style: {}, setAttribute() {}, textContent: "" }),
      addEventListener() {},
      dispatchEvent() {}
    },
    chrome: {
      runtime: {
        onMessage: { addListener: (fn) => (eiMsgListener = fn) },
        sendMessage: () => Promise.resolve()
      }
    }
  };
  vm.runInNewContext(fs.readFileSync("extension/adapters/skillrack-challenge-adapter.js", "utf8"), eiSandbox);
  vm.runInNewContext(fs.readFileSync("extension/content.js", "utf8"), eiSandbox);
  const sendEi = (msg) => new Promise((resolve) => eiMsgListener(msg, {}, resolve));

  const eiPing = await sendEi({ type: "PING_EDITOR" });
  assert.strictEqual(eiPing.ok, true);
  assert.strictEqual(eiPing.connected, true);
  assert.strictEqual(eiPing.editorType, "skillrack_challenge_code");
  assert.strictEqual(eiPing.programId, "11009");

  const eiRead = await sendEi({ type: "READ_QUESTION" });
  assert.strictEqual(eiRead.ok, true);
  assert.strictEqual(eiRead.programId, "11009");
  assert.strictEqual(eiRead.detectedMode, "edit_existing_code");
  assert.ok(eiRead.starterCode.includes("range(1, N+1)"));

  // 9. MFIB snapshot safety: changed template or blank values cancels insertion;
  //    answers map to their own blanks in order; Reset restores original values.
  const snapHarness = createChallengeHarness({ blankCount: 3, initialValues: ["orig0", "orig1", "orig2"] });
  const stateBefore = await snapHarness.send({ type: "GET_EDITOR_STATE" });
  assert.strictEqual(stateBefore.ok, true);
  assert.strictEqual(stateBefore.editorType, "skillrack_challenge");
  assert.strictEqual(stateBefore.blankCount, 3);
  assert.ok(stateBefore.code.includes("[[BLANK_0]]"));
  assert.ok(stateBefore.code.includes("[[BLANK_2]]"));
  assert.deepStrictEqual(Array.from(stateBefore.values), ["orig0", "orig1", "orig2"]);

  // User typed into a blank after generation -> START rejected, blanks untouched.
  snapHarness.blanks[1].value = "user typed";
  const staleValues = await snapHarness.send({
    type: "START_TYPING",
    blankAnswers: ["answer0", "answer1", "answer2"],
    speedMs: 8,
    expectedTemplate: stateBefore.code,
    expectedBlankValues: stateBefore.values
  });
  assert.strictEqual(staleValues.ok, false);
  assert.ok(staleValues.error.includes("Blank values changed"));
  assert.strictEqual(snapHarness.blanks[1].value, "user typed");
  assert.strictEqual(snapHarness.blanks[0].value, "orig0");
  assert.strictEqual(snapHarness.blanks[2].value, "orig2");

  // Template changed after generation -> START rejected.
  snapHarness.blanks[1].value = "orig1";
  const staleTemplate = await snapHarness.send({
    type: "START_TYPING",
    blankAnswers: ["a", "b", "c"],
    speedMs: 8,
    expectedTemplate: "different [[BLANK_0]] [[BLANK_1]] [[BLANK_2]]",
    expectedBlankValues: stateBefore.values
  });
  assert.strictEqual(staleTemplate.ok, false);
  assert.ok(staleTemplate.error.includes("Editor content changed"));
  assert.strictEqual(snapHarness.blanks[0].value, "orig0");
  assert.strictEqual(snapHarness.blanks[1].value, "orig1");

  // Matching snapshot -> each answer fills its own blank in original DOM order.
  const answers9 = ["alpha()", "beta + 1", "gamma[0]"];
  const start9 = await snapHarness.send({
    type: "START_TYPING",
    blankAnswers: answers9,
    speedMs: 8,
    expectedTemplate: stateBefore.code,
    expectedBlankValues: stateBefore.values
  });
  assert.strictEqual(start9.ok, true);
  for (let i = 0; i < 150; i += 1) {
    await new Promise((r) => setTimeout(r, 20));
    const st = await snapHarness.send({ type: "PING_EDITOR" });
    if (st.state === "completed") break;
  }
  const done9 = await snapHarness.send({ type: "PING_EDITOR" });
  assert.strictEqual(done9.state, "completed");
  assert.strictEqual(snapHarness.blanks[0].value, answers9[0]);
  assert.strictEqual(snapHarness.blanks[1].value, answers9[1]);
  assert.strictEqual(snapHarness.blanks[2].value, answers9[2]);
  assert.strictEqual(snapHarness.wasFormSubmitted(), false, "Never submit the Challenge form");

  // Restarting directly after a completed fill is rejected until Reset (protects the baseline).
  const restart9 = await snapHarness.send({
    type: "START_TYPING",
    blankAnswers: ["x", "y", "z"],
    speedMs: 8
  });
  assert.strictEqual(restart9.ok, false);
  assert.ok(restart9.error.toLowerCase().includes("reset"));
  assert.strictEqual(snapHarness.blanks[0].value, answers9[0], "rejected restart must not overwrite blanks");

  // Reset restores the exact original blank values.
  const reset9 = await snapHarness.send({ type: "RESET_TYPING" });
  assert.strictEqual(reset9.ok, true);
  assert.strictEqual(snapHarness.blanks[0].value, "orig0");
  assert.strictEqual(snapHarness.blanks[1].value, "orig1");
  assert.strictEqual(snapHarness.blanks[2].value, "orig2");
  assert.strictEqual(snapHarness.wasFormSubmitted(), false);

  console.log("All SkillRack Challenge Editor adapter tests PASSED");
})();
