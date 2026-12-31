/**
 * PyKey Companion — SkillRack Page-World Ace Editor Bridge (MAIN world)
 *
 * Runs in the page's MAIN world on SkillRack so it can access `window.ace`
 * and `ace.edit("ctutortxtCode")` without inline script injection.
 * Communicates synchronously with the isolated-world content script via
 * serialized CustomEvent payloads on `document`.
 */

(() => {
  const BRIDGE_EVENT = "pykey:skillrack-bridge-req";
  const REQUEST_ATTR = "data-pykey-skillrack-req";
  const RESULT_ATTR = "data-pykey-skillrack-res";
  const CONTAINER_ID = "ctutortxtCode";

  // Narrow allowlist: the page-context bridge only exposes Ace instances of known
  // SkillRack code editors (tutor practice editor + Challenge/EI editor).
  const ALLOWED_ACE_CONTAINER_IDS = new Set(["ctutortxtCode", "ctracktxtCode"]);
  const ALLOWED_ACTIONS = new Set([
    "probe",
    "getValue",
    "getState",
    "insertAt",
    "setValue",
    "appendText",
    "replaceLines",
    "focus"
  ]);

  function isVisibleContainer(el) {
    if (!el || el.isConnected === false) return false;
    if (el.hidden) return false;
    if (el.style && (el.style.display === "none" || el.style.visibility === "hidden")) {
      return false;
    }
    if (typeof window.getComputedStyle === "function") {
      try {
        const cs = window.getComputedStyle(el);
        if (cs && (cs.display === "none" || cs.visibility === "hidden")) {
          return false;
        }
      } catch {
        // Ignore computed style errors in mocked environments.
      }
    }
    return true;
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
        if (!node || node.isConnected === false || !isVisibleContainer(node)) continue;
        const hasMarker =
          node.classList?.contains("ace_editor") || Boolean(node.querySelector?.(".ace_text-input"));
        if (hasMarker && resolveEditorFromElement(node)) {
          return node;
        }
      }
    }
    return null;
  }

  function getAceEditor(containerId) {
    const explicitId = typeof containerId === "string" && containerId.length > 0 ? containerId : "";
    let primaryEl = null;
    if (explicitId) {
      if (!ALLOWED_ACE_CONTAINER_IDS.has(explicitId)) {
        return { ok: false, reason: "container_not_allowed" };
      }
      primaryEl = document.getElementById(explicitId);
      if (!primaryEl || primaryEl.isConnected === false) {
        return { ok: false, reason: "container_missing" };
      }
      if (!isVisibleContainer(primaryEl)) {
        return { ok: false, reason: "container_hidden" };
      }
    } else {
      primaryEl = findAceContainer();
    }
    const hasAceApi = typeof window.ace !== "undefined" && typeof window.ace.edit === "function";

    if (!primaryEl || primaryEl.isConnected === false) {
      return { ok: false, reason: "container_missing" };
    }
    if (!hasAceApi && !(primaryEl.env && primaryEl.env.editor)) {
      return { ok: false, reason: "ace_unavailable" };
    }
    const hasAceMarker =
      primaryEl.classList?.contains("ace_editor") ||
      Boolean(primaryEl.querySelector?.(".ace_text-input"));
    if (!hasAceMarker) {
      return { ok: false, reason: "not_ace_instance" };
    }

    const primaryEditor = resolveEditorFromElement(primaryEl);
    if (!primaryEditor) {
      return { ok: false, reason: "invalid_editor_instance" };
    }

    const primaryReadOnly =
      typeof primaryEditor.getReadOnly === "function" ? Boolean(primaryEditor.getReadOnly()) : false;
    const primaryVal = String(primaryEditor.getValue() ?? "");

    // For an explicitly requested SkillRack editor (e.g. Challenge/EI ctracktxtCode),
    // never substitute another Ace instance: read exactly the requested editor.
    if (explicitId) {
      return {
        ok: true,
        editor: primaryEditor,
        readOnly: primaryReadOnly,
        container: primaryEl,
        containerId: explicitId,
        fallbackCode: ""
      };
    }

    if (primaryVal.trim()) {
      return {
        ok: true,
        editor: primaryEditor,
        readOnly: primaryReadOnly,
        container: primaryEl,
        containerId: String(primaryEl.id || ""),
        fallbackCode: ""
      };
    }

    // Fallback 1: check visible .ace_text-layer lines inside primary container
    const primaryLayerText = readAceTextLayer(primaryEl);

    // Fallback 2: scan all visible .ace_editor containers on the page for non-empty code
    let fallbackCode = primaryLayerText;
    let activeEditor = primaryEditor;
    let activeReadOnly = primaryReadOnly;
    let activeContainer = primaryEl;

    if (typeof document.querySelectorAll === "function") {
      const allAce = document.querySelectorAll(".ace_editor");
      for (let i = 0; i < allAce.length; i += 1) {
        const candidateEl = allAce[i];
        if (!isVisibleContainer(candidateEl) || candidateEl === primaryEl) continue;
        const candidateEd = resolveEditorFromElement(candidateEl);
        if (!candidateEd) continue;
        const candidateVal = String(candidateEd.getValue() ?? "");
        const candidateLayer = candidateVal.trim() ? "" : readAceTextLayer(candidateEl);
        const foundCode = candidateVal.trim() ? candidateVal : candidateLayer;
        if (foundCode.trim()) {
          const candidateReadOnly =
            typeof candidateEd.getReadOnly === "function"
              ? Boolean(candidateEd.getReadOnly())
              : false;
          if (!candidateReadOnly && candidateVal.trim()) {
            activeEditor = candidateEd;
            activeReadOnly = false;
            activeContainer = candidateEl;
            fallbackCode = "";
          } else if (!fallbackCode) {
            fallbackCode = foundCode;
          }
          break;
        }
      }
    }

    return {
      ok: true,
      editor: activeEditor,
      readOnly: activeReadOnly,
      container: activeContainer,
      containerId: String(activeContainer?.id || ""),
      fallbackCode
    };
  }

  function handleRequest(req) {
    if (!req || typeof req !== "object" || !ALLOWED_ACTIONS.has(req.action)) {
      return { ok: false, reason: "unknown_action" };
    }
    const probe = getAceEditor(req.containerId);
    if (req.action === "probe") {
      if (!probe.ok) {
        return { ok: false, reason: probe.reason };
      }
      return {
        ok: true,
        readOnly: probe.readOnly,
        containerId: probe.containerId || String(probe.container?.id || ""),
        hasSessionInsert: Boolean(probe.editor.session && typeof probe.editor.session.insert === "function"),
        hasSessionReplace: Boolean(probe.editor.session && typeof probe.editor.session.replace === "function")
      };
    }

    if (!probe.ok) {
      return { ok: false, reason: probe.reason };
    }
    if (probe.readOnly && req.action !== "getValue" && req.action !== "getState") {
      return { ok: false, reason: "editor_readonly" };
    }

    const editor = probe.editor;

    if (req.action === "getValue") {
      const val = String(editor.getValue() ?? "");
      return { ok: true, value: val.trim() ? val : probe.fallbackCode || "" };
    }

    if (req.action === "getState") {
      const cursor =
        typeof editor.getCursorPosition === "function"
          ? editor.getCursorPosition()
          : { row: 0, column: 0 };
      const val = String(editor.getValue() ?? "");
      return {
        ok: true,
        value: val.trim() ? val : probe.fallbackCode || "",
        cursor: {
          row: typeof cursor?.row === "number" ? cursor.row : 0,
          column: typeof cursor?.column === "number" ? cursor.column : 0
        },
        readOnly: probe.readOnly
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
          const lastCol = lastLine.length;
          if (lastLine.length > 0) {
            const nlPos = editor.session.insert({ row: lastRow, column: lastCol }, "\n");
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
      const cursorPos = typeof req.cursorPos === "number" ? req.cursorPos : -1;
      editor.setValue(String(req.value ?? ""), cursorPos);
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
      const current = String(editor.getValue() ?? "");
      editor.setValue(current + text, 1);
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

  /**
   * Replace lines [startRow, endRow) (endRow exclusive) with `text` while
   * leaving every other line untouched. A zero-length range inserts `text`
   * before `startRow`. An empty `text` deletes the range.
   */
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

  document.addEventListener(BRIDGE_EVENT, (event) => {
    let response;
    try {
      const rawReq =
        document.documentElement.getAttribute(REQUEST_ATTR) ||
        (typeof event?.detail === "string" ? event.detail : "{}");
      const req = JSON.parse(rawReq);
      response = handleRequest(req);
    } catch (err) {
      response = { ok: false, reason: err?.message || "bridge_error" };
    }
    try {
      document.documentElement.setAttribute(RESULT_ATTR, JSON.stringify(response));
    } catch {
      // Ignore DOM serialization failures.
    }
  });
})();
