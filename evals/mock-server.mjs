// Local mock of every provider the kit talks to. node:http only; never touches the network.
// Routes: /<service>/<path> where service is rapidapi | hunter | apollo | instantly | perplexity.
// Every request is recorded (service, method, path, query, auth headers, body) in memory and,
// if MOCK_LOG / opts.logFile is set, appended as JSONL.
//
// Deterministic behaviour keyed on the request:
//   hunter email-finder  domain ratelimit2.test -> 429,429,200 ; ratelimit4.test -> always 429 ;
//                        lowscore.test -> score 40 ; notfound.test -> no email ; otherwise first.last@domain (score 92)
//   hunter email-verifier local part prefix: valid|acceptall|webmail|unknown|invalid|disposable|blocked -> that status,
//                        error -> HTTP 500, pending -> HTTP 202, anything else -> valid
//   apollo people/match  x-api-key "apollo-403" -> 403
//   perplexity /v1/agent input mentioning "Nobody Co" -> no-signal answer
// Fixture strings "__DAYS_AGO_<n>__" become dates n days before today, so fixtures never go stale.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FIX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures');

export function daysAgo(n) {
  return new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
}

export function expandTokens(text) {
  return text.replace(/__DAYS_AGO_(\d+)__/g, (_, n) => daysAgo(Number(n)));
}

