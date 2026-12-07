#!/usr/bin/env bash
# First 1000 Kit — pipeline runner.
#   leads (CSV import | opt-in LinkedIn mining) -> profile-enrich -> enrich -> verify -> score -> draft (template) -> lint
# Dry run by default: paid stages print estimates and spend nothing. It never uploads or sends:
# loading is a separate, gated command printed at the end.
# Compatible with macOS bash 3.2.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
SK="$ROOT/skills"

usage() {
  cat <<'USAGE'
Usage: ./run.sh [options] --csv <leads.csv>                       # primary: your list or ICP-search results
       ./run.sh [options] --source linkedin "<topic>" [max_posts]  # opt-in: LinkedIn commenters
       ./run.sh [options] "<topic>" [max_posts]                    # same as --source linkedin

Modes (pick one; default --dry-run):
  --dry-run            estimates only for paid stages; local stages (score, draft, lint) still run
  --live               call real providers. Spends credits: get the user's approval first.
  --fixture            run against the local mock server (evals only; needs F1K_OFFLINE=1 and
                       every F1K_*_BASE pointing at 127.0.0.1/localhost)

Lead sources:
  --csv FILE             import a CSV/JSON list (CRM export, event list, icp-prospector output)
  --source linkedin      mine commenters on recent LinkedIn posts (opt-in; read the README terms note)
  --linkedin-opt-in      required with --live/--fixture for any LinkedIn call (mining or profiles)
  --profile-enrich       for CSV leads with linkedin_url: also look up LinkedIn profiles (opt-in)

Options:
  --influencer <url|id>  LinkedIn: mine one person's recent posts instead of a topic search
  --config FILE          brand config (default ./brand-config.json)
  --out DIR              run directory (default ./output/<run-id>)
  --allow-domain-guess   let Hunter look up a company's domain by name (extra credits)
  --allow-accept-all     treat accept_all (catch-all) emails as safe to send
  --tiers AB             tiers to draft for (default AB)
  -h, --help             this help

Outputs (in the run directory): 01-leads.json 02-profiles.json 03-enriched.json 04-verified.json
05-scored.json 06-drafts.json lint-report.json run-manifest.json
USAGE
}

die() { echo "ERROR: $1" >&2; exit "${2:-1}"; }

MODE="dry"
SOURCE=""
CSV=""
OPTIN=""
PROFILE=""
QUERY=""
MAX_POSTS=""
INFLUENCER=""
CONFIG=""
OUT=""
TIERS="AB"
DOMAIN_GUESS=""
ACCEPT_ALL=""

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) MODE="dry"; shift ;;
    --live) MODE="live"; shift ;;
    --fixture) MODE="fixture"; shift ;;
    --csv) CSV="${2:-}"; SOURCE="csv"; shift 2 ;;
    --source) SOURCE="${2:-}"; shift 2 ;;
    --linkedin-opt-in) OPTIN="--linkedin-opt-in"; shift ;;
    --profile-enrich) PROFILE="1"; shift ;;
    --influencer) INFLUENCER="${2:-}"; shift 2 ;;
    --config) CONFIG="${2:-}"; shift 2 ;;
    --out) OUT="${2:-}"; shift 2 ;;
    --tiers) TIERS="${2:-}"; shift 2 ;;
    --allow-domain-guess) DOMAIN_GUESS="--allow-domain-guess"; shift ;;
    --allow-accept-all) ACCEPT_ALL="--allow-accept-all"; shift ;;
    -h|--help) usage; exit 0 ;;
    --*) die "unknown option: $1 (see --help)" 2 ;;
    *)
      if [ -z "$QUERY" ] && [ -z "$INFLUENCER" ]; then QUERY="$1"
      elif [ -z "$MAX_POSTS" ]; then MAX_POSTS="$1"
      else die "unexpected argument: $1" 2; fi
      shift ;;
  esac
done
MAX_POSTS="${MAX_POSTS:-10}"
case "$MAX_POSTS" in ''|*[!0-9]*) die "max_posts must be a number" 2 ;; esac
if [ -z "$SOURCE" ]; then
  if [ -n "$QUERY" ] || [ -n "$INFLUENCER" ]; then SOURCE="linkedin"; else usage >&2; die "give --csv <file> (or, opt-in, a LinkedIn topic)" 2; fi
