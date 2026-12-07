// signal-scanner: merge structured signals into a scored file and re-score. No network.
// Signals file (written by the agent, research-headless.sh, or competitor-ads):
//   {"results":[{"lead_key":"<email|linkedin_url|name|company>","signals":[{"type":"funding|hiring|launch|expansion|ads",
//     "evidence":"…","source_url":"https://…","date":"YYYY-MM-DD"}]}]}
import { parseArgs, usage, readJson, writeJson, leadsOf, log, die, leadKey, isMain } from './core.mjs';
import { loadConfig } from './config.mjs';
import { validSignal } from './signals.mjs';
import { scoreLeads, scoredDoc } from './score.mjs';
import fs from 'node:fs';

const HELP = `
Usage: score-signals.sh <scored.json|-> --signals <signals.json> [--out FILE] [--config FILE]

Attaches signals to matching leads (by lead_key), then re-scores. Only signals with a source_url
and a date within 180 days count toward priority and the 0-10 signals score.
`;

export function mergeSignals(leads, results) {
  const byKey = new Map();
  for (const r of results || []) {
    if (!r || !r.lead_key || !Array.isArray(r.signals)) continue;
    const k = String(r.lead_key).toLowerCase().replace(/\/+$/, '');
    byKey.set(k, [...(byKey.get(k) || []), ...r.signals]);
  }
  let matched = 0;
  let rejected = 0;
  const out = leads.map((l) => {
    const keys = [leadKey(l), l.email && String(l.email).toLowerCase(), l.linkedin_url && String(l.linkedin_url).toLowerCase().replace(/\/+$/, '')].filter(Boolean);
    const add = keys.flatMap((k) => byKey.get(k) || []);
    if (!add.length) return l;
    matched++;
    const seen = new Set((l.signals || []).map((s) => `${s.type}|${s.source_url}`));
    const merged = [...(l.signals || [])];
    for (const s of add) {
      const k = `${s.type}|${s.source_url}`;
      if (seen.has(k)) continue;
      seen.add(k);
      const v = validSignal(s);
      if (!v.ok) rejected++;
      merged.push(v.ok ? s : { ...s, not_counted: v.reason });
    }
    return { ...l, signals: merged };
  });
  return { leads: out, matched, rejected };
}

export async function main(argv) {
  const args = parseArgs(argv, { options: ['out', 'signals', 'config'] });
  usage(HELP, args);
  if (!args.signals) die('--signals <file> is required', 2);
  if (!fs.existsSync(args.signals)) die(`signals file not found: ${args.signals}`, 2);
  const { config, path: cfgPath } = loadConfig(args.config);
  const data = await readJson(args._[0]);
  let sig;
  try { sig = JSON.parse(fs.readFileSync(args.signals, 'utf8')); } catch (e) { die(`signals file is not valid JSON: ${e.message}`, 2); }
  const { leads, matched, rejected } = mergeSignals(leadsOf(data), sig.results || []);
  const { scored, excluded } = scoreLeads([...leads, ...(data.excluded || []).map(({ excluded_reason, excluded_region, ...l }) => l)], config);
  const doc = scoredDoc(data.meta || {}, scored, excluded, cfgPath);
  const p1 = scored.filter((l) => l.priority === 1).length;
  doc.meta.signals = { matched_leads: matched, rejected_signals: rejected, priority_1: p1, merged_at: new Date().toISOString() };
  log(`signals: matched ${matched} lead(s), ${rejected} signal(s) not counted, priority 1: ${p1}`);
  writeJson(doc, args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
