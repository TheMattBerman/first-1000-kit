---
name: linkedin-miner
description: "Opt-in lead source. Find people who commented on recent LinkedIn posts about a topic (or on one person's posts) via a third-party LinkedIn data provider on RapidAPI. Use only when the user explicitly asks to mine LinkedIn engagement and has accepted the terms risk; the default sources are lead-import and icp-prospector. Commenters only. Spends provider credits and conflicts with LinkedIn's terms, so it needs the user's informed approval."
---

# LinkedIn Miner

Collects the people who **commented** on recent posts in a niche. A thoughtful comment is a stronger intent signal than a job title. Reactions ("likes") are never collected.

## Read this first: terms and risk

This skill uses an unofficial, third-party LinkedIn data API. Automated collection of LinkedIn data conflicts with LinkedIn's User Agreement, LinkedIn litigates against scrapers, and providers can disappear (Proxycurl shut down in 2025 after being sued). The provider's current status has not been verified for this release (see `docs/live-smoke.md`). Never use tools that need your own LinkedIn session cookies: they put your account at risk. Whether to use this source is the user's decision. This is not legal advice.

## Gates

- Off by default. Tell the user about the terms risk above, and get their OK to use this source. Live runs need `--linkedin-opt-in` (or `F1K_LINKEDIN_OPT_IN=1`); without it `--live` exits 3. Never add the flag on your own.
- Prefer `lead-import` (the user's own list) or `icp-prospector` first.
- Run without `--live` first and show the estimate (1 post lookup + up to N comment pulls). Run `--live` only after a yes.

## Invocation

```bash
# estimate only
./skills/linkedin-miner/scripts/mine.sh "AI marketing automation" 10
# after approval
./skills/linkedin-miner/scripts/mine.sh "AI marketing automation" 10 --live --linkedin-opt-in --out output/<run>/01-leads.json
# one person's recent posts (profile URL or public id, not a URN)
./skills/linkedin-miner/scripts/mine.sh --influencer jane-doe 5 --live --linkedin-opt-in --out output/<run>/01-leads.json
```

Options: `--date-posted past-24h|past-week|past-month` (default `past-week`).

## Inputs / Outputs

- In: topic or `--influencer`, max posts (1–100, default 10). Env: `RAPIDAPI_KEY`, optional `F1K_RAPIDAPI_HOST`.
- Out: `{meta:{source:"linkedin", query, posts_processed, commenters, unique_leads}, leads:[{name, first_name, last_name, headline, linkedin_url, engagement_type:"comment", engagement_text (≤280 chars), post_url, intent_score}]}`. Deduped by profile URL.

Next: `lead-enricher` (profile, then email).
