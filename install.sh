#!/usr/bin/env bash
# Install first-1000-kit into a local agent skills directory (Claude Code by default, Codex optional).
# Compatible with macOS bash 3.2.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILL_NAME="first-1000-kit"
TARGET_BASE="${HOME}/.claude/skills"
CODEX=0
DRY_RUN=0

usage() {
  cat <<USAGE
Usage: $0 [--target PATH] [--codex] [--dry-run] [--help]

Install ${SKILL_NAME} into a local agent skills directory.
Works with any agent that reads SKILL.md skills (Claude Code, Codex, and others).

Options:
  --target PATH   Base directory where the skill folder is installed (default: ${TARGET_BASE})
  --codex         Also install into \${CODEX_HOME:-~/.codex}/skills
  --dry-run       Show actions without copying files
  --help          Show this help

Never copied: .git/, output/, memory/, .env, brand-config.json, suppression.csv.
Your keys, config and lead data stay in your workspace.
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --target) TARGET_BASE="${2:?--target needs a path}"; shift 2 ;;
    --codex) CODEX=1; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unknown arg: $1" >&2; usage >&2; exit 1 ;;
  esac
done

TARGETS="${TARGET_BASE%/}"
if [ "$CODEX" -eq 1 ]; then
  TARGETS="$TARGETS
${CODEX_HOME:-${HOME}/.codex}/skills"
fi

EXCLUDES=".git output memory .env brand-config.json suppression.csv node_modules"

echo "$TARGETS" | while IFS= read -r BASE; do
  [ -n "$BASE" ] || continue
  TARGET_DIR="${BASE}/${SKILL_NAME}"
  echo "Installing to: ${TARGET_DIR}"
  if [ "$DRY_RUN" -eq 1 ]; then
    echo "[dry-run] mkdir -p '${BASE}'"
    echo "[dry-run] copy '${SCRIPT_DIR}/' -> '${TARGET_DIR}/' (excluding: ${EXCLUDES})"
    continue
  fi
  mkdir -p "$BASE"
  if command -v rsync >/dev/null 2>&1; then
    RS_EX=""
    for e in $EXCLUDES; do RS_EX="$RS_EX --exclude=/$e"; done
    # shellcheck disable=SC2086
    rsync -a --delete $RS_EX --exclude='.env.*' --exclude='lint-report.json' "$SCRIPT_DIR/" "$TARGET_DIR/"
  else
    rm -rf "$TARGET_DIR"
    mkdir -p "$TARGET_DIR"
    cp -R "$SCRIPT_DIR"/. "$TARGET_DIR"/
    for e in $EXCLUDES; do rm -rf "${TARGET_DIR:?}/$e"; done
  fi
  echo "Install complete: ${TARGET_DIR}"
done