function fixture(rel) {
  const p = path.join(FIX, rel);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(expandTokens(fs.readFileSync(p, 'utf8')));
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

export function startMock(opts = {}) {
  const log = [];
  const counters = new Map();
  const bump = (k) => { const n = (counters.get(k) || 0) + 1; counters.set(k, n); return n; };
  const logFile = opts.logFile || process.env.MOCK_LOG;

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const u = new URL(req.url, 'http://mock');
      const [, service, ...rest] = u.pathname.split('/');
      const p = '/' + rest.join('/');
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { body = { __invalid_json: raw }; }
      const entry = {
        service, method: req.method, path: p, query: Object.fromEntries(u.searchParams),
        headers: {
          authorization: req.headers.authorization || null,
          'x-api-key': req.headers['x-api-key'] || null,
          'x-rapidapi-key': req.headers['x-rapidapi-key'] || null,
          'x-rapidapi-host': req.headers['x-rapidapi-host'] || null,
        },
        body,
        raw_body_valid_json: !(body && body.__invalid_json),
      };
      log.push(entry);
      if (logFile) fs.appendFileSync(logFile, JSON.stringify(entry) + '\n');
      try {
        route(service, req.method, p, u.searchParams, body, req.headers, res, bump);
      } catch (e) {
        send(res, 500, { error: e.message });
      }
    });
  });

  return new Promise((resolve) => {
    server.listen(opts.port || 0, '127.0.0.1', () => {
      const { port } = server.address();
      const url = `http://127.0.0.1:${port}`;
      resolve({
        url,
        port,
        log,
        bases: {
          F1K_RAPIDAPI_BASE: `${url}/rapidapi`,
          F1K_HUNTER_BASE: `${url}/hunter`,
          F1K_APOLLO_BASE: `${url}/apollo`,
          F1K_INSTANTLY_BASE: `${url}/instantly`,
          F1K_PERPLEXITY_BASE: `${url}/perplexity`,
        },
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

function route(service, method, p, q, body, headers, res, bump) {
  if (service === 'rapidapi') {
    if (!headers['x-rapidapi-key']) return send(res, 401, { message: 'missing key' });
    if (method === 'POST' && p === '/search-posts') {
      const kw = String((body && body.search_keywords) || '');
      return send(res, 200, /nothing/i.test(kw) ? fixture('rapidapi/empty-search.json') : fixture('rapidapi/search-posts.json'));
    }
    if (method === 'GET' && p === '/get-profile-posts') return send(res, 200, fixture('rapidapi/search-posts.json'));
    if (method === 'GET' && p === '/get-post-comments') {
      return send(res, 200, fixture(`rapidapi/post-comments-${q.get('urn')}.json`) || { data: [] });
    }
    if (method === 'GET' && p === '/get-post-reactions') {
      return send(res, 200, fixture(`rapidapi/post-reactions-${q.get('urn')}.json`) || { data: [] });
    }
    if (method === 'GET' && p === '/get-linkedin-profile') {
      const m = String(q.get('linkedin_url') || '').match(/\/in\/([^/?#]+)/);
      const f = m && fixture(`rapidapi/profile-${m[1]}.json`);
      return f ? send(res, 200, f) : send(res, 404, { message: 'profile not found' });
    }
    if (p === '/ratelimited') return send(res, 429, fixture('rapidapi/429.json'));
    return send(res, 404, { message: `no mock for rapidapi ${method} ${p}` });
  }

  if (service === 'hunter') {
    if (q.has('api_key')) return send(res, 400, { errors: [{ details: 'mock: API key must be sent as a header, not in the query string' }] });
    if (!headers['x-api-key']) return send(res, 401, { errors: [{ details: 'missing X-API-KEY' }] });
    if (p === '/v2/email-finder') {
      const domain = q.get('domain');
      const first = String(q.get('first_name') || '').toLowerCase();
      const last = String(q.get('last_name') || '').toLowerCase().replace(/\s+/g, '');
      if (domain === 'ratelimit2.test') {
        const n = bump(`finder:${domain}:${first}:${last}`);
        if (n <= 2) return send(res, 429, { errors: [{ id: 'too_many_requests' }] });
      }
      if (domain === 'ratelimit4.test') return send(res, 429, { errors: [{ id: 'too_many_requests' }] });
      const tpl = fixture('hunter/email-finder-found.json');
      if (domain === 'notfound.test') return send(res, 200, { data: { ...tpl.data, email: null, score: null } });
      return send(res, 200, { data: { ...tpl.data, email: `${first}.${last}@${domain}`, domain, first_name: first, last_name: last, score: domain === 'lowscore.test' ? 40 : 92 } });
    }
    if (p === '/v2/domain-search') {
      const company = String(q.get('company') || '');
      const slug = company.toLowerCase().replace(/[^a-z0-9]/g, '');
      return send(res, 200, { data: { domain: slug ? `${slug}.io` : null, organization: company } });
    }
    if (p === '/v2/email-verifier') {
      const email = String(q.get('email') || '');
      const local = email.split('@')[0].toLowerCase();
      if (local.startsWith('error')) return send(res, 500, { errors: [{ id: 'server_error' }] });
      if (local.startsWith('pending')) return send(res, 202, { data: { status: 'unknown' } });
      const kind = ['acceptall', 'webmail', 'unknown', 'invalid', 'disposable', 'blocked'].find((k) => local.startsWith(k)) || 'valid';
      const file = { acceptall: 'accept_all', blocked: 'valid' }[kind] || kind;
      const f = fixture(`hunter/email-verifier-${file}.json`);
      f.data.email = email;
      if (kind === 'blocked') f.data.block = true;
      return send(res, 200, f);
    }
    return send(res, 404, { errors: [{ details: `no mock for hunter ${p}` }] });
  }

  if (service === 'apollo') {
    if (headers['x-api-key'] === 'apollo-403') return send(res, 403, fixture('apollo/403.json'));
    if (method === 'POST' && p === '/api/v1/people/match') {
      const f = fixture('apollo/people-match.json');
      const first = String((body && body.first_name) || 'x').toLowerCase();
      const last = String((body && body.last_name) || 'y').toLowerCase().replace(/\s+/g, '');
      const dom = (body && body.domain) || 'apollo-match.test';
      f.person.email = `${first}.${last}@${dom}`;
      return send(res, 200, f);
    }
    return send(res, 404, { error: `no mock for apollo ${p}` });
  }

  if (service === 'instantly') {
    if (!/^Bearer \S+/.test(String(headers.authorization || ''))) return send(res, 401, { message: 'Bearer token required' });
    if (method === 'GET' && p === '/api/v2/campaigns') return send(res, 200, fixture('instantly/v2-campaigns.json'));
    const cm = p.match(/^\/api\/v2\/campaigns\/([^/]+)$/);
    if (method === 'GET' && cm) {
      const c = (fixture('instantly/v2-campaigns.json').items || []).find((x) => x.id === decodeURIComponent(cm[1]));
      return c ? send(res, 200, c) : send(res, 404, { message: 'Campaign not found' });
    }
    if (method === 'POST' && p === '/api/v2/leads/add') {
      const leads = (body && body.leads) || [];
      if (!body || (!body.campaign_id && !body.list_id)) return send(res, 400, { message: 'campaign_id or list_id required' });
      if (leads.length < 1 || leads.length > 1000) return send(res, 400, { message: 'leads must have 1..1000 items' });
      const allowed = new Set(['email', 'first_name', 'last_name', 'company_name', 'personalization', 'website', 'job_title', 'phone', 'lt_interest_status', 'pl_value_lead', 'assigned_to', 'custom_variables']);
      for (const l of leads) {
        const bad = Object.keys(l).find((k) => !allowed.has(k));
        if (bad) return send(res, 400, { message: `unknown lead property ${bad}` });
        if (!l.email) return send(res, 400, { message: 'email required with campaign_id' });
      }
      const tpl = fixture('instantly/v2-leads-add.json');
      const blocked = leads.filter((l) => /^blocked/.test(l.email)).length;
      const dup = leads.filter((l) => /^dup/.test(l.email)).length;
      return send(res, 200, {
        ...tpl,
        total_sent: leads.length,
        leads_uploaded: leads.length - blocked - dup,
        in_blocklist: blocked,
        skipped_count: dup,
        duplicated_leads: 0,
        invalid_email_count: 0,
        created_leads: leads.slice(0, 5).map((l, i) => ({ index: i, id: `lead-${i}`, email: l.email })),
      });
    }
    if (method === 'GET' && p === '/api/v2/block-lists-entries') return send(res, 200, fixture('instantly/v2-block-list.json'));
    return send(res, 404, { message: `no mock for instantly ${method} ${p}` });
  }

  if (service === 'perplexity') {
    if (!/^Bearer \S+/.test(String(headers.authorization || ''))) return send(res, 401, { error: 'unauthorized' });
    if (method === 'POST' && p === '/v1/agent') {
      if (!body || typeof body.input !== 'string' || !body.effort) return send(res, 400, { error: 'input and effort required' });
      return send(res, 200, /Nobody Co/.test(body.input) ? fixture('perplexity/v1-agent-notfound.json') : fixture('perplexity/v1-agent-signals.json'));
    }
    if (p.startsWith('/chat/completions')) return send(res, 410, { error: 'Sonar chat completions retired (mock)' });
    return send(res, 404, { error: `no mock for perplexity ${p}` });
  }

  return send(res, 404, { error: `unknown service ${service}` });
}

// Standalone: node evals/mock-server.mjs [--port N]  -> prints the env exports to use.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--port');
  const m = await startMock({ port: i > -1 ? Number(process.argv[i + 1]) : 0 });
  for (const [k, v] of Object.entries(m.bases)) process.stdout.write(`export ${k}=${v}\n`);
  process.stdout.write('export F1K_OFFLINE=1\n');
}
