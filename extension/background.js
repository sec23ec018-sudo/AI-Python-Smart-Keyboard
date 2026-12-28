/**
 * PyKey Companion — Manifest V3 Background Service Worker
 *
 * Responsibilities:
 * - Configure side panel behavior.
 * - Enforce local-only origin checks before forwarding editor commands.
 * - Relay smart-keyboard control messages between extension UI and local practice editor.
 * - Probe local FastAPI backend health (when available in Milestone 3+).
 *
 * Security & Compliance:
 * - Zero API keys or secrets stored here.
 * - Never injects into or interacts with unauthorized third-party sites.
 */

const DEFAULT_BACKEND_URL = "http://127.0.0.1:8000";
const ALLOWED_LOCAL_HOSTNAMES = new Set(["127.0.0.1", "localhost"]);

const STORAGE_DEFAULTS = {
  backendUrl: DEFAULT_BACKEND_URL,
  question: "",
  analysis: null,
  generatedCode: "",
  explanation: "",
  typingSpeedMs: 28,
  keyboardState: "idle",
  typedChars: 0,
  totalChars: 0
};

let activeEditorTabId = null;

function resetStoredKeyboardState() {
  return chrome.storage.local
    .set({
      keyboardState: "idle",
      typedChars: 0,
      totalChars: 0
    })
    .catch(() => {});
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

function isAllowedLocalUrl(urlString) {
  if (!urlString) return false;
  try {
    const parsed = new URL(urlString);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      ALLOWED_LOCAL_HOSTNAMES.has(parsed.hostname)
    );
  } catch {
    return false;
  }
}

async function getActiveLocalTab() {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  const activeTab = tabs[0];
  if (!activeTab || !activeTab.id) {
    return { ok: false, error: "No active browser tab found." };
  }
  if (!isAllowedLocalUrl(activeTab.url)) {
    return {
      ok: false,
      error: "Smart Keyboard only operates on the locally hosted practice editor (localhost / 127.0.0.1).",
      tab: activeTab
    };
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
    if (response?.ok) {
      activeEditorTabId = tabCheck.tab.id;
    }
    return response || { ok: true };
  } catch {
    if (activeEditorTabId === tabCheck.tab.id) {
      activeEditorTabId = null;
      await resetStoredKeyboardState();
    }
    return {
      ok: false,
      error: "Local practice editor content script is not active on this tab. Open http://127.0.0.1:8000/practice-editor/ and refresh."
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
      error: err?.name === "AbortError" ? "Backend health check timed out." : "Local FastAPI backend is not running yet."
    };
  } finally {
    clearTimeout(timer);
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") {
    return false;
  }

  if (message.type === "CHECK_BACKEND_HEALTH") {
    checkBackendHealth(message.backendUrl || DEFAULT_BACKEND_URL).then(sendResponse);
    return true;
  }

  if (message.type === "OPEN_SIDE_PANEL") {
    (async () => {
      try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (tab && tab.windowId !== undefined && chrome.sidePanel?.open) {
          await chrome.sidePanel.open({ windowId: tab.windowId });
          sendResponse({ ok: true });
        } else {
          sendResponse({ ok: false, error: "Side panel API unavailable in this browser context." });
        }
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || "Failed to open side panel." });
      }
    })();
    return true;
  }

  if (
    message.type === "PING_EDITOR" ||
    message.type === "START_TYPING" ||
    message.type === "PAUSE_TYPING" ||
    message.type === "RESUME_TYPING" ||
    message.type === "STOP_TYPING" ||
    message.type === "RESET_TYPING"
  ) {
    sendToLocalEditor(message).then(sendResponse);
    return true;
  }

  if (message.type === "EDITOR_PROGRESS_EVENT") {
    chrome.storage.local
      .set({
        keyboardState: message.state || "idle",
        typedChars: message.typedChars ?? 0,
        totalChars: message.totalChars ?? 0
      })
      .catch(() => {});
    return false;
  }

  return false;
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (tabId === activeEditorTabId && (changeInfo.status === "loading" || changeInfo.url)) {
    activeEditorTabId = null;
    resetStoredKeyboardState();
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  if (tabId === activeEditorTabId) {
    activeEditorTabId = null;
    resetStoredKeyboardState();
  }
});
