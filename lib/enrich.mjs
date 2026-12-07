// lead-enricher (emails): Hunter email-finder, optional Apollo fallback.
// Domain comes from company_domain (profile/CSV). A Hunter domain-search by company name runs only
// with --allow-domain-guess. Never guesses "<company>.com". Suppressed people/domains are skipped
// before any paid lookup. Spend-gated: needs --live.
import {
  parseArgs, usage, loadDotenv, requireKey, spendGate, readJson, writeJson, leadsOf, log, die, sleep, rateDelay,
  normalizeDomain, splitName, baseUrl, isMain,
} from './core.mjs';
import { request, assertAllowedUrl } from './http.mjs';
import { loadSuppression } from './suppression.mjs';

const HELP = `
Usage: enrich.sh <leads.json|-> [--out FILE] [--live] [--allow-domain-guess] [--skip-apollo] [--min-score N]

Finds work emails for leads that have none. Leads that already have an email are passed through.
  --allow-domain-guess   if no company_domain is known, ask Hunter domain-search by company name (1 extra credit)
  --skip-apollo          never call Apollo even if APOLLO_API_KEY is set
  --min-score N          minimum Hunter confidence (default 70)
`;

export async function main(argv) {
  const args = parseArgs(argv, { flags: ['live', 'allow-domain-guess', 'skip-apollo'], options: ['out', 'min-score'] });
  usage(HELP, args);
  loadDotenv();
  const minScore = parseInt(args.min_score, 10) || 70;
  const data = await readJson(args._[0]);
  const leads = leadsOf(data);
  const supp = loadSuppression();

  const plan = leads.map((l) => {
    if (supp.check(l.email, l.company_domain)) return 'suppressed';
    if (l.email) return 'has-email';
    const d = normalizeDomain(l.company_domain);
    const { first_name, last_name } = l.first_name && l.last_name ? l : splitName(l.name);
    if (!first_name || !last_name) return 'no-name';
    if (d) return 'lookup';
    if (args.allow_domain_guess && l.company) return 'guess+lookup';
    return 'no-domain';
  });
  const hunterCalls = plan.filter((p) => p === 'lookup').length + 2 * plan.filter((p) => p === 'guess+lookup').length;
  const apolloOn = Boolean(process.env.APOLLO_API_KEY) && !args.skip_apollo;
  const lookups = plan.filter((p) => p === 'lookup' || p === 'guess+lookup').length;
  const est = `${hunterCalls} Hunter${apolloOn ? ` + up to ${lookups} Apollo` : ''}`;
  const meta = { ...(data.meta || {}) };

  if (!spendGate(args, { calls: est, provider: '', what: `${lookups} email lookup(s)` })) {
    writeJson({ meta: { ...meta, dry_run: true, enrich_estimate: { hunter_calls: hunterCalls, apollo_max: apolloOn ? lookups : 0 } }, leads }, args.out);
    return;
  }
  const hunterKey = requireKey('HUNTER_API_KEY', 'email finder');
  const hunterBase = baseUrl('F1K_HUNTER_BASE', 'https://api.hunter.io');
  const apolloBase = baseUrl('F1K_APOLLO_BASE', 'https://api.apollo.io');
  assertAllowedUrl(hunterBase);
  if (apolloOn) assertAllowedUrl(apolloBase);
  let apolloEnabled = apolloOn;

  const hunterGet = async (pathAndQuery, label) => {
    const res = await request(`${hunterBase}${pathAndQuery}`, { headers: { 'X-API-KEY': hunterKey }, label });
    if ([401, 402, 403].includes(res.status)) die(`Hunter ${label}: HTTP ${res.status}. Check HUNTER_API_KEY, plan and remaining credits.`, 3);
    if (res.status === 429) die(`Hunter ${label}: still rate-limited (429) after retries. Stopping so no more credits are spent; re-run later.`, 4);
    return res;
  };

  const stats = { total: leads.length, input_email: 0, hunter: 0, apollo: 0, suppressed: 0, no_domain: 0, no_name: 0, not_found: 0 };
  const out = [];
  for (let i = 0; i < leads.length; i++) {
    const lead = { ...leads[i] };
    const p = plan[i];
    if (p === 'suppressed') { stats.suppressed++; out.push({ ...lead, suppressed: true, enrichment_status: 'suppressed' }); continue; }
    if (p === 'has-email') {
      stats.input_email++;
      out.push({ ...lead, email: String(lead.email).toLowerCase(), email_source: lead.email_source || 'input', enrichment_status: 'input' });
      continue;
    }
    if (p === 'no-name') { stats.no_name++; out.push({ ...lead, enrichment_status: 'no_name' }); continue; }
    if (p === 'no-domain') { stats.no_domain++; out.push({ ...lead, domain_source: null, enrichment_status: 'no_domain' }); continue; }

    const { first_name, last_name } = lead.first_name && lead.last_name ? lead : splitName(lead.name);
    let domain = normalizeDomain(lead.company_domain);
    let domainSource = domain ? (lead.domain_source || (lead.profile_enriched ? 'profile' : 'input')) : null;
    log(`[${i + 1}/${leads.length}] ${lead.name || first_name} @ ${lead.company || domain || '?'}`);

    if (!domain && p === 'guess+lookup') {
      const r = await hunterGet(`/v2/domain-search?company=${encodeURIComponent(lead.company)}&limit=1`, 'domain-search');
      domain = r.ok && r.json && r.json.data ? normalizeDomain(r.json.data.domain) : null;
      domainSource = domain ? 'hunter-domain-search' : null;
      if (domain && supp.check(null, domain)) {
        stats.suppressed++;
        out.push({ ...lead, company_domain: domain, domain_source: domainSource, suppressed: true, enrichment_status: 'suppressed' });
        continue;
      }
    }
    let result = null;
    if (domain) {
      const q = `/v2/email-finder?domain=${encodeURIComponent(domain)}&first_name=${encodeURIComponent(first_name)}&last_name=${encodeURIComponent(last_name)}`;
      const r = await hunterGet(q, 'email-finder');
      const d = r.ok && r.json && r.json.data;
      if (d && d.email) {
        if ((d.score || 0) >= minScore) {
          result = { email: d.email, score: d.score || 0, source: 'hunter' };
          stats.hunter++;
        } else {
          log(`  hunter: low confidence (${d.score}), not used`);
        }
      }
    }
    if (!result && apolloEnabled) {
      const body = { first_name, last_name, organization_name: lead.company || undefined, domain: domain || undefined, linkedin_url: lead.linkedin_url || undefined, reveal_personal_emails: false };
      const r = await request(`${apolloBase}/api/v1/people/match`, { method: 'POST', headers: { 'x-api-key': process.env.APOLLO_API_KEY }, body, label: 'apollo people/match' });
      if (r.status === 401 || r.status === 403) {
        apolloEnabled = false;
        log(`WARN: Apollo returned HTTP ${r.status} (API enrichment may need a paid plan). Apollo disabled for the rest of this run.`);
      } else if (r.ok && r.json && r.json.person && r.json.person.email) {
        const person = r.json.person;
        result = { email: person.email, score: person.email_status === 'verified' ? 90 : 60, source: 'apollo' };
        stats.apollo++;
      }
    }
    if (!result) stats.not_found++;
    out.push({
      ...lead,
      first_name: lead.first_name || first_name,
      last_name: lead.last_name || last_name,
      company_domain: domain,
      domain_source: domainSource,
      email: result ? String(result.email).toLowerCase() : null,
      email_source: result ? result.source : null,
      email_score: result ? result.score : 0,
      enrichment_status: result ? 'found' : 'not_found',
    });
    await sleep(rateDelay());
  }
  log(`enrich: hunter ${stats.hunter}, apollo ${stats.apollo}, had email ${stats.input_email}, not found ${stats.not_found}, no domain ${stats.no_domain}, suppressed ${stats.suppressed}`);
  writeJson({ meta: { ...meta, enrich: { ...stats, apollo_disabled: apolloOn && !apolloEnabled, enriched_at: new Date().toISOString() } }, leads: out }, args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
