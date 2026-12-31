/**
 * PyKey Companion — Manifest V3 Background Service Worker
 *
 * Responsibilities:
 * - Configure side panel behavior and seed default storage.
 * - Allow editor commands only for local practice editor / SkillRack origins.
 * - Relay Smart Keyboard control messages between extension UI and the active tab.
 * - Probe the local FastAPI backend health endpoint.
 * - Persist keyboard progress in chrome.storage.local (no important state relies
 *   on service-worker globals, which are evicted between events).
 *
 * Security & Compliance:
 * - Zero API keys or secrets stored here.
 * - Never injects into or interacts with unauthorized third-party sites.
 */

const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";
const ALLOWED_LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost"]);
const SKILLRACK_HOST_RE = /(^|\.)skillrack\.com$/i;

function isSkillRackHostname(hostname) {
  return SKILLRACK_HOST_RE.test(String(hostname || ""));
}

const STORAGE_DEFAULTS = {
  backendUrl: DEFAULT_BACKEND_URL,
  question: "",
  analysis: null,
  generatedCode: "",
  explanation: "",
  completionMode: "complete_program",
  insertionRow: null,
  insertionColumn: 0,
  blankAnswers: null,
  typingSpeedMs: 28,
  keyboardState: "idle",
  typedChars: 0,
  totalChars: 0,
  activeProgramId: null,
  activeEditorTabId: null
};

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

const EDITOR_EVENT_TYPES = new Set([
  "EDITOR_READY_EVENT",
  "EDITOR_CHANGED_EVENT",
  "CHALLENGE_CHANGED_EVENT"
]);

// In-memory mirror of the persisted tab id. It is refreshed whenever an editor
// command succeeds and on startup; the persisted copy covers service-worker eviction.
let activeEditorTabId = null;
const activeEditorTabReady = chrome.storage.local
  .get(["activeEditorTabId"])
  .then((stored) => {
    if (activeEditorTabId === null && stored && typeof stored.activeEditorTabId === "number") {
      activeEditorTabId = stored.activeEditorTabId;
    }
    return activeEditorTabId;
  })
  .catch(() => null);

function resetStoredKeyboardState() {
  try {
    return chrome.storage.local
      .set({
        keyboardState: "idle",
        typedChars: 0,
        totalChars: 0
      })
      .catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

function setActiveEditorTabId(tabId) {
  activeEditorTabId = tabId ?? null;
  try {
    return chrome.storage.local.set({ activeEditorTabId: tabId ?? null }).catch(() => {});
  } catch {
    return Promise.resolve();
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  try {
    if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
    }
    const existing = await chrome.storage.local.get(Object.keys(STORAGE_DEFAULTS));
    const missing = {};
    for (const [key, value] of Object.entries(STORAGE_DEFAULTS)) {
      if (existing[key] === undefined) {
        missing[key] = value;
      }
    }
    if (Object.keys(missing).length > 0) {
      await chrome.storage.local.set(missing);
    }
  } catch (err) {
    console.warn("[PyKey Background] Initialization warning:", err);
  }
});

function parseUrl(urlString) {
  if (!urlString) return null;
  try {
    return new URL(urlString);
  } catch {
    return null;
  }
}

function isAllowedLocalUrl(urlString) {
  const parsed = parseUrl(urlString);
  if (!parsed) return false;
  return (
    (parsed.protocol === "http:" || parsed.protocol === "https:") &&
    ALLOWED_LOCAL_HOSTNAMES.has(parsed.hostname)
  );
}

function isAllowedEditorUrl(urlString) {
  if (isAllowedLocalUrl(urlString)) {
    return true;
  }
  const parsed = parseUrl(urlString);
  if (!parsed) return false;
  return parsed.protocol === "https:" && isSkillRackHostname(parsed.hostname);
}

function unsupportedTabResponse(tab) {
  return {
    ok: false,
    editorType: "unsupported",
    editorLabel: "Unsupported Editor",
    error:
      "Smart Keyboard only operates on the local practice editor (localhost / 127.0.0.1) or SkillRack practice pages.",
    tab
  };
}

async function getActiveLocalTab() {
  let tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tabs || tabs.length === 0) {
    tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  }
  const activeTab = tabs && tabs[0];
  if (!activeTab || typeof activeTab.id !== "number") {
    return {
      ok: false,
      editorType: "none",
      editorLabel: "Editor Not Detected",
      error: "No active browser tab found."
    };
  }
  if (activeTab.url && !isAllowedEditorUrl(activeTab.url)) {
    return unsupportedTabResponse(activeTab);
  }
  return { ok: true, tab: activeTab };
}

