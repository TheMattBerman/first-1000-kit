#!/usr/bin/env bash
# lead-enricher: add LinkedIn profile fields to leads (spend-gated).
# Thin wrapper: logic lives in lib/profile-enrich.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/profile-enrich.mjs" "$@"
