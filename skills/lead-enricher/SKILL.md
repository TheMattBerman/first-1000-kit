---
name: lead-enricher
description: "Add profile details and find work emails for leads: LinkedIn profile lookup (title, company, company domain, size, location) and Hunter email finder with optional Apollo fallback. Use after collecting leads, when the user asks to enrich leads or find emails. Spends credits, so it needs the user's approval."
---

# Lead Enricher

Two scripts, run in order:

1. `profile-enrich.sh` (opt-in LinkedIn source; skip it for CSV leads unless the user opts in) — for leads with a `linkedin_url`: title, company, `company_domain`, company size, industry, location (1 provider call per lead). Experiences/skills only with `--full-profile`. Personal emails from profiles are not kept.
2. `enrich.sh` — for leads without an email: Hunter email-finder on `company_domain` (1 credit per lookup). Optional Apollo fallback.

## Gates

- `profile-enrich.sh --live` needs `--linkedin-opt-in` (see `skills/linkedin-miner/SKILL.md` for the terms note); without it, it exits 3.
- Run each script without `--live` first; show the estimate (calls/credits) and wait for a yes.
- Suppressed emails/domains (`suppression.csv`) are skipped before any paid call.

## Invocation

```bash
./skills/lead-enricher/scripts/profile-enrich.sh output/<run>/01-leads.json --live --linkedin-opt-in --out output/<run>/02-profiles.json
./skills/lead-enricher/scripts/enrich.sh output/<run>/02-profiles.json --live --out output/<run>/03-enriched.json
```

`enrich.sh` options: `--allow-domain-guess` (if no domain is known, ask Hunter's domain-search by company name: one more credit), `--skip-apollo`, `--min-score N` (Hunter confidence, default 70). It never guesses `<company>.com`.

## Inputs / Outputs

- In: `{leads:[…]}`. Env: `RAPIDAPI_KEY` (profiles), `HUNTER_API_KEY`, optional `APOLLO_API_KEY`.
- Out: same leads plus `company_domain`, `domain_source` (`profile|input|hunter-domain-search`), `email`, `email_source` (`input|hunter|apollo`), `email_score`, `enrichment_status` (`input|found|not_found|no_domain|no_name|suppressed`).
- Errors: Hunter 401/402/403 stops with "check plan/credits"; persistent 429 stops (no more credits spent). Apollo 401/403 disables Apollo for the run with one warning (API enrichment may need a paid Apollo plan).
