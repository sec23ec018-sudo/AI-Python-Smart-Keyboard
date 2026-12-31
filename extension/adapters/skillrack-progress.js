/**
 * PyKey Companion — SkillRack Visible Progress Extractor
 *
 * Reads ONLY authorized, currently visible text on a SkillRack page to estimate
 * the user's point total and completed/pending program counts.
 *
 * This module NEVER invents, extrapolates, or modifies SkillRack data:
 * - If a value is not literally visible on the page, it is returned as null.
 * - `milestoneReached` is null unless points were actually detected.
 * - No requests are made to SkillRack and no scoring system calls are used.
 */

(() => {
  const TARGET_POINTS = 600;
  const SKILLRACK_HOST_RE = /(^|\.)skillrack\.com$/i;

  function isSkillRackHost(hostname) {
    const host = String(hostname ?? (window.location && window.location.hostname) ?? "");
    return SKILLRACK_HOST_RE.test(host);
  }

  function visiblePageText() {
    const body = document.body;
    if (!body) return "";
    if (typeof body.innerText === "string" && body.innerText.trim()) {
      return body.innerText;
    }
    return String(body.textContent || "");
  }

  function snippetAround(text, index, matchLength) {
    const start = Math.max(0, index - 40);
    const end = Math.min(text.length, index + matchLength + 40);
    return text.slice(start, end).replace(/\s+/g, " ").trim().slice(0, 160);
  }

  function parsePoints(text) {
    const patterns = [
      /\b(?:total\s+|my\s+|earned\s+|current\s+)?points?\s*(?:earned|scored|secured|obtained)?\s*[:=\-]\s*(\d{1,5})\b/i,
      /\b(?:total\s+|my\s+|earned\s+|current\s+)?points?\s+(?:earned|scored|secured|obtained)\s*[:=\-]?\s*(\d{1,5})\b/i,
      /\b(?:total\s+|my\s+)?points?\s+(\d{1,5})\b/i,
      /\b(\d{1,5})\s*(?:points?|pts)\b/i
    ];
    for (const pattern of patterns) {
      const match = pattern.exec(text);
      if (!match) continue;
      const value = Number(match[1]);
      if (Number.isFinite(value) && value >= 0 && value <= 100000) {
        return { value, evidence: snippetAround(text, match.index, match[0].length) };
      }
    }
    return { value: null, evidence: "" };
  }

  function parseProgramCounts(text) {
    let completedPrograms = null;
    let pendingPrograms = null;
    let totalPrograms = null;
    let evidence = "";

    let match =
      /\b(?:programs?|questions?|challenges?)\s+(?:completed|solved|finished|done)\s*[:=\-]?\s*(\d{1,5})\b/i.exec(text) ||
      /\b(?:completed|solved|finished)\s+(?:programs?|questions?|challenges?)\s*[:=\-]?\s*(\d{1,5})\b/i.exec(text) ||
      /\b(?:completed|solved)\s*[:=\-]\s*(\d{1,5})\b/i.exec(text);
    if (match) {
      completedPrograms = Number(match[1]);
      evidence = snippetAround(text, match.index, match[0].length);
    }

    match =
      /\b(?:programs?|questions?|challenges?)\s+(?:pending|remaining|todo|to\s+do|not\s+(?:attempted|completed|solved))\s*[:=\-]?\s*(\d{1,5})\b/i.exec(text) ||
      /\b(?:pending|remaining|not\s+(?:attempted|completed|solved))\s*(?:programs?|questions?|challenges?)?\s*[:=\-]?\s*(\d{1,5})\b/i.exec(text);
    if (match) {
      pendingPrograms = Number(match[1]);
      if (!evidence) evidence = snippetAround(text, match.index, match[0].length);
    }

    match =
      /\b(\d{1,5})\s*\/\s*(\d{1,5})\s*(?:programs?|questions?|challenges?)\b/i.exec(text) ||
      /\b(\d{1,5})\s+of\s+(\d{1,5})\s+(?:programs?|questions?|challenges?)\b/i.exec(text);
    if (match) {
      const done = Number(match[1]);
      const total = Number(match[2]);
      if (total > 0 && done <= total) {
        if (completedPrograms === null) completedPrograms = done;
        totalPrograms = total;
        if (!evidence) evidence = snippetAround(text, match.index, match[0].length);
      }
    }

    let pendingDerived = false;
    if (pendingPrograms === null && completedPrograms !== null && totalPrograms !== null) {
      pendingPrograms = Math.max(0, totalPrograms - completedPrograms);
      pendingDerived = true;
    }

    return { completedPrograms, pendingPrograms, totalPrograms, pendingDerived, evidence };
  }

  function unavailable(reason) {
    return {
      available: false,
      platform: "skillrack",
      targetPoints: TARGET_POINTS,
      points: null,
      milestoneReached: null,
      completedPrograms: null,
      pendingPrograms: null,
      totalPrograms: null,
      pendingProgramsDerived: false,
      evidence: { points: "", programs: "" },
      sourceUrl: (window.location && window.location.href) || "",
      capturedFromVisiblePage: true,
      capturedAt: new Date().toISOString(),
      reason
    };
  }

  function extract() {
    if (!isSkillRackHost()) {
      return unavailable("not_skillrack_page");
    }
    const text = visiblePageText();
    if (!text || !text.trim()) {
      return unavailable("no_visible_text");
    }

    const pointsResult = parsePoints(text);
    const countsResult = parseProgramCounts(text);
    const points = pointsResult.value;
    const anyData =
      points !== null ||
      countsResult.completedPrograms !== null ||
      countsResult.pendingPrograms !== null ||
      countsResult.totalPrograms !== null;

    if (!anyData) {
      const result = unavailable("points_not_visible");
      result.evidence = { points: "", programs: "" };
      return result;
    }

    return {
      available: true,
      platform: "skillrack",
      targetPoints: TARGET_POINTS,
      points,
      // Unknown points always stays null; we never estimate a milestone.
      milestoneReached: points === null ? null : points >= TARGET_POINTS,
      completedPrograms: countsResult.completedPrograms,
      pendingPrograms: countsResult.pendingPrograms,
      totalPrograms: countsResult.totalPrograms,
      pendingProgramsDerived: countsResult.pendingDerived,
      evidence: {
        points: pointsResult.evidence,
        programs: countsResult.evidence
      },
      sourceUrl: (window.location && window.location.href) || "",
      capturedFromVisiblePage: true,
      capturedAt: new Date().toISOString()
    };
  }

  window.PyKeySkillRackProgress = {
    TARGET_POINTS,
    isSkillRackHost,
    extract,
    parsePoints,
    parseProgramCounts
  };
})();