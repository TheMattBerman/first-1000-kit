// HTTP for every provider call: offline guard, timeouts, 429/5xx backoff.
// With F1K_OFFLINE=1, any host other than localhost is refused with exit 97 before a socket opens.
import { log, sleep, isLocalBase } from './core.mjs';

export const OFFLINE_EXIT = 97;

export function assertAllowedUrl(url) {
  if (process.env.F1K_OFFLINE !== '1') return;
  if (isLocalBase(url)) return;
  let host = url;
  try { host = new URL(url).host; } catch { /* keep raw */ }
  process.stderr.write(`OFFLINE GUARD: refusing request to ${host} (F1K_OFFLINE=1 allows only 127.0.0.1/localhost)\n`);
  process.exit(OFFLINE_EXIT);
}

function backoffBase() {
  const v = Number(process.env.F1K_BACKOFF_MS);
  return Number.isFinite(v) && v >= 0 ? v : 1000;
}

/**
 * request(url, { method, headers, body, retries, label })
 * Retries 429 and 5xx with exponential backoff (max `retries`, default 3).
 * Never throws on HTTP status; returns { status, ok, json, text }. Network failure after retries
 * returns { status: 0, ok: false, error }.
 */
export async function request(url, opts = {}) {
  assertAllowedUrl(url);
  const { method = 'GET', headers = {}, body, retries = 3, label = 'http', timeoutMs = 60000 } = opts;
  const h = { accept: 'application/json', ...headers };
  if (body !== undefined) h['content-type'] = 'application/json';
  let last = { status: 0, ok: false, json: null, text: '', error: 'not attempted' };
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        method,
        headers: h,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { json = null; }
      last = { status: res.status, ok: res.ok, json, text };
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        const wait = backoffBase() * 2 ** attempt;
        log(`${label}: HTTP ${res.status}, retry ${attempt + 1}/${retries} in ${wait}ms`);
        await sleep(wait);
        continue;
      }
      return last;
    } catch (e) {
      last = { status: 0, ok: false, json: null, text: '', error: e.message };
      if (attempt < retries) {
        const wait = backoffBase() * 2 ** attempt;
        log(`${label}: network error (${e.message}), retry ${attempt + 1}/${retries} in ${wait}ms`);
        await sleep(wait);
        continue;
      }
    }
  }
  return last;
}
