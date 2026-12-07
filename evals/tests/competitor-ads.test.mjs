// competitor-ads: local validation + merge only. No eval calls StealAds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { run, tmpdir, readJson, writeJson, fixture, FIX, ROOT } from './_helpers.mjs';

const MERGE = 'skills/competitor-ads/scripts/competitor-ads-merge.sh';
const CFG = path.join(FIX, 'brand-config.test.json');

test('competitor-ads: fixture validates; broken files are rejected', async () => {
  const dir = tmpdir();
  const good = writeJson(path.join(dir, 'ads.json'), fixture('stealads/competitor-ads.json'));
  assert.equal((await run(MERGE, ['--validate', good])).code, 0);
  const bad = fixture('stealads/competitor-ads.json');
  delete bad.incomplete;
  bad.rivals[0].sample_ad_links = ['not a url'];
  bad.prospect_signals[0].signals[0].type = 'funding';
  const badF = writeJson(path.join(dir, 'bad.json'), bad);
  const r = await run(MERGE, ['--validate', badF]);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /incomplete/);
  assert.match(r.stderr, /https URLs/);
  assert.match(r.stderr, /must be "ads"/);
});

test('competitor-ads: prospect ads signals merge into the scored file and re-score', async () => {
  const dir = tmpdir();
  const ads = writeJson(path.join(dir, 'ads.json'), fixture('stealads/competitor-ads.json'));
  const scored = writeJson(path.join(dir, 'scored.json'), { leads: [
    { name: 'Raj Patel', title: 'Founder', company: 'Brightloop', company_industry: 'E-commerce', company_size: '11-50', email: 'raj.patel@brightloop.co', tier: 'B' },
    { name: 'Jane Doe', title: 'VP Marketing', company: 'Acme', email: 'jane@acme.io', tier: 'A' },
  ] });
  const out = path.join(dir, 'o.json');
  const r = await run(MERGE, [scored, '--ads', ads, '--config', CFG, '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const by = Object.fromEntries(readJson(out).leads.map((l) => [l.name, l]));
  assert.equal(by['Raj Patel'].signal_count, 1);
  assert.equal(by['Raj Patel'].signals[0].type, 'ads');
  assert.equal(by['Raj Patel'].score_breakdown.signals, 5);
  assert.equal(by['Jane Doe'].signal_count, 0);
  assert.equal(readJson(out).meta.competitor_ads.incomplete, true);
});

test('competitor-ads: no script or eval talks to StealAds', () => {
  const offenders = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      const rel = `${d}/${e.name}`;
      if (e.isDirectory()) walk(rel);
      else if (/\.(mjs|sh)$/.test(e.name) && /stealads\.ai\/|mcp__|api\.stealads/i.test(fs.readFileSync(path.join(ROOT, rel), 'utf8'))) offenders.push(rel);
    }
  };
  for (const d of ['lib', 'skills', 'scripts']) walk(d);
  assert.deepEqual(offenders, []);
});
