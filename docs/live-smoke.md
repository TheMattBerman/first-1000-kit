# Live smoke test (before tagging a release)

The eval suite runs entirely against a local mock. Request and response shapes were taken from each
provider's public docs on 2026-12-07 but have **not** been exercised against the live APIs. Before a
release, with the maintainer's approval and their own keys, run one minimal call per provider and
record the result here. Do not upload leads or send email as part of this test.

| Provider | Call | Cost | Date | Result | Notes |
|---|---|---|---|---|---|
| RapidAPI LinkedIn provider | `mine.sh "<topic>" 1 --live --linkedin-opt-in` (only if you use the LinkedIn source; 1 search + 1 comments call) | ~2 calls | — | not run | Confirms host/endpoints still exist (`F1K_RAPIDAPI_HOST`). |
| Hunter | `enrich.sh` on 1 lead with a known domain, `--live` | 1 credit | 2026-12-07 | pass | Header auth works; confidence parsed (60, below the default 70, so correctly not used). |
| Hunter | `verify.sh --email <known address> --live` | 1 credit | 2026-12-07 | pass | `valid`, score 100, `safe_to_send: true`. |
| Instantly v2 | `campaigns.sh` (`GET /api/v2/campaigns`) | free | 2026-12-07 | pass | Read-only. No lead upload. `sync-blocklist.sh` (`GET /api/v2/block-lists-entries`) also passed. |
| Perplexity Agent API (optional) | `research-headless.sh <1 A-tier lead> --live` | usage | — | not run | Confirms `output[]` parsing (`message` / `search_results`). |
