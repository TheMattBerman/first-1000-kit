// competitor-ads: validate output/<run>/competitor-ads.json (written by the agent from the StealAds
// connector) and merge prospect "ads" signals into a scored file. Local only: no network, no spend.
import fs from 'node:fs';
import { parseArgs, usage, readJson, writeJson, leadsOf, log, die, isMain } from './core.mjs';
import { loadConfig } from './config.mjs';
import { mergeSignals } from './score-signals.mjs';
import { scoreLeads, scoredDoc } from './score.mjs';

const HELP = `
Usage: competitor-ads-merge.sh --validate <competitor-ads.json>
       competitor-ads-merge.sh <scored.json|-> --ads <competitor-ads.json> [--out FILE] [--config FILE]
`;

const isUrl = (s) => typeof s === 'string' && /^https:\/\/\S+$/.test(s);
const strArr = (a) => Array.isArray(a) && a.every((x) => typeof x === 'string');

export function validate(doc) {
  const e = [];
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return ['not a JSON object'];
  if (typeof doc.collected_at !== 'string' || Number.isNaN(Date.parse(doc.collected_at))) e.push('collected_at must be an ISO date-time');
  if (typeof doc.incomplete !== 'boolean') e.push('incomplete must be true/false (library results are capped samples)');
  if (!Array.isArray(doc.rivals)) e.push('rivals must be an array');
  (doc.rivals || []).forEach((r, i) => {
    const at = `rivals[${i}]`;
    if (!r || typeof r.name !== 'string' || !r.name.trim()) e.push(`${at}.name required`);
    if (!Number.isInteger(r.ads_sampled) || r.ads_sampled < 0) e.push(`${at}.ads_sampled must be an integer >= 0`);
    if (!(r.longest_running_days === null || (typeof r.longest_running_days === 'number' && r.longest_running_days >= 0))) e.push(`${at}.longest_running_days must be a number or null`);
    for (const k of ['recurring_hooks', 'offers_seen', 'pains_addressed', 'sample_ad_links']) if (!strArr(r[k])) e.push(`${at}.${k} must be an array of strings`);
    if (strArr(r.sample_ad_links) && !r.sample_ad_links.every(isUrl)) e.push(`${at}.sample_ad_links must be https URLs`);
  });
  if (doc.prospect_signals !== undefined) {
    if (!Array.isArray(doc.prospect_signals)) e.push('prospect_signals must be an array');
    (doc.prospect_signals || []).forEach((p, i) => {
      if (!p || typeof p.lead_key !== 'string') e.push(`prospect_signals[${i}].lead_key required`);
      if (!Array.isArray(p && p.signals)) { e.push(`prospect_signals[${i}].signals must be an array`); return; }
      p.signals.forEach((s, j) => {
        if (s.type !== 'ads') e.push(`prospect_signals[${i}].signals[${j}].type must be "ads"`);
        if (!isUrl(s.source_url)) e.push(`prospect_signals[${i}].signals[${j}].source_url must be an https URL`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || ''))) e.push(`prospect_signals[${i}].signals[${j}].date must be YYYY-MM-DD`);
      });
    });
  }
  return e;
}

function load(p) {
  if (!p || !fs.existsSync(p)) die(`competitor ads file not found: ${p}`, 2);
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (err) { die(`not valid JSON: ${err.message}`, 2); }
}

export async function main(argv) {
  const args = parseArgs(argv, { options: ['out', 'ads', 'validate', 'config'] });
  usage(HELP, args);
  if (args.validate) {
    const errors = validate(load(args.validate));
    if (errors.length) { for (const x of errors) log(`invalid: ${x}`); process.exit(1); }
    log('competitor-ads.json is valid');
    return;
  }
  if (!args.ads) die('--ads <competitor-ads.json> is required (or use --validate)', 2);
  const ads = load(args.ads);
  const errors = validate(ads);
  if (errors.length) { for (const x of errors) log(`invalid: ${x}`); die('fix competitor-ads.json first', 1); }
  const { config, path: cfgPath } = loadConfig(args.config);
  const data = await readJson(args._[0]);
  const { leads, matched, rejected } = mergeSignals(leadsOf(data), ads.prospect_signals || []);
  const { scored, excluded } = scoreLeads([...leads, ...(data.excluded || []).map(({ excluded_reason, excluded_region, ...l }) => l)], config);
  const doc = scoredDoc(data.meta || {}, scored, excluded, cfgPath);
  doc.meta.competitor_ads = { rivals: ads.rivals.length, prospects_matched: matched, signals_not_counted: rejected, incomplete: ads.incomplete, collected_at: ads.collected_at };
  log(`ads signals merged into ${matched} lead(s); ${rejected} not counted`);
  writeJson(doc, args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
