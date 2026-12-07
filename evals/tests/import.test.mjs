// lead-import (the default lead source) and the LinkedIn opt-in gate.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { startMock, baseEnv, run, SCRIPTS, tmpdir, readJson, writeJson, FIX } from './_helpers.mjs';
import { parseCsv } from '../../lib/import-leads.mjs';

let mock;
before(async () => { mock = await startMock(); });
after(async () => { await mock.close(); });

const CSV = path.join(FIX, 'leads.test.csv');

test('import-csv-parse: quoted commas, "" escapes, embedded newlines, CRLF and BOM', () => {
  const rows = parseCsv('﻿a,b,c\r\n"x, y","say ""hi""","line1\nline2"\r\n\r\n1,,3');
  assert.deepEqual(rows, [['a', 'b', 'c'], ['x, y', 'say "hi"', 'line1\nline2'], ['1', '', '3']]);
});

test('import: header aliases, suppression, dedupe, data minimisation; no network', async () => {
  const before = mock.log.length;
  const out = path.join(tmpdir(), 'leads.json');
  const r = await run(SCRIPTS.import, [CSV, '--out', out], { env: baseEnv(mock, { F1K_SUPPRESSION_FILE: path.join(FIX, 'suppression.test.csv') }) });
  assert.equal(r.code, 0, r.out);
  const j = readJson(out);
  assert.equal(j.meta.source, 'csv');
  assert.equal(j.meta.rows, 7);
  assert.equal(j.leads.length, 4);
  assert.equal(j.meta.suppressed, 1, 'opted.out@ is on the suppression list');
  assert.equal(j.meta.duplicates, 1, 'RAJ@ duplicate (case-insensitive email)');
  assert.equal(j.meta.skipped_no_identity, 1);
  assert.deepEqual(j.meta.ignored_columns, ['favorite_color']);
  const raj = j.leads.find((l) => l.name === 'Raj Patel');
  assert.equal(raj.company, 'GrowthLoop, Inc.');
  assert.equal(raj.title, 'Head of Growth');
  assert.equal(raj.company_size, '120');
  assert.equal(raj.company_industry, 'E-commerce');
  assert.match(raj.notes, /"growth" meetup/);
  const jane = j.leads.find((l) => l.name === 'Jane Doe');
  assert.equal(jane.first_name, 'Jane');
  assert.equal(jane.company_domain, 'acme-analytics.io', 'website URL normalised to a domain');
  assert.equal(jane.email, undefined);
  assert.ok(j.leads.every((l) => !('favorite_color' in l)));
  assert.equal(mock.log.length, before, 'import makes no network calls');
});

test('import: --source icp-search requires a source_url on every row', async () => {
  const out = path.join(tmpdir(), 'leads.json');
  const r = await run(SCRIPTS.import, [CSV, '--source', 'icp-search', '--out', out], { env: baseEnv(null) });
  assert.equal(r.code, 0, r.out);
  const j = readJson(out);
  assert.equal(j.meta.source, 'icp-search');
  assert.equal(j.meta.skipped_no_source_url, 1, 'Sam Lee has no source_url');
  assert.ok(j.leads.every((l) => /^https:\/\//.test(l.source_url) && l.source === 'icp-search'));
});

test('import: JSON input and bad input', async () => {
  const dir = tmpdir();
  const f = writeJson(path.join(dir, 'in.json'), { leads: [{ 'First Name': 'Ana', 'Last Name': 'Ruiz', Email: 'ana@ruiz.example', Company: 'Ruiz Co' }] });
  const r = await run(SCRIPTS.import, [f], { env: baseEnv(null) });
  assert.equal(r.code, 0, r.out);
  const lead = JSON.parse(r.stdout).leads[0];
  assert.equal(lead.name, 'Ana Ruiz');
  assert.equal(lead.email, 'ana@ruiz.example');
  fs.writeFileSync(path.join(dir, 'bad.json'), '{nope');
  assert.equal((await run(SCRIPTS.import, [path.join(dir, 'bad.json')], { env: baseEnv(null) })).code, 2);
  assert.equal((await run(SCRIPTS.import, [CSV, '--source', 'scraped'], { env: baseEnv(null) })).code, 2);
});

test('linkedin-opt-in: mine/profile --live without the opt-in exit 3 before any call; dry runs show the notice', async () => {
  const dir = tmpdir();
  const leads = writeJson(path.join(dir, 'l.json'), { leads: [{ name: 'Jane Doe', linkedin_url: 'https://www.linkedin.com/in/jane-doe' }] });
  const before = mock.log.length;
  for (const [s, a] of [[SCRIPTS.mine, ['topic', '1', '--live']], [SCRIPTS.profile, [leads, '--live']]]) {
    const r = await run(s, a, { env: baseEnv(mock) });
    assert.equal(r.code, 3, `${s}: ${r.out}`);
    assert.match(r.stderr, /LinkedIn's User Agreement/);
  }
  assert.equal(mock.log.length, before, 'no provider calls without the opt-in');
  const dry = await run(SCRIPTS.mine, ['topic', '1'], { env: baseEnv(mock) });
  assert.equal(dry.code, 0);
  assert.match(dry.stderr, /opt-in/);
  const viaEnv = await run(SCRIPTS.mine, ['marketing reporting', '1', '--live', '--out', path.join(dir, 'o.json')], { env: baseEnv(mock, { F1K_LINKEDIN_OPT_IN: '1' }) });
  assert.equal(viaEnv.code, 0, viaEnv.out);
});
