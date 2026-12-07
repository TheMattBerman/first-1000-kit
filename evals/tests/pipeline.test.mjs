// run.sh end to end against the mock, plus the no-key dry run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { startMock, baseEnv, run, tmpdir, readJson, FIX, S } from './_helpers.mjs';

let mock;
before(async () => { mock = await startMock(); });
after(async () => { await mock.close(); });

const STAGE_FILES = ['01-leads.json', '02-profiles.json', '03-enriched.json', '04-verified.json', '05-scored.json', '06-drafts.json', 'lint-report.json', 'run-manifest.json'];

test('pipeline-e2e (csv, default source): imports, skips LinkedIn entirely, drafts and lints', async () => {
  const out = path.join(tmpdir(), 'run');
  const env = baseEnv(mock, { F1K_SUPPRESSION_FILE: path.join(FIX, 'suppression.test.csv') });
  const r = await run('run.sh', ['--fixture', '--csv', path.join(FIX, 'leads.test.csv'), '--out', out], { env });
  assert.equal(r.code, 0, r.out);
  for (const f of STAGE_FILES) assert.ok(fs.existsSync(path.join(out, f)), `missing ${f}`);
  assert.ok(!fs.existsSync(path.join(out, '07-load-result.json')), 'no load without --confirm');
  const imported = readJson(path.join(out, '01-leads.json'));
  assert.equal(imported.leads.length, 4);
  assert.equal(imported.meta.suppressed, 1);
  assert.equal(imported.meta.duplicates, 1);
  assert.equal(readJson(path.join(out, '04-verified.json')).leads.filter((l) => l.safe_to_send).length, 4);
  const scored = readJson(path.join(out, '05-scored.json'));
  assert.deepEqual(scored.leads.map((l) => l.name).sort(), ['Jane Doe', 'Raj Patel']);
  assert.deepEqual(scored.excluded.map((l) => [l.name, l.excluded_reason.split(':')[0]]).sort(), [['Lena Mueller', 'region'], ['Sam Lee', 'title']]);
  assert.equal(readJson(path.join(out, '06-drafts.json')).drafts.length, 2);
  assert.equal(readJson(path.join(out, 'lint-report.json')).pass, true);
  const m = readJson(path.join(out, 'run-manifest.json'));
  assert.equal(m.source, 'csv');
  assert.deepEqual(m.stages.map((s) => s.stage), ['import', 'profile-enrich', 'enrich', 'verify', 'score', 'draft', 'lint']);
  assert.equal(m.stages[1].note, 'skipped');
  assert.ok(!mock.log.some((e) => e.service === 'rapidapi'), 'CSV runs never call the LinkedIn provider');
  assert.ok(!mock.log.some((e) => e.service === 'instantly'), 'run.sh never talks to Instantly');
});

test('pipeline: the LinkedIn source refuses to go live without --linkedin-opt-in (exit 3, no calls)', async () => {
  const before = mock.log.length;
  const r = await run('run.sh', ['--fixture', '--source', 'linkedin', 'marketing reporting', '2', '--out', path.join(tmpdir(), 'r')], { env: baseEnv(mock) });
  assert.equal(r.code, 3, r.out);
  assert.match(r.stderr, /opt-in/);
  assert.equal(mock.log.length, before, 'no provider calls');
  const csv = await run('run.sh', ['--fixture', '--csv', path.join(FIX, 'leads.test.csv'), '--profile-enrich', '--out', path.join(tmpdir(), 'r2')], { env: baseEnv(mock) });
  assert.equal(csv.code, 3, 'CSV + LinkedIn profile lookups also need the opt-in');
});

