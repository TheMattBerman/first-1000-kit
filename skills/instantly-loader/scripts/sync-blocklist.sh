#!/usr/bin/env bash
# instantly-loader: copy the Instantly block list into suppression.csv (read-only).
# Thin wrapper: logic lives in lib/blocklist-sync.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/blocklist-sync.mjs" "$@"
