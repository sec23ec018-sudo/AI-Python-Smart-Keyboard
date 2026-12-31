/**
 * Static release checks for the Chrome extension package:
 * - Manifest V3 validity, referenced files exist, minimal permissions
 * - HTML pages reference existing scripts and contain every UI element id
 * - No inline scripts, no remote scripts, no accidentally embedded secrets
 *
 * Run with: node extension/tests/test_manifest_and_html.js
 */

const fs = require("fs");
const path = require("path");
const assert = require("assert");

const ROOT = path.resolve(__dirname, "..", "..");
const EXT = path.join(ROOT, "extension");
const manifestPath = path.join(EXT, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

function assertFileExists(relPath, context) {
  const full = path.join(EXT, relPath);
  assert.ok(fs.existsSync(full), `${context}: referenced file missing: extension/${relPath}`);
}

// 1. Manifest V3 basics
assert.strictEqual(manifest.manifest_version, 3, "manifest_version must be 3");
assert.ok(manifest.name && manifest.name.length > 0);
assert.ok(/^\d+\.\d+\.\d+$/.test(manifest.version), "version must be semver");
assert.ok(manifest.description && manifest.description.length > 0);

// 2. Icons
assert.ok(manifest.icons && Object.keys(manifest.icons).length >= 3, "icons must be declared");
for (const iconPath of Object.values(manifest.icons)) {
  assertFileExists(iconPath, "icons");
}

// 3. Minimal permissions
const permissions = manifest.permissions || [];
const allowedPermissions = new Set(["sidePanel", "storage", "activeTab"]);
for (const perm of permissions) {
  assert.ok(allowedPermissions.has(perm), `unexpected permission requested: ${perm}`);
}
assert.ok(permissions.includes("sidePanel"), "sidePanel permission required for docked UI");
assert.ok(permissions.includes("storage"), "storage permission required for cross-view state");

// 4. Host permissions restricted to the local backend
assert.ok(Array.isArray(manifest.host_permissions) && manifest.host_permissions.length > 0);
for (const host of manifest.host_permissions) {
  assert.ok(
    host.startsWith("http://127.0.0.1") || host.startsWith("http://localhost"),
    `host_permissions must stay local-only, found: ${host}`
  );
}

// 5. Action & side panel wiring
assert.ok(manifest.action && typeof manifest.action.default_popup === "string");
assertFileExists(manifest.action.default_popup, "action.default_popup");
for (const iconPath of Object.values(manifest.action.default_icon || {})) {
  assertFileExists(iconPath, "action.default_icon");
}
assert.ok(manifest.side_panel && typeof manifest.side_panel.default_path === "string");
assertFileExists(manifest.side_panel.default_path, "side_panel.default_path");

// 6. Background service worker
assert.ok(manifest.background && typeof manifest.background.service_worker === "string");
assert.strictEqual(manifest.background.type, "module", "service worker should be an ES module");
assertFileExists(manifest.background.service_worker, "background.service_worker");

// 7. Content scripts
assert.ok(Array.isArray(manifest.content_scripts) && manifest.content_scripts.length >= 2);
let localScript = null;
let skillRackScripts = null;
let pageBridge = null;
for (const entry of manifest.content_scripts) {
  assert.ok(Array.isArray(entry.matches) && entry.matches.length > 0);
  for (const match of entry.matches) {
    assert.ok(!match.includes("<all_urls>"), "must never match <all_urls>");
    assert.ok(
      match.startsWith("http://127.0.0.1") ||
        match.startsWith("http://localhost") ||
        match === "https://*.skillrack.com/*",
      `unexpected content-script match pattern: ${match}`
    );
  }
  assert.ok(Array.isArray(entry.js) && entry.js.length > 0);
  for (const js of entry.js) {
    assertFileExists(js, "content_scripts.js");
  }
  if (entry.world === "MAIN") {
    pageBridge = entry;
  } else if (entry.matches.some((m) => m.includes("skillrack"))) {
    skillRackScripts = entry;
  } else {
    localScript = entry;
  }
}
assert.ok(localScript, "local editor content script entry must exist");
assert.ok(skillRackScripts, "SkillRack content script entry must exist");
assert.ok(pageBridge, "SkillRack MAIN-world page bridge entry must exist");

for (const required of [
  "adapters/skillrack-adapter.js",
  "adapters/skillrack-challenge-adapter.js",
  "adapters/skillrack-progress.js",
  "content.js"
]) {
  assert.ok(
    skillRackScripts.js.includes(required),
    `SkillRack content scripts must load adapter contract file: ${required}`
  );
}
for (const adapterFile of [
  "adapters/skillrack-adapter.js",
  "adapters/skillrack-challenge-adapter.js",
  "adapters/skillrack-progress.js"
]) {
  assert.ok(
    skillRackScripts.js.indexOf(adapterFile) < skillRackScripts.js.indexOf("content.js"),
    `adapter must load before content.js: ${adapterFile}`
  );
}
assert.strictEqual(skillRackScripts.all_frames, true, "SkillRack content scripts must run in all frames");
assert.ok(pageBridge.js.includes("adapters/skillrack-page-bridge.js"));
assert.strictEqual(pageBridge.world, "MAIN");
assert.strictEqual(pageBridge.all_frames, true, "SkillRack page bridge must run in all frames");

// 8. HTML pages: referenced scripts exist, no inline scripts, all UI ids present
const uiSource = fs.readFileSync(path.join(EXT, "shared", "companion-ui.js"), "utf8");
const referencedIds = new Set();
for (const match of uiSource.matchAll(/getElementById\("([^"]+)"\)/g)) {
  referencedIds.add(match[1]);
}
assert.ok(referencedIds.size > 30, "expected a substantial set of UI element ids");

// Elements intentionally optional in one of the two views (button only shown in popup).
const OPTIONAL_IDS = new Set(["open-sidepanel-btn"]);

for (const htmlFile of ["popup.html", "sidepanel.html"]) {
  const htmlPath = path.join(EXT, htmlFile);
  const html = fs.readFileSync(htmlPath, "utf8");
  const htmlIds = new Set();
  for (const match of html.matchAll(/\bid="([^"]+)"/g)) {
    htmlIds.add(match[1]);
  }
  for (const id of referencedIds) {
    if (OPTIONAL_IDS.has(id)) continue;
    assert.ok(htmlIds.has(id), `${htmlFile} is missing element id="${id}" referenced by companion-ui.js`);
  }
  // Scripts must be local module files that exist, with no inline JS.
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)];
  assert.ok(scriptTags.length > 0, `${htmlFile} must load its controller module`);
  for (const tag of scriptTags) {
    const attrs = tag[1];
    const body = tag[2].trim();
    assert.strictEqual(body, "", `${htmlFile} must not contain inline script code`);
    const srcMatch = attrs.match(/src="([^"]+)"/);
    assert.ok(srcMatch, `${htmlFile} script tag must use a src attribute`);
    assert.ok(!/^https?:\/\//.test(srcMatch[1]), `${htmlFile} must not load remote scripts`);
    assertFileExists(srcMatch[1], `${htmlFile} script`);
  }
  assert.ok(!/\son\w+\s*=\s*"/i.test(html), `${htmlFile} must not use inline event handler attributes`);
  assert.ok(!/javascript:/i.test(html), `${htmlFile} must not contain javascript: URLs`);
}

