// lead-enricher (profiles): add title/company/domain/size/location from the LinkedIn provider.
// Spend-gated: 1 call per lead with a linkedin_url. Experiences/skills only with --full-profile.
import {
  parseArgs, usage, loadDotenv, requireKey, spendGate, readJson, writeJson, leadsOf, log, die, sleep, rateDelay, isMain, isLive,
} from './core.mjs';
import { assertAllowedUrl } from './http.mjs';
import * as li from './providers/linkedin-rapidapi.mjs';

const HELP = `
Usage: profile-enrich.sh <leads.json|-> [--out FILE] [--live --linkedin-opt-in] [--full-profile]

Opt-in: this calls the LinkedIn data provider, so --live also needs --linkedin-opt-in.

Looks up each lead's LinkedIn profile (title, company, company_domain, size, industry, location).
Leads without linkedin_url, or already profile_enriched, are passed through.
`;

export async function main(argv) {
  const args = parseArgs(argv, { flags: ['live', 'full-profile', 'linkedin-opt-in'], options: ['out'] });
  usage(HELP, args);
  loadDotenv();
  const data = await readJson(args._[0]);
  const leads = leadsOf(data);
  const todo = leads.filter((l) => l.linkedin_url && !l.profile_enriched);
  const meta = { ...(data.meta || {}), profile_stage: { total: leads.length, lookups: todo.length } };

  if (todo.length) li.requireOptIn(args, isLive(args));
  if (!spendGate(args, { calls: todo.length, provider: 'RapidAPI', what: 'profile lookups' })) {
    writeJson({ meta: { ...meta, dry_run: true }, leads }, args.out);
    return;
  }
  const key = requireKey('RAPIDAPI_KEY', 'LinkedIn provider');
  assertAllowedUrl(li.config().base);

  let enriched = 0;
  const out = [];
  let n = 0;
  for (const lead of leads) {
    if (!lead.linkedin_url || lead.profile_enriched) { out.push(lead); continue; }
    n++;
    log(`[${n}/${todo.length}] ${lead.name || lead.linkedin_url}`);
    const p = await li.profile(key, lead.linkedin_url);
    if (!p) {
      log('  profile not found, keeping lead as-is');
      out.push({ ...lead, profile_enriched: false });
    } else {
      const norm = li.normalizeProfile(p, Boolean(args.full_profile));
      const merged = { ...lead };
      for (const [k, v] of Object.entries(norm)) if (v !== null && v !== undefined) merged[k] = v;
      if (!merged.name && norm.full_name) merged.name = norm.full_name;
      merged.profile_enriched = true;
      enriched++;
      out.push(merged);
    }
    if (n < todo.length) await sleep(rateDelay());
  }
  log(`profiles enriched: ${enriched}/${todo.length}`);
  writeJson({ meta: { ...meta, profile_stage: { ...meta.profile_stage, enriched } }, leads: out }, args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
