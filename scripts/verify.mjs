#!/usr/bin/env node
// verify.mjs - validate the generated GitHub Copilot custom agents.
//
// Static checks (always): frontmatter parses, description present, filename
// matches name, tools are known aliases or namespaced MCP tools, model (if set)
// is recognized, body is within the 30000 character prompt limit, and no gstack
// infrastructure leaked through (no {{placeholders}}, no $B/$D binaries).
//
// Live check (--live): asks the real Copilot CLI to load and run one agent
// non-interactively to confirm discovery and the model override work.
//
// Usage:
//   node scripts/verify.mjs
//   node scripts/verify.mjs --live
//   node scripts/verify.mjs --live --live-agent gstack-codex

import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8"));
const agentsDir = resolve(repoRoot, manifest.agentsDir);
const MAX = manifest.maxBodyChars ?? 30000;

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };

// Recognized tool aliases (from the Copilot custom-agents configuration reference).
const TOOL_ALIASES = new Set([
  "execute", "shell", "bash", "powershell",
  "read", "notebookread",
  "edit", "multiedit", "write", "notebookedit",
  "search", "grep", "glob",
  "agent", "custom-agent", "task",
  "web", "websearch", "webfetch",
  "todo", "todowrite",
  "*",
]);
// Known model ids available to the Copilot CLI (extend as GitHub ships more).
const KNOWN_MODELS = new Set([
  "gpt-5", "gpt-5-mini", "gpt-5.3-codex", "gpt-5.4", "gpt-5.4-mini",
  "claude-sonnet-4.5", "claude-sonnet-4.6", "claude-sonnet-5", "claude-haiku-4.5",
  "claude-opus-4.8", "gemini-cli", "kimi-k2.7-code", "mai-code-1-flash-picker",
]);

function parseFrontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---\n?/);
  if (!m) return { error: "no frontmatter block" };
  const fm = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^([a-zA-Z-]+):\s*(.*)$/);
    if (!kv) continue;
    const [, k, raw] = kv;
    if (k === "tools") {
      try { fm.tools = JSON.parse(raw); } catch { fm.tools = raw; }
    } else if (k === "description" && raw.startsWith("'")) {
      fm.description = raw.replace(/^'/, "").replace(/'\s*$/, "").replace(/''/g, "'");
    } else {
      fm[k] = raw.trim();
    }
  }
  return { fm, body: text.slice(m[0].length) };
}

function validToolName(t) {
  if (TOOL_ALIASES.has(t.toLowerCase())) return true;
  return /^[a-z0-9_.-]+\/(\*|[a-z0-9_.-]+)$/i.test(t); // namespaced MCP tool, e.g. github/*, context7/search
}

const files = existsSync(agentsDir)
  ? readdirSync(agentsDir).filter((f) => f.endsWith(".agent.md"))
  : [];
let errors = 0, warns = 0;
console.log(`Verifying ${files.length} agents in ${manifest.agentsDir}/\n`);

for (const f of files.sort()) {
  const problems = [];
  const notes = [];
  const text = readFileSync(join(agentsDir, f), "utf8");
  const { fm, body, error } = parseFrontmatter(text);
  if (error) { console.log(`  FAIL ${f}: ${error}`); errors++; continue; }

  const expectedName = f.replace(/\.agent\.md$/, "");
  if (!fm.name) problems.push("missing name");
  else if (fm.name !== expectedName) problems.push(`name '${fm.name}' != filename '${expectedName}'`);
  if (!fm.description || fm.description.length < 20) problems.push("missing/short description");
  if (fm.model && !KNOWN_MODELS.has(fm.model)) notes.push(`unrecognized model '${fm.model}'`);
  if (fm.tools && Array.isArray(fm.tools)) {
    const bad = fm.tools.filter((t) => !validToolName(t));
    if (bad.length) problems.push(`bad tool names: ${bad.join(", ")}`);
  } else if (fm.tools) {
    problems.push("tools is not a list");
  }

  const bodyLen = (body || "").length;
  if (bodyLen > MAX) problems.push(`body ${bodyLen} > ${MAX} char limit`);
  else if (bodyLen > (manifest.warnBodyChars ?? 28000)) notes.push(`body ${bodyLen} near ${MAX} limit`);

  if (/\{\{[A-Z_]+\}\}/.test(body)) problems.push("leftover {{PLACEHOLDER}} tokens");
  if (/\$B\b|\$D\b/.test(body)) problems.push("leftover gstack $B/$D binary reference");
  if (/[\u2014]/.test(text)) notes.push("contains an em dash");

  if (problems.length) {
    console.log(`  FAIL ${f}`);
    for (const p of problems) console.log(`       - ${p}`);
    errors++;
  } else {
    const modelTag = fm.model ? ` model=${fm.model}` : "";
    console.log(`  OK   ${f}  (${bodyLen}c${modelTag})`);
  }
  for (const n of notes) { console.log(`       ~ ${n}`); warns++; }
}

console.log(`\nStatic: ${files.length - errors}/${files.length} passed, ${errors} failed, ${warns} warnings.`);

if (flag("--live")) {
  const agent = val("--live-agent") || `${manifest.prefix}codex`;
  console.log(`\nLive check: loading '${agent}' via Copilot CLI ...`);
  const res = spawnSync(
    "copilot",
    ["-C", repoRoot, "-p", `Reply with exactly: LIVE_OK ${agent}`, "--agent", agent, "--allow-all-tools"],
    { encoding: "utf8", maxBuffer: 16 * 1024 * 1024, timeout: 120000 }
  );
  const out = (res.stdout || "") + (res.stderr || "");
  if (out.includes("LIVE_OK")) {
    console.log(`  OK   Copilot discovered and ran '${agent}'.`);
  } else {
    console.log(`  FAIL live check for '${agent}'. Output:\n${out.slice(0, 800)}`);
    errors++;
  }
}

process.exit(errors ? 1 : 0);
