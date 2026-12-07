// Provider-facing scripts against the local mock: offline guard, mining, enrichment, rate limits, verification.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { startMock, baseEnv, run, SCRIPTS, tmpdir, readJson, writeJson, FIX } from './_helpers.mjs';

let mock;
before(async () => { mock = await startMock(); });
after(async () => { await mock.close(); });

const leadsFile = (dir, leads) => writeJson(path.join(dir, 'in.json'), { leads });

test('offline-guard: every live script exits 97 on a real base URL before any request', async () => {
  const dir = tmpdir();
  const leads = leadsFile(dir, [{ name: 'Jane Doe', first_name: 'Jane', last_name: 'Doe', company_domain: 'acme.io', email: 'valid@acme.io', linkedin_url: 'https://www.linkedin.com/in/jane-doe', tier: 'A' }]);
  const realEnv = baseEnv(null, { APOLLO_API_KEY: 'test-key' }); // no mock bases -> real hosts
  const before = mock.log.length;
  const cases = [
    [SCRIPTS.mine, ['topic', '1', '--live', '--linkedin-opt-in']],
    [SCRIPTS.profile, [leads, '--live', '--linkedin-opt-in']],
    [SCRIPTS.enrich, [writeJson(path.join(dir, 'noemail.json'), { leads: [{ name: 'Jane Doe', company_domain: 'acme.io' }] }), '--live']],
    [SCRIPTS.verify, [leads, '--live']],
    [SCRIPTS.research, [leads, '--live']],
    [SCRIPTS.precall, [leads, '--live']],
    [SCRIPTS.campaigns, []],
    [SCRIPTS.blocklist, []],
  ];
  for (const [s, a] of cases) {
    const r = await run(s, a, { env: realEnv });
    assert.equal(r.code, 97, `${s} should exit 97, got ${r.code}: ${r.stderr}`);
    assert.match(r.stderr, /OFFLINE GUARD/);
  }
  // loader: gates pass, then the guard stops it
  const drafts = path.join(dir, 'drafts.json');
  const good = readJson(path.join(FIX, 'agent-drafts.good.json'));
  writeJson(drafts, good);
  assert.equal((await run(SCRIPTS.lint, [drafts], { env: realEnv })).code, 0);
  const sha = (await run(SCRIPTS.load, [drafts, '--campaign-id', 'camp-ok'], { env: realEnv })).stderr.match(/--yes-i-reviewed ([a-f0-9]{64})/)[1];
  const r = await run(SCRIPTS.load, [drafts, '--campaign-id', 'camp-ok', '--confirm', '--yes-i-reviewed', sha], { env: realEnv });
  assert.equal(r.code, 97, r.stderr);
  assert.equal(mock.log.length, before, 'no request may reach any server');
});

test('mine-json-escaping: quotes and backslashes produce a valid JSON body', async () => {
  const dir = tmpdir();
  const q = 'say "hello" \\ and \\"goodbye\\"';
  const r = await run(SCRIPTS.mine, [q, '1', '--live', '--linkedin-opt-in', '--out', path.join(dir, 'o.json')], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.stderr);
  const req = mock.log.filter((e) => e.service === 'rapidapi' && e.path === '/search-posts').pop();
  assert.ok(req.raw_body_valid_json);
  assert.equal(req.body.search_keywords, q);
  assert.equal(req.headers['x-rapidapi-key'], 'test-key');
});

