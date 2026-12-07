---
name: email-verifier
description: "Verify email addresses with Hunter before anything is sent, failing closed: only 'valid' addresses (and 'accept_all' if the user opts in) are marked safe_to_send. Use after enrichment, or when the user asks to verify or clean an email list. Spends Hunter credits, so it needs approval."
---

# Email Verifier

Bounces burn sending domains. This stage marks each lead `safe_to_send` and the loader removes everything else.

| Hunter status | safe_to_send |
|---|---|
| `valid` | yes |
| `accept_all` (catch-all domain) | only with `--allow-accept-all` |
| `webmail`, `disposable`, `invalid`, `unknown`, blocked, 202 (pending), HTTP errors | no, with `verify_reason` |
| on `suppression.csv` | no (not checked, no credit spent) |

## Gates

- Dry run first (`verify.sh <file>` prints the number of verifications); `--live` after a yes.
- A missing `HUNTER_API_KEY` in live mode is an error. Nothing passes through unverified.

## Invocation

```bash
./skills/email-verifier/scripts/verify.sh output/<run>/03-enriched.json --live --out output/<run>/04-verified.json
./skills/email-verifier/scripts/verify.sh --email someone@company.com --live
```

## Inputs / Outputs

- In: `{leads:[{email, …}]}`. Env: `HUNTER_API_KEY` (sent as `X-API-KEY` header).
- Out: every lead kept, plus `email_status`, `email_score`, `safe_to_send`, `verify_reason`; `meta.verify` counts.
