#!/usr/bin/env bash
# linkedin-miner: collect commenters on recent LinkedIn posts (spend-gated).
# Thin wrapper: logic lives in lib/mine.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/mine.mjs" "$@"
