#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const extDir = path.join(rootDir, "extension");
const distDir = path.join(rootDir, "dist");

function syntaxCheckJs(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  let count = 0;
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) count += syntaxCheckJs(full);
    else if (e.name.endsWith(".js")) {
      execFileSync(process.execPath, ["--check", full], { stdio: "inherit" });
      count++;
    }
  }
  return count;
}

function validateManifest(manifestPath) {
  const raw = fs.readFileSync(manifestPath, "utf8");
  const json = JSON.parse(raw);
  if (json.manifest_version !== 3) throw new Error(`${manifestPath}: expected MV3`);
  const refs = [];
  if (json.background?.service_worker) refs.push(json.background.service_worker);
  if (Array.isArray(json.background?.scripts)) refs.push(...json.background.scripts);
  if (json.action?.default_popup) refs.push(json.action.default_popup);
  if (json.options_ui?.page) refs.push(json.options_ui.page);
  for (const cs of json.content_scripts || []) {
    refs.push(...(cs.js || []), ...(cs.css || []));
  }
  for (const icon of Object.values(json.icons || {})) refs.push(icon);
  for (const r of refs) {
    const p = path.join(extDir, r);
    if (!fs.existsSync(p)) throw new Error(`${manifestPath}: missing referenced file ${r}`);
  }
  return json.version;
}

function copyTree(src, dst, skipNames = new Set()) {
  fs.mkdirSync(dst, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (skipNames.has(e.name)) continue;
    const s = path.join(src, e.name);
    const d = path.join(dst, e.name);
    if (e.isDirectory()) copyTree(s, d, skipNames);
    else fs.copyFileSync(s, d);
  }
}

function zipDir(sourceDir, outZip) {
  if (fs.existsSync(outZip)) fs.unlinkSync(outZip);
  if (process.platform === "win32") {
    execFileSync(
      "powershell.exe",
      ["-NoProfile", "-Command", `Compress-Archive -Path '${sourceDir}\\*' -DestinationPath '${outZip}' -CompressionLevel Optimal -Force`],
      { stdio: "inherit" }
    );
  } else {
    execFileSync("zip", ["-r", "-q", outZip, "."], { cwd: sourceDir, stdio: "inherit" });
  }
}

const jsCount = syntaxCheckJs(extDir);
const verChrome = validateManifest(path.join(extDir, "manifest.json"));
const verFirefox = validateManifest(path.join(extDir, "manifest.firefox.json"));
if (verChrome !== verFirefox) throw new Error(`Version mismatch: chromium=${verChrome}, firefox=${verFirefox}`);

fs.mkdirSync(distDir, { recursive: true });
const stageBase = path.join(distDir, ".stage");
fs.rmSync(stageBase, { recursive: true, force: true });

// Chromium build
const chromeStage = path.join(stageBase, "chromium");
copyTree(extDir, chromeStage, new Set(["manifest.firefox.json"]));
const chromeZip = path.join(distDir, `DuazTube-Pro-v${verChrome}-chromium.zip`);
zipDir(chromeStage, chromeZip);

// Firefox build
const ffStage = path.join(stageBase, "firefox");
copyTree(extDir, ffStage, new Set(["manifest.json", "manifest.firefox.json"]));
fs.copyFileSync(path.join(extDir, "manifest.firefox.json"), path.join(ffStage, "manifest.json"));
const ffZip = path.join(distDir, `DuazTube-Pro-v${verFirefox}-firefox.zip`);
zipDir(ffStage, ffZip);

fs.rmSync(stageBase, { recursive: true, force: true });

console.log(`Checked ${jsCount} JS files + 2 manifests (v${verChrome})`);
console.log(`Built: ${chromeZip} (${fs.statSync(chromeZip).size} bytes)`);
console.log(`Built: ${ffZip} (${fs.statSync(ffZip).size} bytes)`);
