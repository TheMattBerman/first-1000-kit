#!/usr/bin/env bash
# outreach-writer: send gate. Lint drafts; writes lint-report.json.
# Thin wrapper: logic lives in lib/lint-emails.mjs (Node >= 20, stdlib only). Run with --help for usage.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
exec node "$ROOT/lib/lint-emails.mjs" "$@"
