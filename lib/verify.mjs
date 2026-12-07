// email-verifier: Hunter email-verifier, FAIL CLOSED.
// safe_to_send is true only for "valid" (and "accept_all" with --allow-accept-all).
// webmail, disposable, invalid, unknown, block, errors and suppressed addresses are never safe.
import {
  parseArgs, usage, loadDotenv, requireKey, spendGate, readJson, writeJson, leadsOf, log, die, sleep, rateDelay,
  baseUrl, isMain,
} from './core.mjs';
import { request, assertAllowedUrl } from './http.mjs';
import { loadSuppression } from './suppression.mjs';

const HELP = `
Usage: verify.sh <leads.json|-> [--out FILE] [--live] [--allow-accept-all]
       verify.sh --email someone@company.com --live

Every lead keeps its row; check safe_to_send and verify_reason. A missing HUNTER_API_KEY in live
mode is an error, never a pass-through.
`;

export function decide(data, allowAcceptAll) {
  if (!data) return { status: 'error', safe: false, reason: 'no verifier result' };
  const status = data.status || 'unknown';
  if (data.block) return { status: 'block', safe: false, reason: 'blocked by verifier' };
  if (data.disposable) return { status: 'disposable', safe: false, reason: 'disposable address' };
  if (status === 'valid') return { status, safe: true, reason: 'valid' };
  if (status === 'accept_all') {
    return allowAcceptAll
      ? { status, safe: true, reason: 'accept_all allowed by --allow-accept-all' }
      : { status, safe: false, reason: 'accept_all (catch-all domain); pass --allow-accept-all to include' };
  }
  return { status, safe: false, reason: `status ${status}` };
}

export async function main(argv) {
  const args = parseArgs(argv, { flags: ['live', 'allow-accept-all'], options: ['out', 'email'] });
  usage(HELP, args);
  loadDotenv();
  const single = args.email;
  const data = single ? { leads: [{ email: single }] } : await readJson(args._[0]);
  const leads = leadsOf(data);
  const supp = loadSuppression();
  const todo = leads.filter((l) => l.email && !supp.check(l.email, l.company_domain));
  const meta = { ...(data.meta || {}) };

  if (!spendGate(args, { calls: todo.length, provider: 'Hunter', what: 'email verifications' })) {
    const marked = leads.map((l) => (l.email ? { ...l, email_status: 'unverified', safe_to_send: false, verify_reason: 'dry run: not verified' } : l));
    writeJson({ meta: { ...meta, dry_run: true, verify_estimate: todo.length }, leads: marked }, args.out);
    return;
  }
  const key = requireKey('HUNTER_API_KEY', 'email verifier');
  const base = baseUrl('F1K_HUNTER_BASE', 'https://api.hunter.io');
  assertAllowedUrl(base);

  const stats = { total: leads.length, checked: 0, safe: 0, unsafe: 0, no_email: 0, suppressed: 0 };
  const out = [];
  for (const lead of leads) {
    if (!lead.email) { stats.no_email++; out.push({ ...lead, safe_to_send: false, verify_reason: 'no email' }); continue; }
    if (supp.check(lead.email, lead.company_domain)) {
      stats.suppressed++;
      out.push({ ...lead, suppressed: true, safe_to_send: false, email_status: 'suppressed', verify_reason: 'on suppression list' });
      continue;
    }
    stats.checked++;
    const r = await request(`${base}/v2/email-verifier?email=${encodeURIComponent(lead.email)}`, { headers: { 'X-API-KEY': key }, label: 'hunter email-verifier' });
    if ([401, 402, 403].includes(r.status)) die(`Hunter email-verifier: HTTP ${r.status}. Check HUNTER_API_KEY, plan and remaining credits.`, 3);
    if (r.status === 429) die('Hunter email-verifier: still rate-limited (429) after retries. Stopping; re-run later.', 4);
    let d;
    if (r.status === 202) d = { status: 'unknown', reason: 'verification still in progress (202)' };
    else if (!r.ok) d = { status: 'error', reason: `HTTP ${r.status || 'network'}` };
    const verdict = d ? { status: d.status, safe: false, reason: d.reason } : decide(r.json && r.json.data, Boolean(args.allow_accept_all));
    verdict.safe ? stats.safe++ : stats.unsafe++;
    log(`${lead.email}: ${verdict.status}${verdict.safe ? '' : ' (not safe)'}`);
    out.push({ ...lead, email_status: verdict.status, email_score: (r.json && r.json.data && r.json.data.score) || 0, safe_to_send: verdict.safe, verify_reason: verdict.reason });
    await sleep(rateDelay());
  }
  log(`verified ${stats.checked}: ${stats.safe} safe, ${stats.unsafe} not safe`);
  if (single) { writeJson(out[0], args.out); return; }
  writeJson({ meta: { ...meta, verify: { ...stats, verified_at: new Date().toISOString() } }, leads: out }, args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
