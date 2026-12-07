---
name: signal-scanner
description: "Research A-tier leads for recent, sourced buying signals (funding, hiring, launches, expansion, ads) and fold them into the ICP score and a priority. Use when the user asks which leads to contact first, or for buying signals on scored leads. Default is the agent's own web research (no key); an optional headless Perplexity Agent API path spends credits and needs approval."
---

# Signal Scanner

A signal counts only if it has a **source URL** and a **date within 180 days**. Keyword-matching a model's prose is not a signal.

## Default: agent-side research

For each A-tier lead in `05-scored.json` (cap 10 unless the user says otherwise):

1. Use your own web search/fetch tools on the company (site, newsroom, job board, reputable press).
2. Record only what a page you opened actually says. No URL, no signal. Never guess dates.
3. Write `output/<run>/signals.json`:

```json
{"results":[{"lead_key":"jane.doe@acme.io","signals":[
  {"type":"funding","evidence":"Raised a $4M seed led by …","source_url":"https://…","date":"2026-11-02"}
]}]}
```

`type` is one of `funding | hiring | launch | expansion | ads`. `lead_key` is the lead's email (or `linkedin_url`, or `name|company`).

4. Merge and re-score:

```bash
./skills/signal-scanner/scripts/score-signals.sh output/<run>/05-scored.json --signals output/<run>/signals.json --out output/<run>/05-scored.json
```

Priority: 1 = 3+ counted signals, 2 = two, 3 = one, 0 = none. Signals that don't count stay on the lead with `not_counted` and the reason.

## Optional: headless (Perplexity Agent API)

```bash
./skills/signal-scanner/scripts/research-headless.sh output/<run>/05-scored.json --tiers A --max 10            # estimate
./skills/signal-scanner/scripts/research-headless.sh output/<run>/05-scored.json --tiers A --max 10 --live --out output/<run>/signals.json
```

Calls `POST /v1/agent` with `effort: "fast"` per lead and parses the `output` array (message text + search results). Needs `PERPLEXITY_API_KEY`. The old Sonar chat-completions path is retired.

## Gates

- Agent-side research: no spend, but keep it to the A tier unless asked.
- Headless: dry run first, show the call count, `--live` after a yes.

Ads signals for consumer-facing prospects can also come from the optional `competitor-ads` skill.
