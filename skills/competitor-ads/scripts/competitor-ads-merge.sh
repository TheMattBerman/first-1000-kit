#!/usr/bin/env bash
# competitor-ads: validate competitor-ads.json and merge prospect ads signals into scores (local, no spend).
# Thin wrapper: logic lives in lib/competitor-ads-merge.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/competitor-ads-merge.mjs" "$@"
