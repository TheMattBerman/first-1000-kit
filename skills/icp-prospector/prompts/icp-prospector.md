# ICP Company Prospector

Find companies that match this Ideal Customer Profile, using web search. Prefer quality over
quantity; skip anything you cannot back with a public source.

## ICP criteria (from brand-config.json, plus what the user told you)

- Industry: {{industries}}
- Company size (employees): {{company_size}}
- Buyer titles: {{titles}}
- Keywords / problem they have: {{keywords}}
- Tech stack (if relevant): {{required_tech}}
- Geography: {{geography}} (never include: {{exclude_regions}})
- Growth signals that make now a good time: {{growth_signals}}

## For each company, find

1. Company name and website domain
2. Employee count or range (say where it came from)
3. Industry
4. Evidence it fits: tech stack (job posts, docs, integrations pages), the problem, the market
5. Recent signals with dates (last 180 days): funding, hiring for relevant roles, launches,
   leadership changes. Each with its URL.
6. The likely buyer (name + title) only if a public company page or press release names them
7. One sentence on why they fit

## Output

A CSV with this header, one row per named buyer:

```
company,company_domain,industry,company_size,country,name,title,linkedin_url,notes,source_url
```

- `source_url`: the page that best shows the fit (required on every row).
- `notes`: signals as `YYYY-MM-DD: what happened (url)`, separated by `; `.
- Leave `email` out. If no public source names a buyer, do not invent one: list that company
  separately (name, domain, why it fits, source) for the user to decide.

Find {{count}} companies.
