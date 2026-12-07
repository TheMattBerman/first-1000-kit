# First 1000 Kit — Setup Guide

From clone to a reviewed first batch. Everything up to step 5 spends nothing.

---

## Step 1: Install and check

```bash
git clone https://github.com/TheMattBerman/first-1000-kit.git
cd first-1000-kit
./install.sh            # Claude Code: ~/.claude/skills/first-1000-kit
./install.sh --codex    # also Codex: ${CODEX_HOME:-~/.codex}/skills/first-1000-kit
./doctor.sh
./evals/run.sh          # offline; should end with "0 failed"
```

Needs bash (macOS 3.2 is fine), Node ≥ 20 and jq.

---

## Step 2: Brand, sender and ICP

```bash
cp brand-config.example.json brand-config.json
```

Fill in (the lint gate refuses to pass drafts until these are real):

- `sender.name`, `sender.title`, `sender.company`
- `sender.postal_address`: a valid physical postal address (street address, or a registered PO box / private mailbox). Required in every commercial email.
- `sender.unsubscribe_text`: default "Not relevant? Reply 'no' and I won't email again."
- `brand.value_prop`, `outreach.pain_points`, `outreach.cta_question`
- `claims_allowlist`: the only numbers or proof points emails may state, written exactly as you can back them up (e.g. "Customers cut weekly reporting time by 40%"). Leave empty to make no numeric claims.
- `icp.*`: target titles, industries, company size, keywords, exclusions
- `exclude_regions`: default `["EU","EEA","UK","CH","CA"]`. See README, "Data Sources, Terms and Compliance".
- `retention_days`: how long run data is kept (default 30)

Then `./doctor.sh` should show "brand-config.json valid for sending".

---

## Step 3: Keys

```bash
cp .env.example .env
```

| Key | For | Notes |
|---|---|---|
| `HUNTER_API_KEY` | email finder + verifier | Free plan ≈ 50 credits/month: enough to test. Finder and verifier both use credits. |
| `INSTANTLY_API_KEY` | loading leads | **API v2** key (v1 is deprecated). Scopes: `leads:create`, `campaigns:read`, `block_list_entries:read`. |
| `RAPIDAPI_KEY` | LinkedIn miner + profile lookups | Only if you use the LinkedIn source. Read the terms note in the README first. |
| `APOLLO_API_KEY` | optional email fallback | API enrichment may require a paid Apollo plan; on 401/403 the kit turns Apollo off for the run. |
| `PERPLEXITY_API_KEY` | optional headless research | Not needed: by default your agent researches with its own web tools. |

Keys are only read from the environment / `.env` and sent in headers.

---

## Step 4: Instantly (sending) setup

Do this in Instantly; the kit never creates campaigns or touches sending accounts.

1. **Domains and inboxes.** Buy 1–2 secondary domains (never cold-email from your main domain). Create 2–3 inboxes per domain, set SPF, DKIM and DMARC, and turn on warm-up for 2–3 weeks before the first cold send.
2. **Campaign.** Create a campaign, attach the warmed inboxes, set a daily limit of at most ~30 per inbox, and set the steps to `{{subject_1}}` / `{{body_1}}`, then `{{body_2}}` and `{{body_3}}` (empty subjects for follow-ups). Send yourself a test.
3. **Campaign id.** `./skills/instantly-loader/scripts/campaigns.sh` lists your campaigns.
4. **Suppression.** Import your existing do-not-contact list, then keep it in sync:

```bash
./scripts/suppress.sh former-customer.com someone@example.com --reason "do not contact"
./skills/instantly-loader/scripts/sync-blocklist.sh     # copies Instantly's block list (read-only)
```

---

## Step 5: Dry run

```bash
./run.sh --dry-run --csv examples/leads.example.csv     # or your own CSV export
```

No list yet? Ask your agent to run `icp-prospector` ("find 25 companies that match my ICP"); it writes a CSV you pass to `--csv`. The LinkedIn source is opt-in: `./run.sh --dry-run --source linkedin "AI marketing automation" 10`.

Prints the estimated calls per paid stage and writes `output/<run-id>/` (01–06, `lint-report.json`, `run-manifest.json`). Nothing is spent or sent.

---

## Step 6: First live batch (spends credits)

Approve the estimate, then:

```bash
./run.sh --live --csv your-leads.csv
# opt-in LinkedIn source, only after reading the README terms note:
# ./run.sh --live --source linkedin --linkedin-opt-in "AI marketing automation" 10
```

Review the results:

```bash
jq '.meta.score' output/<run-id>/05-scored.json
jq '.leads[] | select(.tier=="A") | {name, title, company, icp_score, score_reason}' output/<run-id>/05-scored.json
```

Then let your agent redraft `06-drafts.json` (outreach-writer skill) and lint it:

```bash
./skills/outreach-writer/scripts/lint-emails.sh output/<run-id>/06-drafts.json
```

---

## Step 7: Load (sends email)

```bash
# dry run: what would upload, which gates pass, and the exact confirm command
./skills/instantly-loader/scripts/load.sh output/<run-id>/06-drafts.json --campaign-id <id>
```

Read the drafts. If you approve them, run the printed command (it ends in `--confirm --yes-i-reviewed <sha256>`). Editing the drafts after linting changes the hash, so lint again.

---

## After sending

- Replies of "no", "stop", "unsubscribe": `./scripts/suppress.sh <email>` (honor within 10 business days).
- Clean up old data: `./scripts/purge.sh --dry-run`, then `./scripts/purge.sh`.

---

## Troubleshooting

| Symptom | Fix |
|---|---|
| `dry run: would spend …` and nothing happens | Expected. Add `--live` once you've approved the estimate. |
| `OFFLINE GUARD: refusing …` (exit 97) | `F1K_OFFLINE=1` is set in your shell; unset it for live runs. |
| `HUNTER_API_KEY is not set` | Add it to `.env` in the folder you run from (or the kit folder). |
| Hunter `HTTP 402/403` | Out of credits or plan limit. |
| Instantly `HTTP 401/403` | Use an API v2 key with the scopes above. |
| `lint FAIL: … postal_address` | Fill in `sender.postal_address`; every step must contain it. |
| `refusing to load: no passing lint report` | Run `lint-emails.sh` on that exact file and fix every failure. |
| Few emails found | Leads need a `company_domain`; enable profile enrichment or `--allow-domain-guess`. |
| Most leads excluded with `region` | Your ICP is in an excluded region. See the compliance section before changing `exclude_regions`. |
