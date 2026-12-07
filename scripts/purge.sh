#!/usr/bin/env bash
# Delete output runs older than retention_days.
# Thin wrapper: logic lives in lib/purge.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec node "$ROOT/lib/purge.mjs" "$@"
