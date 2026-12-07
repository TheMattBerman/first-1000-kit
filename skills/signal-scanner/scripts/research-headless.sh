#!/usr/bin/env bash
# signal-scanner: optional headless signal research via Perplexity Agent API (spend-gated).
# Thin wrapper: logic lives in lib/research-headless.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/research-headless.mjs" --mode signals "$@"