async function sendToLocalEditor(payload) {
  const tabCheck = await getActiveLocalTab();
  if (!tabCheck.ok) {
    return tabCheck;
  }

  try {
    const response = await chrome.tabs.sendMessage(tabCheck.tab.id, payload);
    if (response && response.ok) {
      if (activeEditorTabId !== tabCheck.tab.id) {
        setActiveEditorTabId(tabCheck.tab.id);
      }
    }
    return response || { ok: true };
  } catch (err) {
    console.debug("[PyKey Background] sendMessage failed:", err?.message || err);
    const trackedTabId = activeEditorTabId ?? (await activeEditorTabReady);
    if (trackedTabId === tabCheck.tab.id) {
      setActiveEditorTabId(null);
      resetStoredKeyboardState();
    }
    return {
      ok: false,
      editorType: "none",
      editorLabel: "Editor Not Detected",
      error: "Editor content script is not active on this tab. Refresh the page and click Refresh."
    };
  }
}

async function checkBackendHealth(backendUrl = DEFAULT_BACKEND_URL) {
  if (!isAllowedLocalUrl(backendUrl)) {
    return { ok: false, status: "blocked", error: "Only local backend URLs are permitted." };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);

  try {
    const res = await fetch(`${backendUrl.replace(/\/$/, "")}/health`, {
      method: "GET",
      signal: controller.signal
    });
    if (!res.ok) {
      return { ok: false, status: "error", error: `Backend returned HTTP ${res.status}` };
    }
    const data = await res.json().catch(() => ({}));
    return { ok: true, status: "online", data };
  } catch (err) {
    return {
      ok: false,
      status: "offline",
      error:
        err?.name === "AbortError"
          ? "Backend health check timed out."
          : "Local FastAPI backend is not running yet."
    };
  } finally {
    clearTimeout(timer);
  }
}

async function persistProgress(message) {
  try {
    await chrome.storage.local.set({
      keyboardState: message.state || "idle",
      typedChars: message.typedChars ?? 0,
      totalChars: message.totalChars ?? 0
    });
  } catch {
    // Ignore storage failures.
  }
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") {
    return false;
  }

  if (message.type === "CHECK_BACKEND_HEALTH") {
    checkBackendHealth(message.backendUrl || DEFAULT_BACKEND_URL)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, status: "offline", error: "Health check failed." }));
    return true;
  }

  if (message.type === "EDITOR_PROGRESS_EVENT") {
    // Only trust progress events coming from a content script tab when sender info exists.
    if (sender && sender.tab) {
      persistProgress(message);
    }
    return false;
  }

  if (EDITOR_EVENT_TYPES.has(message.type)) {
    // Extension pages receive content-script broadcasts directly; the worker only
    // ignores these events without throwing.
    return false;
  }

  if (EDITOR_COMMAND_TYPES.has(message.type)) {
    // Editor commands must originate from an extension page (popup/side panel), not a tab.
    if (sender && sender.tab) {
      sendResponse({ ok: false, error: "Editor commands are only accepted from the extension UI." });
      return false;
    }
    sendToLocalEditor(message)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, error: "Failed to reach the editor tab." }));
    return true;
  }

  return false;
});

function resetIfActiveTab(tabId) {
  if (activeEditorTabId !== null && activeEditorTabId === tabId) {
    setActiveEditorTabId(null);
    resetStoredKeyboardState();
    return;
  }
  // The service worker may have been evicted; check the persisted active tab id.
  activeEditorTabReady
    .then(async (initialTabId) => {
      const tracked = activeEditorTabId ?? initialTabId;
      if (tracked === tabId) {
        setActiveEditorTabId(null);
        resetStoredKeyboardState();
      }
      const stored = await chrome.storage.local.get(["activeEditorTabId"]).catch(() => ({}));
      if (stored && stored.activeEditorTabId === tabId) {
        setActiveEditorTabId(null);
        resetStoredKeyboardState();
      }
    })
    .catch(() => {});
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (changeInfo.status === "loading" || changeInfo.url) {
    resetIfActiveTab(tabId);
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  resetIfActiveTab(tabId);
});
