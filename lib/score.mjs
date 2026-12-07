// icp-scorer: deterministic, config-driven ICP score (0-100) and tier.
// Components: title 25, industry 20, company size 20, keywords 15, engagement 10, signals 10.
// Excluded titles/companies/regions are moved to `excluded` with a reason, never silently dropped.
import { parseArgs, usage, readJson, writeJson, leadsOf, log, die, isMain } from './core.mjs';
import { loadConfig } from './config.mjs';
import { countedSignals, signalPoints, priorityFor } from './signals.mjs';
import { matchRegion } from './regions.mjs';

const HELP = `
Usage: score.sh <leads.json|-> [--out FILE] [--config brand-config.json]

Scores every lead against icp.* in brand-config.json. No network, no spend.
Tiers: A >= 80, B >= 60, C >= 40, D < 40.
`;

const lc = (s) => String(s || '').toLowerCase();
const SENIOR = ['head', 'director', 'vp', 'vice president', 'chief', 'lead', 'founder', 'owner', 'ceo', 'cmo', 'cto', 'coo', 'president', 'partner', 'principal'];

function titleText(lead) {
  return [lead.title, lead.headline].filter(Boolean).join(' | ');
}

function includesAny(text, list) {
  const t = lc(text);
  return (list || []).find((x) => x && t.includes(lc(x))) || null;
}

export function scoreTitle(lead, icp) {
  const t = titleText(lead);
  if (!t) return { score: 0, reason: 'no title' };
  const hit = includesAny(t, icp.target_titles);
  if (hit) return { score: 25, reason: `title: ${hit}` };
  const senior = SENIOR.some((w) => new RegExp(`\\b${w}\\b`, 'i').test(t));
  const kw = includesAny(t, [...icp.keywords, ...icp.target_industries]);
  if (senior && kw) return { score: 15, reason: `senior + ${kw}` };
  if (senior) return { score: 10, reason: 'senior role' };
  if (kw) return { score: 6, reason: `related: ${kw}` };
  return { score: 3, reason: 'no title match' };
}

export function scoreIndustry(lead, icp) {
  const text = [lead.company_industry, lead.industry, lead.headline, lead.title, lead.company].filter(Boolean).join(' ');
  const hit = includesAny(text, icp.target_industries);
  if (hit) return { score: 20, reason: `industry: ${hit}` };
  if (lead.company_industry || lead.industry) return { score: 0, reason: 'industry outside ICP' };
  return { score: 5, reason: 'industry unknown' };
}

export function parseSize(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return { min: v, max: v };
  if (typeof v === 'object' && v !== null) {
    const min = Number(v.start ?? v.min);
    const max = Number(v.end ?? v.max);
    if (Number.isFinite(min)) return { min, max: Number.isFinite(max) ? max : Infinity };
    return null;
  }
  const s = String(v).replace(/,/g, '');
  if (/self/i.test(s)) return { min: 1, max: 1 };
  const nums = (s.match(/\d+/g) || []).map(Number);
  if (!nums.length) return null;
  if (/\+|or more|over/i.test(s) && nums.length === 1) return { min: nums[0], max: Infinity };
  return { min: Math.min(...nums), max: Math.max(...nums) };
}

export function scoreSize(lead, icp) {
  const r = parseSize(lead.company_size ?? lead.employees);
  if (!r) return { score: 10, reason: 'size unknown' };
  const min = Number.isFinite(icp.company_size.min) ? icp.company_size.min : 0;
  const max = Number.isFinite(icp.company_size.max) ? icp.company_size.max : Infinity;
  if (r.min >= min && r.max <= max) return { score: 20, reason: `size in range (${min}-${max === Infinity ? '∞' : max})` };
  if (r.max >= min && r.min <= max) return { score: 12, reason: 'size overlaps range' };
  return { score: 0, reason: 'size outside range' };
}

