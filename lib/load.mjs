// instantly-loader: upload linted drafts to an EXISTING Instantly campaign (API v2).
// Dry run by default. A live upload needs ALL of:
//   --confirm, --yes-i-reviewed <sha256 of the drafts file>, a passing lint-report.json whose hash
//   matches, a clean re-lint, and INSTANTLY_API_KEY. Suppressed and unverified leads are removed.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  parseArgs, usage, loadDotenv, requireKey, writeJson, log, die, sha256File, baseUrl, isMain,
} from './core.mjs';
import { request, assertAllowedUrl } from './http.mjs';
import { loadSuppression } from './suppression.mjs';
import { lintFile } from './lint-emails.mjs';

const HELP = `
Usage: load.sh <drafts.json> --campaign-id <id> [--max-leads 50] [--out FILE]
       load.sh <drafts.json> --campaign-id <id> --confirm --yes-i-reviewed <drafts-sha256>

Without --confirm this is a dry run: it prints what would be uploaded and which gates pass.
The campaign (sequence + sending accounts) must already exist in Instantly; set its steps to
{{subject_1}}/{{body_1}}, {{subject_2}}/{{body_2}}, {{subject_3}}/{{body_3}}.
Options:
  --max-leads N         cap per run (default 50)
  --allow-unverified    include leads without safe_to_send=true (not recommended)
`;

export const CHUNK = 1000;
export const MAX_PER_INBOX = 30;

function payloadFor(d) {
  const lead = d.lead || {};
  const full = String(lead.name || '').trim().split(/\s+/);
  const custom = { tier: lead.tier || '' };
  (d.sequence || []).forEach((st, i) => {
    custom[`subject_${i + 1}`] = st.subject || '';
    custom[`body_${i + 1}`] = st.body || '';
  });
  return {
    email: String(lead.email).toLowerCase(),
    first_name: lead.first_name || full[0] || '',
    last_name: lead.last_name || full.slice(1).join(' ') || '',
    company_name: lead.company || '',
    custom_variables: custom,
  };
}

async function askSha(sha) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  const answer = await new Promise((r) => rl.question(`Type the first 12 characters of the drafts sha256 (${sha}) to send: `, r));
  rl.close();
  return answer.trim() === sha.slice(0, 12);
}