fi
case "$SOURCE" in
  csv) [ -n "$CSV" ] || die "--source csv needs --csv <file>" 2; [ -f "$CSV" ] || die "not found: $CSV" 2 ;;
  linkedin) [ -n "$QUERY" ] || [ -n "$INFLUENCER" ] || die "--source linkedin needs a topic or --influencer" 2 ;;
  *) die "--source must be csv or linkedin" 2 ;;
esac
if [ "$SOURCE" = "linkedin" ]; then PROFILE="1"; fi
if [ "$MODE" != "dry" ] && [ -n "$PROFILE" ] && [ -z "$OPTIN" ] && [ "${F1K_LINKEDIN_OPT_IN:-}" != "1" ]; then
  die "the LinkedIn source is opt-in: add --linkedin-opt-in after the user accepts the LinkedIn terms risk (README, 'Data Sources, Terms and Compliance')" 3
fi

command -v node >/dev/null 2>&1 || die "node (>= 20) is required"
command -v jq >/dev/null 2>&1 || die "jq is required"

LIVE=""
if [ "$MODE" = "live" ]; then LIVE="--live"; fi
if [ "$MODE" = "fixture" ]; then
  [ "${F1K_OFFLINE:-}" = "1" ] || die "--fixture requires F1K_OFFLINE=1" 2
  for v in F1K_RAPIDAPI_BASE F1K_HUNTER_BASE F1K_APOLLO_BASE F1K_INSTANTLY_BASE F1K_PERPLEXITY_BASE; do
    val="${!v:-}"
    case "$val" in
      http://127.0.0.1*|http://localhost*) ;;
      *) die "--fixture requires $v to point at the local mock server (got '${val}')" 2 ;;
    esac
  done
  LIVE="--live"
fi

# Config: explicit > F1K_CONFIG > ./brand-config.json > kit copy. Dry runs may fall back to the example.
if [ -z "$CONFIG" ]; then
  if [ -n "${F1K_CONFIG:-}" ]; then CONFIG="$F1K_CONFIG"
  elif [ -f "./brand-config.json" ]; then CONFIG="./brand-config.json"
  elif [ -f "$ROOT/brand-config.json" ]; then CONFIG="$ROOT/brand-config.json"
  elif [ "$MODE" = "dry" ]; then
    CONFIG="$ROOT/brand-config.example.json"
    echo "WARN: no brand-config.json; dry run is using brand-config.example.json (cp it and fill it in)" >&2
  else
    die "no brand-config.json found (cp brand-config.example.json brand-config.json)" 2
  fi
fi
[ -f "$CONFIG" ] || die "config not found: $CONFIG" 2

RUN_ID="$(date +%Y%m%d-%H%M%S)-$$"
OUT="${OUT:-./output/$RUN_ID}"
mkdir -p "$OUT"
OUT="$(cd "$OUT" && pwd)"
TSV="$OUT/.stages.tsv"
: > "$TSV"
STARTED="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

banner() {
  echo "" >&2
  echo "━━ $1" >&2
}
record() { printf '%s\t%s\t%s\t%s\t%s\n' "$1" "$2" "$MODE" "$3" "${4:-}" >> "$TSV"; }
count() { jq '(.leads // .drafts // []) | length' "$OUT/$1"; }

echo "First 1000 Kit — mode: $MODE — output: $OUT" >&2

if [ "$SOURCE" = "csv" ]; then
  banner "1/7 import leads from $CSV"
  "$SK/lead-import/scripts/import.sh" "$CSV" --out "$OUT/01-leads.json"
  record import 01-leads.json ""
else
  banner "1/7 mine LinkedIn commenters (opt-in source)"
  if [ -n "$INFLUENCER" ]; then
    "$SK/linkedin-miner/scripts/mine.sh" --influencer "$INFLUENCER" "$MAX_POSTS" $LIVE $OPTIN --out "$OUT/01-leads.json"
  else
    "$SK/linkedin-miner/scripts/mine.sh" "$QUERY" "$MAX_POSTS" $LIVE $OPTIN --out "$OUT/01-leads.json"
  fi
  record mine 01-leads.json rapidapi
