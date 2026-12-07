#!/usr/bin/env bash
# Remove first-1000-kit from a local agent skills directory. Your workspace (keys, config, output) is untouched.
set -euo pipefail

SKILL_NAME="first-1000-kit"
TARGET_BASE="${HOME}/.claude/skills"
FORCE=0

usage() {
  cat <<USAGE
Usage: $0 [--target PATH] [--codex] [--force] [--help]

Options:
  --target PATH   Base directory where the skill is installed (default: ${TARGET_BASE})
  --codex         Use \${CODEX_HOME:-~/.codex}/skills as the base
  --force         Skip confirmation
  --help          Show this help
USAGE
}

while [ $# -gt 0 ]; do
  case "$1" in
    --target) TARGET_BASE="${2:?--target needs a path}"; shift 2 ;;
    --codex) TARGET_BASE="${CODEX_HOME:-${HOME}/.codex}/skills"; shift ;;
    --force) FORCE=1; shift ;;
    --help|-h) usage; exit 0 ;;
    *) echo "Unknown arg: $1" >&2; usage >&2; exit 1 ;;
  esac
done

TARGET_DIR="${TARGET_BASE%/}/${SKILL_NAME}"
if [ ! -d "$TARGET_DIR" ]; then
  echo "Not installed at: ${TARGET_DIR}"
  exit 0
fi

if [ "$FORCE" -ne 1 ]; then
  printf "Remove '%s'? [y/N] " "$TARGET_DIR"
  read -r reply
  case "$reply" in
    y|Y|yes|YES) ;;
    *) echo "Cancelled"; exit 0 ;;
  esac
fi

rm -rf "$TARGET_DIR"
echo "Removed: ${TARGET_DIR}"
echo "Note: your workspace (.env, brand-config.json, output/) is untouched."
