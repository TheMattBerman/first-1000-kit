#!/usr/bin/env bash
# Offline eval suite. No network, no keys, no spend.
# Each test file starts its own local mock server (evals/mock-server.mjs) on 127.0.0.1 and tears it
# down when done; F1K_OFFLINE=1 makes every script refuse any other host (exit 97).
# Prints one PASS/FAIL line per test and exits non-zero on any failure.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

command -v node >/dev/null 2>&1 || { echo "FAIL: node >= 20 is required"; exit 1; }
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || { echo "FAIL: node >= 20 is required (found $(node --version))"; exit 1; }

export F1K_OFFLINE=1
export F1K_NO_DOTENV=1
unset RAPIDAPI_KEY HUNTER_API_KEY APOLLO_API_KEY INSTANTLY_API_KEY PERPLEXITY_API_KEY F1K_LIVE 2>/dev/null || true

FILES=""
for f in evals/tests/*.test.mjs; do FILES="$FILES $f"; done
# shellcheck disable=SC2086
exec node --test --test-reporter=./evals/reporter.mjs $FILES
