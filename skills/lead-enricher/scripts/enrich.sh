#!/usr/bin/env bash
# lead-enricher: find work emails via Hunter (+ optional Apollo) (spend-gated).
# Thin wrapper: logic lives in lib/enrich.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/enrich.mjs" "$@"