export async function main(argv) {
  const args = parseArgs(argv, { flags: ['confirm', 'allow-unverified'], options: ['out', 'campaign-id', 'max-leads', 'yes-i-reviewed', 'config'] });
  usage(HELP, args);
  loadDotenv();
  const file = args._[0];
  if (!file) die('give a drafts file. See --help.', 2);
  if (!fs.existsSync(file)) die(`not found: ${file}`, 2);
  let doc;
  try { doc = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { die(`drafts file is not valid JSON: ${e.message}`, 2); }
  const drafts = Array.isArray(doc.drafts) ? doc.drafts : die('expected {"drafts":[...]} (output of draft-template.sh or the agent drafter)', 2);
  const sha = sha256File(file);
  const maxLeads = Math.max(1, parseInt(args.max_leads, 10) || 50);
  const campaignId = args.campaign_id;

  // Filters: suppression, verification, cap.
  const supp = loadSuppression();
  const removed = { suppressed: [], unverified: 0, no_email: 0, over_cap: 0 };
  let leads = [];
  const seen = new Set();
  for (const d of drafts) {
    const l = d.lead || {};
    if (!l.email) { removed.no_email++; continue; }
    const em = String(l.email).toLowerCase();
    if (seen.has(em)) continue;
    seen.add(em);
    if (supp.check(em)) { removed.suppressed.push(em); continue; }
    if (l.safe_to_send !== true && !args.allow_unverified) { removed.unverified++; continue; }
    leads.push(payloadFor(d));
  }
  if (leads.length > maxLeads) { removed.over_cap = leads.length - maxLeads; leads = leads.slice(0, maxLeads); }

  // Lint gate: report must exist, pass, match this file's hash, and a fresh re-lint must pass.
  const reportPath = path.join(path.dirname(path.resolve(file)), 'lint-report.json');
  const gate = { report: reportPath, report_found: false, report_pass: false, hash_match: false, relint_pass: false };
  if (fs.existsSync(reportPath)) {
    gate.report_found = true;
    try {
      const rep = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
      gate.report_pass = rep.pass === true;
      gate.hash_match = rep.drafts_sha256 === sha;
      if (gate.report_pass && gate.hash_match) gate.relint_pass = lintFile(file, args.config || rep.config_path).pass;
    } catch { /* unreadable report = not found */ }
  }
  const lintOk = gate.report_found && gate.report_pass && gate.hash_match && gate.relint_pass;
  const summary = {
    campaign_id: campaignId || null,
    drafts_sha256: sha,
    drafts: drafts.length,
    would_upload: leads.length,
    removed_suppressed: removed.suppressed.length,
    removed_unverified: removed.unverified,
    removed_no_email: removed.no_email,
    removed_over_cap: removed.over_cap,
    lint_gate: gate,
  };

  if (!args.confirm) {
    log(`dry run: would upload ${leads.length} lead(s) to campaign ${campaignId || '(none given)'}; removed ${removed.suppressed.length} suppressed, ${removed.unverified} unverified, ${removed.over_cap} over --max-leads`);
    log(`lint gate: ${lintOk ? 'PASS' : `NOT READY (report ${gate.report_found ? 'found' : 'missing'}, pass=${gate.report_pass}, hash match=${gate.hash_match})`}`);
    if (!campaignId) log('note: --campaign-id is required for a live upload');
    log(`to send after the user approves: load.sh ${file} --campaign-id ${campaignId || '<id>'} --confirm --yes-i-reviewed ${sha}`);
    writeJson({ meta: { dry_run: true, ...summary }, sample: leads.slice(0, 3).map((l) => ({ email: l.email, first_name: l.first_name, company_name: l.company_name, subject_1: l.custom_variables.subject_1 })) }, args.out);
    return;
  }

  // ---- live path: every gate must pass ----
  if (!lintOk) die(`refusing to load: no passing lint report for this exact drafts file (${reportPath}). Run lint-emails.sh first and fix every failure.`, 3);
  if (!campaignId) die('refusing to load: --campaign-id is required (the kit never creates campaigns).', 2);
  if (!args.yes_i_reviewed) {
    if (process.stdin.isTTY && !(await askSha(sha))) die('refusing to load: confirmation did not match.', 3);
    if (!process.stdin.isTTY) die(`refusing to load: pass --yes-i-reviewed ${sha} after the user has reviewed these drafts.`, 3);
  } else if (args.yes_i_reviewed !== sha) {
    die('refusing to load: --yes-i-reviewed does not match the drafts sha256 (the file changed since review?).', 3);
  }
  if (!leads.length) die('nothing to load after suppression/verification filters.', 3);
  const key = requireKey('INSTANTLY_API_KEY', 'v2 key with scopes leads:create, campaigns:read');
  const base = baseUrl('F1K_INSTANTLY_BASE', 'https://api.instantly.ai');
  assertAllowedUrl(base);
  const auth = { authorization: `Bearer ${key}` };

  const camp = await request(`${base}/api/v2/campaigns/${encodeURIComponent(campaignId)}`, { headers: auth, label: 'instantly get campaign' });
  if (camp.status === 401 || camp.status === 403) die(`Instantly: HTTP ${camp.status}. Use an API v2 key with scopes leads:create and campaigns:read.`, 3);
  if (camp.status === 404) die(`Instantly: campaign ${campaignId} not found.`, 3);
  if (!camp.ok) die(`Instantly get campaign: HTTP ${camp.status || 'network error'}`, 1);
  const inboxes = Array.isArray(camp.json && camp.json.email_list) ? camp.json.email_list.length : 0;
  const daily = camp.json && Number(camp.json.daily_limit);
  if (Number.isFinite(daily) && daily / Math.max(1, inboxes) > MAX_PER_INBOX) {
    log(`WARN: campaign daily_limit ${daily} across ${inboxes} inbox(es) is over ${MAX_PER_INBOX}/inbox/day. Lower it or add warmed inboxes.`);
  }

  const chunks = [];
  const totals = { uploaded: 0, skipped: 0, in_blocklist: 0, invalid: 0, duplicates: 0, failed: 0 };
  for (let i = 0; i < leads.length; i += CHUNK) {
    const batch = leads.slice(i, i + CHUNK);
    const idx = i / CHUNK;
    const body = { campaign_id: campaignId, skip_if_in_workspace: true, idempotency_key: `f1k-${sha.slice(0, 24)}-${idx}`, leads: batch };
    const r = await request(`${base}/api/v2/leads/add`, { method: 'POST', headers: auth, body, label: `instantly leads/add #${idx + 1}` });
    const j = r.json || {};
    if (!r.ok) {
      totals.failed += batch.length;
      chunks.push({ chunk: idx + 1, sent: batch.length, status: r.status, error: (j && (j.message || j.error)) || r.error || 'request failed' });
      log(`chunk ${idx + 1}: HTTP ${r.status} — ${batch.length} lead(s) not uploaded`);
      if ([401, 402, 403].includes(r.status)) break;
      continue;
    }
    const c = {
      chunk: idx + 1,
      sent: batch.length,
      status: r.status,
      uploaded: Number(j.leads_uploaded) || 0,
      skipped: Number(j.skipped_count) || 0,
      in_blocklist: Number(j.in_blocklist) || 0,
      invalid: Number(j.invalid_email_count) || 0,
      duplicates: (Number(j.duplicated_leads) || 0) + (Number(j.duplicate_email_count) || 0),
      remaining_in_plan: j.remaining_in_plan ?? null,
    };
    for (const k of ['uploaded', 'skipped', 'in_blocklist', 'invalid', 'duplicates']) totals[k] += c[k];
    chunks.push(c);
    log(`chunk ${idx + 1}: uploaded ${c.uploaded}/${batch.length} (skipped ${c.skipped}, blocklist ${c.in_blocklist}, invalid ${c.invalid})`);
  }
  writeJson({ meta: { ...summary, dry_run: false, campaign_daily_limit: Number.isFinite(daily) ? daily : null, campaign_inboxes: inboxes, ...totals, loaded_at: new Date().toISOString() }, chunks }, args.out);
  if (totals.failed) process.exit(1);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
