/**
 * UI controller regression tests: generation modes, AI-assisted auto detection,
 * verification pipeline, stale-request cancellation, editor/question change
 * invalidation, Fill-in-the-Blank flow, and restart-safe Smart Keyboard handling.
 *
 * Run with: node extension/tests/test_ui_modes_and_verify.js
 */

const fs = require("fs");
const vm = require("vm");
const assert = require("assert");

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
    },
    dispatchEvent() {}
  };
}

function defaultGenerateResponse(body, overrides = {}) {
  const mode = body.mode === "auto" ? "complete_program" : body.mode;
  if (mode === "challenge_fill_blanks" || mode === "fill_in_the_blank") {
    const count = body.blank_count || 1;
    const answers = Array.from({ length: count }, (_, i) => (i === 0 ? "int(input())" : "a + 1"));
    let completed = body.challenge_template || "";
    answers.forEach((a, i) => {
      completed = completed.replace(`[[BLANK_${i}]]`, a);
    });
    return {
      code: answers.map((a, i) => `[[BLANK_${i}]] -> ${a}`).join("\n"),
      blank_answers: answers,
      completion_mode: mode,
      template_completed_code: completed,
      syntax_valid: true,
      syntax_message: "Python syntax is valid.",
      approach: "Fill the blanks.",
      explanation: "Filled every placeholder.",
      time_complexity: "O(1)",
      space_complexity: "O(1)",
      is_tested: false,
      ...overrides
    };
  }
  return {
    code: "print(1)",
    completion_mode: mode,
    syntax_valid: true,
    syntax_message: "Python syntax is valid.",
    approach: "Approach",
    explanation: "Explanation",
    time_complexity: "O(1)",
    space_complexity: "O(1)",
    insertion_row: mode === "fill_missing_lines" ? 2 : null,
    template_completed_code: null,
    corrections: [],
    debug_findings: [],
    is_tested: false,
    ...overrides
  };
}

