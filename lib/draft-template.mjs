// outreach-writer fallback: deterministic, config-driven 3-step sequence. No offer, claim or sender
// is hardcoded — everything comes from brand-config.json. The agent normally drafts instead (see
// skills/outreach-writer/SKILL.md); either way, drafts must pass lint-emails.sh before load.
import path from 'node:path';
import { parseArgs, usage, readJson, writeJson, leadsOf, log, die, splitName, isMain, ROOT } from './core.mjs';
import { loadConfig } from './config.mjs';

const HELP = `
Usage: draft-template.sh <scored.json|-> [--out FILE] [--config FILE] [--tiers AB] [--include-unverified]

Drafts a 3-step sequence for each lead in the chosen tiers that has an email and safe_to_send=true
(--include-unverified also drafts unverified leads, for previews; the loader still refuses them).
`;

function firstName(lead) {
  return lead.first_name || splitName(lead.name).first_name || 'there';
}

function lowerFirst(s) {
  const t = String(s || '').trim().replace(/[.!]+$/, '');
  return t ? t[0].toLowerCase() + t.slice(1) : t;
}

export function signature(sender, withAddress = true) {
  const lines = [sender.name];
  const role = [sender.title, sender.company].filter(Boolean).join(', ');
  if (role) lines.push(role);
  if (withAddress && sender.postal_address) lines.push(sender.postal_address);
  return lines.join('\n');
}

export function draftFor(lead, cfg, ctx = {}) {
  const s = cfg.sender;
  const brand = cfg.brand || {};
  const o = cfg.outreach || {};
  const name = firstName(lead);
  const company = lead.company || '';
  const pain = (o.pain_points || [])[0];
  const topic = ctx.topic && !/^influencer:/.test(ctx.topic) ? ctx.topic : null;

  let opener;
  if (lead.engagement_type === 'comment' && topic) opener = `I saw your comment on a recent LinkedIn post about ${topic}.`;
  else if (company) opener = `I'm reaching out because ${company} looks like the kind of team ${brand.name || s.company} works with.`;
  else opener = `I'm reaching out because your work looks close to what ${brand.name || s.company} focuses on.`;

  const what = brand.value_prop ? `${brand.name || s.company}: ${lowerFirst(brand.value_prop)}.` : `${brand.name || s.company} might be relevant to you.`;
  const painLine = pain ? `If ${lowerFirst(pain)} is on your list this quarter, it may be worth a look.` : '';
  const cta = o.cta_question || 'Worth a short conversation?';
  const subject = (o.subject_template || (company ? 'question about {company}' : 'quick question'))
    .replace(/\{company\}/g, company).replace(/\{first_name\}/g, name).trim();
  const foot = (withAddress = true) => `${signature(s, withAddress)}\n\n${s.unsubscribe_text}`;

  const step1 = [`Hi ${name},`, opener, [what, painLine].filter(Boolean).join(' '), cta, foot()].join('\n\n');
  const step2 = [`Hi ${name},`, `Following up on my note${pain ? ` about ${lowerFirst(pain)}` : ''}. Happy to send a short overview if that's easier than a call.`, foot()].join('\n\n');
  const step3 = [`Hi ${name},`, `I'll close the loop here. If the timing is better later, just reply and I'll pick it back up.`, foot()].join('\n\n');

  return {
    lead: {
      name: lead.name || null,
      first_name: name,
      email: lead.email || null,
      company: company || null,
      tier: lead.tier || null,
      icp_score: lead.icp_score ?? null,
      safe_to_send: lead.safe_to_send === true,
      engagement_text: lead.engagement_text || null,
    },
    source: 'template',
    sender_name: s.name,
    // Empty follow-up subjects = reply in the same thread (Instantly behaviour).
    sequence: [
      { step: 1, delay_days: 0, subject, body: step1 },
      { step: 2, delay_days: 3, subject: '', body: step2 },
      { step: 3, delay_days: 7, subject: '', body: step3 },
    ],
  };
}

export async function main(argv) {
  const args = parseArgs(argv, { flags: ['include-unverified'], options: ['out', 'config', 'tiers'] });
  usage(HELP, args);
  const { config, path: cfgPath } = loadConfig(args.config);
  if (!config.sender.name) die('sender.name is missing in brand-config.json — the template never invents a sender.', 2);
  const data = await readJson(args._[0]);
  const tiers = String(args.tiers || 'AB').toUpperCase().split('');
  const pool = leadsOf(data).filter((l) => tiers.includes(l.tier) && l.email && (l.safe_to_send === true || args.include_unverified));
  const topic = data.meta && data.meta.query;
  const drafts = pool.map((l) => draftFor(l, config, { topic }));
  const rel = path.relative(ROOT, cfgPath);
  log(`drafted ${drafts.length} sequence(s) from template (tiers ${tiers.join('')})`);
  writeJson({
    meta: {
      generator: 'template',
      config_path: rel.startsWith('..') ? cfgPath : rel,
      sender_name: config.sender.name,
      tiers: tiers.join(''),
      unverified_included: Boolean(args.include_unverified),
      created_at: new Date().toISOString(),
    },
    drafts,
  }, args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
