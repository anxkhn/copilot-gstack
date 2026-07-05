#!/usr/bin/env node
// convert.mjs - build GitHub Copilot custom agents from gstack skills.
//
// Two ways to get an agent body:
//   1. A curated body in sources/<slug>.md (preferred, deterministic).
//   2. Distilled on demand from the gstack SKILL.md.tmpl by GitHub Copilot CLI
//      itself (`--distill-missing` / `--regen`), then cached into sources/.
//
// The script assembles frontmatter (from manifest.json) + body into
// .github/agents/<prefix><slug>.agent.md and validates each result.
//
// Usage:
//   node scripts/convert.mjs                     build all agents from sources
//   node scripts/convert.mjs --skill review      build one agent
//   node scripts/convert.mjs --distill-missing   distill any skill lacking a source
//   node scripts/convert.mjs --regen qa,ship     force re-distill via Copilot
//   node scripts/convert.mjs --list              list skills in the manifest

import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, "..");
const manifest = JSON.parse(readFileSync(join(here, "manifest.json"), "utf8"));

const agentsDir = resolve(repoRoot, manifest.agentsDir);
const sourcesDir = resolve(repoRoot, manifest.sourcesDir);
const gstackDir = resolve(repoRoot, manifest.gstackDir);
const MAX = manifest.maxBodyChars ?? 30000;
const WARN = manifest.warnBodyChars ?? 28000;

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const val = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : null; };

if (flag("--list")) {
  for (const s of manifest.skills) {
    console.log(`${manifest.prefix}${s.slug}`.padEnd(28), s.model ? `[${s.model}]` : "");
  }
  process.exit(0);
}

const only = (val("--skill") || val("--regen") || "").split(",").map((s) => s.trim()).filter(Boolean);
const regen = new Set((val("--regen") || "").split(",").map((s) => s.trim()).filter(Boolean));
const distillMissing = flag("--distill-missing") || regen.size > 0;

mkdirSync(agentsDir, { recursive: true });
mkdirSync(sourcesDir, { recursive: true });

// ---- YAML frontmatter emitter (controlled schema, no external deps) ----
function yamlSingleQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}
function buildFrontmatter(skill) {
  const name = `${manifest.prefix}${skill.slug}`;
  const lines = ["---", `name: ${name}`, `description: ${yamlSingleQuote(skill.description.trim())}`];
  if (skill.model) lines.push(`model: ${skill.model}`);
  lines.push(`tools: ${JSON.stringify(skill.tools)}`);
  lines.push("---", "");
  return lines.join("\n");
}

// ---- Copilot-driven distillation of a gstack skill into an agent body ----
function conversionPrompt(slug, tmpl) {
  return [
    `You are converting a gstack "skill" (built for Claude Code) into the BODY of a GitHub Copilot CLI custom agent.`,
    `Skill: ${slug}`,
    ``,
    `Output ONLY the agent body in Markdown (no YAML frontmatter, the caller adds it).`,
    `Wrap your entire output between the exact sentinel lines:`,
    `===BEGIN AGENT BODY===`,
    `===END AGENT BODY===`,
    ``,
    `Conversion rules:`,
    `- Preserve the methodology, the exact forcing questions, iron laws, rubrics, phases, modes, and the gstack voice.`,
    `- Strip every gstack infrastructure detail: {{PLACEHOLDER}} template tokens, the $B/$D browser/design binaries,`,
    `  ~/.gstack paths, telemetry, gbrain, session tracking, update checks, ELI16 mode, model overlays, and the`,
    `  external Codex CLI wiring.`,
    `- Use only capabilities a Copilot CLI agent has: reading files, searching, editing, running shell commands,`,
    `  web search, and invoking other custom agents as subagents (the gstack-* agents).`,
    `- If the skill referenced the external Codex CLI, replace it with an instruction to invoke the`,
    `  "gstack-codex" custom agent (which runs on a different model for a real cross-model second opinion).`,
    `- Keep the body UNDER ${MAX} characters. Be faithful but concise. No emojis. No em dashes.`,
    `- Start with a one-paragraph role statement, then the methodology sections, then Rules and Handoff.`,
    ``,
    `The gstack source skill (SKILL.md.tmpl) follows between markers:`,
    `<<<GSTACK_SOURCE`,
    tmpl,
    `GSTACK_SOURCE`,
  ].join("\n");
}

function distill(slug) {
  const candidates = [
    join(gstackDir, slug, "SKILL.md.tmpl"),
    join(gstackDir, slug, "SKILL.md"),
  ];
  const tmplPath = candidates.find(existsSync);
  if (!tmplPath) throw new Error(`no gstack source found for '${slug}' in ${gstackDir}`);
  let tmpl = readFileSync(tmplPath, "utf8");
  if (tmpl.length > 60000) tmpl = tmpl.slice(0, 60000); // keep prompt bounded
  const prompt = conversionPrompt(slug, tmpl);
  console.log(`  distilling '${slug}' via Copilot (model: ${manifest.distillModel}) ...`);
  const res = spawnSync(
    "copilot",
    ["-p", prompt, "--model", manifest.distillModel, "--allow-all-tools"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, timeout: 300000 }
  );
  if (res.status !== 0 && !res.stdout) {
    throw new Error(`copilot failed for '${slug}': ${res.stderr || res.error}`);
  }
  const out = res.stdout || "";
  const m = out.match(/===BEGIN AGENT BODY===\s*([\s\S]*?)\s*===END AGENT BODY===/);
  if (!m) throw new Error(`no sentinels in Copilot output for '${slug}' (got ${out.length} chars)`);
  let body = m[1].trim();
  body = body.replace(/^```(?:markdown|md)?\s*\n([\s\S]*)\n```$/m, "$1").trim();
  return body + "\n";
}

// ---- main ----
const skills = manifest.skills.filter((s) => only.length === 0 || only.includes(s.slug));
const results = [];
for (const skill of skills) {
  const srcPath = join(sourcesDir, `${skill.slug}.md`);
  let body;
  try {
    const needDistill = regen.has(skill.slug) || (!existsSync(srcPath) && distillMissing);
    if (needDistill) {
      body = distill(skill.slug);
      writeFileSync(srcPath, body);
    } else if (existsSync(srcPath)) {
      body = readFileSync(srcPath, "utf8");
    } else {
      results.push({ slug: skill.slug, status: "SKIP (no source, use --distill-missing)", chars: 0 });
      continue;
    }
    const full = buildFrontmatter(skill) + body.trimEnd() + "\n";
    if (body.length > MAX) throw new Error(`body ${body.length} > ${MAX} char limit`);
    const outPath = join(agentsDir, `${manifest.prefix}${skill.slug}.agent.md`);
    writeFileSync(outPath, full);
    const warn = body.length > WARN ? " (WARN: near limit)" : "";
    results.push({ slug: skill.slug, status: "OK" + warn, chars: body.length });
  } catch (e) {
    results.push({ slug: skill.slug, status: "FAIL: " + e.message, chars: 0 });
  }
}

console.log(`\nBuilt into ${manifest.agentsDir}/ (prefix "${manifest.prefix}"):\n`);
for (const r of results) {
  console.log(`  ${(manifest.prefix + r.slug).padEnd(26)} ${String(r.chars).padStart(6)}c  ${r.status}`);
}
const failed = results.filter((r) => r.status.startsWith("FAIL")).length;
console.log(`\n${results.length} skills, ${results.filter((r) => r.status.startsWith("OK")).length} ok, ${failed} failed.`);
process.exit(failed ? 1 : 0);