function createUIHarness() {
  const elements = {};
  const getEl = (id) => {
    if (!elements[id]) elements[id] = createMockElement();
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
    // Configurable responders
    pingResponse: { ok: true, connected: false, editorType: "none", editorLabel: "Editor Not Detected" },
    editorStateResponse: { ok: true, code: "", cursor: { row: 0, column: 0 } },
    runtimeResponder: (msg) => {
      if (msg.type === "CHECK_BACKEND_HEALTH") return { ok: true, status: "online" };
      if (msg.type === "PING_EDITOR") return harness.pingResponse;
      if (msg.type === "GET_EDITOR_STATE") return harness.editorStateResponse;
      if (msg.type === "RESET_TYPING") {
        return { ok: true, state: "idle", typedChars: 0, totalChars: 0 };
      }
      if (msg.type === "START_TYPING") {
        return { ok: true, state: "typing", typedChars: 0, totalChars: (msg.code || "").length };
      }
      return { ok: true };
    },
    fetchResponder: async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/generate")) {
        return { ok: true, status: 200, json: async () => defaultGenerateResponse(body) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    },
    // Helpers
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
      await new Promise((r) => setTimeout(r, 5));
    },
    fireStorageChange: (changes) => {
      storageChangedListeners.forEach((fn) => fn(changes, "local"));
    },
    fireRuntimeMessage: (message) => {
      runtimeListeners.forEach((fn) => fn(message));
    },
    wait: (ms = 10) => new Promise((r) => setTimeout(r, ms))
  };

  const sandbox = {
    console,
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
      body: createMockElement(),
      getElementById: getEl,
      createElement: () => createMockElement(),
      addEventListener() {}
    },
    chrome: {
      tabs: {
        query: async () => [{ id: 101, windowId: 777, url: "http://127.0.0.1:8000/practice-editor/" }]
      },
      sidePanel: { open: async () => {} },
      runtime: {
        onMessage: {
          addListener(fn) {
            runtimeListeners.push(fn);
          }
        },
        sendMessage: async (msg) => {
          runtimeMessages.push(msg);
          return harness.runtimeResponder(msg);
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
  harness.sandbox = sandbox;

  const companionSource = fs
    .readFileSync("extension/shared/companion-ui.js", "utf8")
    .replace(/^export\s+/m, "");
  vm.runInNewContext(`${companionSource}\ninitCompanionUI({ mode: "sidepanel" });`, sandbox);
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
  // 1. Explicit code-modification modes send the editor's existing code
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    h.pingResponse = {
      ok: true,
      connected: true,
      editorType: "skillrack",
      editorLabel: "SkillRack Ace Editor",
      programId: "2735"
    };
    h.editorStateResponse = {
      ok: true,
      editorType: "skillrack",
      code: "print (fruitName)\nprint (vegetableName)\nprint (moviename)",
      cursor: { row: 2, column: 0 }
    };
    h.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/generate")) {
        return {
          ok: true,
          status: 200,
          json: async () =>
            defaultGenerateResponse(body, {
              code: "print (fruitName)\nprint (vegetableName)\nprint (movieName)",
              corrections: ["moviename -> movieName"],
              debug_findings: ["Case mismatch on variable name"]
            })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    h.changeQuestion("Correct the errors in the given Python program caused due to case sensitivity.");

    for (const mode of ["edit_existing_code", "error_correction", "debug_existing_code"]) {
      h.fetchCalls.length = 0;
      h.selectMode(mode);
      await h.elements["generate-btn"].listeners.click();
      const gen = lastFetch(h, "/api/v1/generate");
      assert.ok(gen, `${mode}: /api/v1/generate must be called`);
      assert.strictEqual(gen.body.mode, mode, `${mode}: request mode must be preserved`);
      assert.strictEqual(
        gen.body.existing_code,
        "print (fruitName)\nprint (vegetableName)\nprint (moviename)"
      );
      assert.strictEqual(h.elements["code-preview"].textContent, "print (fruitName)\nprint (vegetableName)\nprint (movieName)");
      assert.strictEqual(h.stored.completionMode, mode);
      assert.strictEqual(
        h.elements["alert-box"].classList.contains("hidden"),
        false,
        `${mode}: generation must report a status alert`
      );
    }
    // Explanation carries corrections / debug findings for those modes.
    h.selectMode("debug_existing_code");
    await h.elements["generate-btn"].listeners.click();
    assert.ok(h.elements["explanation-box"].textContent.includes("Debug findings:"));
    h.selectMode("error_correction");
    await h.elements["generate-btn"].listeners.click();
    assert.ok(h.elements["explanation-box"].textContent.includes("Corrections:"));

    // Explicit error_correction with empty editor must NOT silently downgrade
    h.editorStateResponse = { ok: true, code: "   ", cursor: { row: 0, column: 0 } };
    h.fetchCalls.length = 0;
    h.selectMode("error_correction");
    await h.elements["generate-btn"].listeners.click();
    assert.strictEqual(h.fetchCalls.length, 0, "must not call backend when no existing code for error_correction");
    assert.ok(h.elements["alert-message"].textContent.includes("No existing code found"));

    // Empty editor read error for debug mode must not call backend
    h.editorStateResponse = { ok: false, error: "Editor unreachable" };
    h.selectMode("debug_existing_code");
    await h.elements["generate-btn"].listeners.click();
    assert.strictEqual(h.fetchCalls.length, 0);
    assert.strictEqual(h.elements["alert-message"].textContent, "Editor unreachable");
  }

  // ---------------------------------------------------------------------------
  // 2. Auto mode: AI-detected mode takes precedence; keyword fallback otherwise
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    h.pingResponse = {
      ok: true,
      connected: true,
      editorType: "skillrack",
      editorLabel: "SkillRack Ace Editor",
      programId: "3001"
    };
    h.editorStateResponse = {
      ok: true,
      editorType: "skillrack",
      code: "n = int(input())\nprint(n // 2)",
      cursor: { row: 1, column: 0 }
    };
    const analysisPayload = {
      problem_title: "Broken double",
      problem_description: "Print double the input.",
      input_format: "integer",
      output_format: "integer",
      detected_mode: "debug_existing_code",
      sample_test_cases: [{ name: "basic", stdin: "4\n", expected_output: "8" }]
    };
    h.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/analyze")) {
        return { ok: true, status: 200, json: async () => analysisPayload };
      }
      if (url.endsWith("/api/v1/generate")) {
        return { ok: true, status: 200, json: async () => defaultGenerateResponse(body) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    h.selectMode("auto");
    // Vague wording that keyword heuristics cannot classify reliably; AI analysis can.
    h.changeQuestion("The program below should print double the input but it prints something else.");
    await h.elements["analyze-btn"].listeners.click();
    assert.strictEqual(h.elements["analysis-section"].classList.contains("hidden"), false);
    h.fetchCalls.length = 0;
    await h.elements["generate-btn"].listeners.click();
    const genDebug = lastFetch(h, "/api/v1/generate");
    assert.strictEqual(genDebug.body.mode, "debug_existing_code", "AI-detected mode must win over keyword fallback");
    assert.strictEqual(genDebug.body.existing_code, "n = int(input())\nprint(n // 2)");
    assert.strictEqual(genDebug.body.analysis.detected_mode, "debug_existing_code");

    // Now AI says complete_program even though wording says "missing lines": AI wins.
    analysisPayload.detected_mode = "complete_program";
    h.changeQuestion("Insert the missing lines of code needed for the task described.");
    await h.elements["analyze-btn"].listeners.click();
    h.fetchCalls.length = 0;
    await h.elements["generate-btn"].listeners.click();
    const genComplete = lastFetch(h, "/api/v1/generate");
    assert.strictEqual(genComplete.body.mode, "complete_program");
    assert.strictEqual(genComplete.body.existing_code, null);

    // Without AI analysis the keyword fallback classifies missing-line wording.
    analysisPayload.detected_mode = "uncertain";
    h.changeQuestion("Insert the missing lines of code so the program prints the answer.");
    await h.elements["analyze-btn"].listeners.click();
    h.fetchCalls.length = 0;
    await h.elements["generate-btn"].listeners.click();
    const genFallback = lastFetch(h, "/api/v1/generate");
    assert.strictEqual(genFallback.body.mode, "fill_missing_lines");
    assert.strictEqual(genFallback.body.existing_code, "n = int(input())\nprint(n // 2)");
  }

  // ---------------------------------------------------------------------------
  // 3. Fill-in-the-Blank generation + start payload
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    h.selectMode("fill_in_the_blank");
    h.changeQuestion("Fill in the 2 blanks so the program reads a number and prints one more.");
    await h.elements["generate-btn"].listeners.click();
    assert.strictEqual(h.fetchCalls.length, 0, "Fill-in-the-Blank needs the Challenge multi-blank editor");
    assert.ok(h.elements["alert-message"].textContent.includes("Fill-in-the-Blank mode requires"));

    h.pingResponse = {
      ok: true,
      connected: true,
      editorType: "skillrack_challenge",
      editorLabel: "SkillRack Challenge Editor (2 blanks)",
      programId: "11008",
      blankCount: 2
    };
    h.editorStateResponse = {
      ok: true,
      editorType: "skillrack_challenge",
      code: "a = [[BLANK_0]]\nprint([[BLANK_1]])",
      blankCount: 2,
      templateValid: true,
      cursor: { row: 0, column: 0 }
    };
    await h.clickRefresh();
    h.selectMode("auto"); // Challenge editor forces blank mode even in auto
    const question = "ProgramID- 11008 SKILLRACK\nFill in the blanks so the program prints a + 1.\n\n--- Challenge Template (2 blanks) ---\na = [[BLANK_0]]\nprint([[BLANK_1]])";
    h.changeQuestion(question);
    h.fetchCalls.length = 0;
    await h.elements["generate-btn"].listeners.click();
    const gen = lastFetch(h, "/api/v1/generate");
    assert.strictEqual(gen.body.mode, "challenge_fill_blanks");
    assert.strictEqual(gen.body.challenge_template, "a = [[BLANK_0]]\nprint([[BLANK_1]])");
    assert.strictEqual(gen.body.blank_count, 2);
    assert.ok(h.elements["code-preview"].textContent.includes("[[BLANK_0]] -> int(input())"));
    assert.strictEqual(h.stored.blankAnswers.length, 2);
    assert.strictEqual(h.stored.totalChars, "int(input())".length + "a + 1".length);

    h.runtimeMessages.length = 0;
    await h.elements["start-btn"].listeners.click();
    const startMsg = h.runtimeMessages.find((m) => m.type === "START_TYPING");
    assert.ok(startMsg, "Start must send START_TYPING");
    assert.deepStrictEqual(startMsg.blankAnswers, ["int(input())", "a + 1"]);
    assert.strictEqual("replaceExisting" in startMsg, false, "Blank answers overwrite blanks only");
    assert.strictEqual(h.elements["keyboard-status-text"].textContent, "Keyboard: Typing...");
  }

  // ---------------------------------------------------------------------------
  // 4. Verify pipeline: manual test case, AI sample analysis, improvement adopt
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    const analysisPayload = {
      problem_title: "Sum Two Numbers",
      problem_description: "Read two ints and print the sum.",
      input_format: "two lines",
      output_format: "sum",
      detected_mode: "complete_program",
      sample_test_cases: [{ name: "sample", stdin: "1\n2\n", expected_output: "3" }]
    };
    const wrongCode = "a = int(input())\nb = int(input())\nprint(a - b)";
    const fixedCode = "a = int(input())\nb = int(input())\nprint(a + b)";
    h.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/analyze")) {
        return { ok: true, status: 200, json: async () => analysisPayload };
      }
      if (url.endsWith("/api/v1/generate")) {
        return { ok: true, status: 200, json: async () => defaultGenerateResponse(body, { code: wrongCode }) };
      }
      if (url.endsWith("/api/v1/verify")) {
        const usedManual = Array.isArray(body.test_cases) && body.test_cases.length > 0;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            code: fixedCode,
            original_code: wrongCode,
            improved: true,
            attempts: 2,
            syntax_valid: true,
            syntax_message: "Python syntax is valid.",
            verified: true,
            status: "verified",
            message: usedManual ? "All 1 test case(s) passed in the controlled runner." : "All 1 test case(s) passed in the controlled runner.",
            total_cases: 1,
            passed_cases: 1,
            failed_cases: 0,
            results: [
              {
                name: "Manual test case",
                stdin: "2\n3\n",
                expected_output: "5",
                status: "passed",
                passed: true,
                actual_output: "5\n",
                stderr: "",
                execution_time_ms: 12.5
              }
            ],
            improvement_note: "The AI-proposed corrected solution was re-verified against the same test cases.",
            security_notice: "Executed in an isolated temporary subprocess with timeout and output limits."
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    h.selectMode("complete_program");
    h.changeQuestion("Read two integers from stdin and print their sum.");
    await h.elements["analyze-btn"].listeners.click();
    await h.elements["generate-btn"].listeners.click();
    assert.strictEqual(h.elements["code-preview"].textContent, wrongCode);
    assert.ok(h.elements["solution-status-badge"].textContent.includes("Not validated"));

    h.elements["test-stdin-input"].value = "2\n3\n";
    h.elements["test-expected-input"].value = "5";
    h.elements["improve-on-failure-checkbox"].checked = true;
    h.fetchCalls.length = 0;
    await h.elements["verify-btn"].listeners.click();
    const verifyCall = lastFetch(h, "/api/v1/verify");
    assert.ok(verifyCall, "Verify must call /api/v1/verify");
    assert.strictEqual(verifyCall.body.code, wrongCode);
    assert.strictEqual(verifyCall.body.improve_on_failure, true);
    assert.strictEqual(verifyCall.body.question, "Read two integers from stdin and print their sum.");
    assert.strictEqual(verifyCall.body.test_cases.length, 1);
    assert.strictEqual(verifyCall.body.test_cases[0].stdin, "2\n3\n");
    assert.strictEqual(verifyCall.body.test_cases[0].expected_output, "5");
    assert.strictEqual(verifyCall.body.analysis.problem_title, "Sum Two Numbers");

    assert.strictEqual(h.elements["code-preview"].textContent, fixedCode, "verified improved code must replace preview");
    assert.strictEqual(h.stored.generatedCode, fixedCode);
    assert.strictEqual(h.elements["solution-status-badge"].textContent, "Solution: Verified (1/1 tests)");
    assert.ok(h.elements["verify-result-banner"].textContent.includes("VERIFIED:"));
    assert.strictEqual(h.elements["verify-result-banner"].classList.contains("hidden"), false);
    assert.ok(h.elements["alert-message"].textContent.includes("AI improved the solution"));
    assert.ok(h.elements["explanation-box"].textContent.includes("AI-improved solution applied"));

    // No manual test → backend uses AI analysis sample tests; failed status is reported honestly.
    h.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/verify")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            code: body.code,
            original_code: body.code,
            improved: false,
            attempts: 1,
            syntax_valid: true,
            syntax_message: "Python syntax is valid.",
            verified: false,
            status: "failed",
            message: "0/2 test case(s) passed; 2 failed (sample, negative).",
            total_cases: 2,
            passed_cases: 0,
            failed_cases: 2,
            results: [
              { name: "sample", stdin: "1\n2\n", expected_output: "3", status: "failed", passed: false, actual_output: "-1\n", stderr: "", execution_time_ms: 8 }
            ],
            improvement_note: "AI improvement attempt failed: ai_timeout",
            security_notice: "x"
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    h.elements["test-stdin-input"].value = "";
    h.elements["test-expected-input"].value = "";
    h.elements["improve-on-failure-checkbox"].checked = false;
    await h.elements["verify-btn"].listeners.click();
    const verifyBody = lastFetch(h, "/api/v1/verify").body;
    assert.deepStrictEqual(verifyBody.test_cases, []);
    assert.strictEqual(verifyBody.analysis.problem_title, "Sum Two Numbers");
    assert.ok(h.elements["verify-result-banner"].textContent.includes("NOT VERIFIED:"));
    assert.ok(h.elements["verify-result-banner"].textContent.includes("[failed] sample"));
    assert.ok(h.elements["verify-result-banner"].textContent.includes("ai_timeout"));
    assert.ok(h.elements["solution-status-badge"].textContent.includes("Verification failed"));
  }

  // ---------------------------------------------------------------------------
  // 5. Verify for partial mode does not adopt a full-program rewrite
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    h.pingResponse = { ok: true, connected: true, editorType: "local", editorLabel: "Local Practice Editor" };
    h.editorStateResponse = { ok: true, code: "x = float(input())\ny = float(input())", cursor: { row: 1, column: 18 } };
    h.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/generate")) {
        return {
          ok: true,
          status: 200,
          json: async () =>
            defaultGenerateResponse(body, {
              code: "print(round(x + y, 3))",
              completion_mode: "fill_missing_lines",
              insertion_row: 2,
              template_completed_code: "x = float(input())\ny = float(input())\nprint(round(x + y, 3))"
            })
        };
      }
      if (url.endsWith("/api/v1/verify")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            code: "x = float(input())\ny = float(input())\nprint(round(x + y, 3))",
            original_code: body.code,
            improved: false,
            attempts: 1,
            syntax_valid: true,
            syntax_message: "Python syntax is valid.",
            verified: true,
            status: "verified",
            message: "All 1 test case(s) passed in the controlled runner.",
            total_cases: 1,
            passed_cases: 1,
            failed_cases: 0,
            results: [{ name: "Manual test case", stdin: "1.5\n2.5\n", expected_output: "4.0", status: "passed", passed: true, actual_output: "4.0\n", stderr: "", execution_time_ms: 5 }],
            improvement_note: null,
            security_notice: "x"
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    h.selectMode("fill_missing_lines");
    h.changeQuestion("Insert the missing lines of code so the program prints the rounded sum.");
    await h.elements["generate-btn"].listeners.click();
    assert.strictEqual(h.elements["code-preview"].textContent, "print(round(x + y, 3))");
    h.elements["test-stdin-input"].value = "1.5\n2.5\n";
    h.elements["test-expected-input"].value = "4.0";
    await h.elements["verify-btn"].listeners.click();
    const verifyCall = lastFetch(h, "/api/v1/verify");
    assert.strictEqual(
      verifyCall.body.code,
      "x = float(input())\ny = float(input())\nprint(round(x + y, 3))",
      "verification must run on the assembled program, not the fragment alone"
    );
    assert.strictEqual(h.elements["code-preview"].textContent, "print(round(x + y, 3))", "fragment preview preserved");
    assert.strictEqual(h.stored.generatedCode, "print(round(x + y, 3))");
    assert.ok(h.elements["verify-result-banner"].textContent.includes("VERIFIED:"));
    assert.ok(h.elements["solution-status-badge"].textContent.includes("Verified (1/1 tests)"));
  }

  // ---------------------------------------------------------------------------
  // 6. Verify with no test cases is reported as NOT execution-verified
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    h.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/generate")) {
        return { ok: true, status: 200, json: async () => defaultGenerateResponse(body, { code: "print('ok')" }) };
      }
      if (url.endsWith("/api/v1/verify")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            code: "print('ok')",
            original_code: "print('ok')",
            improved: false,
            attempts: 1,
            syntax_valid: true,
            syntax_message: "Python syntax is valid.",
            verified: false,
            status: "no_test_cases",
            message: "Python syntax is valid, but no test cases were provided, so the solution has NOT been execution-verified.",
            total_cases: 0,
            passed_cases: 0,
            failed_cases: 0,
            results: [],
            improvement_note: null,
            security_notice: "x"
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    h.selectMode("complete_program");
    h.changeQuestion("Write a Python program to print ok.");
    await h.elements["generate-btn"].listeners.click();
    await h.elements["verify-btn"].listeners.click();
    assert.ok(h.elements["verify-result-banner"].textContent.includes("NOT EXECUTION-VERIFIED"));
    assert.ok(h.elements["solution-status-badge"].textContent.includes("Not verified"));
  }

  // ---------------------------------------------------------------------------
  // 7. Stale generation responses are aborted and can never populate the next question
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    let abortCount = 0;
    let resolveFetch = null;
    let rejectFetch = null;
    let capturedSignal = null;
    h.fetchResponder = (url, opts) => {
      if (url.endsWith("/api/v1/generate")) {
        capturedSignal = opts.signal;
        return new Promise((resolve, reject) => {
          resolveFetch = resolve;
          rejectFetch = reject;
        });
      }
      return Promise.resolve({ ok: true, status: 200, json: async () => ({}) });
    };
    // Wrap fetch so abort events mark AbortError like real fetch.
    h.sandbox.fetch = (url, opts) => {
      h.fetchCalls.push({ url, body: opts && opts.body ? JSON.parse(opts.body) : null, opts });
      if (opts && opts.signal) {
        opts.signal.addEventListener("abort", () => {
          abortCount += 1;
          if (rejectFetch) {
            const err = new Error("The operation was aborted.");
            err.name = "AbortError";
            rejectFetch(err);
          }
        });
      }
      return h.fetchResponder(url, opts);
    };

    h.selectMode("complete_program");
    h.changeQuestion("Write a Python program for question A.");
    const pending = h.elements["generate-btn"].listeners.click();
    await h.wait(5);
    assert.ok(resolveFetch, "generate request must be in flight");
    h.changeQuestion("Write a Python program for question B.");
    assert.strictEqual(abortCount, 1, "changing the question must abort the in-flight generation request");
    assert.strictEqual(capturedSignal.aborted, true);
    await pending;
    await h.wait(5);
    // Even if a late response were delivered, it must be ignored; simulate by resolving now.
    if (resolveFetch) {
      resolveFetch({
        ok: true,
        status: 200,
        json: async () => defaultGenerateResponse({ mode: "complete_program" }, { code: "print('STALE_A')" })
      });
    }
    await h.wait(10);
    assert.strictEqual(h.elements["code-preview"].textContent, "", "stale response for question A must not appear");
    assert.strictEqual(h.stored.generatedCode, "");
    assert.strictEqual(h.elements["alert-box"].classList.contains("hidden") || h.elements["alert-message"].textContent !== "The operation was aborted.", true, "aborted stale request must not raise an alert");
  }

  // ---------------------------------------------------------------------------
  // 8. Editor type change resets question, analysis, code and keyboard state
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    h.pingResponse = {
      ok: true,
      connected: true,
      editorType: "skillrack",
      editorLabel: "SkillRack Ace Editor",
      programId: "2734"
    };
    h.editorStateResponse = { ok: true, code: "x = float(input())\nprint(x)", cursor: { row: 0, column: 0 } };
    h.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/generate")) {
        return { ok: true, status: 200, json: async () => defaultGenerateResponse(body, { code: "print('old')" }) };
      }
      return { ok: true, status: 200, json: async () => ({ problem_title: "T", problem_description: "D", input_format: "I", output_format: "O" }) };
    };
    await h.clickRefresh();
    h.selectMode("complete_program");
    h.changeQuestion("ProgramID- 2734 SKILLRACK\nWrite a program for 2734.");
    await h.elements["analyze-btn"].listeners.click();
    await h.elements["generate-btn"].listeners.click();
    assert.strictEqual(h.elements["code-preview"].textContent, "print('old')");

    // Same ProgramID, but editor type switches Ace -> Challenge (MFIB) editor.
    h.pingResponse = {
      ok: true,
      connected: true,
      editorType: "skillrack_challenge",
      editorLabel: "SkillRack Challenge Editor (3 blanks)",
      programId: "2734",
      blankCount: 3
    };
    await h.clickRefresh();
    assert.strictEqual(h.elements["question-input"].value, "", "old question text must be cleared on editor type change");
    assert.strictEqual(h.elements["code-preview"].textContent, "", "old generated code must be cleared on editor type change");
    assert.strictEqual(h.elements["analysis-section"].classList.contains("hidden"), true);
    assert.ok(h.elements["alert-message"].textContent.includes("Editor type changed"));
  }

  // ---------------------------------------------------------------------------
  // 9. ProgramID change detected via PING clears old question and results
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    h.pingResponse = {
      ok: true,
      connected: true,
      editorType: "skillrack",
      editorLabel: "SkillRack Ace Editor",
      programId: "11008"
    };
    h.editorStateResponse = { ok: true, code: "print(1)", cursor: { row: 0, column: 0 } };
    h.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/generate")) {
        return { ok: true, status: 200, json: async () => defaultGenerateResponse(body, { code: "print('11008')" }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    await h.clickRefresh();
    h.selectMode("complete_program");
    h.changeQuestion("ProgramID- 11008 SKILLRACK\nWrite a program.");
    await h.elements["generate-btn"].listeners.click();
    assert.strictEqual(h.elements["code-preview"].textContent, "print('11008')");

    h.pingResponse = {
      ok: true,
      connected: true,
      editorType: "skillrack",
      editorLabel: "SkillRack Ace Editor",
      programId: "11009"
    };
    await h.clickRefresh();
    assert.strictEqual(h.elements["question-input"].value, "");
    assert.strictEqual(h.elements["code-preview"].textContent, "");
    assert.strictEqual(h.stored.generatedCode, "");
    assert.ok(h.elements["alert-message"].textContent.includes("11009"));
  }

  // ---------------------------------------------------------------------------
  // 10. CHALLENGE_CHANGED_EVENT clears old question text and invalidates state
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    h.pingResponse = { ok: true, connected: true, editorType: "skillrack", editorLabel: "SkillRack Ace Editor", programId: "11008" };
    h.editorStateResponse = { ok: true, code: "print(1)", cursor: { row: 0, column: 0 } };
    h.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/generate")) {
        return { ok: true, status: 200, json: async () => defaultGenerateResponse(body, { code: "print('11008')" }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    await h.clickRefresh();
    h.selectMode("complete_program");
    h.changeQuestion("ProgramID- 11008 SKILLRACK\nWrite a program.");
    await h.elements["generate-btn"].listeners.click();
    h.pingResponse = { ok: true, connected: true, editorType: "skillrack_challenge_code", editorLabel: "SkillRack Challenge Code Editor", programId: "11009" };
    h.fireRuntimeMessage({
      type: "CHALLENGE_CHANGED_EVENT",
      programId: "11009",
      editorType: "skillrack_challenge_code",
      editorLabel: "SkillRack Challenge Code Editor"
    });
    assert.strictEqual(h.elements["question-input"].value, "", "old question must not leak into the new problem");
    assert.strictEqual(h.elements["code-preview"].textContent, "");
    assert.ok(h.elements["alert-message"].textContent.includes("11009"));
  }

  // ---------------------------------------------------------------------------
  // 11. Starting after a stopped partial session resets first (no duplicate typing)
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    h.fetchResponder = async (url, opts) => {
      const body = JSON.parse(opts.body);
      if (url.endsWith("/api/v1/generate")) {
        return { ok: true, status: 200, json: async () => defaultGenerateResponse(body, { code: "print('hello')" }) };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    h.selectMode("complete_program");
    h.changeQuestion("Write a Python program that prints hello.");
    await h.elements["generate-btn"].listeners.click();

    // Simulate content script reporting a stopped partial session.
    h.fireStorageChange({
      keyboardState: { newValue: "stopped" },
      typedChars: { newValue: 4 },
      totalChars: { newValue: 13 }
    });
    assert.strictEqual(h.elements["keyboard-status-text"].textContent, "Keyboard: Stopped");
    assert.strictEqual(h.elements["progress-label" in h.elements ? "progress-label" : "typing-progress-label"].textContent, "4 / 13 chars (31%)");
    h.runtimeMessages.length = 0;
    await h.elements["start-btn"].listeners.click();
    const types = h.runtimeMessages.map((m) => m.type);
    const resetIdx = types.indexOf("RESET_TYPING");
    const startIdx = types.indexOf("START_TYPING");
    assert.ok(resetIdx !== -1, "RESET_TYPING must run before restarting a stopped session");
    assert.ok(startIdx > resetIdx, "START_TYPING must follow RESET_TYPING");
    assert.strictEqual(h.stored.typedChars, 0, "progress resets before typing starts");

    // While paused, Start is disabled and Pause/Resume/Stop states are consistent.
    h.fireStorageChange({ keyboardState: { newValue: "paused" } });
    assert.strictEqual(h.elements["start-btn"].disabled, true);
    assert.strictEqual(h.elements["resume-btn"].disabled, false);
    assert.strictEqual(h.elements["pause-btn"].disabled, true);
    assert.strictEqual(h.elements["stop-btn"].disabled, false);
  }

  // ---------------------------------------------------------------------------
  // 12. Load Sample resets stale program identity and provides a complete sample
  // ---------------------------------------------------------------------------
  {
    const h = createUIHarness();
    await h.wait(20);
    h.pingResponse = { ok: true, connected: true, editorType: "skillrack", editorLabel: "SkillRack Ace Editor", programId: "9999" };
    await h.clickRefresh();
    assert.ok(h.elements["active-question-badge"].textContent.includes("9999"));
    await h.elements["load-sample-btn"].listeners.click();
    assert.ok(h.stored.question.includes("two numbers"));
    assert.ok(h.elements["code-preview"].textContent.includes("def two_sum"));
    assert.strictEqual(h.stored.activeProgramId, null);
    assert.strictEqual(h.stored.completionMode, "complete_program");
    assert.ok(h.elements["active-question-badge"].textContent.includes("Custom"));
    assert.strictEqual(h.stored.generatedCode, h.elements["code-preview"].textContent);
  }

  console.log("All UI mode routing, verification, stale-request, and Smart Keyboard tests PASSED");
})().catch((err) => {
  console.error(err);
  process.exit(1);
});