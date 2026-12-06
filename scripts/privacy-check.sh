#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

node --input-type=module - <<'NODE'
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const root = process.cwd();
const skipDirs = new Set([".git", "node_modules", ".test-dist"]);
const textExts = new Set([".ts", ".js", ".mjs", ".json", ".md", ".sh", ".yml", ".yaml", ".txt"]);
const forbiddenFiles = new Set(["state.json", "tracker.md", "live_sample.json", "config.local.json", "bridge.token"]);

const issues = [];

// 1. Check zero runtime dependencies in package.json
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf-8"));
if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
  issues.push(`package.json must have zero runtime dependencies; found: ${Object.keys(pkg.dependencies).join(", ")}`);
}

// 2. Check extension manifest least-privilege & zero-eval invariant
const manifestPath = join(root, "extension", "manifest.json");
if (!existsSync(manifestPath)) {
  issues.push("missing extension/manifest.json");
} else {
  const mf = JSON.parse(readFileSync(manifestPath, "utf-8"));
  for (const badPerm of ["debugger", "webRequest", "cookies", "<all_urls>"]) {
    if ((mf.permissions || []).includes(badPerm) || (mf.host_permissions || []).includes(badPerm)) {
      issues.push(`extension/manifest.json contains forbidden permission: ${badPerm}`);
    }
  }
  const csp = (mf.content_security_policy && mf.content_security_policy.extension_pages) || "";
  if (!csp.includes("127.0.0.1") || /unsafe-eval|kimi\.|volces\./i.test(csp)) {
    issues.push(`extension/manifest.json CSP must restrict connect-src to localhost without unsafe-eval`);
  }
}
for (const extJs of ["extension/background.js", "extension/extractors.js", "extension/popup.js"]) {
  const full = join(root, extJs);
  if (existsSync(full)) {
    const src = readFileSync(full, "utf-8");
    if (/\beval\s*\(|\bnew\s+Function\s*\(|chrome\.debugger/.test(src)) {
      issues.push(`${extJs}: forbidden eval / new Function / chrome.debugger detected`);
    }
  }
}

// 3. Check no rent-workspace committed/present in repo root
if (existsSync(join(root, "rent-workspace"))) {
  issues.push("forbidden directory present: rent-workspace/ (keep personal workspaces outside repo or ignored)");
}

// 3. Load optional local gitignored pattern file (one regex per line)
const extraPatterns = [];
const localPatFile = join(root, ".privacy-local-patterns");
if (existsSync(localPatFile)) {
  for (const line of readFileSync(localPatFile, "utf-8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("#")) {
      extraPatterns.push({ label: `local pattern`, re: new RegExp(trimmed, "i") });
    }
  }
}

const contentChecks = [
  { label: "macOS absolute home path", re: /\/Users\/[A-Za-z0-9._-]+\// },
  { label: "Linux absolute home path", re: /\/home\/[A-Za-z0-9._-]+\// },
  { label: "Windows absolute home path", re: /[A-Za-z]:\\Users\\[A-Za-z0-9._-]+\\/ },
  { label: "GitHub token", re: /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/ },
  { label: "OpenAI-style API key", re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { label: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: "Slack token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { label: "Private key block", re: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { label: "Lark app id literal", re: /\bcli_[a-f0-9]{16}\b/ },
  { label: "Em-dash (U+2014)", re: /\u2014/ },
  { label: "En-dash (U+2013)", re: /\u2013/ },
  ...extraPatterns,
];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (skipDirs.has(name)) continue;
    const full = join(dir, name);
    const rel = relative(root, full);
    const st = statSync(full);
    if (st.isDirectory()) {
      walk(full);
      continue;
    }
    if (forbiddenFiles.has(name)) {
      issues.push(`forbidden runtime/sample file present: ${rel}`);
      continue;
    }
    if (rel === "scripts/privacy-check.sh" || rel === "package-lock.json") continue;
    if (!textExts.has(extname(name)) && name !== "LICENSE") continue;

    const text = readFileSync(full, "utf-8");
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      for (const chk of contentChecks) {
        if (chk.re.test(line)) {
          issues.push(`${rel}:${i + 1}: matched ${chk.label}`);
        }
      }
    }
  }
}

walk(root);

if (issues.length > 0) {
  console.error("privacy-check FAILED:");
  for (const msg of issues) console.error(`  - ${msg}`);
  process.exit(1);
}

console.log("privacy-check PASSED (zero personal paths, secrets, scraped files, em/en-dashes, or runtime deps).");
NODE
