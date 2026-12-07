#!/usr/bin/env bash
# instantly-loader: upload linted drafts to an existing Instantly v2 campaign (dry run unless --confirm).
# Thin wrapper: logic lives in lib/load.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/load.mjs" "$@"
