#!/usr/bin/env bash
# icp-scorer: score leads against brand-config.json ICP (local, no spend).
# Thin wrapper: logic lives in lib/score.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/score.mjs" "$@"
