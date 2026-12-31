/**
 * PyKey Companion — SkillRack Challenge Editor Adapter (/faces/candidate/codeprogram.xhtml)
 *
 * Detects SkillRack's multi-blank Challenge editor (`#codeeditorpanel` + `#multifibpanel`
 * inside `form#code`), extracts surrounding `<pre>` code fragments and answer blanks in
 * original DOM order, and updates answer inputs safely without clicking Run/Submit or
 * submitting the PrimeFaces form.
 */

(() => {
  const CHALLENGE_PATH_RE = /\/faces\/candidate\/codeprogram\.xhtml/i;
  const BRIDGE_EVENT = "pykey:skillrack-bridge-req";
  const REQUEST_ATTR = "data-pykey-skillrack-req";
  const RESULT_ATTR = "data-pykey-skillrack-res";
  // Narrow allowlist of SkillRack ACE editor container ids owned by this adapter.
  // The confirmed Challenge/EI editor is #ctracktxtCode; #ctutortxtCode is kept for
  // Challenge renders that reuse the tutor editor id.
  const CHALLENGE_ACE_CONTAINER_IDS = ["ctracktxtCode", "ctutortxtCode"];

  function isElementHidden(el) {
    if (!el || el.isConnected === false) return true;
    if (el.hidden) return true;
    if (el.style && (el.style.display === "none" || el.style.visibility === "hidden")) {
      return true;
    }
    if (typeof window.getComputedStyle === "function") {
      try {
        const cs = window.getComputedStyle(el);
        if (cs && (cs.display === "none" || cs.visibility === "hidden")) {
          return true;
        }
      } catch {
        // Ignore computed style errors in minimal DOM environments.
      }
    }
    return false;
  }

  function isAnswerBlankInput(el) {
    if (!el || el.isConnected === false) return false;
    const tag = String(el.tagName || "").toUpperCase();
    if (tag !== "INPUT") return false;
    if (el.id === "customtc_input") return false;
    const type = String(el.type || el.getAttribute?.("type") || "text").toLowerCase();
    if (type !== "text") return false;
    if (el.disabled || el.readOnly) return false;
    if (isElementHidden(el)) return false;
    return true;
  }

  function findEditorPanel() {
    const direct =
      document.getElementById("codeeditorpanel") ||
      document.getElementById("multifibpanel") ||
      document.getElementById("code");
    if (direct) return direct;
    if (typeof document.querySelector === "function") {
      try {
        return document.querySelector(
          "form#code, [id*='editorpanel' i], [id*='codeeditor' i], [id*='answerpanel' i]"
        );
      } catch {
        return null;
      }
    }
    return null;
  }

  function findChallengePanel() {
    return document.getElementById("multifibpanel") || findEditorPanel();
  }

  function getAnswerBlanks(panel = findEditorPanel()) {
    const searchRoots = [];
    if (panel) searchRoots.push(panel);
    const multifib = document.getElementById("multifibpanel");
    if (multifib && !searchRoots.includes(multifib)) searchRoots.push(multifib);
    const formEl = document.getElementById("code");
    if (formEl && !searchRoots.includes(formEl)) searchRoots.push(formEl);

    for (const root of searchRoots) {
      if (!root || typeof root.querySelectorAll !== "function") continue;
      const candidates = root.querySelectorAll('input[type="text"], input:not([type])');
      const blanks = [];
      for (let i = 0; i < candidates.length; i += 1) {
        if (isAnswerBlankInput(candidates[i])) {
          blanks.push(candidates[i]);
        }
      }
      if (blanks.length > 0) {
        return blanks;
      }
    }
    return [];
  }

  function reconstructChallengeTemplate(blanks) {
    const root = findChallengePanel();
    if (!root || blanks.length === 0) {
      return { ok: false, template: "", blankCount: 0 };
    }

    const blankIndexMap = new Map();
    blanks.forEach((inputEl, idx) => blankIndexMap.set(inputEl, idx));

    const parts = [];
    const visited = new Set();

    function walk(node) {
      if (!node || visited.has(node)) return;
      visited.add(node);

      if (blankIndexMap.has(node)) {
        const idx = blankIndexMap.get(node);
        parts.push(`[[BLANK_${idx}]]`);
        return;
      }

      const tag = String(node.tagName || "").toUpperCase();
      if (tag === "SCRIPT" || tag === "STYLE" || tag === "BUTTON" || isElementHidden(node)) {
        return;
      }

      if (tag === "PRE") {
        // Check if this <pre> contains any blank inputs as descendants
        const children = node.childNodes || node.children;
        const hasChildNodes = children && children.length > 0;
        if (hasChildNodes) {
          for (let i = 0; i < children.length; i += 1) {
            walk(children[i]);
          }
        } else {
          const text = String(node.innerText ?? node.textContent ?? "");
          if (text) parts.push(text);
        }
        return;
      }

      if (node.nodeType === 3) {
        const t = String(node.nodeValue ?? node.textContent ?? "");
        if (t.trim()) parts.push(t);
        return;
      }

      const children = node.childNodes || node.children;
      if (children && children.length > 0) {
        for (let i = 0; i < children.length; i += 1) {
          walk(children[i]);
        }
        if (tag === "DIV" || tag === "P" || tag === "TR") {
          parts.push("\n");
        }
      } else if (typeof node.innerText === "string" && node.innerText.trim()) {
        parts.push(node.innerText);
      }
    }

    walk(root);

    const template = parts
      .join("")
      .replace(/\r\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    // Ensure every blank placeholder appears in order
    const allPresent = blanks.every((_, idx) => template.includes(`[[BLANK_${idx}]]`));
    if (!allPresent) {
      return { ok: false, template: "", blankCount: blanks.length };
    }

    return {
      ok: true,
      template,
      blankCount: blanks.length
    };
  }

  function extractChallengeQuestionText() {
    const EXCLUDED_LINE_RE =
      /^(ui-button|save|run|compile|submit|reset|clear|custom\s*test\s*case|logout|sign\s*out|reports|help|courses|profile|account|my\s*profile|theme)$/i;
    const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

    const isIgnored = (el) => {
      if (!el || isElementHidden(el)) return true;
      const id = String(el.id || "").toLowerCase();
      const cls = String(el.className || "").toLowerCase();
      const tag = String(el.tagName || "").toUpperCase();
      if (
        id === "codeeditorpanel" ||
        id === "multifibpanel" ||
        id === "code" ||
        id === "customtc_input" ||
        id === "pykey-visible-indicator" ||
        /\b(navbar|menubar|toolbar|footer|header|sidebar|account|profile|ui-menubar|ui-menu)\b/.test(
          `${id} ${cls}`
        ) ||
        tag === "SCRIPT" ||
        tag === "STYLE" ||
        tag === "BUTTON" ||
        tag === "INPUT" ||
        tag === "SELECT" ||
        tag === "TEXTAREA" ||
        tag === "NAV" ||
        tag === "HEADER" ||
        tag === "FOOTER"
      ) {
        return true;
      }
      return false;
    };

    const cleanCardText = (raw) =>
      String(raw || "")
        .replace(/\r\n/g, "\n")
        .split("\n")
        .map((l) => l.trimEnd())
        .filter((l) => {
          const t = l.trim();
          if (!t) return true;
          if (EXCLUDED_LINE_RE.test(t) || EMAIL_RE.test(t)) return false;
          return true;
        })
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();

    const scoreChallengeCard = (text, { hasParagraph = false, fromUiCard = false } = {}) => {
      if (!text || text.length < 25 || text.length > 20000) return -1;
      const hasExecutionOnly =
        /\b(your\s+program\s+output|traceback\s*\(most\s+recent\s+call\s+last\)|eoferror)\b/i.test(
          text
        ) && !/\b(program\s*id|boundary\s*conditions?|input\s*format|output\s*format)\b/i.test(text);
      if (hasExecutionOnly) return -1;

      const signals = [
        /\bprogram\s*id\b/i,
        /\bboundary\s*conditions?\b/i,
        /\binput\s*format\b/i,
        /\boutput\s*format\b/i,
        /\bexample\s*input\b/i,
        /\bexample\s*output\b/i,
        /\bconstraints?\b/i
      ];
      let signalCount = 0;
      for (const re of signals) {
        if (re.test(text)) signalCount += 1;
      }
      if (signalCount === 0 && !fromUiCard) return -1;
      if (signalCount === 0 && !hasParagraph) return -1;

      let score = signalCount * 20 + Math.min(text.length, 2500) / 50;
      if (fromUiCard) score += 25;
      if (hasParagraph) score += 15;
      return score;
    };

    const candidates = [];
    const seen = new Set();

    const considerElement = (el, { fromUiCard = false } = {}) => {
      if (!el || seen.has(el) || isIgnored(el)) return;
      if (el.querySelector?.("#codeeditorpanel, #multifibpanel, form#code")) return;
      seen.add(el);

      const hasParagraph = Boolean(el.querySelector?.("p"));
      const text = cleanCardText(el.innerText ?? el.textContent ?? "");
      const score = scoreChallengeCard(text, { hasParagraph, fromUiCard });
      if (score > 0) {
        candidates.push({ text, score });
      }
    };

    if (typeof document.querySelectorAll === "function") {
      // 1. Primary confirmed SkillRack Challenge card structure: .ui-card-content (inside .ui-card-body / .ui-card.ui-widget)
      const cardContents = document.querySelectorAll(".ui-card-content");
      for (let i = 0; i < cardContents.length; i += 1) {
        const contentEl = cardContents[i];
        if (isIgnored(contentEl)) continue;
        // Prefer full .ui-card-body or .ui-card.ui-widget if it wraps title + .ui-card-content without editor panels
        const cardBody = contentEl.closest?.(".ui-card-body") || contentEl.parentElement;
        const cardWidget = cardBody?.closest?.(".ui-card.ui-widget") || cardBody?.parentElement;
        if (
          cardWidget &&
          !isIgnored(cardWidget) &&
          !cardWidget.querySelector?.("#codeeditorpanel, #multifibpanel, form#code")
        ) {
          considerElement(cardWidget, { fromUiCard: true });
        } else if (
          cardBody &&
          !isIgnored(cardBody) &&
          !cardBody.querySelector?.("#codeeditorpanel, #multifibpanel, form#code")
        ) {
          considerElement(cardBody, { fromUiCard: true });
        } else {
          considerElement(contentEl, { fromUiCard: true });
        }
      }

      // 2. Fallback semantic selectors (if .ui-card-content is absent)
      if (candidates.length === 0) {
        const fallbackSelectors = [
          '[id*="question" i]',
          '[id*="problem" i]',
          '[id*="desc" i]',
          '[id*="statement" i]',
          ".ui-panel-content",
          ".card-body"
        ];
        for (const sel of fallbackSelectors) {
          try {
            const list = document.querySelectorAll(sel);
            for (let i = 0; i < list.length; i += 1) {
              considerElement(list[i], { fromUiCard: false });
            }
          } catch {
            // Ignore selector errors in minimal DOM environments.
          }
        }
      }
    }

    if (candidates.length === 0) {
      return "";
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0].text;
  }

  function writeBlankValue(inputEl, value) {
    if (!isAnswerBlankInput(inputEl)) return false;
    inputEl.value = String(value ?? "");
    inputEl.dispatchEvent(new Event("input", { bubbles: true }));
    inputEl.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  }

  function isChallengePageUrl() {
    const href = String(window.location.href || "");
    const path = String(window.location.pathname || "");
    return CHALLENGE_PATH_RE.test(path) || CHALLENGE_PATH_RE.test(href);
  }

  function extractProgramId() {
    const cardContents =
      typeof document.querySelectorAll === "function"
        ? document.querySelectorAll(".ui-card-content")
        : [];
    for (let i = 0; i < cardContents.length; i += 1) {
      const txt = String(cardContents[i].innerText ?? cardContents[i].textContent ?? "");
      const m = txt.match(/\bProgramID\s*[-:]\s*(\d+)/i);
      if (m) return m[1];
    }
    const bodyTxt = String(document.body?.innerText || "");
    const bodyMatch = bodyTxt.match(/\bProgramID\s*[-:]\s*(\d+)/i);
    return bodyMatch ? bodyMatch[1] : null;
  }

  function findChallengeCodeTextarea(panel = findEditorPanel()) {
    const roots = [];
    if (panel) roots.push(panel);
    const formEl = document.getElementById("code");
    if (formEl && !roots.includes(formEl)) roots.push(formEl);
    for (const preferredId of ["txtCode", "txtProgram", "txtAnswer"]) {
      const el = document.getElementById(preferredId);
      if (el && !roots.includes(el)) roots.push(el);
    }

    for (const root of roots) {
      if (!root || typeof root.querySelectorAll !== "function") continue;
      let areas = [];
      try {
        areas = root.querySelectorAll("textarea");
      } catch {
        areas = [];
      }
      for (let i = 0; i < (areas ? areas.length : 0); i += 1) {
        const ta = areas[i];
        if (!ta || ta.isConnected === false || ta.disabled || ta.readOnly) continue;
        if (isElementHidden(ta)) continue;
        if (ta.classList?.contains("ace_text-input")) continue;
        if (ta.closest?.(".ace_editor")) continue;
        const token = `${ta.id || ""} ${ta.className || ""} ${ta.getAttribute?.("name") || ""}`.toLowerCase();
        if (/(comment|feedback|search|custom|testcase|test_case)/.test(token)) continue;
        return ta;
      }
    }
    for (const preferredId of ["txtCode", "txtProgram", "txtAnswer"]) {
      const el = document.getElementById(preferredId);
      if (!el || el.isConnected === false) continue;
      if (String(el.tagName || "").toUpperCase() !== "TEXTAREA") continue;
      if (el.disabled || el.readOnly || isElementHidden(el)) continue;
      if (el.classList?.contains("ace_text-input")) continue;
      return el;
    }
    return null;
  }

  function writeTextareaValue(el, text) {
    el.value = String(text ?? "");
    try {
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    } catch {
      // Ignore event dispatch errors in minimal DOM environments.
    }
    return true;
  }

  function hasAceEditorMarker(el) {
    if (!el) return false;
    const cls = String(el.className || "");
    const classTokens = cls.split(/\s+/);
    return Boolean(
      el.classList?.contains("ace_editor") ||
        classTokens.includes("ace_editor") ||
        el.querySelector?.(".ace_text-input")
    );
  }

  /**
   * Find the Challenge/EI Ace Editor container using its real SkillRack element id
   * (`#ctracktxtCode`, confirmed live on /faces/candidate/codeprogram.xhtml) or the
   * tutor id fallback. No plain textarea is required.
   */
  function findChallengeAceContainer() {
    for (const id of CHALLENGE_ACE_CONTAINER_IDS) {
      const el = document.getElementById(id);
      if (!el || el.isConnected === false) continue;
      if (!hasAceEditorMarker(el)) continue;
      if (isElementHidden(el)) continue;
      return el;
    }
    return null;
  }

  /**
   * Synchronous, narrowly scoped bridge to the MAIN-world Ace instance. The isolated
   * content script never assumes `window.ace` is directly accessible; it posts a
   * serialized request (validated by allowlist in skillrack-page-bridge.js) and reads
   * the serialized response from the document element.
   */
  function callAceBridge(payload) {
    const root = document.documentElement;
    if (!root || typeof root.setAttribute !== "function" || typeof document.dispatchEvent !== "function") {
      return { ok: false, reason: "bridge_unavailable" };
    }
    try {
      root.removeAttribute(RESULT_ATTR);
      root.setAttribute(REQUEST_ATTR, JSON.stringify(payload));
      document.dispatchEvent(new Event(BRIDGE_EVENT));
      const raw = root.getAttribute(RESULT_ATTR);
      root.removeAttribute(REQUEST_ATTR);
      root.removeAttribute(RESULT_ATTR);
      if (!raw) {
        return { ok: false, reason: "bridge_no_response" };
      }
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object"
        ? parsed
        : { ok: false, reason: "bridge_invalid_response" };
    } catch {
      try {
        root.removeAttribute(REQUEST_ATTR);
        root.removeAttribute(RESULT_ATTR);
      } catch {
        // Ignore cleanup errors.
      }
      return { ok: false, reason: "bridge_dispatch_failed" };
    }
  }

  function extractChallengeQuestionForStarterCode(starterCode) {
    let questionText = extractChallengeQuestionText();
    if (
      !questionText &&
      window.PyKeySkillRackAdapter &&
      typeof window.PyKeySkillRackAdapter.extractQuestion === "function"
    ) {
      try {
        const fallback = window.PyKeySkillRackAdapter.extractQuestion();
        if (fallback && fallback.ok && fallback.question) {
          questionText = String(fallback.question).split(/---\s*Starter Code\s*---/i)[0].trim();
        }
      } catch {
        // Ignore fallback extraction errors.
      }
    }
    if (!questionText) {
      return {
        ok: false,
        error: "No exercise question found on this SkillRack Challenge page."
      };
    }
    const hasEditSignal =
      /\b(ei\s*[-:]|edit\s+the\s+lines?|resolve\s+(the\s+)?errors?|correct\s+(the\s+(given\s+)?)?(program|code|errors?)|fix\s+(the\s+)?(errors?|bugs?)|debug\s+the\s+(program|code))/i.test(
        questionText
      );
    const detectedMode = hasEditSignal
      ? "edit_existing_code"
      : starterCode.trim()
        ? "fill_missing_lines"
        : "complete_program";
    const combined = starterCode.trim()
      ? `${questionText}\n\n--- Starter Code ---\n${starterCode}`
      : questionText;
    return {
      ok: true,
      question: combined,
      starterCode,
      programId: extractProgramId(),
      detectedMode,
      sourceUrl: window.location.href || "",
      charCount: combined.length
    };
  }

  function createChallengeAceAdapter(aceContainer, containerId) {
    const initialPathname = String(window.location.pathname || "");
    const adapter = {
      type: "skillrack_challenge_ace",
      label: "SkillRack Challenge Ace Editor",
      editorId: containerId,
      isEditable() {
        if (String(window.location.pathname || "") !== initialPathname) return false;
        if (!aceContainer || aceContainer.isConnected === false) return false;
        const current = document.getElementById(containerId);
        if (!current || current !== aceContainer) return false;
        const probe = callAceBridge({ action: "probe", containerId });
        return Boolean(probe.ok && !probe.readOnly);
      },
      getValue() {
        const res = callAceBridge({ action: "getValue", containerId });
        return res.ok ? String(res.value ?? "") : "";
      },
      getState() {
        const res = callAceBridge({ action: "getState", containerId });
        if (!res.ok) {
          return { value: "", cursor: { row: 0, column: 0 } };
        }
        return {
          value: String(res.value ?? ""),
          cursor:
            res.cursor && typeof res.cursor.row === "number"
              ? res.cursor
              : { row: 0, column: 0 }
        };
      },
      setValue(text) {
        return Boolean(
          callAceBridge({ action: "setValue", containerId, value: String(text ?? ""), cursorPos: -1 }).ok
        );
      },
      replaceLines(startRow, endRow, text) {
        return callAceBridge({ action: "replaceLines", containerId, startRow, endRow, text });
      },
      insertAt(pos, text) {
        return callAceBridge({
          action: "insertAt",
          containerId,
          row: typeof pos?.row === "number" ? pos.row : undefined,
          column: typeof pos?.column === "number" ? pos.column : undefined,
          text: String(text ?? "")
        });
      },
      appendText(text) {
        return Boolean(
          callAceBridge({ action: "appendText", containerId, text: String(text ?? "") }).ok
        );
      },
      focus() {
        try {
          if (!document.hidden) {
            callAceBridge({ action: "focus", containerId });
          }
        } catch {
          // Ignore focus errors.
        }
      },
      extractQuestion() {
        return extractChallengeQuestionForStarterCode(adapter.getValue().trimEnd());
      }
    };
    return adapter;
  }

  function detect() {
    const editorPanel = findEditorPanel();
    const challengePanel = findChallengePanel();
    const urlMatches = isChallengePageUrl();
    const blanks = editorPanel ? getAnswerBlanks(editorPanel) : [];
    const challengePageContext =
      urlMatches ||
      Boolean(
        document.getElementById("multifibpanel") ||
          document.getElementById("codeeditorpanel") ||
          document.getElementById("code")
      );
    const aceContainer =
      blanks.length === 0 && challengePageContext ? findChallengeAceContainer() : null;
    const aceContainerId = aceContainer ? String(aceContainer.id || "") : "";
    let aceProbe = null;
    if (aceContainer && aceContainerId) {
      aceProbe = callAceBridge({ action: "probe", containerId: aceContainerId });
    }
    const aceSupported = Boolean(aceProbe && aceProbe.ok && !aceProbe.readOnly);
    const codeTextarea = blanks.length === 0 ? findChallengeCodeTextarea(editorPanel) : null;

    console.debug("[PyKey Challenge Adapter] detect:", {
      urlMatches,
      pathname: String(window.location.pathname || ""),
      hasEditorPanel: Boolean(editorPanel),
      hasChallengePanel: Boolean(challengePanel),
      blankCount: blanks.length,
      hasAceContainer: Boolean(aceContainer),
      aceContainerId,
      aceProbeOk: Boolean(aceProbe && aceProbe.ok),
      aceReadOnly: Boolean(aceProbe && aceProbe.readOnly),
      hasCodeTextarea: Boolean(codeTextarea)
    });

    if (!urlMatches && !editorPanel && !challengePanel) {
      return null;
    }

    // Challenge/EI pages render an Ace Editor (#ctracktxtCode) instead of a plain textarea.
    // MFIB (blanks > 0) always wins; Ace is checked before the textarea fallback.
    if (blanks.length === 0 && aceSupported && aceContainer && aceContainerId) {
      const aceAdapter = createChallengeAceAdapter(aceContainer, aceContainerId);
      return {
        connected: true,
        editorType: "skillrack_challenge_ace",
        editorLabel: aceAdapter.label,
        editorId: aceContainerId,
        programId: extractProgramId(),
        adapter: aceAdapter
      };
    }

    if (blanks.length === 0 && codeTextarea) {
      const initialPathname = String(window.location.pathname || "");
      const taAdapter = {
        type: "skillrack_challenge_code",
        label: "SkillRack Challenge Code Editor",
        isEditable() {
          if (String(window.location.pathname || "") !== initialPathname) return false;
          return Boolean(
            codeTextarea &&
              codeTextarea.isConnected !== false &&
              !codeTextarea.disabled &&
              !codeTextarea.readOnly
          );
        },
        getValue() {
          return String(codeTextarea.value ?? "");
        },
        setValue(text) {
          return writeTextareaValue(codeTextarea, text);
        },
        replaceLines(startRow, endRow, text) {
          const lines = String(codeTextarea.value ?? "").split("\n");
          const toInt = (v, fallback) => (typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : fallback);
          let start = toInt(startRow, 0);
          let end = toInt(endRow, start);
          start = Math.max(0, Math.min(start, lines.length));
          end = Math.max(start, Math.min(end, lines.length));
          const replacement = String(text ?? "") === "" ? [] : String(text).split("\n");
          lines.splice(start, end - start, ...replacement);
          writeTextareaValue(codeTextarea, lines.join("\n"));
          return { ok: true, cursor: { row: start, column: 0 } };
        },
        insertAt(pos, text) {
          const lines = String(codeTextarea.value ?? "").split("\n");
          let row = typeof pos?.row === "number" ? pos.row : lines.length - 1;
          let column = typeof pos?.column === "number" ? pos.column : 0;
          if (row >= lines.length) {
            if (lines[lines.length - 1].length > 0) {
              lines.push("");
              row = lines.length - 1;
            } else {
              row = lines.length - 1;
            }
            column = 0;
          }
          row = Math.max(0, Math.min(row, lines.length - 1));
          const line = lines[row];
          column = Math.max(0, Math.min(column, line.length));
          const before = line.slice(0, column);
          const after = line.slice(column);
          const inserted = String(text ?? "").split("\n");
          let cursor;
          if (inserted.length === 1) {
            lines[row] = before + inserted[0] + after;
            cursor = { row, column: column + inserted[0].length };
          } else {
            const first = before + inserted[0];
            const middle = inserted.slice(1, -1);
            const last = inserted[inserted.length - 1] + after;
            lines.splice(row, 1, first, ...middle, last);
            cursor = { row: row + inserted.length - 1, column: inserted[inserted.length - 1].length };
          }
          writeTextareaValue(codeTextarea, lines.join("\n"));
          return { ok: true, cursor };
        },
        appendText(text) {
          writeTextareaValue(codeTextarea, String(codeTextarea.value ?? "") + String(text ?? ""));
          return true;
        },
        getState() {
          const value = String(codeTextarea.value ?? "");
          let row = 0;
          let column = 0;
          if (typeof codeTextarea.selectionStart === "number") {
            const before = value.slice(0, codeTextarea.selectionStart);
            const parts = before.split("\n");
            row = parts.length - 1;
            column = parts[parts.length - 1].length;
          }
          return {
            value,
            cursor: { row, column }
          };
        },
        focus() {
          try {
            if (!document.hidden && typeof codeTextarea.focus === "function") {
              codeTextarea.focus({ preventScroll: true });
            }
          } catch {
            // Ignore focus errors.
          }
        },
        extractQuestion() {
          return extractChallengeQuestionForStarterCode(String(codeTextarea.value ?? "").trimEnd());
        }
      };

      return {
        connected: true,
        editorType: "skillrack_challenge_code",
        editorLabel: taAdapter.label,
        programId: extractProgramId(),
        adapter: taAdapter
      };
    }

    if (!editorPanel || !challengePanel || blanks.length === 0) {
      const unsupportedReason = aceContainer
        ? aceProbe && aceProbe.ok && aceProbe.readOnly
          ? "editor_readonly"
          : aceProbe && aceProbe.reason
            ? String(aceProbe.reason)
            : "ace_probe_failed"
        : "no_supported_editor";
      return urlMatches
        ? {
            connected: false,
            editorType: "unsupported",
            editorLabel: "Unsupported Editor",
            programId: extractProgramId(),
            adapter: null,
            reason: unsupportedReason
          }
        : null;
    }

    const initialPathname = String(window.location.pathname || "");
    const adapter = {
      type: "skillrack_challenge",
      label: `SkillRack Challenge Editor (${blanks.length} blank${blanks.length === 1 ? "" : "s"})`,
      isEditable() {
        if (String(window.location.pathname || "") !== initialPathname) return false;
        const currentBlanks = getAnswerBlanks();
        return currentBlanks.length > 0;
      },
      getBlankCount() {
        return getAnswerBlanks().length;
      },
      getValue() {
        const currentBlanks = getAnswerBlanks();
        return reconstructChallengeTemplate(currentBlanks).template;
      },
      getValues() {
        return getAnswerBlanks().map((el) => String(el.value ?? ""));
      },
      getState() {
        const currentBlanks = getAnswerBlanks();
        const reconstructed = reconstructChallengeTemplate(currentBlanks);
        return {
          value: reconstructed.template,
          values: currentBlanks.map((el) => String(el.value ?? "")),
          blankCount: currentBlanks.length,
          templateValid: reconstructed.ok,
          cursor: { row: 0, column: 0 }
        };
      },
      setBlankValue(index, text) {
        const currentBlanks = getAnswerBlanks();
        if (index < 0 || index >= currentBlanks.length) return false;
        return writeBlankValue(currentBlanks[index], text);
      },
      restoreValues(values) {
        const currentBlanks = getAnswerBlanks();
        if (!Array.isArray(values)) return false;
        let ok = true;
        for (let i = 0; i < Math.min(currentBlanks.length, values.length); i += 1) {
          if (!writeBlankValue(currentBlanks[i], values[i])) {
            ok = false;
          }
        }
        return ok;
      },
      focus() {
        const currentBlanks = getAnswerBlanks();
        if (!document.hidden && currentBlanks[0] && typeof currentBlanks[0].focus === "function") {
          try {
            currentBlanks[0].focus({ preventScroll: true });
          } catch {
            // Ignore focus errors.
          }
        }
      },
      extractQuestion() {
        const currentBlanks = getAnswerBlanks();
        const reconstructed = reconstructChallengeTemplate(currentBlanks);
        if (!reconstructed.ok) {
          return {
            ok: false,
            error: "Unable to map Challenge blanks and code fragments on this page."
          };
        }
        const questionText = extractChallengeQuestionText();
        if (!questionText) {
          return {
            ok: false,
            error: "No exercise question found on this SkillRack Challenge page."
          };
        }
        const combined = `${questionText}\n\n--- Challenge Template (${reconstructed.blankCount} blanks) ---\n${reconstructed.template}`;
        return {
          ok: true,
          question: combined,
          challengeTemplate: reconstructed.template,
          blankCount: reconstructed.blankCount,
          programId: extractProgramId(),
          detectedMode: "challenge_fill_blanks",
          sourceUrl: window.location.href || "",
          charCount: combined.length
        };
      }
    };

    return {
      connected: true,
      editorType: "skillrack_challenge",
      editorLabel: adapter.label,
      blankCount: blanks.length,
      programId: extractProgramId(),
      adapter
    };
  }

  window.PyKeySkillRackChallengeAdapter = {
    detect,
    getAnswerBlanks,
    reconstructChallengeTemplate
  };
})();