test('pipeline-e2e (linkedin, opt-in): run.sh --fixture writes every stage with fixture counts and never loads', async () => {
  const out = path.join(tmpdir(), 'run');
  const r = await run('run.sh', ['--fixture', '--source', 'linkedin', '--linkedin-opt-in', 'marketing reporting', '2', '--out', out], { env: baseEnv(mock) });
  assert.equal(r.code, 0, r.out);
  for (const f of STAGE_FILES) assert.ok(fs.existsSync(path.join(out, f)), `missing ${f}`);
  assert.ok(!fs.existsSync(path.join(out, '07-load-result.json')), 'no load without --confirm');
  assert.equal(readJson(path.join(out, '01-leads.json')).leads.length, 4);
  const enriched = readJson(path.join(out, '03-enriched.json')).leads;
  assert.equal(enriched.filter((l) => l.email).length, 3, 'student has no company domain');
  assert.equal(readJson(path.join(out, '04-verified.json')).leads.filter((l) => l.safe_to_send).length, 3);
  const scored = readJson(path.join(out, '05-scored.json'));
  assert.deepEqual(scored.leads.map((l) => l.name).sort(), ['Jane Doe', 'Raj Patel']);
  assert.deepEqual(scored.excluded.map((l) => [l.name, l.excluded_reason.split(':')[0]]).sort(), [['Lena Mueller', 'region'], ['Sam Lee', 'title']]);
  assert.equal(readJson(path.join(out, '06-drafts.json')).drafts.length, 2);
  assert.equal(readJson(path.join(out, 'lint-report.json')).pass, true);
  const m = readJson(path.join(out, 'run-manifest.json'));
  assert.equal(m.mode, 'fixture');
  assert.equal(m.providers_mocked, true);
  assert.equal(m.source, 'linkedin');
  assert.deepEqual(m.stages.map((s) => s.stage), ['mine', 'profile-enrich', 'enrich', 'verify', 'score', 'draft', 'lint']);
  assert.ok(!mock.log.some((e) => e.service === 'instantly'), 'run.sh never talks to Instantly');
});

test('pipeline: --fixture refuses unless every base points at localhost', async () => {
  const env = baseEnv(mock, { F1K_HUNTER_BASE: 'https://api.hunter.io' });
  const r = await run('run.sh', ['--fixture', '--csv', path.join(FIX, 'leads.test.csv'), '--out', path.join(tmpdir(), 'r')], { env });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /F1K_HUNTER_BASE/);
});

test('pipeline: dry run with no keys spends nothing and exits 0', async () => {
  const env = baseEnv(null, { RAPIDAPI_KEY: undefined, HUNTER_API_KEY: undefined, INSTANTLY_API_KEY: undefined, PERPLEXITY_API_KEY: undefined, F1K_CONFIG: undefined });
  const cwd = tmpdir();
  const r = await run('run.sh', ['--dry-run', 'ai marketing automation', '5'], { env, cwd });
  assert.equal(r.code, 0, r.out);
  assert.match(r.stderr, /dry run: would spend 6 RapidAPI call/);
  assert.match(r.stderr, /LinkedIn source is opt-in/, 'dry run shows the terms notice');
  assert.match(r.stderr, /Nothing was uploaded or sent/);
  assert.ok(fs.existsSync(path.join(cwd, 'output')), 'run output goes to ./output in the working directory');
});

test('pipeline: live mode without a brand-config refuses instead of using the example', async () => {
  const env = baseEnv(mock, { F1K_CONFIG: undefined });
  const r = await run('run.sh', ['--live', '--csv', path.join(FIX, 'leads.test.csv')], { env, cwd: tmpdir() });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /brand-config/);
});

test('pipeline: CSV dry run with no keys (the quick-start command) exits 0', async () => {
  const env = baseEnv(null, { HUNTER_API_KEY: undefined, F1K_CONFIG: undefined });
  const r = await run('run.sh', ['--dry-run', '--csv', S('examples/leads.example.csv')], { env, cwd: tmpdir() });
  assert.equal(r.code, 0, r.out);
  assert.match(r.stderr, /dry run: would spend \d+ Hunter/);
  assert.doesNotMatch(r.stderr, /RapidAPI/);
});

test('fixtures: test config is a valid sending config', async () => {
  const r = await run('doctor.sh', ['--ci', '--config', path.join(FIX, 'brand-config.test.json')], { env: baseEnv(null) });
  assert.equal(r.code, 0, r.out);
});
