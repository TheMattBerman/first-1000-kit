// instantly-loader: list campaigns (read-only, API v2). Needs scope campaigns:read.
import { parseArgs, usage, loadDotenv, requireKey, writeJson, die, baseUrl, isMain } from './core.mjs';
import { request, assertAllowedUrl } from './http.mjs';

const HELP = `
Usage: campaigns.sh [--out FILE]

Lists Instantly campaigns (id, name, status, daily_limit, sending inboxes). Read-only, no credits.
`;
const STATUS = { 0: 'draft', 1: 'active', 2: 'paused', 3: 'completed', 4: 'running subsequences', '-1': 'accounts unhealthy', '-2': 'bounce protect', '-99': 'account suspended' };

export async function main(argv) {
  const args = parseArgs(argv, { options: ['out'] });
  usage(HELP, args);
  loadDotenv();
  const key = requireKey('INSTANTLY_API_KEY', 'v2 key with scope campaigns:read');
  const base = baseUrl('F1K_INSTANTLY_BASE', 'https://api.instantly.ai');
  assertAllowedUrl(base);
  const items = [];
  let after = null;
  for (let page = 0; page < 20; page++) {
    const q = `limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`;
    const r = await request(`${base}/api/v2/campaigns?${q}`, { headers: { authorization: `Bearer ${key}` }, label: 'instantly campaigns' });
    if (r.status === 401 || r.status === 403) die(`Instantly: HTTP ${r.status}. Use an API v2 key with scope campaigns:read.`, 3);
    if (!r.ok) die(`Instantly campaigns: HTTP ${r.status || 'network error'}`, 1);
    const j = r.json || {};
    items.push(...(j.items || []));
    after = j.next_starting_after;
    if (!after) break;
  }
  writeJson(items.map((c) => ({
    id: c.id,
    name: c.name,
    status: STATUS[c.status] ?? c.status,
    daily_limit: c.daily_limit ?? null,
    sending_inboxes: Array.isArray(c.email_list) ? c.email_list.length : null,
  })), args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
