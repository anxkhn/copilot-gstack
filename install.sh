#!/usr/bin/env bash
# copilot-gstack installer
#
# Installs the gstack custom agents into the GitHub Copilot CLI.
#
#   ./install.sh                 install user-level (~/.copilot/agents), all projects
#   ./install.sh --repo [PATH]   install into PATH/.github/agents (default: cwd)
#   ./install.sh --context7      also register the Context7 MCP server (optional)
#   ./install.sh --uninstall     remove the gstack-*.agent.md files from the target
#
# Requires: node (to build agents), copilot (for --context7). No npm install needed.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AGENTS_SRC="$REPO_ROOT/.github/agents"
PREFIX="gstack-"

MODE="user"          # user | repo
TARGET_REPO="$PWD"
WITH_CONTEXT7=0
UNINSTALL=0

while [ $# -gt 0 ]; do
  case "$1" in
    --repo) MODE="repo"; if [ $# -gt 1 ] && [ "${2#-}" = "$2" ]; then TARGET_REPO="$2"; shift; fi ;;
    --context7) WITH_CONTEXT7=1 ;;
    --uninstall) UNINSTALL=1 ;;
    -h|--help) grep '^#' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $1" >&2; exit 1 ;;
  esac
  shift
done

if [ "$MODE" = "user" ]; then
  DEST="${COPILOT_HOME:-$HOME/.copilot}/agents"
else
  DEST="$TARGET_REPO/.github/agents"
fi

if [ "$UNINSTALL" = "1" ]; then
  echo "Removing ${PREFIX}*.agent.md from $DEST"
  rm -f "$DEST"/${PREFIX}*.agent.md 2>/dev/null || true
  echo "Done. Restart any running copilot session."
  exit 0
fi

# Build the agents if they are missing or if sources are newer.
if command -v node >/dev/null 2>&1; then
  echo "Building agents from sources ..."
  node "$REPO_ROOT/scripts/convert.mjs" >/dev/null
else
  echo "Warning: node not found, using the committed agents in .github/agents/ as-is."
fi

if [ ! -d "$AGENTS_SRC" ] || ! ls "$AGENTS_SRC"/${PREFIX}*.agent.md >/dev/null 2>&1; then
  echo "Error: no built agents found in $AGENTS_SRC" >&2
  exit 1
fi

mkdir -p "$DEST"
count=0
for f in "$AGENTS_SRC"/${PREFIX}*.agent.md; do
  cp "$f" "$DEST/"
  count=$((count + 1))
done
echo "Installed $count agents into $DEST"

if [ "$WITH_CONTEXT7" = "1" ]; then
  if command -v copilot >/dev/null 2>&1; then
    echo "Registering the Context7 MCP server ..."
    copilot mcp add context7 -- npx -y @upstash/context7-mcp || \
      echo "Context7 registration failed (already registered, or npx unavailable). Skipping."
  else
    echo "copilot not found, skipping Context7 registration."
    echo "Register it later with: copilot mcp add context7 -- npx -y @upstash/context7-mcp"
  fi
fi

cat <<EOF

Done. Start Copilot and try:

  copilot
  /agent                       browse and pick a gstack agent
  Use the gstack-office-hours agent to plan a new feature

Or non-interactively:

  copilot --agent gstack-review -p "Review my current branch"
  copilot --agent gstack-cso -p "Run a security audit on this repo"

The full sprint: gstack-office-hours -> gstack-autoplan -> (build) -> gstack-review -> gstack-qa -> gstack-ship
EOF
