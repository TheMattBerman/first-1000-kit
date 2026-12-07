---
name: icp-prospector
description: "Find companies (and, where public, the right person) that match the user's ICP using the agent's own web search, and write them to a CSV with a source URL per row for lead-import. Use when the user has no list yet, or asks to find companies like their best customers. No paid API in the kit; uses whatever search the host agent has."
---

# ICP Prospector

The kit's second lead source, after the user's own lists. The agent searches the open web for
companies that match `brand-config.json` (`icp` block), checks each one against public evidence, and
writes a CSV that `lead-import` turns into leads.

## Gates

- Use the host agent's web search or browsing tools. Do not log in to sites, use the user's session
  cookies, or scrape sites whose terms forbid it (LinkedIn included). Company websites, press
  releases, job boards' public posts, funding news and public directories are fine.
- Every row needs a `source_url` that a person can open and see the evidence. No URL, no row.
- People: only work identities that are publicly tied to the company (team page, press release,
  conference speaker list). Never guess personal emails; leave `email` empty and let
  `lead-enricher` look up a work address (which is spend-gated).
- Show the user the list (company, why it fits, source) before importing. Cap at the number the
  user asked for (default 25).

## Steps

1. Read `brand-config.json` → `icp` (titles, industries, company size, keywords, exclusions) and
   `exclude_regions`. Ask for anything missing: geography, tech stack, growth signals to look for.
2. Run the prompt in `prompts/icp-prospector.md` with your search tools.
3. Write the results to `output/<run>/icp-search.csv` with columns:
   `company,company_domain,industry,company_size,country,name,title,linkedin_url,notes,source_url`.
4. Import and continue:

```bash
./skills/lead-import/scripts/import.sh output/<run>/icp-search.csv --source icp-search --out output/<run>/01-leads.json
./run.sh --dry-run --csv output/<run>/icp-search.csv      # or run the rest of the pipeline
```

## Outputs

- `icp-search.csv`: one row per named buyer, each with `source_url`. `lead-import` skips rows with
  no person (no name and no email), so list companies without a publicly named buyer separately
  for the user instead.
- Signals found along the way (funding, hiring, launches) go in `notes` with their date and URL, and
  can be passed to `signal-scanner` (`score-signals.sh`) as structured signals.