// 9. No hardcoded API keys or direct Gemini endpoint references in browser code
// Patterns are assembled at runtime so this test file itself never contains the literals.
const forbidden = [
  new RegExp("AI" + "za[0-9A-Za-z_-]{20,}"),
  new RegExp("generativelanguage" + "\\." + "googleapis" + "\\.com"),
  new RegExp(["GEMINI", "API", "KEY"].join("_"))
];
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (/\.(js|html|css|json)$/.test(entry.name)) {
      const content = fs.readFileSync(full, "utf8");
      for (const pattern of forbidden) {
        assert.ok(!pattern.test(content), `forbidden secret/API reference ${pattern} in ${path.relative(ROOT, full)}`);
      }
    }
  }
}
walk(EXT);
walk(path.join(ROOT, "practice-editor"));

// 10. popup.js / sidepanel.js wiring
const popupJs = fs.readFileSync(path.join(EXT, "popup.js"), "utf8");
const sidepanelJs = fs.readFileSync(path.join(EXT, "sidepanel.js"), "utf8");
assert.ok(popupJs.includes('initCompanionUI({ mode: "popup" })'));
assert.ok(sidepanelJs.includes('initCompanionUI({ mode: "sidepanel" })'));
assertFileExists("shared/companion-ui.js", "shared module");

// 11. Production extension code must never programmatically click, submit, or dispatch
  //     synthesized mouse events (no automatic SkillRack Run/Save/Submit actions).
  const productionJsFiles = [
    "background.js",
    "content.js",
    "popup.js",
    "sidepanel.js",
    "shared/companion-ui.js",
    "adapters/skillrack-adapter.js",
    "adapters/skillrack-challenge-adapter.js",
    "adapters/skillrack-page-bridge.js",
    "adapters/skillrack-progress.js"
  ];
  const autoActionPatterns = [
    /\.click\s*\(/,
    /\.submit\s*\(/,
    /requestSubmit\s*\(/,
    /new\s+MouseEvent\s*\(/,
    /new\s+PointerEvent\s*\(/
  ];
  for (const rel of productionJsFiles) {
    const full = path.join(EXT, rel);
    assert.ok(fs.existsSync(full), `expected production script missing: extension/${rel}`);
    const src = fs.readFileSync(full, "utf8");
    for (const pattern of autoActionPatterns) {
      assert.ok(
        !pattern.test(src),
        `production file extension/${rel} must never auto-click/submit (matched ${pattern})`
      );
    }
  }

  console.log("All extension manifest, HTML integrity, permission, secret-hygiene, and no-auto-submit checks PASSED");