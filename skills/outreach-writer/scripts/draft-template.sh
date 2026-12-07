#!/usr/bin/env bash
# outreach-writer: deterministic config-driven draft fallback (local, no spend).
# Thin wrapper: logic lives in lib/draft-template.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/draft-template.mjs" "$@"
