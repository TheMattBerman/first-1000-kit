#!/usr/bin/env bash
# signal-scanner: merge structured, sourced signals and re-score (local, no spend).
# Thin wrapper: logic lives in lib/score-signals.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/score-signals.mjs" "$@"
