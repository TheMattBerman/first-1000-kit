---
name: icp-scorer
description: "Score leads 0-100 against the user's ideal customer profile in brand-config.json and assign A/B/C/D tiers, excluding off-profile titles, companies and privacy-sensitive regions with a reason. Use when the user asks to score, rank, tier or qualify leads. Local and free."
---

# ICP Scorer

Deterministic and config-driven. Edit `icp` in `brand-config.json`; don't edit code.

| Component | Points | From |
|---|---|---|
| Title | 0–25 | `icp.target_titles` (exact), seniority + keyword, seniority |
| Industry | 0–20 | `icp.target_industries` vs industry/headline/company |
| Company size | 0–20 | `icp.company_size.min/max` vs `company_size` ("51-200", "500+", a number) |
| Keywords | 0–15 | `icp.keywords` in headline/title/comment/notes |
| Engagement | 0–10 | comment intent (2 when there is no engagement signal) |
| Signals | 0–10 | sourced signals from `signal-scanner` (1 → 5, 2 → 8, 3+ → 10) |

Tiers: **A** ≥ 80, **B** ≥ 60, **C** ≥ 40, **D** < 40.

Exclusions (moved to `excluded[]` with `excluded_reason`): `icp.exclude_titles`, `icp.exclude_companies`, and `exclude_regions` (default `EU, EEA, UK, CH, CA`) matched on `location`/`country`. Those regions need the user's own lawful-basis review (GDPR/UK GDPR, Swiss FADP, CASL) before they are enabled.

## Gates

None: scoring is local. Changing the ICP or the region list is the user's call.

## Invocation

```bash
./skills/icp-scorer/scripts/score.sh output/<run>/04-verified.json --out output/<run>/05-scored.json
./skills/icp-scorer/scripts/score.sh leads.json --config path/to/brand-config.json
```

## Inputs / Outputs

- In: `{leads:[…]}`; config from `--config`, `F1K_CONFIG` or `./brand-config.json`.
- Out: `{meta.score:{tier_a…tier_d, excluded, max_score:100}, leads:[…+icp_score, tier, score_breakdown, score_reason, signal_count, priority], excluded:[…]}` sorted by score.

For judgment calls the rules can't make (an odd title, a company that is clearly a fit), say so to the user and suggest an ICP edit rather than hand-editing scores.
