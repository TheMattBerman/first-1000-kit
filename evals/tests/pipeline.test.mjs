// run.sh end to end against the mock, plus the no-key dry run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { startMock, baseEnv, run, tmpdir, readJson, FIX } from './_helpers.mjs';

let mock;
before(async () => { mock = await startMock(); });
after(async () => { await mock.close(); });

const STAGE_FILES = ['01-leads.json', '02-profiles.json', '03-enriched.json', '04-verified.json', '05-scored.json', '06-drafts.json', 'lint-report.json', 'run-manifest.json'];

test('pipeline-e2e: run.sh --fixture writes every stage with fixture counts and never loads', async () => {
  const out = path.join(tmpdir(), 'run');
  const r = await run('run.sh', ['--fixture', 'marketing reporting', '2', '--out', out], { env: baseEnv(mock) });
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
  assert.deepEqual(m.stages.map((s) => s.stage), ['mine', 'profile-enrich', 'enrich', 'verify', 'score', 'draft', 'lint']);
  assert.ok(!mock.log.some((e) => e.service === 'instantly'), 'run.sh never talks to Instantly');
});

test('pipeline: --fixture refuses unless every base points at localhost', async () => {
  const env = baseEnv(mock, { F1K_HUNTER_BASE: 'https://api.hunter.io' });
  const r = await run('run.sh', ['--fixture', 'x', '1', '--out', path.join(tmpdir(), 'r')], { env });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /F1K_HUNTER_BASE/);
});

test('pipeline: dry run with no keys spends nothing and exits 0', async () => {
  const env = baseEnv(null, { RAPIDAPI_KEY: undefined, HUNTER_API_KEY: undefined, INSTANTLY_API_KEY: undefined, PERPLEXITY_API_KEY: undefined, F1K_CONFIG: undefined });
  const cwd = tmpdir();
  const r = await run('run.sh', ['--dry-run', 'ai marketing automation', '5'], { env, cwd });
  assert.equal(r.code, 0, r.out);
  assert.match(r.stderr, /dry run: would spend 6 RapidAPI call/);
  assert.match(r.stderr, /Nothing was uploaded or sent/);
  assert.ok(fs.existsSync(path.join(cwd, 'output')), 'run output goes to ./output in the working directory');
});

test('pipeline: live mode without a brand-config refuses instead of using the example', async () => {
  const env = baseEnv(mock, { F1K_CONFIG: undefined });
  const r = await run('run.sh', ['--live', 'x', '1'], { env, cwd: tmpdir() });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /brand-config/);
});

test('fixtures: test config is a valid sending config', async () => {
  const r = await run('doctor.sh', ['--ci', '--config', path.join(FIX, 'brand-config.test.json')], { env: baseEnv(null) });
  assert.equal(r.code, 0, r.out);
});