fi

if [ -n "$PROFILE" ]; then
  banner "2/7 LinkedIn profile enrichment (opt-in)"
  "$SK/lead-enricher/scripts/profile-enrich.sh" "$OUT/01-leads.json" $LIVE $OPTIN --out "$OUT/02-profiles.json"
  record profile-enrich 02-profiles.json rapidapi
else
  banner "2/7 LinkedIn profile enrichment: skipped (opt-in; pass --profile-enrich --linkedin-opt-in)"
  cp "$OUT/01-leads.json" "$OUT/02-profiles.json"
  record profile-enrich 02-profiles.json "" "skipped"
fi

banner "3/7 email enrichment"
"$SK/lead-enricher/scripts/enrich.sh" "$OUT/02-profiles.json" $LIVE $DOMAIN_GUESS --out "$OUT/03-enriched.json"
record enrich 03-enriched.json hunter+apollo

banner "4/7 email verification"
"$SK/email-verifier/scripts/verify.sh" "$OUT/03-enriched.json" $LIVE $ACCEPT_ALL --out "$OUT/04-verified.json"
record verify 04-verified.json hunter

banner "5/7 ICP scoring"
"$SK/icp-scorer/scripts/score.sh" "$OUT/04-verified.json" --config "$CONFIG" --out "$OUT/05-scored.json"
record score 05-scored.json ""

banner "6/7 template drafts (the agent normally redrafts these; see skills/outreach-writer)"
UNVERIFIED=""
if [ "$MODE" = "dry" ]; then UNVERIFIED="--include-unverified"; fi
"$SK/outreach-writer/scripts/draft-template.sh" "$OUT/05-scored.json" --config "$CONFIG" --tiers "$TIERS" $UNVERIFIED --out "$OUT/06-drafts.json"
record draft 06-drafts.json "" "template"

banner "7/7 lint (send gate)"
LINT="FAIL"
if "$SK/outreach-writer/scripts/lint-emails.sh" "$OUT/06-drafts.json" --config "$CONFIG" --report "$OUT/lint-report.json"; then LINT="PASS"; fi
record lint lint-report.json "" "$LINT"

node "$ROOT/lib/manifest.mjs" "$OUT" "$TSV" "mode=$MODE" "source=$SOURCE" "started_at=$STARTED"
rm -f "$TSV"

SHA="$(node -e 'const c=require("crypto"),f=require("fs");process.stdout.write(c.createHash("sha256").update(f.readFileSync(process.argv[1])).digest("hex"))' "$OUT/06-drafts.json")"
cat >&2 <<EOF

━━ Summary ($MODE)
  leads:           $(count 01-leads.json) (source: $SOURCE)
  with email:      $(jq '[.leads[] | select(.email != null)] | length' "$OUT/03-enriched.json")
  safe to send:    $(jq '[.leads[] | select(.safe_to_send == true)] | length' "$OUT/04-verified.json")
  tiers A/B/C/D:   $(jq -r '.meta.score | "\(.tier_a)/\(.tier_b)/\(.tier_c)/\(.tier_d) (excluded \(.excluded))"' "$OUT/05-scored.json")
  drafts:          $(count 06-drafts.json)
  lint:            $LINT
  manifest:        $OUT/run-manifest.json

Nothing was uploaded or sent. Next:
  1. Review $OUT/05-scored.json, then have the agent redraft $OUT/06-drafts.json (skills/outreach-writer).
  2. Re-lint:  $SK/outreach-writer/scripts/lint-emails.sh $OUT/06-drafts.json
  3. Preview:  $SK/instantly-loader/scripts/load.sh $OUT/06-drafts.json --campaign-id <id>
  4. Only after the user approves the drafts (sha256 $SHA):
               $SK/instantly-loader/scripts/load.sh $OUT/06-drafts.json --campaign-id <id> --confirm --yes-i-reviewed $SHA --out $OUT/07-load-result.json
EOF
