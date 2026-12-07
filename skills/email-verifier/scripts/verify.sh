#!/usr/bin/env bash
# email-verifier: verify emails with Hunter, fail closed (spend-gated).
# Thin wrapper: logic lives in lib/verify.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/verify.mjs" "$@"
