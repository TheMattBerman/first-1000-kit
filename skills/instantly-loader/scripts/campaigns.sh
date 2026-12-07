#!/usr/bin/env bash
# instantly-loader: list Instantly v2 campaigns (read-only).
# Thin wrapper: logic lives in lib/campaigns.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/campaigns.mjs" "$@"
