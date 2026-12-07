#!/usr/bin/env bash
# lead-import: turn a CSV/JSON lead list into the kit's lead format (local, no spend). Primary lead source.
# Thin wrapper: logic lives in lib/import-leads.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/import-leads.mjs" "$@"
