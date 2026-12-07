// Scoring, signals, drafting, lint gate, loader gates, suppression, purge, large input.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { startMock, baseEnv, run, SCRIPTS, tmpdir, readJson, writeJson, fixture, FIX } from './_helpers.mjs';

let mock;
before(async () => { mock = await startMock(); });
after(async () => { await mock.close(); });

const CFG = path.join(FIX, 'brand-config.test.json');
const GOOD = path.join(FIX, 'agent-drafts.good.json');

const sampleLeads = () => [
  { name: 'Jane Doe', title: 'VP Marketing', headline: 'VP Marketing at Acme Analytics | AI + growth', company: 'Acme Analytics', company_industry: 'SaaS', company_size: '51-200', location: 'San Francisco, CA', engagement_type: 'comment', intent_score: 10, engagement_text: 'automation and marketing analytics', email: 'jane@acme-analytics.io', safe_to_send: true },
  { name: 'Raj Patel', title: 'Founder', company: 'Brightloop', company_industry: 'E-commerce', company_size: '11-50', location: 'Austin, Texas, United States', engagement_type: 'comment', intent_score: 8, engagement_text: 'attribution question', email: 'raj@brightloop.co', safe_to_send: true },
  { name: 'Lena Mueller', title: 'Head of Growth', company: 'Nordwerk', company_industry: 'SaaS', company_size: '51-200', location: 'Berlin, Germany', email: 'lena@nordwerk.de', safe_to_send: true },
  { name: 'Tom Byrne', title: 'CMO', company: 'Dublin Co', location: 'Dublin, Ireland', email: 'tom@dublin.ie' },
  { name: 'Sam Lee', title: 'Student', company: 'State University', location: 'Ohio, United States' },
  { name: 'Pat Kim', title: 'Accountant', company: 'Numbers LLC', company_industry: 'Accounting', company_size: '5000+', location: 'Denver, CO' },
];

