// Optional headless research via the Perplexity Agent API (POST /v1/agent). The default path is
// agent-side research (the running agent uses its own web tools). Spend-gated: needs --live.
//   --mode signals : A-tier leads -> {"results":[{lead_key, signals:[...], sources:[...]}]} for score-signals.sh
//   --mode precall : one lead     -> {"brief_markdown": "...", "sources": [...]}
// Request/response shape follows Perplexity's Sonar->Agent migration guide (verified from docs
// 2026-12-07, not yet against a live call — see docs/live-smoke.md).
import {
  parseArgs, usage, loadDotenv, requireKey, spendGate, readJson, writeJson, leadsOf, log, die, sleep, rateDelay,
  baseUrl, leadKey, isMain,
} from './core.mjs';
import { request, assertAllowedUrl } from './http.mjs';

const HELP = `
Usage: research-headless.sh <scored.json|-> --mode signals [--tiers A] [--max 10] [--out FILE] [--live]
       research-headless.sh <lead.json|-> --mode precall [--out FILE] [--live]
`;

export function parseAgentOutput(json) {
  const out = Array.isArray(json && json.output) ? json.output : [];
  let text = '';
  const sources = [];
  for (const item of out) {
    if (item.type === 'message' && Array.isArray(item.content)) {
      for (const c of item.content) if (typeof c.text === 'string') text += c.text;
    } else if (item.type === 'search_results' && Array.isArray(item.results)) {
      for (const r of item.results) if (r && r.url) sources.push({ url: r.url, title: r.title || null, date: r.date || null });
    }
  }
  if (!text && typeof json?.output_text === 'string') text = json.output_text;
  return { text, sources };
}

export function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1);
  try { return JSON.parse(candidate); } catch { return null; }
}

function signalsPrompt(lead) {
  return `Find recent, verifiable buying signals for this company. Only report facts you found on a page you can cite.

Person: ${lead.name || ''} (${lead.title || lead.headline || ''})
Company: ${lead.company || ''}${lead.company_domain ? ` (${lead.company_domain})` : ''}

Signal types: funding, hiring, launch, expansion, ads. Only include signals dated within the last 180 days.
Reply with JSON only, no prose:
{"signals":[{"type":"funding|hiring|launch|expansion|ads","evidence":"one sentence","source_url":"https://...","date":"YYYY-MM-DD"}]}
If nothing is found, reply {"signals":[]}. Never guess a URL or a date.`;
}

function precallPrompt(lead) {
  return `Prepare a pre-call research brief in Markdown for a meeting with ${lead.name || 'this person'}${lead.company ? ` at ${lead.company}` : ''}.
Context: ${lead.title || lead.headline || ''}. ${lead.engagement_text ? `They commented: "${lead.engagement_text}".` : ''}
Sections: TL;DR, About the person, About the company (what they do, recent news with dates), Likely priorities (each with evidence),
Talking points, Questions to ask, Recommended next step. Cite a source URL for every fact. Write "not found" rather than guessing.`;
}

export async function main(argv) {
  const args = parseArgs(argv, { flags: ['live'], options: ['out', 'mode', 'tiers', 'max'] });
  usage(HELP, args);
  loadDotenv();
  const mode = args.mode || 'signals';
  if (!['signals', 'precall'].includes(mode)) die('--mode must be signals or precall', 2);
  const data = await readJson(args._[0]);
  const tiers = String(args.tiers || 'A').toUpperCase().split('');
  const max = parseInt(args.max, 10) || 10;
  const targets = mode === 'precall'
    ? [data.lead || (leadsOf(data)[0]) || data]
    : leadsOf(data).filter((l) => tiers.includes(l.tier)).slice(0, max);

  if (!spendGate(args, { calls: targets.length, provider: 'Perplexity Agent API', what: `${mode} research (effort ${mode === 'precall' ? 'high' : 'fast'})` })) {
    writeJson(mode === 'precall' ? { dry_run: true, brief_markdown: null, sources: [] } : { dry_run: true, results: [] }, args.out);
    return;
  }
  const key = requireKey('PERPLEXITY_API_KEY', 'headless research');
  const base = baseUrl('F1K_PERPLEXITY_BASE', 'https://api.perplexity.ai');
  assertAllowedUrl(base);

  const call = async (input, effort) => {
    const r = await request(`${base}/v1/agent`, { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: { effort, input }, label: 'perplexity agent', timeoutMs: 600000 });
    if (r.status === 401 || r.status === 403) die(`Perplexity: HTTP ${r.status}. Check PERPLEXITY_API_KEY and credits.`, 3);
    if (r.status === 429) die('Perplexity: still rate-limited (429) after retries.', 4);
    if (!r.ok) die(`Perplexity: HTTP ${r.status || 'network error'}`, 1);
    return parseAgentOutput(r.json);
  };

  if (mode === 'precall') {
    const { text, sources } = await call(precallPrompt(targets[0]), 'high');
    writeJson({ lead_key: leadKey(targets[0]), brief_markdown: text, sources, researched_at: new Date().toISOString() }, args.out);
    return;
  }
  const results = [];
  for (let i = 0; i < targets.length; i++) {
    const lead = targets[i];
    log(`[${i + 1}/${targets.length}] ${lead.name || ''} @ ${lead.company || ''}`);
    const { text, sources } = await call(signalsPrompt(lead), 'fast');
    const parsed = extractJson(text);
    const signals = parsed && Array.isArray(parsed.signals) ? parsed.signals : [];
    if (!parsed) log('  could not parse JSON from the answer; recording 0 signals');
    results.push({ lead_key: leadKey(lead), signals, sources });
    if (i < targets.length - 1) await sleep(rateDelay());
  }
  writeJson({ results, provider: 'perplexity-agent', researched_at: new Date().toISOString() }, args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
