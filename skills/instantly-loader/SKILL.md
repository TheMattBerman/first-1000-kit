---
name: instantly-loader
description: "Upload approved, linted cold-email drafts as leads into an existing Instantly campaign via the Instantly API v2. Use when the user says 'load to Instantly' or 'send these'. Dry run by default; a live upload needs a passing lint report, the user's explicit approval of these exact drafts, and the confirm flags."
---

# Instantly Loader

The only stage that leads to email being sent. It never creates campaigns, edits sequences or touches sending accounts: set those up in Instantly first.

## One-time campaign setup (in Instantly)

1. Create the campaign, attach warmed sending inboxes on a **secondary domain**, and keep the daily limit at or under ~30 per inbox.
2. Set the sequence steps to the custom variables the loader fills: step 1 subject `{{subject_1}}`, body `{{body_1}}`; step 2 body `{{body_2}}` (empty subject = same thread); step 3 body `{{body_3}}`. Send yourself a test to check line breaks.
3. Note the campaign id: `./skills/instantly-loader/scripts/campaigns.sh` lists them.

## Gates

1. `lint-emails.sh` must have passed on this exact file (the loader checks `lint-report.json`'s sha256 and re-lints).
2. Show the user the drafts and the dry-run summary below. Wait for an explicit yes to *these* drafts.
3. Only then run with `--confirm --yes-i-reviewed <sha256>` (the dry run prints the exact command). Never pass these flags on your own initiative.

## Invocation

```bash
# dry run (default): what would upload, which gates pass
./skills/instantly-loader/scripts/load.sh output/<run>/06-drafts.json --campaign-id <id>
# after the user approves
./skills/instantly-loader/scripts/load.sh output/<run>/06-drafts.json --campaign-id <id> --confirm --yes-i-reviewed <sha256> --out output/<run>/07-load-result.json
```

Options: `--max-leads N` (default 50), `--allow-unverified` (not recommended).

Filters before upload: suppressed emails/domains, leads without `safe_to_send: true`, duplicates, the `--max-leads` cap. Uploads go to `POST /api/v2/leads/add` in chunks of ≤ 1000 with `skip_if_in_workspace: true` and an idempotency key. The result records uploaded / skipped / blocklisted / invalid counts per chunk. The loader warns when the campaign is above 30 emails per inbox per day.

## Suppression

- `./scripts/suppress.sh <email|domain> --reason "replied no"` after any opt-out (CAN-SPAM: honor within 10 business days).
- `./skills/instantly-loader/scripts/sync-blocklist.sh` copies Instantly's block list into `suppression.csv` (read-only).

## Inputs / Outputs

- In: `06-drafts.json` + `lint-report.json`. Env: `INSTANTLY_API_KEY` (API v2; scopes `leads:create`, `campaigns:read`, `block_list_entries:read`). v1 keys and endpoints were deprecated on 2026-01-19 and are not used.
- Out: `07-load-result.json` (`meta` totals + per-chunk results). Exit 1 if any chunk failed.