export function scoreKeywords(lead, icp) {
  const text = lc([lead.headline, lead.title, lead.engagement_text, lead.notes, lead.company_industry].filter(Boolean).join(' '));
  const matched = (icp.keywords || []).filter((k) => k && text.includes(lc(k)));
  if (matched.length >= 3) return { score: 15, reason: `keywords: ${matched.slice(0, 3).join(', ')}` };
  if (matched.length === 2) return { score: 10, reason: `keywords: ${matched.join(', ')}` };
  if (matched.length === 1) return { score: 5, reason: `keyword: ${matched[0]}` };
  return { score: 0, reason: 'no keywords' };
}

export function scoreEngagement(lead) {
  if (lead.engagement_type === 'comment') return { score: Math.min(10, Number(lead.intent_score) || 6), reason: 'commented on a relevant post' };
  if (lead.source === 'referral' || lead.engagement_type === 'inbound') return { score: 10, reason: 'inbound / referral' };
  return { score: 2, reason: 'no engagement signal' };
}

export function exclusionReason(lead, cfg) {
  const icp = cfg.icp;
  const t = includesAny(titleText(lead), icp.exclude_titles);
  if (t) return `title: ${t}`;
  const c = includesAny(lead.company, icp.exclude_companies);
  if (c) return `company: ${c}`;
  const region = matchRegion(lead, cfg.exclude_regions);
  if (region) return 'region';
  return null;
}

export function tierFor(score) {
  if (score >= 80) return 'A';
  if (score >= 60) return 'B';
  if (score >= 40) return 'C';
  return 'D';
}

export function scoreLeads(leads, cfg, now = new Date()) {
  const scored = [];
  const excluded = [];
  for (const lead of leads) {
    const why = exclusionReason(lead, cfg);
    if (why) {
      const region = why === 'region' ? matchRegion(lead, cfg.exclude_regions) : undefined;
      excluded.push({ ...lead, excluded_reason: why === 'region' ? 'region' : why, ...(region ? { excluded_region: region } : {}) });
      continue;
    }
    const parts = {
      title_match: scoreTitle(lead, cfg.icp),
      industry: scoreIndustry(lead, cfg.icp),
      company_size: scoreSize(lead, cfg.icp),
      keywords: scoreKeywords(lead, cfg.icp),
      engagement: scoreEngagement(lead),
    };
    const counted = countedSignals(lead.signals, now);
    parts.signals = { score: signalPoints(counted.length), reason: counted.length ? `${counted.length} sourced signal(s)` : 'no sourced signals' };
    const total = Object.values(parts).reduce((a, p) => a + p.score, 0);
    scored.push({
      ...lead,
      icp_score: total,
      tier: tierFor(total),
      signal_count: counted.length,
      priority: priorityFor(counted.length),
      score_breakdown: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, v.score])),
      score_reason: Object.values(parts).filter((p) => p.score > 5).map((p) => p.reason).join('; ') || 'low fit',
    });
  }
  scored.sort((a, b) => b.icp_score - a.icp_score);
  return { scored, excluded };
}

export function scoredDoc(meta, scored, excluded, configPath) {
  const tiers = { A: 0, B: 0, C: 0, D: 0 };
  for (const l of scored) tiers[l.tier]++;
  return {
    meta: {
      ...meta,
      score: { total: scored.length, tier_a: tiers.A, tier_b: tiers.B, tier_c: tiers.C, tier_d: tiers.D, excluded: excluded.length, max_score: 100, config_path: configPath, scored_at: new Date().toISOString() },
    },
    leads: scored,
    excluded,
  };
}

export async function main(argv) {
  const args = parseArgs(argv, { options: ['out', 'config'] });
  usage(HELP, args);
  const { config, path: cfgPath } = loadConfig(args.config);
  const data = await readJson(args._[0]);
  const all = [...leadsOf(data), ...(Array.isArray(data.excluded) ? data.excluded.map(({ excluded_reason, excluded_region, ...l }) => l) : [])];
  const { scored, excluded } = scoreLeads(all, config);
  const doc = scoredDoc(data.meta || {}, scored, excluded, cfgPath);
  const s = doc.meta.score;
  log(`scored ${s.total}: A ${s.tier_a} | B ${s.tier_b} | C ${s.tier_c} | D ${s.tier_d} | excluded ${s.excluded}`);
  writeJson(doc, args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
