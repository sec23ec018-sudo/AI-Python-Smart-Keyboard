/**
 * PyKey Companion — SkillRack Ace Editor Adapter
 *
 * Detects the SkillRack Ace Editor (`#ctutortxtCode`) and performs all read,
 * insert, replace, and focus operations via Ace Editor's API—either directly
 * (when `window.ace` is present in the same realm, e.g. unit tests) or via
 * the synchronous MAIN-world bridge (`skillrack-page-bridge.js`).
 */

(() => {
  const BRIDGE_EVENT = "pykey:skillrack-bridge-req";
  const REQUEST_ATTR = "data-pykey-skillrack-req";
  const RESULT_ATTR = "data-pykey-skillrack-res";
  const CONTAINER_ID = "ctutortxtCode";

  function callBridge(payload) {
    // Direct realm access (e.g. Node.js vm tests with mocked window.ace)
    if (typeof window.ace !== "undefined" && typeof window.ace.edit === "function") {
      return callDirectAce(payload);
    }

    // Isolated-world -> MAIN-world synchronous bridge via DOM attributes
    try {
      document.documentElement.removeAttribute(RESULT_ATTR);
      document.documentElement.setAttribute(REQUEST_ATTR, JSON.stringify(payload));
      document.dispatchEvent(new Event(BRIDGE_EVENT));
      const raw = document.documentElement.getAttribute(RESULT_ATTR);
      document.documentElement.removeAttribute(REQUEST_ATTR);
      document.documentElement.removeAttribute(RESULT_ATTR);
      if (!raw) {
        return { ok: false, reason: "bridge_no_response" };
      }
      return JSON.parse(raw);
    } catch {
      return { ok: false, reason: "bridge_dispatch_failed" };
    }
  }

  function readAceTextLayer(el) {
    if (!el || typeof el.querySelectorAll !== "function") return "";
    const lines = el.querySelectorAll(".ace_text-layer .ace_line");
    if (!lines || lines.length === 0) return "";
    const out = [];
    for (let i = 0; i < lines.length; i += 1) {
      const text = String(lines[i].innerText ?? lines[i].textContent ?? "").replace(/\u00a0/g, " ");
      out.push(text.replace(/\r?\n$/, ""));
    }
    const joined = out.join("\n").trimEnd();
    return joined.trim() ? joined : "";
  }

  function resolveEditorFromElement(el) {
    if (!el || el.isConnected === false) return null;
    if (el.env && el.env.editor && typeof el.env.editor.getValue === "function") {
      return el.env.editor;
    }
    if (typeof window.ace !== "undefined" && typeof window.ace.edit === "function") {
      const candidates = [];
      if (el.id) candidates.push(el.id);
      candidates.push(el);
      for (const target of candidates) {
        try {
          const ed = window.ace.edit(target);
          if (ed && typeof ed.getValue === "function" && typeof ed.setValue === "function") {
            return ed;
          }
        } catch {
          // Try the next lookup form (id string vs element reference).
        }
      }
    }
    return null;
  }

  function findAceContainer() {
    const primary = document.getElementById(CONTAINER_ID);
    if (primary && primary.isConnected !== false) {
      return primary;
    }
    if (typeof document.querySelectorAll === "function") {
      let nodes = [];
      try {
        nodes = document.querySelectorAll(".ace_editor");
      } catch {
        nodes = [];
      }
      for (let i = 0; i < (nodes ? nodes.length : 0); i += 1) {
        const node = nodes[i];
        if (!node || node.isConnected === false || isElementHidden(node)) continue;
        const hasMarker =
          node.classList?.contains("ace_editor") || Boolean(node.querySelector?.(".ace_text-input"));
        if (!hasMarker) continue;
        if (resolveEditorFromElement(node)) {
          return node;
        }
      }
    }
    return null;
  }

  function findSkillRackTextarea() {
    const preferredIds = ["txtCode", "txtProgram", "txtAnswer", "codeEditor", "sourceCode", "txtSource"];
    const candidates = [];
    for (const id of preferredIds) {
      const el = document.getElementById(id);
      if (el) candidates.push(el);
    }
    if (candidates.length === 0 && typeof document.querySelectorAll === "function") {
      let areas = [];
      try {
        areas = document.querySelectorAll("textarea");
      } catch {
        areas = [];
      }
      for (let i = 0; i < (areas ? areas.length : 0); i += 1) {
        const area = areas[i];
        if (!area || area.isConnected === false) continue;
        const id = String(area.id || "");
        const cls = String(area.className || "");
        const nameAttr = String(area.getAttribute?.("name") || "");
        const aria = String(area.getAttribute?.("aria-label") || "");
        const placeholder = String(area.getAttribute?.("placeholder") || "");
        const token = `${id} ${cls} ${nameAttr} ${aria} ${placeholder}`.toLowerCase();
        if (/(comment|feedback|search|custom|test\s*case)/.test(token)) continue;
        const looksLikeCodeEditor =
          /(code|editor|program|answer|solution|source)/.test(token) ||
          Boolean(area.closest?.("#codediv, #codeeditorpanel, #code, .editor, [id*='editor' i]"));
        if (looksLikeCodeEditor) candidates.push(area);
      }
    }
    for (const el of candidates) {
      if (!el || el.isConnected === false) continue;
      const tag = String(el.tagName || "").toUpperCase();
      if (tag !== "TEXTAREA") continue;
      if (el.disabled || el.readOnly) continue;
      if (el.classList?.contains("ace_text-input")) continue;
      if (el.closest?.(".ace_editor")) continue;
      if (isElementHidden(el)) continue;
      return el;
    }
    return null;
  }

  function createTextareaAdapter(el) {
    const initialPathname = String(window.location.pathname || "");
    function writeValue(text) {
      el.value = String(text ?? "");
      try {
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      } catch {
        // Ignore event dispatch failures in minimal environments.
      }
      return true;
    }
    return {
      type: "skillrack_textarea",
      label: "SkillRack Code Editor (textarea)",
      isEditable() {
        if (String(window.location.pathname || "") !== initialPathname) return false;
        return Boolean(el && el.isConnected !== false && !el.disabled && !el.readOnly);
      },
      getValue() {
        return String(el.value ?? "");
      },
      setValue(text) {
        return writeValue(text);
      },
      insertAt(pos, text) {
        const lines = String(el.value ?? "").split("\n");
        let row = typeof pos?.row === "number" ? pos.row : lines.length - 1;
        let column = typeof pos?.column === "number" ? pos.column : 0;
        if (row >= lines.length) {
          if (lines[lines.length - 1].length > 0) {
            lines.push("");
            row = lines.length - 1;
            column = 0;
          } else {
            row = lines.length - 1;
            column = 0;
          }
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
        writeValue(lines.join("\n"));
        return { ok: true, cursor };
      },
      replaceLines(startRow, endRow, text) {
        const lines = String(el.value ?? "").split("\n");
        const toInt = (v, fallback) => (typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : fallback);
        let start = toInt(startRow, 0);
        let end = toInt(endRow, start);
        start = Math.max(0, Math.min(start, lines.length));
        end = Math.max(start, Math.min(end, lines.length));
        const replacement = String(text ?? "") === "" ? [] : String(text).split("\n");
        lines.splice(start, end - start, ...replacement);
        writeValue(lines.join("\n"));
        return { ok: true, cursor: { row: start, column: 0 } };
      },
      appendText(text) {
        writeValue(String(el.value ?? "") + String(text ?? ""));
        return true;
      },
      getState() {
        const value = String(el.value ?? "");
        let row = 0;
        let column = 0;
        if (typeof el.selectionStart === "number") {
          const before = value.slice(0, el.selectionStart);
          const parts = before.split("\n");
          row = parts.length - 1;
          column = parts[parts.length - 1].length;
        }
        return { value, cursor: { row, column } };
      },
      focus() {
        try {
          if (!document.hidden && typeof el.focus === "function") {
            el.focus({ preventScroll: true });
          }
        } catch {
          // Ignore focus failures.
        }
      },
      extractQuestion
    };
  }

  function applyLineReplace(editor, req) {
    if (!editor.session || typeof editor.session.replace !== "function" || !editor.session.getDocument) {
      return { ok: false, reason: "no_session_replace" };
    }
    let doc;
    try {
      doc = editor.session.getDocument();
    } catch {
      return { ok: false, reason: "no_document" };
    }
    const lineCount = Math.max(1, Number(doc.getLength()) || 1);
    const toInt = (v, fallback) => (typeof v === "number" && Number.isFinite(v) ? Math.floor(v) : fallback);
    let start = toInt(req.startRow, 0);
    let end = toInt(req.endRow, start);
    start = Math.max(0, Math.min(start, lineCount));
    end = Math.max(start, Math.min(end, lineCount));
    const text = String(req.text ?? "");
    const replacement = text === "" ? [] : text.split("\n");

    let range;
    let insertText;
    if (replacement.length === 0) {
      if (start === end) {
        return { ok: true, cursor: null };
      }
      if (start === 0 && end >= lineCount) {
        editor.setValue("", -1);
        return { ok: true, cursor: { row: 0, column: 0 } };
      }
      if (end >= lineCount) {
        range = {
          start: { row: start - 1, column: String(doc.getLine(start - 1) ?? "").length },
          end: { row: lineCount - 1, column: String(doc.getLine(lineCount - 1) ?? "").length }
        };
      } else {
        range = { start: { row: start, column: 0 }, end: { row: end, column: 0 } };
      }
      insertText = "";
    } else if (start === end) {
      if (start >= lineCount) {
        const lastRow = lineCount - 1;
        const lastLen = String(doc.getLine(lastRow) ?? "").length;
        if (lastLen > 0) {
          range = { start: { row: lastRow, column: lastLen }, end: { row: lastRow, column: lastLen } };
          insertText = "\n" + replacement.join("\n");
        } else {
          range = { start: { row: lastRow, column: 0 }, end: { row: lastRow, column: 0 } };
          insertText = replacement.join("\n") + "\n";
        }
      } else {
        range = { start: { row: start, column: 0 }, end: { row: start, column: 0 } };
        insertText = replacement.join("\n") + "\n";
      }
    } else {
      const endLineRow = end - 1;
      range = {
        start: { row: start, column: 0 },
        end: { row: endLineRow, column: String(doc.getLine(endLineRow) ?? "").length }
      };
      insertText = replacement.join("\n");
    }

    let nextPos = null;
    try {
      nextPos = editor.session.replace(range, insertText);
    } catch {
      return { ok: false, reason: "replace_failed" };
    }
    const cursor =
      nextPos && typeof nextPos.row === "number" && typeof nextPos.column === "number"
        ? { row: nextPos.row, column: nextPos.column }
        : null;
    if (cursor && typeof editor.moveCursorToPosition === "function") {
      editor.moveCursorToPosition(cursor);
    }
    if (typeof editor.clearSelection === "function") {
      editor.clearSelection();
    }
    return { ok: true, cursor };
  }

  function callDirectAce(req) {
    const el = findAceContainer();
    if (!el || el.isConnected === false) {
      return { ok: false, reason: "container_missing" };
    }
    const hasAceMarker =
      el.classList?.contains("ace_editor") || Boolean(el.querySelector?.(".ace_text-input"));
    if (!hasAceMarker) {
      return { ok: false, reason: "not_ace_instance" };
    }
    let editor = resolveEditorFromElement(el);
    if (!editor) {
      return { ok: false, reason: "invalid_editor_instance" };
    }
    let readOnly = typeof editor.getReadOnly === "function" ? Boolean(editor.getReadOnly()) : false;
    let fallbackCode = "";

    const primaryVal = String(editor.getValue() ?? "");
    if (!primaryVal.trim()) {
      fallbackCode = readAceTextLayer(el);
      if (typeof document.querySelectorAll === "function") {
        const allAce = document.querySelectorAll(".ace_editor");
        for (let i = 0; i < allAce.length; i += 1) {
          const candidateEl = allAce[i];
          if (!candidateEl || candidateEl.isConnected === false || candidateEl === el) continue;
          const candidateEd = resolveEditorFromElement(candidateEl);
          if (!candidateEd) continue;
          const candidateVal = String(candidateEd.getValue() ?? "");
          const candidateLayer = candidateVal.trim() ? "" : readAceTextLayer(candidateEl);
          const foundCode = candidateVal.trim() ? candidateVal : candidateLayer;
          if (foundCode.trim()) {
            const candidateRO =
              typeof candidateEd.getReadOnly === "function"
                ? Boolean(candidateEd.getReadOnly())
                : false;
            if (!candidateRO && candidateVal.trim()) {
              editor = candidateEd;
              readOnly = false;
              fallbackCode = "";
            } else if (!fallbackCode) {
              fallbackCode = foundCode;
            }
            break;
          }
        }
      }
    }

    if (req.action === "probe") {
      return { ok: true, readOnly };
    }
    if (readOnly && req.action !== "getValue" && req.action !== "getState") {
      return { ok: false, reason: "editor_readonly" };
    }
    if (req.action === "getValue") {
      const val = String(editor.getValue() ?? "");
      return { ok: true, value: val.trim() ? val : fallbackCode };
    }
    if (req.action === "getState") {
      const cursor =
        typeof editor.getCursorPosition === "function"
          ? editor.getCursorPosition()
          : { row: 0, column: 0 };
      const val = String(editor.getValue() ?? "");
      return {
        ok: true,
        value: val.trim() ? val : fallbackCode,
        cursor: {
          row: typeof cursor?.row === "number" ? cursor.row : 0,
          column: typeof cursor?.column === "number" ? cursor.column : 0
        },
        readOnly
      };
    }
    if (req.action === "insertAt") {
      const text = String(req.text ?? "");
      if (editor.session && typeof editor.session.insert === "function" && editor.session.getDocument) {
        const doc = editor.session.getDocument();
        const lineCount = Math.max(1, doc.getLength());
        let row = typeof req.row === "number" ? req.row : lineCount - 1;
        let column = typeof req.column === "number" ? req.column : 0;
        if (row >= lineCount) {
          const lastRow = lineCount - 1;
          const lastLine = doc.getLine(lastRow);
          if (lastLine.length > 0) {
            const nlPos = editor.session.insert({ row: lastRow, column: lastLine.length }, "\n");
            row = nlPos?.row ?? lastRow + 1;
            column = nlPos?.column ?? 0;
          } else {
            row = lastRow;
            column = 0;
          }
        } else {
          row = Math.max(0, row);
          const targetLine = doc.getLine(row) ?? "";
          column = Math.max(0, Math.min(column, targetLine.length));
        }
        const nextPos = editor.session.insert({ row, column }, text);
        if (typeof editor.moveCursorToPosition === "function" && nextPos) {
          editor.moveCursorToPosition(nextPos);
        } else if (editor.selection && typeof editor.selection.moveTo === "function" && nextPos) {
          editor.selection.moveTo(nextPos.row, nextPos.column);
        }
        if (typeof editor.clearSelection === "function") {
          editor.clearSelection();
        }
        return {
          ok: true,
          cursor: nextPos
            ? { row: nextPos.row, column: nextPos.column }
            : { row, column: column + text.length }
        };
      }
      const current = String(editor.getValue() ?? "");
      const sep = current && !current.endsWith("\n") ? "\n" : "";
      editor.setValue(current + sep + text, 1);
      return { ok: true, cursor: { row: 0, column: 0 } };
    }
    if (req.action === "setValue") {
      editor.setValue(String(req.value ?? ""), typeof req.cursorPos === "number" ? req.cursorPos : -1);
      if (typeof editor.clearSelection === "function") {
        editor.clearSelection();
      }
      return { ok: true };
    }
    if (req.action === "appendText") {
      const text = String(req.text ?? "");
      if (editor.session && typeof editor.session.insert === "function" && editor.session.getDocument) {
        const doc = editor.session.getDocument();
        const lastRow = Math.max(0, doc.getLength() - 1);
        const lastCol = doc.getLine(lastRow).length;
        const nextPos = editor.session.insert({ row: lastRow, column: lastCol }, text);
        if (typeof editor.moveCursorToPosition === "function" && nextPos) {
          editor.moveCursorToPosition(nextPos);
        } else if (editor.selection && typeof editor.selection.moveTo === "function" && nextPos) {
          editor.selection.moveTo(nextPos.row, nextPos.column);
        }
        if (typeof editor.clearSelection === "function") {
          editor.clearSelection();
        }
        return { ok: true };
      }
      editor.setValue(String(editor.getValue() ?? "") + text, 1);
      return { ok: true };
    }
    if (req.action === "focus") {
      if (typeof editor.focus === "function") {
        editor.focus();
      }
      return { ok: true };
    }
    if (req.action === "replaceLines") {
      return applyLineReplace(editor, req);
    }
    return { ok: false, reason: "unknown_action" };
  }

  function hasAnyFallbackEditorDom() {
    return Boolean(
      document.getElementById(CONTAINER_ID) ||
        document.getElementById("txtCode") ||
        document.querySelector(".ace_editor, textarea")
    );
  }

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
        // Ignore computed style errors in mocked environments.
      }
    }
    return false;
  }

  const EDITOR_WRAPPER_ID = "codediv";
  const UI_NOISE_LINE_RE =
    /^(ui-button|save|run|compile|submit|reset|clear|execute|proceed|logout|sign\s*out|profile|my\s*profile|account|my\s*account|change\s*password|reports|help|courses|tests|tracks|leaderboard|forum|notifications|theme|select\s*theme|font\s*size|copy|paste|back|next|previous|home|dashboard|line\s*\d+|col\s*\d+|python\s*3(\.\d+)?|python3|python\s*2|java(\s*\d+)?|c\+\+)$/i;
  const EMAIL_LINE_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const ACE_THEME_RE =
    /^(ambiance|chaos|chrome|clouds(\s+midnight)?|cobalt|crimson\s+editor|dawn|dracula|dreamweaver|eclipse|github|gob|gruvbox|idle\s+fingers|iplastic|katzenmilch|kr\s+theme|kuroir|merbivore(\s+soft)?|mono\s+industrial|monokai|nord\s+dark|one\s+dark|pastel\s+on\s+dark|solarized\s+(dark|light)|sql\s+server|terminal|textmate|tomorrow(\s+night(\s+(blue|bright|eighties))?)?|twilight|vibrant\s+ink|xcode)$/i;

  function isExecutionResultNode(el) {
    if (!el) return false;
    const id = String(el.id || "").toLowerCase();
    const cls = String(el.className || "").toLowerCase();
    const hasProblemName = /\b(question|problem|tutor|lesson|desc|statement)\b/.test(`${id} ${cls}`);
    if (
      !hasProblemName &&
      /\b(your[-_]?output|program[-_]?output|execution[-_]?result|test[-_]?result|console[-_]?output|error[-_]?output|stdout|stderr)\b/.test(
        `${id} ${cls}`
      )
    ) {
      return true;
    }
    const raw = typeof el.innerText === "string" ? el.innerText : "";
    if (
      raw &&
      /\b(your\s+program\s+output|traceback\s*\(most\s+recent\s+call\s+last\))\b/i.test(raw) &&
      !/\b(program\s*id|max\s+execution\s+time\s+limit|insert\s+the\s+missing\s+lines|write\s+a\s+(python\s+)?program)\b/i.test(
        raw
      )
    ) {
      return true;
    }
    return false;
  }

  function isIgnoredQuestionNode(el) {
    if (!el) return true;
    const tag = String(el.tagName || "").toUpperCase();
    if (
      tag === "SCRIPT" ||
      tag === "STYLE" ||
      tag === "NOSCRIPT" ||
      tag === "SVG" ||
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
    const id = String(el.id || "").toLowerCase();
    const cls = String(el.className || "").toLowerCase();
    const role = String(el.getAttribute?.("role") || "").toLowerCase();
    if (
      el.id === CONTAINER_ID ||
      el.id === EDITOR_WRAPPER_ID ||
      el.id === "txtCode" ||
      el.id === "pykey-visible-indicator" ||
      el.classList?.contains("ace_editor") ||
      role === "navigation" ||
      role === "menu" ||
      role === "menubar" ||
      /\b(ui-button|ui-button-text|ui-selectonemenu|ui-menu|ui-menubar|navbar|menubar|toolbar|breadcrumb|footer|header|sidebar|account|theme)\b/.test(
        cls
      ) ||
      /\b(navbar|menubar|toolbar|footer|header|theme|account|profile)\b/.test(id) ||
      isExecutionResultNode(el)
    ) {
      return true;
    }
    return isElementHidden(el);
  }

  function extractVisibleText(el) {
    if (!el || isIgnoredQuestionNode(el)) return "";
    const hasExcludedDescendant = Boolean(
      el.querySelector?.(
        `#${EDITOR_WRAPPER_ID}, #${CONTAINER_ID}, .ace_editor, button, nav, header, footer, select, input, textarea, #pykey-visible-indicator`
      )
    );
    if (typeof el.innerText === "string" && el.innerText.trim() && !hasExcludedDescendant) {
      return el.innerText;
    }
    const children = el.childNodes || el.children;
    if (children && children.length > 0) {
      const parts = [];
      for (let i = 0; i < children.length; i += 1) {
        const child = children[i];
        if (child.nodeType === 3) {
          const t = String(child.nodeValue || child.textContent || "").trim();
          if (t) parts.push(t);
        } else if (child.nodeType === 1 || child.tagName) {
          const sub = extractVisibleText(child);
          if (sub.trim()) parts.push(sub.trim());
        }
      }
      const tag = String(el.tagName || "").toUpperCase();
      const isBlock = /^(P|DIV|LI|PRE|H[1-6]|TR|TD|SECTION|ARTICLE|BLOCKQUOTE)$/.test(tag);
      return parts.join(isBlock ? "\n" : " ");
    }
    return String(el.textContent || "");
  }

  function isNoiseLine(trimmed) {
    if (!trimmed) return false;
    if (UI_NOISE_LINE_RE.test(trimmed)) return true;
    if (EMAIL_LINE_RE.test(trimmed)) return true;
    if (ACE_THEME_RE.test(trimmed)) return true;
    if (/^(welcome|logged\s+in\s+as|email)\s*[:,-]?\s*/i.test(trimmed) && trimmed.length < 80) {
      return true;
    }
    return false;
  }

  const EXECUTION_RESULT_START_RE =
    /^\s*(your\s+program\s+output|actual\s+output|execution\s+result|test\s*case\s*result|traceback\s*\(most\s+recent\s+call\s+last\)|previous\s+execution\s+log)\b/i;
  const EXECUTION_ERROR_LINE_RE =
    /^\s*(eoferror|syntaxerror|nameerror|typeerror|valueerror|indentationerror|indexerror|keyerror|zerodivisionerror|runtime\s+error|compilation\s+error)\b[:\s]?/i;

  function normalizeQuestionText(raw) {
    const rawLines = String(raw || "")
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((line) => line.replace(/[ \t]+$/g, ""));

    const seenHeadings = new Set();
    const cleaned = [];
    let skippingExecutionSection = false;

    for (let i = 0; i < rawLines.length; i += 1) {
      const line = rawLines[i];
      const trimmed = line.trim();
      if (!trimmed) {
        if (!skippingExecutionSection) {
          cleaned.push("");
        }
        continue;
      }

      if (EXECUTION_RESULT_START_RE.test(trimmed) || EXECUTION_ERROR_LINE_RE.test(trimmed)) {
        skippingExecutionSection = true;
        continue;
      }

      // If we hit an execution-result block starting with "Input:" + "Expected Output:" + "Your Program Output:"
      if (/^input\s*:/i.test(trimmed)) {
        const lookahead = rawLines.slice(i, i + 12).join("\n");
        if (/\byour\s+program\s+output\b/i.test(lookahead)) {
          skippingExecutionSection = true;
          continue;
        }
      }

      if (skippingExecutionSection) {
        // Resume only if we encounter a clear new exercise/lesson section header
        if (
          /^\s*(program\s*id\s*[-:]|max\s+execution\s+time\s+limit|insert\s+the\s+missing\s+lines|write\s+a\s+(python\s+)?program|problem\s+statement\s*:)/i.test(
            trimmed
          )
        ) {
          skippingExecutionSection = false;
        } else {
          continue;
        }
      }

      if (isNoiseLine(trimmed)) {
        continue;
      }
      // Deduplicate repeated lesson/topic headings while preserving example code & section labels
      const looksLikeHeading =
        trimmed.length <= 80 &&
        !/[=(){}\[\];:]/.test(trimmed) &&
        !/^(example|sample|output|input|note)\b/i.test(trimmed);
      if (looksLikeHeading) {
        const key = trimmed.toLowerCase();
        if (seenHeadings.has(key)) {
          continue;
        }
        seenHeadings.add(key);
      }
      cleaned.push(line);
    }

    return cleaned
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function formatExtractedQuestion(rawText) {
    const normalized = normalizeQuestionText(rawText);
    if (!normalized) return "";
    const lines = normalized.split("\n");
    const exerciseIdx = lines.findIndex((line) =>
      /^\s*(program\s*id\s*[-:]|insert\s+the\s+missing\s+lines|write\s+a\s+(python\s+)?program|problem\s+statement\s*:)/i.test(
        line
      )
    );
    if (exerciseIdx > 0) {
      const before = lines.slice(0, exerciseIdx).join("\n").trim();
      const after = lines.slice(exerciseIdx).join("\n").trim();
      if (before && after) {
        return `${before}\n\n--- Exercise ---\n${after}`;
      }
    }
    return normalized;
  }

  function scoreQuestionText(text) {
    if (!text || text.length < 25 || text.length > 20000) return -1;

    const strongProblemSignals = [
      /\bprogram\s*id\b/i,
      /\bmax\s+execution\s+time\s+limit\b/i,
      /\bmillisecs?\b/i,
      /\binsert\s+the\s+missing\s+lines\b/i,
      /\bwrite\s+a\s+(python\s+)?program\b/i,
      /\bproblem\s+statement\b/i,
      /\binput\s*format\b/i,
      /\boutput\s*format\b/i,
      /\bconstraints?\b/i,
      /\bsample\s*(input|output)\b/i,
      /\bboundary\s*condition/i,
      /\baccepts?\b/i,
      /\bprints?\b/i
    ];

    const hasStrongSignal = strongProblemSignals.some((re) => re.test(text));
    const hasExecutionMarkers =
      /\b(your\s+program\s+output|traceback\s*\(most\s+recent\s+call\s+last\)|eoferror)\b/i.test(text);

    if (hasExecutionMarkers && !hasStrongSignal) {
      return -1;
    }
    if (!hasStrongSignal && !/\b(example|program|python)\b/i.test(text)) {
      return -1;
    }

    let score = Math.min(text.length, 2500) / 50;
    for (const kw of strongProblemSignals) {
      if (kw.test(text)) score += 15;
    }
    if (/\bexample\b/i.test(text)) score += 10;
    if (/\bpython\b/i.test(text)) score += 5;
    return score;
  }

  function extractFromBodyTextFallback() {
    const bodyText = normalizeQuestionText(document.body?.innerText || "");
    if (!bodyText || bodyText.length < 25) return "";

    // Strip current Ace editor code lines if present so editor content is not treated as question text
    const editorRes = callBridge({ action: "getValue" });
    const editorLines = new Set(
      (editorRes.ok ? editorRes.value : "")
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length >= 4)
    );

    const filteredLines = bodyText.split("\n").filter((line) => {
      const trimmed = line.trim();
      if (!trimmed) return true;
      if (editorLines.has(trimmed)) return false;
      return !UI_NOISE_LINE_RE.test(trimmed);
    });

    const cleaned = filteredLines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
    return scoreQuestionText(cleaned) > 0 ? cleaned : "";
  }

  function extractQuestion() {
    const candidates = [];
    const seen = new Set();

    const addCandidate = (el, { allowEditorContainerParent = false } = {}) => {
      if (!el || seen.has(el) || isIgnoredQuestionNode(el)) return;
      if (
        !allowEditorContainerParent &&
        el.querySelector?.(`#${EDITOR_WRAPPER_ID}, #${CONTAINER_ID}, .ace_editor`)
      ) {
        return;
      }
      seen.add(el);
      const text = normalizeQuestionText(extractVisibleText(el));
      const score = scoreQuestionText(text);
      if (score > 0) {
        candidates.push({ text, score });
      }
    };

    if (typeof document.querySelectorAll === "function") {
      const semanticSelectors = [
        '[id*="question" i]',
        '[id*="problem" i]',
        '[id*="tutor" i]',
        '[id*="lesson" i]',
        '[id*="desc" i]',
        '[id*="statement" i]',
        ".ui-panel-content",
        ".card-body"
      ];
      for (const sel of semanticSelectors) {
        try {
          const list = document.querySelectorAll(sel);
          for (let i = 0; i < list.length; i += 1) {
            addCandidate(list[i], { allowEditorContainerParent: true });
          }
        } catch {
          // Ignore unsupported selector syntax in minimal DOM environments.
        }
      }
    }

    // Structural traversal: walk up from #codediv (or #ctutortxtCode) and inspect siblings & shared containers
    const editorAnchor =
      document.getElementById(EDITOR_WRAPPER_ID) || document.getElementById(CONTAINER_ID);
    let current = editorAnchor?.parentElement || null;
    for (let depth = 0; current && depth < 8; depth += 1) {
      const siblings = current.children || [];
      for (let i = 0; i < siblings.length; i += 1) {
        addCandidate(siblings[i], { allowEditorContainerParent: false });
      }
      addCandidate(current, { allowEditorContainerParent: true });
      current = current.parentElement || null;
    }

    let bestText = "";
    if (candidates.length > 0) {
      candidates.sort((a, b) => b.score - a.score);
      bestText = candidates[0].text;
    } else {
      bestText = extractFromBodyTextFallback();
    }

    if (!bestText) {
      return {
        ok: false,
        error: "No exercise question found on this SkillRack page."
      };
    }

    let formatted = formatExtractedQuestion(bestText);
    if (!formatted || scoreQuestionText(formatted) <= 0) {
      return {
        ok: false,
        error: "No exercise question found on this SkillRack page."
      };
    }

    const starterRes = callBridge({ action: "getValue" });
    const starterCode = starterRes.ok ? starterRes.value.trimEnd() : "";
    const detectedMode = classifyQuestion(formatted);
    if (starterCode.trim() && !formatted.includes(starterCode.trim())) {
      formatted = `${formatted}\n\n--- Starter Code ---\n${starterCode}`;
    }

    const programIdMatch = formatted.match(/\bProgramID\s*[-:]\s*(\d+)/i);
    return {
      ok: true,
      question: formatted,
      starterCode,
      programId: programIdMatch ? programIdMatch[1] : null,
      detectedMode,
      sourceUrl: window.location.href || "",
      charCount: formatted.length
    };
  }

  function classifyQuestion(questionText) {
    const raw = String(questionText || "");
    const withoutStarter = raw.split(/---\s*Starter Code\s*---/i)[0];
    const exerciseMatch = withoutStarter.split(/---\s*Exercise\s*---/i);
    const target = (exerciseMatch.length > 1 ? exerciseMatch[1] : withoutStarter).trim();
    if (!target) {
      return "uncertain";
    }

    const missingLineRe =
      /\b(insert\s+the\s+missing\s+lines?|fill\s+in\s+the\s+(blanks?|missing\s+lines?)|complete\s+the\s+(missing\s+)?(code|lines?|program|function)|missing\s+lines?\s+of\s+code)\b/i;
    const editExistingRe =
      /\b(edit\s+the\s+lines?|resolve\s+(the\s+)?errors?|correct\s+the\s+(given\s+)?(program|code)|fix\s+the\s+(errors?|bugs?)|debug\s+the\s+(program|code))\b/i;
    const completeProgramRe =
      /\b(write\s+a\s+(python\s+)?program|develop\s+a\s+(python\s+)?program|create\s+a\s+(python\s+)?program|implement\s+a\s+(python\s+)?program|write\s+a\s+function)\b/i;

    const isMissing = missingLineRe.test(target);
    const isEdit = editExistingRe.test(target);
    const isComplete = completeProgramRe.test(target);

    if (isMissing && !isEdit && !isComplete) return "fill_missing_lines";
    if (isEdit && !isMissing && !isComplete) return "edit_existing_code";
    if (isComplete && !isMissing && !isEdit) return "complete_program";
    return "uncertain";
  }

  function detect() {
    const container = findAceContainer();
    const probe = container ? callBridge({ action: "probe" }) : null;

    if (!container || !probe || !probe.ok || probe.readOnly) {
      // Fallback 1: plain visible textarea code editor on SkillRack practice pages.
      const textarea = findSkillRackTextarea();
      if (textarea) {
        const textareaAdapter = createTextareaAdapter(textarea);
        return {
          connected: true,
          editorType: "skillrack_textarea",
          editorLabel: textareaAdapter.label,
          adapter: textareaAdapter
        };
      }
      return hasAnyFallbackEditorDom()
        ? { connected: false, editorType: "unsupported", editorLabel: "Unsupported Editor", adapter: null }
        : { connected: false, editorType: "none", editorLabel: "Editor Not Detected", adapter: null };
    }

    const initialUrl = window.location.href;
    const adapter = {
      type: "skillrack",
      label: "SkillRack Ace Editor",
      isEditable() {
        if (window.location.href !== initialUrl) {
          return false;
        }
        if (!container || container.isConnected === false) {
          return false;
        }
        const recheck = callBridge({ action: "probe" });
        return Boolean(recheck.ok && !recheck.readOnly);
      },
      getValue() {
        const res = callBridge({ action: "getValue" });
        return res.ok ? res.value : "";
      },
      getState() {
        const res = callBridge({ action: "getState" });
        return res.ok
          ? { value: res.value, cursor: res.cursor || { row: 0, column: 0 } }
          : { value: "", cursor: { row: 0, column: 0 } };
      },
      insertAt(pos, text) {
        return callBridge({
          action: "insertAt",
          row: pos?.row,
          column: pos?.column,
          text
        });
      },
      setValue(text, cursorPos = -1) {
        return callBridge({ action: "setValue", value: text, cursorPos }).ok;
      },
      replaceLines(startRow, endRow, text) {
        return callBridge({ action: "replaceLines", startRow, endRow, text });
      },
      appendText(text) {
        return callBridge({ action: "appendText", text }).ok;
      },
      focus() {
        if (!document.hidden) {
          callBridge({ action: "focus" });
        }
      },
      extractQuestion
    };

    return {
      connected: true,
      editorType: "skillrack",
      editorLabel: "SkillRack Ace Editor",
      adapter
    };
  }

  window.PyKeySkillRackAdapter = {
    detect,
    extractQuestion,
    classifyQuestion
  };
})();