test('score-config: config drives tiers, max is 100, excluded regions/titles kept with a reason', async () => {
  const dir = tmpdir();
  const inF = writeJson(path.join(dir, 'in.json'), { leads: sampleLeads() });
  const out = path.join(dir, 'o.json');
  const r = await run(SCRIPTS.score, [inF, '--config', CFG, '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const doc = readJson(out);
  const by = Object.fromEntries(doc.leads.map((l) => [l.name, l]));
  assert.equal(by['Jane Doe'].tier, 'A');
  assert.equal(by['Pat Kim'].tier, 'D');
  assert.ok(doc.leads.every((l) => l.icp_score <= 100 && l.icp_score >= 0));
  assert.equal(doc.meta.score.max_score, 100);
  const ex = Object.fromEntries(doc.excluded.map((l) => [l.name, l]));
  assert.equal(ex['Lena Mueller'].excluded_reason, 'region');
  assert.equal(ex['Tom Byrne'].excluded_reason, 'region');
  assert.match(ex['Sam Lee'].excluded_reason, /^title/);
  assert.ok(!by['Raj Patel'].excluded_reason, 'US "Austin, Texas" is not excluded');

  // Change the ICP: accountants become the target, SaaS marketers drop.
  const cfg2 = readJson(CFG);
  cfg2.icp.target_titles = ['Accountant'];
  cfg2.icp.target_industries = ['Accounting'];
  cfg2.icp.company_size = { min: 1000, max: 100000 };
  cfg2.exclude_regions = [];
  const cfg2Path = writeJson(path.join(dir, 'cfg2.json'), cfg2);
  const r2 = await run(SCRIPTS.score, [inF, '--config', cfg2Path, '--out', out]);
  assert.equal(r2.code, 0, r2.stderr);
  const doc2 = readJson(out);
  const by2 = Object.fromEntries(doc2.leads.map((l) => [l.name, l]));
  assert.ok(by2['Pat Kim'].icp_score > by['Pat Kim'].icp_score);
  assert.ok(by2['Jane Doe'].icp_score < by['Jane Doe'].icp_score);
  assert.ok(by2['Lena Mueller'], 'region exclusion off -> scored');

  // A lead that hits every component reaches exactly 100.
  const perfect = { ...sampleLeads()[0], engagement_text: 'AI automation marketing growth analytics', signals: [
    { type: 'funding', evidence: 'x', source_url: 'https://a.example/1', date: new Date().toISOString().slice(0, 10) },
    { type: 'hiring', evidence: 'x', source_url: 'https://a.example/2', date: new Date().toISOString().slice(0, 10) },
    { type: 'launch', evidence: 'x', source_url: 'https://a.example/3', date: new Date().toISOString().slice(0, 10) },
  ] };
  const pf = writeJson(path.join(dir, 'p.json'), { leads: [perfect] });
  await run(SCRIPTS.score, [pf, '--config', CFG, '--out', out]);
  assert.equal(readJson(out).leads[0].icp_score, 100);
  assert.equal(readJson(out).leads[0].priority, 1);
});

test('signals-structured: "Not found" answers give 0 signals; unsourced/old signals do not count', async () => {
  const dir = tmpdir();
  const scored = writeJson(path.join(dir, 'scored.json'), { leads: [
    { name: 'Jane Doe', company: 'Acme Analytics', email: 'jane@acme-analytics.io', tier: 'A' },
    { name: 'Nobody', company: 'Nobody Co', email: 'n@nobody.co', tier: 'A' },
    { name: 'Bee', company: 'B', email: 'b@b.co', tier: 'B' },
  ] });
  const sig = path.join(dir, 'signals.json');
  const r = await run(SCRIPTS.research, [scored, '--live', '--out', sig], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.stderr);
  const res = readJson(sig).results;
  assert.equal(res.length, 2, 'A tier only');
  const agentCalls = mock.log.filter((e) => e.service === 'perplexity');
  assert.ok(agentCalls.every((e) => e.path === '/v1/agent' && e.body.effort === 'fast' && typeof e.body.input === 'string' && !e.body.model && !e.body.messages));
  assert.ok(agentCalls.every((e) => e.headers.authorization === 'Bearer test-key'));
  assert.deepEqual(res.find((x) => x.lead_key === 'n@nobody.co').signals, []);

  const out = path.join(dir, 'merged.json');
  const m = await run(SCRIPTS.signals, [scored, '--signals', sig, '--config', CFG, '--out', out]);
  assert.equal(m.code, 0, m.stderr);
  const by = Object.fromEntries(readJson(out).leads.map((l) => [l.name, l]));
  assert.equal(by['Jane Doe'].signal_count, 2, 'funding + hiring count; unsourced launch and 400-day-old expansion do not');
  assert.equal(by['Jane Doe'].priority, 2);
  assert.equal(by['Jane Doe'].score_breakdown.signals, 8);
  assert.equal(by.Nobody.signal_count, 0);
  assert.equal(by.Nobody.priority, 0);
  assert.ok(by['Jane Doe'].signals.some((s) => s.not_counted === 'no source_url'));
});

test('pre-call headless: effort high, brief markdown returned', async () => {
  const dir = tmpdir();
  const lead = writeJson(path.join(dir, 'lead.json'), { name: 'Jane Doe', company: 'Acme Analytics' });
  const out = path.join(dir, 'brief.json');
  const r = await run(SCRIPTS.precall, [lead, '--live', '--out', out], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(readJson(out).brief_markdown.length > 0);
  assert.equal(mock.log.filter((e) => e.service === 'perplexity').pop().body.effort, 'high');
});

test('lint: good passes; each bad fixture fails for its own rule', async () => {
  const dir = tmpdir();
  const g = await run(SCRIPTS.lint, [GOOD, '--report', path.join(dir, 'r.json')]);
  assert.equal(g.code, 0, g.stderr);
  assert.equal(readJson(path.join(dir, 'r.json')).pass, true);
  const expect = {
    'no-optout': 'opt_out', 'no-address': 'postal_address', 'unapproved-claim': 'unapproved_claim', 'long-subject': 'subject_length',
    'spam-subject': 'subject_spam', 'too-long': 'body_length', placeholder: 'placeholder', 'sender-mismatch': 'sender_mismatch', 'long-quote': 'long_quote',
  };
  for (const [name, rule] of Object.entries(expect)) {
    const rep = path.join(dir, `${name}.json`);
    const r = await run(SCRIPTS.lint, [path.join(FIX, `agent-drafts.bad-${name}.json`), '--report', rep]);
    assert.equal(r.code, 1, `${name} should fail`);
    const rules = new Set(readJson(rep).failures.map((f) => f.rule));
    assert.deepEqual([...rules], [rule], `${name} should fail only ${rule}, got ${[...rules]}`);
  }
});

test('lint: placeholder sender in config blocks everything', async () => {
  const dir = tmpdir();
  const ex = path.resolve(FIX, '..', '..', 'brand-config.example.json');
  const r = await run(SCRIPTS.lint, [GOOD, '--config', ex, '--report', path.join(dir, 'r.json')]);
  assert.equal(r.code, 1);
  assert.ok(readJson(path.join(dir, 'r.json')).failures.some((f) => f.rule === 'config'));
});

test('template drafts: config-driven, lint-clean, never pitch someone else', async () => {
  const dir = tmpdir();
  const scored = writeJson(path.join(dir, 'scored.json'), { meta: { query: 'marketing reporting' }, leads: sampleLeads().slice(0, 2).map((l, i) => ({ ...l, tier: i ? 'B' : 'A' })) });
  const out = path.join(dir, 'drafts.json');
  const r = await run(SCRIPTS.draft, [scored, '--config', CFG, '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const text = fs.readFileSync(out, 'utf8');
  assert.equal(readJson(out).drafts.length, 2);
  for (const banned of ['Matt', '$30/month', '62x']) assert.ok(!text.includes(banned), `template must not contain ${banned}`);
  assert.ok(text.includes('Jordan Lee'));
  const l = await run(SCRIPTS.lint, [out]);
  assert.equal(l.code, 0, l.stderr);
});

async function lintedCopy(dir, drafts = readJson(GOOD)) {
  const f = writeJson(path.join(dir, 'drafts.json'), drafts);
  const l = await run(SCRIPTS.lint, [f, '--config', CFG]);
  assert.equal(l.code, 0, l.stderr);
  const sha = (await run(SCRIPTS.load, [f, '--campaign-id', 'camp-ok'])).stderr.match(/--yes-i-reviewed ([a-f0-9]{64})/)[1];
  return { f, sha };
}

test('loader-gates: dry run by default, refuses without lint/sha, uploads via v2 with Bearer when all gates pass', async () => {
  const dir = tmpdir();
  const env = baseEnv(mock);
  const n0 = mock.log.filter((e) => e.service === 'instantly').length;
  // dry run by default, no network
  const dry = await run(SCRIPTS.load, [GOOD, '--campaign-id', 'camp-ok'], { env });
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stderr, /dry run/);
  // no lint report next to this copy -> refuse
  const copy = writeJson(path.join(dir, 'unlinted', 'drafts.json'), readJson(GOOD));
  const noLint = await run(SCRIPTS.load, [copy, '--campaign-id', 'camp-ok', '--confirm', '--yes-i-reviewed', 'x'], { env });
  assert.equal(noLint.code, 3);
  assert.match(noLint.stderr, /lint report/);
  // linted, but drafts edited afterwards -> hash mismatch -> refuse
  const { f, sha } = await lintedCopy(dir);
  const edited = readJson(f); edited.drafts[0].sequence[0].subject = 'edited after lint';
  fs.writeFileSync(f, JSON.stringify(edited));
  const mismatch = await run(SCRIPTS.load, [f, '--campaign-id', 'camp-ok', '--confirm', '--yes-i-reviewed', sha], { env });
  assert.equal(mismatch.code, 3);
  // fresh lint, wrong sha -> refuse; missing sha (non-tty) -> refuse
  const ok = await lintedCopy(tmpdir());
  assert.equal((await run(SCRIPTS.load, [ok.f, '--campaign-id', 'camp-ok', '--confirm', '--yes-i-reviewed', 'deadbeef'], { env })).code, 3);
  assert.equal((await run(SCRIPTS.load, [ok.f, '--campaign-id', 'camp-ok', '--confirm'], { env })).code, 3);
  assert.equal(mock.log.filter((e) => e.service === 'instantly').length, n0, 'no request before every gate passes');
  // all gates pass, with one suppressed lead
  const supp = path.join(dir, 'supp.csv');
  fs.writeFileSync(supp, 'value\nraj.patel@brightloop.co\n');
  const out = path.join(dir, 'load.json');
  const live = await run(SCRIPTS.load, [ok.f, '--campaign-id', 'camp-ok', '--confirm', '--yes-i-reviewed', ok.sha, '--out', out], { env: baseEnv(mock, { F1K_SUPPRESSION_FILE: supp }) });
  assert.equal(live.code, 0, live.stderr);
  const adds = mock.log.filter((e) => e.path === '/api/v2/leads/add');
  const last = adds[adds.length - 1];
  assert.equal(last.headers.authorization, 'Bearer test-key');
  assert.equal(last.body.campaign_id, 'camp-ok');
  assert.equal(last.body.skip_if_in_workspace, true);
  assert.deepEqual(last.body.leads.map((l) => l.email), ['jane.doe@acme-analytics.io']);
  assert.ok(!JSON.stringify(last.body).includes('test-key'));
  assert.equal(readJson(out).meta.uploaded, 1);
  assert.equal(readJson(out).meta.removed_suppressed, 1);
});

test('loader: chunks of <=1000, partial success recorded, per-inbox warning', async () => {
  const dir = tmpdir();
  const g = readJson(GOOD);
  const tpl = g.drafts[1];
  g.drafts = Array.from({ length: 1205 }, (_, i) => ({ ...tpl, lead: { ...tpl.lead, email: `${i < 5 ? 'blocked' : 'p'}${i}@bulk.example` } }));
  const { f, sha } = await lintedCopy(dir, g);
  const out = path.join(dir, 'load.json');
  const before = mock.log.filter((e) => e.path === '/api/v2/leads/add').length;
  const r = await run(SCRIPTS.load, [f, '--campaign-id', 'camp-hot', '--confirm', '--yes-i-reviewed', sha, '--max-leads', '1205', '--out', out], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.stderr);
  const adds = mock.log.filter((e) => e.path === '/api/v2/leads/add').slice(before);
  assert.deepEqual(adds.map((a) => a.body.leads.length), [1000, 205]);
  assert.match(r.stderr, /over 30\/inbox\/day/);
  const m = readJson(out).meta;
  assert.equal(m.uploaded, 1200);
  assert.equal(m.in_blocklist, 5);
  // default cap is 50
  const capped = await run(SCRIPTS.load, [f, '--campaign-id', 'camp-ok'], { env: baseEnv(mock) });
  assert.match(capped.stderr, /would upload 50 lead/);
});

test('loader: unverified leads are removed unless --allow-unverified', async () => {
  const g = readJson(GOOD);
  g.drafts[1].lead.safe_to_send = false;
  const dir = tmpdir();
  const f = writeJson(path.join(dir, 'd.json'), g);
  const r = await run(SCRIPTS.load, [f, '--campaign-id', 'camp-ok']);
  assert.match(r.stderr, /would upload 1 lead/);
  assert.match(r.stderr, /1 unverified/);
});

test('large-input: a ~5 MB lead file flows through score, verify, draft and load (no argv limit)', async () => {
  const dir = tmpdir();
  const pad = 'x'.repeat(4800);
  const leads = Array.from({ length: 1000 }, (_, i) => ({ name: `Lead ${i}`, first_name: 'Lead', last_name: `N${i}`, title: 'VP Marketing', company: `Co ${i}`, company_industry: 'SaaS', company_size: '51-200', location: 'Denver, CO', engagement_type: 'comment', intent_score: 10, engagement_text: 'AI automation marketing', email: `valid${i}@co${i}.example`, notes: pad }));
  const inF = writeJson(path.join(dir, 'big.json'), { leads });
  assert.ok(fs.statSync(inF).size > 5_000_000);
  const env = baseEnv(mock);
  const v = path.join(dir, 'v.json');
  const s = path.join(dir, 's.json');
  const d = path.join(dir, 'd.json');
  assert.equal((await run(SCRIPTS.verify, [inF, '--live', '--out', v], { env })).code, 0);
  assert.equal((await run(SCRIPTS.score, [v, '--config', CFG, '--out', s], { env })).code, 0);
  assert.equal((await run(SCRIPTS.draft, [s, '--config', CFG, '--out', d], { env })).code, 0);
  assert.equal(readJson(d).drafts.length, 1000);
  assert.equal((await run(SCRIPTS.lint, [d], { env })).code, 0);
  const dry = await run(SCRIPTS.load, [d, '--campaign-id', 'camp-ok', '--max-leads', '1000'], { env });
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(dry.stderr, /would upload 1000 lead/);
  // stdin path too
  const viaStdin = await run(SCRIPTS.score, ['-', '--config', CFG], { env, input: fs.readFileSync(v) });
  assert.equal(viaStdin.code, 0);
  assert.equal(JSON.parse(viaStdin.stdout).leads.length, 1000);
});

test('suppress.sh adds entries once; blocklist sync is read-only and fills suppression', async () => {
  const dir = tmpdir();
  const supp = path.join(dir, 's.csv');
  const env = baseEnv(mock, { F1K_SUPPRESSION_FILE: supp });
  assert.equal((await run(SCRIPTS.suppress, ['No.Thanks@Example.com', 'example.org', 'not an email'], { env })).code, 0);
  assert.equal((await run(SCRIPTS.suppress, ['no.thanks@example.com'], { env })).code, 0);
  const lines = fs.readFileSync(supp, 'utf8').trim().split('\n');
  assert.equal(lines.length, 3);
  const r = await run(SCRIPTS.blocklist, [], { env });
  assert.equal(r.code, 0, r.stderr);
  assert.match(fs.readFileSync(supp, 'utf8'), /competitor\.example/);
  const calls = mock.log.filter((e) => e.path === '/api/v2/block-lists-entries');
  assert.ok(calls.length >= 1 && calls.every((e) => e.method === 'GET'));
});

test('campaigns.sh lists v2 campaigns with Bearer auth', async () => {
  const r = await run(SCRIPTS.campaigns, [], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.stderr);
  const list = JSON.parse(r.stdout);
  assert.equal(list[0].id, 'camp-ok');
  assert.equal(list[0].sending_inboxes, 2);
});

test('purge.sh deletes runs older than retention_days only', async () => {
  const dir = tmpdir();
  const out = path.join(dir, 'output');
  fs.mkdirSync(path.join(out, 'old-run'), { recursive: true });
  fs.mkdirSync(path.join(out, 'new-run'), { recursive: true });
  const old = new Date(Date.now() - 40 * 86400000);
  fs.utimesSync(path.join(out, 'old-run'), old, old);
  const r = await run(SCRIPTS.purge, ['--dir', out], { env: baseEnv(null) });
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!fs.existsSync(path.join(out, 'old-run')));
  assert.ok(fs.existsSync(path.join(out, 'new-run')));
});
