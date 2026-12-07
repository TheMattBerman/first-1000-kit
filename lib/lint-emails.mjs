// outreach-writer send gate: lint every draft before anything can be loaded.
// A draft fails if any step lacks the opt-out line or the postal address, states a $/%/Nx number
// not in claims_allowlist, has a long or spammy subject, runs over 120 words, has an unresolved
// placeholder, is not signed by the configured sender, or quotes >25 words of the prospect's comment.
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, usage, writeJson, log, die, sha256File, sha256Text, isMain, ROOT } from './core.mjs';
import { loadConfig, validateConfig, readConfigFile, withDefaults, resolveConfigPath } from './config.mjs';

const HELP = `
Usage: lint-emails.sh <drafts.json> [--config brand-config.json] [--report FILE]

Writes lint-report.json next to the drafts (or --report FILE). Exit 0 = pass, 1 = fail, 2 = usage/config error.
The loader refuses any drafts file without a passing report whose sha256 matches.
`;

export const MAX_SUBJECT_WORDS = 8;
export const MAX_BODY_WORDS = 120;
export const MAX_QUOTE_WORDS = 25;
const SPAM = ['free', 'guarantee', 'guaranteed', 'risk-free', 'risk free', 'act now', 'limited time', 'urgent', 'winner',
  'cash', 'click here', 'buy now', 'no cost', 'no obligation', '100%', '$$$', 'earn money', 'double your', 'congratulations', 'last chance'];
const OPT_OUT_RE = /unsubscribe|opt[\s-]?out|reply\s+["'“‘]?(no|stop|unsubscribe)\b|won['’]?t\s+(email|contact|write)\s+(you\s+)?again/i;
const PLACEHOLDER_RE = /\{\{.*?\}\}|\[\s*(first[_ ]?name|last[_ ]?name|name|company|topic|title|your name|sender)\s*\]/i;
const CLAIM_RES = [
  /\$\s?\d[\d,]*(?:\.\d+)?\s?(?:k|m|b|bn|million|billion|thousand)?\b/gi,
  /\b\d+(?:\.\d+)?\s?(?:%|percent\b)/gi,
  /\b\d+(?:\.\d+)?x\b/gi,
];

const norm = (s) => String(s || '').toLowerCase().replace(/[\s,]+/g, ' ').trim();
const words = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, ' ').split(/\s+/).filter(Boolean);

function claimTokens(text) {
  const out = [];
  for (const re of CLAIM_RES) for (const m of String(text).matchAll(re)) out.push(m[0].trim());
  return out;
}

function longestSharedRun(a, b) {
  // Is there any (MAX_QUOTE_WORDS+1)-word run of `a` inside `b`?
  const n = MAX_QUOTE_WORDS + 1;
  if (a.length < n || b.length < n) return false;
  const hay = ` ${b.join(' ')} `;
  for (let i = 0; i + n <= a.length; i++) {
    if (hay.includes(` ${a.slice(i, i + n).join(' ')} `)) return true;
  }
  return false;
}

