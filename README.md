# The First 1000 Customers Kit

**An open-source AI GTM system: agent skills that find warm leads, enrich and score them, and draft compliant outreach. It does the repetitive work of a GTM hire for roughly $120–250/month in tools ([itemized](#costs)).**

Plain `SKILL.md` skills plus small bash/Node scripts. Works with any agent that reads skills: Claude Code, Codex, and others.

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)
[![Agent Skills](https://img.shields.io/badge/Agent-Skills-blue)](#quick-start)
[![Works with Claude Code](https://img.shields.io/badge/Works%20with-Claude%20Code-7c3aed)](https://claude.com/product/claude-code)

---

## What It Does

```text
Your list / ICP search → Enrich → Verify → Score (ICP) → Signals → Draft → Lint → Load to Instantly
```

1. **Start** from your own list (CRM export, event attendees, signups) or let your agent find ICP-fit companies on the open web, each with a source link. Mining LinkedIn commenters is an opt-in extra (see [terms](#data-sources-terms-and-compliance-read-before-sending)).
2. **Enrich** them with company details and work emails (Hunter, optional Apollo)
3. **Verify** every address before it can be sent to (fail closed)
4. **Score** them against *your* ICP from `brand-config.json` (A/B/C/D tiers)
5. **Prioritize** with sourced buying signals: funding, hiring, launches
6. **Draft** short, personal emails from your offer and your approved claims
7. **Lint** every draft: opt-out line, postal address, approved numbers only, length and subject rules
8. **Load** approved drafts into an existing Instantly campaign

**You stay in control:** every paid lookup shows an estimate and waits for your OK, and nothing is uploaded or sent until you've reviewed the drafts and confirmed.

---

## Why This Exists

I've spent 20 years in marketing. Scaled Fireball Whisky from one state to a billion-dollar global brand. Ran campaigns for Heineken, Hennessy, Buffalo Trace. Now I run [Emerald Digital](https://emerald.digital), an AI-first marketing agency.

Here's what I learned: **Most startups can't afford a GTM engineer.** So founders do outbound manually (slow), hire too early (expensive), or skip it entirely (fatal).

This kit is the system I wish I had. It does the repetitive part of a GTM engineer's job (finding, enriching, scoring and drafting) so a founder can spend their time on replies and calls. It doesn't replace judgment: you still approve every send.

I'm open-sourcing it because the best marketing happens when founders can actually reach their customers.

---

## Quick Start

```bash
git clone https://github.com/TheMattBerman/first-1000-kit.git
cd first-1000-kit

./install.sh                 # → ~/.claude/skills/first-1000-kit   (add --codex for Codex)
cp .env.example .env         # keys are only needed for --live runs
cp brand-config.example.json brand-config.json   # fill in sender, ICP, offer, claims
./doctor.sh                  # checks tools, exec bits, config; never prints keys
./evals/run.sh               # offline test suite: local mocks, no keys, no spend
./run.sh --dry-run --csv examples/leads.example.csv   # estimates only, nothing spent or sent
```

Then ask your agent: *"Import my leads.csv and draft outreach"* or *"Find 25 companies that match my ICP"*. It runs the dry run, shows you the estimate, and goes live only when you say so.

Opt-in LinkedIn source (read the terms note first): `./run.sh --dry-run --source linkedin "AI marketing automation" 10`, and add `--linkedin-opt-in` to the `--live` run.

Requirements: bash (macOS 3.2+ is fine), Node ≥ 20, jq. See [SETUP.md](SETUP.md) for keys, Instantly setup and warm-up.

---

## The Skills

| Skill | What it does | Spends? |
|---|---|---|
| `lead-import` | Imports your CSV/JSON list (CRM, events, signups); the default start | free |
| `icp-prospector` | Agent web search for ICP-fit companies → CSV with a source URL per row | free |
| `linkedin-miner` (opt-in) | Commenters on recent LinkedIn posts in your niche; needs `--linkedin-opt-in` | RapidAPI credits |
| `lead-enricher` | Profile details + work emails (Hunter, optional Apollo) | credits |
| `email-verifier` | Verifies emails; only `valid` is safe to send | Hunter credits |
| `icp-scorer` | 0–100 score and A/B/C/D tier from your ICP | free |
| `signal-scanner` | Sourced buying signals (agent web research) → priority | free (headless option: credits) |
| `outreach-writer` | Agent-drafted sequences + the lint send gate | free |
| `instantly-loader` | Uploads approved drafts to an existing Instantly campaign (API v2) | sends email |
| `pre-call-research` | Sourced brief before a booked call | free (headless option: credits) |
| `competitor-ads` (optional) | What competitors run on Meta ads; long-running ads as a prospect signal (StealAds connector) | StealAds allowance |

The root [`SKILL.md`](SKILL.md) orchestrates them. Each skill also runs standalone; see `skills/<name>/SKILL.md`.

---

## Approval Gates

| Step | What happens without approval | What needs your explicit OK |
|---|---|---|
| LinkedIn mining or profile lookups | Dry run prints the terms notice | `--live --linkedin-opt-in` (or `F1K_LINKEDIN_OPT_IN=1`) |
| Mining, enrichment, verification, headless research | Prints "dry run: would spend N calls" and stops | Re-running with `--live` |
| Scoring, signals merge, drafting, lint | Runs | — |
| Loading to Instantly | Dry run: shows what would upload and which gates pass | `--confirm --yes-i-reviewed <sha256 of the drafts>`, only after a passing lint on that exact file |

Suppressed contacts (`suppression.csv`), unverified emails and anything over `--max-leads` (default 50) are removed before upload. Opt-out replies: `./scripts/suppress.sh someone@example.com`.

---

## Data Sources, Terms and Compliance (read before sending)

*Not legal advice. You are responsible for how you use this kit.*

- **Lead sources.** The default sources are your own lists of people you have a reason to contact and companies your agent finds on public web pages (every row keeps its `source_url`). Don't import purchased lists of personal emails.
- **LinkedIn (opt-in).** The LinkedIn miner and profile lookups are off unless you pass `--linkedin-opt-in`. They use an unofficial third-party data API. Automated collection of LinkedIn data conflicts with LinkedIn's User Agreement, LinkedIn takes legal action against scrapers, and providers can vanish overnight. Whether to use it is your call. Never use tools that need your LinkedIn session cookies: that puts your own account at risk. The kit collects commenters only, stores comment text capped at 280 characters, and skips profile history unless you ask for it.
- **CAN-SPAM (US), including B2B.** Every commercial email needs a working opt-out and your valid physical postal address, honest subject lines, and opt-outs honored within 10 business days. The lint gate refuses drafts without the opt-out line and address; `suppress.sh` records opt-outs.
- **GDPR / UK GDPR / Swiss FADP / CASL.** Emailing people in the EU, EEA, UK, Switzerland or Canada needs a lawful basis (and, under GDPR, telling people where you got their data within a month); Canada's CASL is stricter still. Those regions are excluded by default (`exclude_regions` in `brand-config.json`). Only remove them after your own review.
- **Data retention.** Lead data lives in `output/<run>/` (gitignored). `./scripts/purge.sh` deletes runs older than `retention_days` (default 30).
- **Deliverability.** Send from secondary domains with warmed inboxes, never your primary domain. Stay at or under ~30 cold emails per inbox per day (the loader warns above that). Verify before sending; the verifier fails closed.
- **Claims.** Drafts can only state numbers that are in your `claims_allowlist`. The kit has no offer of its own and never signs as anyone but your configured sender.

---

## Optional: Competitor Ads

If your buyers advertise on Meta (DTC, ecommerce, consumer apps, local services), the `competitor-ads` skill uses the [StealAds](https://stealads.ai) connector in your agent to see which pains, offers and hooks your competitors keep paying for, and flags A-tier prospects that have run Meta ads for months as a budget signal. It's agent-only and approval-gated; no kit script calls StealAds. For pure enterprise B2B, skip it.

---

## Costs

Monthly list prices as of December 2026. Prices change; check each vendor's pricing page before you budget.

| Item | Needed? | Monthly | Notes |
|---|---|---|---|
| Instantly Outreach, Growth plan | Yes, to send | $47 | 5,000 emails and 1,000 uploaded contacts per month. All plans include API access. |
| Hunter, Starter plan | Yes, past testing | $49 (about $34 billed annually) | The free plan (about 50 credits/month) covers a test run. Finding and verifying both use credits. |
| LinkedIn data provider (RapidAPI) | Only if you opt in to the LinkedIn source | Not verified; varies by plan | Re-check the listing before relying on it (see `docs/live-smoke.md`). |
| Sending inboxes + secondary domains | Yes, for deliverability | About $20–30 | For example 2–3 Google Workspace or Microsoft 365 mailboxes plus domains. Never cold-email from your primary domain. |
| Your agent (Claude Code, Codex, …) | Yes, runs the skills and drafts | Your existing plan | No separate LLM API key is needed. |
| Apollo | Optional | $0+ | Email lookup through the API may need a paid plan. |
| Perplexity Agent API | Optional, headless research only | Usage-based | The default is your agent's own web research. |
| StealAds | Optional, competitor ads | Per StealAds plan | Approval-gated. |

**Realistic starter total: about $120–250/month** at around 1,000 new contacts a month, plus your agent plan.

---

## Using It From Claude Code, Codex or Other Agents

- **Claude Code:** `./install.sh`, then ask in plain language ("score these leads against my ICP", "write outreach for the A tier", "prep me for my call with Jane at Acme"). `CLAUDE.md` has the stage contracts.
- **Codex:** `./install.sh --codex` (installs to `${CODEX_HOME:-~/.codex}/skills`). `AGENTS.md` has the short rules.
- **Any other agent or plain shell:** every stage is a script with `--help`; `./run.sh` chains them.

Drafting and research are done by your agent with its own model and web tools, so the kit needs no LLM API key.

---

## File Structure

```text
first-1000-kit/
├── SKILL.md                 # orchestrator skill (stage order, gates)
├── CLAUDE.md / AGENTS.md    # agent guides
├── README.md / SETUP.md
├── run.sh                   # pipeline runner (dry run by default)
├── doctor.sh / install.sh / uninstall.sh
├── .env.example / brand-config.example.json
├── lib/                     # stdlib Node modules behind every script
├── scripts/                 # suppress.sh, purge.sh
├── skills/<name>/           # SKILL.md + scripts/ (+ prompts/)
├── evals/                   # offline tests, mock server, fixtures
└── docs/                    # live smoke-test checklist
```

---

## Contributing

PRs welcome. Keep it stdlib (bash + Node ≥ 20), keep `./evals/run.sh` green and offline, and keep every paid or sending step behind its gate.

Ideas: more lead sources, more sending tools, better scoring, a review UI.

---

## License

MIT. Use it, fork it, build on it.

---

## About

Built by [Matt Berman](https://twitter.com/themattberman).

- Twitter/X: [@themattberman](https://twitter.com/themattberman)
- Newsletter: [Big Players](https://bigplayers.co)
- Agency: [Emerald Digital](https://emerald.digital)

*Star the repo if this helps. It tells me to keep building.*
