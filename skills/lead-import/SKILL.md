---
name: lead-import
description: "Import a lead list (CSV or JSON: CRM export, event attendees, newsletter signups, or icp-prospector results) into the kit's lead format. This is the default way to start the pipeline. Local only, no spend. Use when the user has a list of people or companies to reach, or after icp-prospector writes a CSV."
---

# Lead Import

Start here. A list the user already has a reason to contact (customers' lookalikes, event attendees,
inbound signups, a CRM segment) beats any scraped list on reply rate and on legal footing.

## Gates

- Local only: no network calls, no credits. No approval needed to run it.
- Rows on `suppression.csv` (email or domain) are dropped before they enter the pipeline.
- Unrecognised columns are ignored and listed in `meta.ignored_columns` (data minimisation). Do not
  add sensitive fields (personal phone numbers, home addresses, notes about private life).
- With `--source icp-search`, every row needs a `source_url` (where the company/person was found);
  rows without one are rejected. That keeps agent-found leads traceable.
- Ask the user where the list came from and record it. Do not import purchased lists of personal
  emails, or anything the user is not allowed to use for outreach.

## Invocation

```bash
./skills/lead-import/scripts/import.sh examples/leads.example.csv --out output/<run>/01-leads.json
./skills/lead-import/scripts/import.sh found.csv --source icp-search --out output/<run>/01-leads.json
# or the whole pipeline:
./run.sh --dry-run --csv examples/leads.example.csv
```

## Inputs / Outputs

- In: CSV with a header row (quoted fields, embedded commas/newlines and BOM are handled) or JSON
  (`[...]` or `{leads:[...]}`). Recognised columns, case-insensitive, with common aliases:
  `name` or `first_name`+`last_name`, `email`, `title`, `company`, `company_domain` (`domain`,
  `website`), `linkedin_url`, `location`/`city`/`state`/`country`, `company_size` (`employees`),
  `industry`, `notes`, `source_url`.
- Out: `{meta:{source, file, rows, imported, suppressed, duplicates, ignored_columns}, leads:[…]}`.
  Rows with neither a name nor an email are skipped. Duplicates (same email, LinkedIn URL, or
  name+domain) keep the first row.
- Next: `lead-enricher` (`enrich.sh`) finds missing emails; leads that already have an email go
  straight to `email-verifier`.
