---
name: outreach-writer
description: "Draft short, personal, compliant cold-email sequences for scored leads from the user's brand-config.json, then lint them (opt-out line, postal address, approved claims only, subject and length limits). Use when the user asks to write outreach, cold emails or sequences for A/B-tier leads. Drafting is done by the agent; a config-driven template is the fallback."
---

# Outreach Writer

You (the agent) draft. `scripts/draft-template.sh` is a deterministic fallback and a format reference. Either way, `scripts/lint-emails.sh` must pass before anything can be loaded.

## How to draft

1. Read `brand-config.json`: `brand`, `sender`, `outreach` (tone, pain points, CTA), `claims_allowlist`.
2. Read `prompts/email-writer.md` and follow it for each A/B-tier lead with `safe_to_send: true` in `05-scored.json`.
3. Write `output/<run>/06-drafts.json` in this shape (same as the template's output):

```json
{"meta":{"generator":"agent","config_path":"brand-config.json","sender_name":"<sender.name>"},
 "drafts":[{"lead":{"name":"…","first_name":"…","email":"…","company":"…","tier":"A","safe_to_send":true,"engagement_text":"…"},
            "sequence":[{"step":1,"delay_days":0,"subject":"…","body":"…"},
                        {"step":2,"delay_days":3,"subject":"","body":"…"},
                        {"step":3,"delay_days":7,"subject":"","body":"…"}]}]}
```

Empty follow-up subjects reply in the same thread.

4. Lint, fix, repeat until it passes:

```bash
./skills/outreach-writer/scripts/lint-emails.sh output/<run>/06-drafts.json
```

Fallback (no agent drafting):

```bash
./skills/outreach-writer/scripts/draft-template.sh output/<run>/05-scored.json --tiers AB --out output/<run>/06-drafts.json
```

## Gates

- Drafting and lint need no approval. The user must review the drafts before `instantly-loader` sends anything.
- If lint fails, fix the drafts. Never loosen `claims_allowlist` or the sender block yourself.

## Lint rules (every step)

Opt-out line (`sender.unsubscribe_text` or equivalent) · `sender.postal_address` · signed by `sender.name` · any `$`, `%` or `Nx` number must appear in `claims_allowlist` · subject ≤ 8 words, no spam triggers, no `!`, no all-caps words, no fake `re:` on step 1 · body ≤ 120 words (address and opt-out excluded) · no `{{placeholders}}` · no more than 25 consecutive words quoted from the prospect's comment.

## Inputs / Outputs

- In: `05-scored.json`, `brand-config.json`.
- Out: `06-drafts.json`; `lint-report.json` next to it (`pass`, `drafts_sha256`, `failures[]`).