test('mine-zero-posts: empty search gives {"leads":[]} and exit 0', async () => {
  const dir = tmpdir();
  const out = path.join(dir, 'o.json');
  const r = await run(SCRIPTS.mine, ['nothing here', '5', '--live', '--linkedin-opt-in', '--out', out], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(readJson(out).leads, []);
});

test('mine: commenters only, deduped; reactions are never requested', async () => {
  const dir = tmpdir();
  const out = path.join(dir, 'o.json');
  const r = await run(SCRIPTS.mine, ['marketing reporting', '2', '--live', '--linkedin-opt-in', '--out', out], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.stderr);
  const leads = readJson(out).leads;
  assert.equal(leads.length, 4);
  assert.ok(leads.every((l) => l.engagement_type === 'comment'));
  assert.ok(leads.every((l) => !l.engagement_text || l.engagement_text.length <= 280));
  assert.equal(mock.log.filter((e) => e.path === '/get-post-reactions').length, 0);
});

test('mine: --influencer rejects URNs and accepts a public id', async () => {
  const bad = await run(SCRIPTS.mine, ['--influencer', 'urn:li:person:123', '--live', '--linkedin-opt-in'], { env: baseEnv(mock) });
  assert.equal(bad.code, 2);
  const dir = tmpdir();
  const ok = await run(SCRIPTS.mine, ['--influencer', 'jane-doe', '1', '--live', '--linkedin-opt-in', '--out', path.join(dir, 'o.json')], { env: baseEnv(mock) });
  assert.equal(ok.code, 0, ok.stderr);
  const req = mock.log.filter((e) => e.path === '/get-profile-posts').pop();
  assert.equal(req.query.linkedin_url, 'https://www.linkedin.com/in/jane-doe/');
});

test('spend gate: paid scripts without --live print an estimate, call nothing, exit 0', async () => {
  const dir = tmpdir();
  const leads = leadsFile(dir, [{ name: 'Jane Doe', company_domain: 'acme.io', linkedin_url: 'https://www.linkedin.com/in/jane-doe', email: null }]);
  const n = mock.log.length;
  for (const [s, a] of [[SCRIPTS.mine, ['topic', '3']], [SCRIPTS.profile, [leads]], [SCRIPTS.enrich, [leads]], [SCRIPTS.verify, [leads]], [SCRIPTS.research, [leads]]]) {
    const r = await run(s, [...a, '--out', path.join(dir, 'x.json')], { env: baseEnv(mock) });
    assert.equal(r.code, 0, `${s}: ${r.stderr}`);
    assert.match(r.stderr, /dry run: would spend/);
  }
  assert.equal(mock.log.length, n);
});

test('missing key in live mode is an error, never a pass-through', async () => {
  const dir = tmpdir();
  const leads = leadsFile(dir, [{ name: 'A B', email: 'valid@acme.io', company_domain: 'acme.io' }]);
  for (const [s, key] of [[SCRIPTS.verify, 'HUNTER_API_KEY'], [SCRIPTS.enrich, 'HUNTER_API_KEY'], [SCRIPTS.mine, 'RAPIDAPI_KEY']]) {
    const env = baseEnv(mock, { [key]: undefined });
    const args = s === SCRIPTS.mine ? ['topic', '1', '--live', '--linkedin-opt-in'] : [leads, '--live'];
    const r = await run(s, args, { env });
    assert.notEqual(r.code, 0, `${s} must fail without ${key}`);
    assert.match(r.stderr, new RegExp(key));
  }
});

test('profile-enrich: minimal fields by default, no personal email, experiences only with --full-profile', async () => {
  const dir = tmpdir();
  const leads = leadsFile(dir, [{ name: 'Jane Doe', linkedin_url: 'https://www.linkedin.com/in/jane-doe' }, { name: 'Ghost', linkedin_url: 'https://www.linkedin.com/in/ghost' }]);
  const out = path.join(dir, 'o.json');
  const r = await run(SCRIPTS.profile, [leads, '--live', '--linkedin-opt-in', '--out', out], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.stderr);
  const [jane, ghost] = readJson(out).leads;
  assert.equal(jane.company_domain, 'acme-analytics.io');
  assert.equal(jane.experiences, undefined);
  assert.ok(!JSON.stringify(jane).includes('gmail'));
  assert.equal(ghost.profile_enriched, false);
  const req = mock.log.filter((e) => e.path === '/get-linkedin-profile').pop();
  assert.ok(req.query.linkedin_url.startsWith('https://www.linkedin.com/in/'));
  const full = await run(SCRIPTS.profile, [leads, '--live', '--linkedin-opt-in', '--full-profile', '--out', out], { env: baseEnv(mock) });
  assert.equal(full.code, 0);
  assert.ok(Array.isArray(readJson(out).leads[0].experiences));
});

test('enrich-domain: uses company_domain, never guesses .com, Apollo 403 disables it once', async () => {
  const dir = tmpdir();
  const leads = leadsFile(dir, [
    { name: 'Jane Doe', company: 'Acme Analytics', company_domain: 'acme-analytics.io', profile_enriched: true },
    { name: 'Bo Nodomain', company: 'Nodomain Corp' },
    { name: 'Cy Notfound', company: 'NF', company_domain: 'notfound.test' },
    { name: 'Di Notfound', company: 'NF2', company_domain: 'notfound.test' },
    { name: 'Ed Has', email: 'ed@has.io' },
  ]);
  const out = path.join(dir, 'o.json');
  const r = await run(SCRIPTS.enrich, [leads, '--live', '--out', out], { env: baseEnv(mock, { APOLLO_API_KEY: 'apollo-403' }) });
  assert.equal(r.code, 0, r.stderr);
  const L = readJson(out).leads;
  assert.equal(L[0].email, 'jane.doe@acme-analytics.io');
  assert.equal(L[0].domain_source, 'profile');
  assert.equal(L[1].email ?? null, null);
  assert.equal(L[1].enrichment_status, 'no_domain');
  assert.equal(L[4].email_source, 'input');
  const finder = mock.log.filter((e) => e.path === '/v2/email-finder');
  assert.ok(finder.every((e) => !/\.com$/.test(e.query.domain) || e.query.domain === 'acme-analytics.io'));
  assert.ok(finder.every((e) => e.headers['x-api-key'] === 'test-key' && !('api_key' in e.query)));
  assert.equal((r.stderr.match(/Apollo disabled/g) || []).length, 1, 'one warning only');
  assert.equal(mock.log.filter((e) => e.service === 'apollo').length, 1, 'Apollo called once, then disabled');
  assert.equal(readJson(out).meta.enrich.apollo_disabled, true);
});

test('enrich: --allow-domain-guess uses Hunter domain-search by company name', async () => {
  const dir = tmpdir();
  const leads = leadsFile(dir, [{ name: 'Bo Guess', company: 'Guess Corp' }]);
  const out = path.join(dir, 'o.json');
  const r = await run(SCRIPTS.enrich, [leads, '--live', '--allow-domain-guess', '--skip-apollo', '--out', out], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.stderr);
  const l = readJson(out).leads[0];
  assert.equal(l.company_domain, 'guesscorp.io');
  assert.equal(l.domain_source, 'hunter-domain-search');
});

test('enrich: suppressed people and domains are skipped before any paid lookup', async () => {
  const dir = tmpdir();
  const supp = path.join(dir, 'supp.csv');
  fs.writeFileSync(supp, 'value\nsuppressed-domain.example\n');
  const leads = leadsFile(dir, [{ name: 'Sup Pressed', company_domain: 'suppressed-domain.example' }]);
  const n = mock.log.filter((e) => e.service === 'hunter').length;
  const r = await run(SCRIPTS.enrich, [leads, '--live', '--out', path.join(dir, 'o.json')], { env: baseEnv(mock, { F1K_SUPPRESSION_FILE: supp }) });
  assert.equal(r.code, 0, r.stderr);
  assert.equal(readJson(path.join(dir, 'o.json')).leads[0].enrichment_status, 'suppressed');
  assert.equal(mock.log.filter((e) => e.service === 'hunter').length, n);
});

test('rate-limit: Hunter 429 x2 then 200 succeeds; 429 x4 exits non-zero', async () => {
  const dir = tmpdir();
  const ok = leadsFile(dir, [{ name: 'Ra Te', company_domain: 'ratelimit2.test' }]);
  const out = path.join(dir, 'o.json');
  const r1 = await run(SCRIPTS.enrich, [ok, '--live', '--out', out], { env: baseEnv(mock) });
  assert.equal(r1.code, 0, r1.stderr);
  assert.equal(readJson(out).leads[0].email, 'ra.te@ratelimit2.test');
  assert.match(r1.stderr, /HTTP 429, retry 2\/3/);
  const bad = writeJson(path.join(dir, 'bad.json'), { leads: [{ name: 'Ra Four', company_domain: 'ratelimit4.test' }] });
  const before = mock.log.filter((e) => e.query.domain === 'ratelimit4.test').length;
  const r2 = await run(SCRIPTS.enrich, [bad, '--live', '--out', out], { env: baseEnv(mock) });
  assert.notEqual(r2.code, 0);
  assert.equal(mock.log.filter((e) => e.query.domain === 'ratelimit4.test').length - before, 4, '1 try + 3 retries');
});

test('verify-fail-closed: only valid (and accept_all with the flag) is safe', async () => {
  const dir = tmpdir();
  const leads = leadsFile(dir, ['valid', 'acceptall', 'webmail', 'unknown', 'invalid', 'disposable', 'blocked', 'error', 'pending'].map((k) => ({ name: k, email: `${k}@x-corp.io` })).concat([{ name: 'noemail' }]));
  const out = path.join(dir, 'o.json');
  const r = await run(SCRIPTS.verify, [leads, '--live', '--out', out], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.stderr);
  const safe = Object.fromEntries(readJson(out).leads.map((l) => [l.name, l.safe_to_send]));
  assert.deepEqual(safe, { valid: true, acceptall: false, webmail: false, unknown: false, invalid: false, disposable: false, blocked: false, error: false, pending: false, noemail: false });
  const r2 = await run(SCRIPTS.verify, [leads, '--live', '--allow-accept-all', '--out', out], { env: baseEnv(mock) });
  assert.equal(r2.code, 0);
  assert.equal(readJson(out).leads.find((l) => l.name === 'acceptall').safe_to_send, true);
  const reqs = mock.log.filter((e) => e.path === '/v2/email-verifier');
  assert.ok(reqs.every((e) => e.headers['x-api-key'] === 'test-key' && !('api_key' in e.query)));
});