export function lintDrafts(doc, rawCfg) {
  const cfg = withDefaults(rawCfg);
  const failures = [];
  const fail = (who, step, rule, detail) => failures.push({ lead: who, step, rule, detail });
  const { errors } = validateConfig(rawCfg, { forSending: true });
  for (const e of errors) fail(null, null, 'config', e);
  const s = cfg.sender;
  const drafts = doc && Array.isArray(doc.drafts) ? doc.drafts : null;
  if (!drafts) {
    fail(null, null, 'structure', 'expected {"drafts":[...]}');
    return { failures, drafts: 0 };
  }
  const allow = cfg.claims_allowlist.map(norm);
  const metaSender = doc.meta && doc.meta.sender_name;
  if (metaSender && metaSender !== s.name) fail(null, null, 'sender_mismatch', `meta.sender_name "${metaSender}" != sender.name "${s.name}"`);

  drafts.forEach((d, i) => {
    const lead = (d && d.lead) || {};
    const who = lead.email || lead.name || `draft#${i + 1}`;
    const seq = d && Array.isArray(d.sequence) ? d.sequence : [];
    if (!lead.email) fail(who, null, 'structure', 'lead.email missing');
    if (!seq.length) fail(who, null, 'structure', 'empty sequence');
    if (d.sender_name && d.sender_name !== s.name) fail(who, null, 'sender_mismatch', `sender_name "${d.sender_name}" != "${s.name}"`);
    const quoteWords = words(lead.engagement_text);
    seq.forEach((st, j) => {
      const step = st.step || j + 1;
      const subject = String(st.subject || '');
      const body = String(st.body || '');
      if (!body.trim()) { fail(who, step, 'structure', 'empty body'); return; }
      if (step === 1 && !subject.trim()) fail(who, step, 'subject_length', 'step 1 needs a subject');
      if (words(subject).length > MAX_SUBJECT_WORDS) fail(who, step, 'subject_length', `${words(subject).length} words > ${MAX_SUBJECT_WORDS}`);
      const subjLc = subject.toLowerCase();
      const spam = SPAM.find((w) => new RegExp(`(^|\\W)${w.replace(/[.*+?^${}()|[\]\\$]/g, '\\$&')}(\\W|$)`, 'i').test(subjLc));
      if (spam) fail(who, step, 'subject_spam', `spam trigger "${spam}"`);
      if (/!/.test(subject)) fail(who, step, 'subject_spam', 'exclamation mark in subject');
      if (/\b[A-Z]{4,}\b/.test(subject)) fail(who, step, 'subject_spam', 'all-caps word in subject');
      if (step === 1 && /^\s*(re|fwd?)\s*:/i.test(subject)) fail(who, step, 'subject_spam', 'fake "re:/fwd:" on the first email is misleading');

      const hasOptOut = norm(body).includes(norm(s.unsubscribe_text)) || OPT_OUT_RE.test(body);
      if (!hasOptOut) fail(who, step, 'opt_out', 'no opt-out line');
      if (s.postal_address && !norm(body).includes(norm(s.postal_address))) fail(who, step, 'postal_address', 'postal address missing from signature');
      if (s.name && !body.includes(s.name)) fail(who, step, 'sender_mismatch', `not signed by "${s.name}"`);

      let counted = body;
      for (const strip of [s.postal_address, s.unsubscribe_text]) if (strip) counted = counted.split(strip).join(' ');
      const n = words(counted).length;
      if (n > MAX_BODY_WORDS) fail(who, step, 'body_length', `${n} words > ${MAX_BODY_WORDS}`);

      const ph = `${subject}\n${body}`.match(PLACEHOLDER_RE);
      if (ph) fail(who, step, 'placeholder', `unresolved "${ph[0]}"`);

      for (const tok of claimTokens(`${subject}\n${body}`)) {
        if (!allow.some((a) => a.includes(norm(tok)))) fail(who, step, 'unapproved_claim', `"${tok}" is not in claims_allowlist`);
      }
      if (quoteWords.length && longestSharedRun(quoteWords, words(body))) fail(who, step, 'long_quote', `quotes more than ${MAX_QUOTE_WORDS} words of the prospect's comment`);
    });
  });
  return { failures, drafts: drafts.length };
}

/** Resolve which config a drafts file is linted against: --config > F1K_CONFIG/./brand-config.json > meta.config_path. */
export function configFor(doc, explicit) {
  const direct = resolveConfigPath(explicit);
  if (direct) return direct;
  const mp = doc && doc.meta && doc.meta.config_path;
  if (mp) {
    const p = path.isAbsolute(mp) ? mp : path.join(ROOT, mp);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

export function lintFile(draftsPath, explicitConfig) {
  let doc;
  try { doc = JSON.parse(fs.readFileSync(draftsPath, 'utf8')); } catch (e) { die(`drafts file is not valid JSON: ${e.message}`, 2); }
  const cfgPath = configFor(doc, explicitConfig);
  if (!cfgPath) die('no brand-config.json found for lint (pass --config, or cp brand-config.example.json brand-config.json and fill in sender)', 2);
  const cfg = readConfigFile(cfgPath);
  const { failures, drafts } = lintDrafts(doc, cfg);
  return {
    pass: failures.length === 0,
    drafts_file: path.resolve(draftsPath),
    drafts_sha256: sha256File(draftsPath),
    config_path: cfgPath,
    config_sha256: sha256Text(fs.readFileSync(cfgPath, 'utf8')),
    checked_at: new Date().toISOString(),
    totals: { drafts, failures: failures.length, failed_leads: new Set(failures.map((f) => f.lead).filter(Boolean)).size },
    failures,
  };
}

export async function main(argv) {
  const args = parseArgs(argv, { options: ['config', 'report'] });
  usage(HELP, args);
  const file = args._[0];
  if (!file) die('give a drafts file. See --help.', 2);
  if (!fs.existsSync(file)) die(`not found: ${file}`, 2);
  const report = lintFile(file, args.config);
  const reportPath = args.report || path.join(path.dirname(path.resolve(file)), 'lint-report.json');
  writeJson(report, reportPath);
  if (report.pass) {
    log(`lint PASS: ${report.totals.drafts} draft(s). sha256 ${report.drafts_sha256}`);
    process.exit(0);
  }
  const byRule = {};
  for (const f of report.failures) byRule[f.rule] = (byRule[f.rule] || 0) + 1;
  log(`lint FAIL: ${report.totals.failures} problem(s), ${report.totals.failed_leads} draft(s) affected: ${Object.entries(byRule).map(([k, v]) => `${k}=${v}`).join(', ')}`);
  for (const f of report.failures.slice(0, 20)) log(`  - ${f.lead || '(all)'} step ${f.step ?? '-'}: ${f.rule}: ${f.detail}`);
  process.exit(1);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
