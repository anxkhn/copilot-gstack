# copilot-gstack

This repository is a port of gstack to the GitHub Copilot CLI. It provides a set
of custom agents that give Copilot structured engineering roles. Each agent is a
specialist: CEO reviewer, engineering manager, designer, staff reviewer, QA lead,
security officer, release engineer, and debugger.

## The agents

Agents live in `.github/agents/*.agent.md` and install to `~/.copilot/agents/`.
Invoke one with the `/agent` picker, by naming it in a prompt ("use the
gstack-review agent"), or with `copilot --agent gstack-<name>`.

### Think and plan

| Agent | What it does |
|-------|-------------|
| `gstack-office-hours` | Start here. Reframes a product idea with six forcing questions before you write code. Produces a design doc. |
| `gstack-plan-ceo-review` | CEO-level review. Finds the 10-star product in the request. Four scope modes and an 11-section deep review. |
| `gstack-plan-eng-review` | Locks architecture, data flow, edge cases, and full test coverage. The required shipping gate. |
| `gstack-plan-design-review` | Rates each design dimension 0 to 10, detects AI slop, maps every interaction state. |
| `gstack-autoplan` | Orchestrator. Runs the CEO, design, and eng reviews as subagents and surfaces only taste decisions. |

### Build, review, debug

| Agent | What it does |
|-------|-------------|
| `gstack-review` | Pre-landing PR review. Finds bugs that pass CI but break in production. Auto-fixes the obvious ones. |
| `gstack-investigate` | Systematic root-cause debugging. Iron Law: no fixes without investigation first. |
| `gstack-codex` | Cross-model second opinion running on GPT-5.3-Codex. Review, challenge, or consult modes. Read only. |

### Test, ship, secure

| Agent | What it does |
|-------|-------------|
| `gstack-qa` | Tests the running app like a real user (Playwright MCP or the project e2e runner), fixes bugs, writes regression tests. |
| `gstack-ship` | Runs tests, audits coverage, reviews the diff, bumps the version, commits, pushes, opens the PR. |
| `gstack-cso` | OWASP Top 10 plus STRIDE security audit with a zero-noise confidence gate. |

### Reflect and safety

| Agent | What it does |
|-------|-------------|
| `gstack-retro` | Team-aware weekly retrospective from git history. |
| `gstack-document-release` | Updates every doc to match what shipped and maps documentation debt. |
| `gstack-guard` | Advisory safety mode: destructive-command warnings plus directory-scoped edit locking. |

## The sprint

The agents run in the order a sprint runs. Each feeds the next.

    gstack-office-hours -> gstack-autoplan -> (implement) -> gstack-review -> gstack-qa -> gstack-ship -> gstack-retro

## Cross-model second opinion

`gstack-codex` sets `model: gpt-5.3-codex` in its frontmatter, so it runs on a
genuinely different model than the primary Copilot agent. `gstack-review`,
`gstack-ship`, and the plan reviews invoke it as a subagent to get a review from
a different model, then synthesize the two finding sets. Findings both models
reach independently are the highest-confidence ones.

## Build and verify

Agents are generated from `sources/*.md` plus `scripts/manifest.json`.

    npm run build      # assemble sources into .github/agents/*.agent.md
    npm run verify     # validate frontmatter, tool names, models, 30k char limit
    npm run verify:live  # also load one agent through the real Copilot CLI

To port another gstack skill, add it to `scripts/manifest.json` and either write
`sources/<slug>.md` or let Copilot distill it from the gstack source with
`node scripts/convert.mjs --distill-missing`.
