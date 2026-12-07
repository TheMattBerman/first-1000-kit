// Read-only sync: copy Instantly's workspace block list into suppression.csv. Needs scope block_list_entries:read.
import { parseArgs, usage, loadDotenv, requireKey, log, die, baseUrl, isMain } from './core.mjs';
import { request, assertAllowedUrl } from './http.mjs';
import { appendSuppression, suppressionPath } from './suppression.mjs';

const HELP = `
Usage: sync-blocklist.sh

Reads GET /api/v2/block-lists-entries (all pages) and appends new emails/domains to suppression.csv.
Never writes to Instantly.
`;

export async function main(argv) {
  const args = parseArgs(argv, {});
  usage(HELP, args);
  loadDotenv();
  const key = requireKey('INSTANTLY_API_KEY', 'v2 key with scope block_list_entries:read');
  const base = baseUrl('F1K_INSTANTLY_BASE', 'https://api.instantly.ai');
  assertAllowedUrl(base);
  const values = [];
  let after = null;
  for (let page = 0; page < 500; page++) {
    const q = `limit=100${after ? `&starting_after=${encodeURIComponent(after)}` : ''}`;
    const r = await request(`${base}/api/v2/block-lists-entries?${q}`, { headers: { authorization: `Bearer ${key}` }, label: 'instantly block list' });
    if (r.status === 401 || r.status === 403) die(`Instantly: HTTP ${r.status}. The key needs scope block_list_entries:read.`, 3);
    if (!r.ok) die(`Instantly block list: HTTP ${r.status || 'network error'}`, 1);
    const j = r.json || {};
    for (const it of j.items || []) if (it && it.bl_value) values.push(it.bl_value);
    after = j.next_starting_after;
    if (!after) break;
  }
  const added = appendSuppression(values, 'instantly-blocklist');
  log(`block list: ${values.length} entr(ies) read, ${added.length} new added to ${suppressionPath()}`);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
