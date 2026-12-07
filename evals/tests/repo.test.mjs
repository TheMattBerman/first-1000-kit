// Static repo checks: exec bits, secrets hygiene, retired framing/deps, docs drift, installer, skill contracts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, run, baseEnv, tmpdir, gitFiles, treeFiles } from './_helpers.mjs';

// Patterns are assembled from pieces so this file does not match itself.
const j = (...p) => p.join('');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const textFiles = () => treeFiles().filter((f) => !/\.(png|jpe?g|gif|ico|pdf)$/i.test(f) && !f.startsWith('docs/archive/'));

test('exec-bits: every *.sh is executable (git mode 100755)', () => {
  const files = gitFiles();
  const sh = treeFiles().filter((f) => f.endsWith('.sh'));
  assert.ok(sh.length >= 15, 'expected the kit scripts');
  for (const f of sh) {
    const g = files && files.find((x) => x.file === f);
    if (g) assert.equal(g.mode, '100755', `${f} is ${g.mode} in git`);
    assert.ok(fs.statSync(path.join(ROOT, f)).mode & 0o111, `${f} is not executable on disk`);
  }
});

test('no-secrets-in-argv: keys never go to node/curl argv or into query strings', () => {
  const sh = treeFiles().filter((f) => f.endsWith('.sh'));
  const keyRef = /\$\{?[A-Z_]*(_API_KEY|_TOKEN)\b/;
  for (const f of sh) {
    read(f).split('\n').forEach((line, i) => {
      if (/^\s*#/.test(line)) return;
      if (/\b(node|curl)\b/.test(line)) assert.ok(!keyRef.test(line), `${f}:${i + 1} passes a key on a command line`);
    });
  }
  const code = treeFiles().filter((f) => /^(lib|skills)\/.*\.(mjs|sh)$/.test(f) || f === 'run.sh');
  for (const f of code) {
    const t = read(f);
    assert.ok(!new RegExp(j('api', '_key=')).test(t), `${f} puts an API key in a query string`);
    assert.ok(!/process\.argv\[\d\]\s*;?\s*\/\/.*key/i.test(t), `${f} reads a key from argv`);
  }
});

test('no-retired-framing (spec eval 15): old agent-framework framing and private references are gone', () => {
  const bad = new RegExp(j('open', 'claw|', 'cla', 'wd|', 'cl', 'awd', 'bot|', 'jean', ' luc|', 'you already', ' have|', 'matt.s', ' existing'), 'i');
  const hits = [];
  for (const f of textFiles()) {
    read(f).split('\n').forEach((line, i) => { if (bad.test(line)) hits.push(`${f}:${i + 1}`); });
  }
  assert.deepEqual(hits, []);
  for (const f of [j('cla', 'wdbot.json'), 'SOUL.md', 'IDENTITY.md']) assert.ok(!fs.existsSync(path.join(ROOT, f)), `${f} should be gone`);
});

test('dead dependencies are gone (retired Perplexity/Instantly APIs, unused vendors)', () => {
  const deadApi = new RegExp(j('sonar-deep', '-research|chat/', 'completions|api\\.instantly\\.ai/api/', 'v1|api', '_key='));
  for (const f of treeFiles().filter((x) => /^(skills|lib)\//.test(x) || x === 'run.sh')) {
    assert.ok(!deadApi.test(read(f)), `${f} references a retired API`);
  }
  const vendors = new RegExp(j('ap', 'ify|', 'n8', 'n|', 'fire', 'crawl|', 'data', 'forseo|', 'scrape', 'creators|', 'curious', '_coder'), 'i');
  const hits = textFiles().filter((f) => vendors.test(read(f)));
  assert.deepEqual(hits, []);
});

test('no hardcoded offer or sender in code', () => {
  const bad = new RegExp(j('\\$30/', 'month|', '62', 'x|SENDER_NAME:-', 'Matt|\\|\\| "', 'Matt"'));
  for (const f of treeFiles().filter((x) => /^(skills|lib)\//.test(x))) assert.ok(!bad.test(read(f)), `${f} hardcodes an offer or sender`);
});

test('docs-commands: every ./script in README/SETUP/CLAUDE bash blocks exists and is executable', () => {
  for (const doc of ['README.md', 'SETUP.md', 'CLAUDE.md', 'SKILL.md']) {
    const md = read(doc);
    const blocks = [...md.matchAll(/```(?:bash|sh)\n([\s\S]*?)```/g)].map((m) => m[1]);
    if (doc !== 'SKILL.md') assert.ok(blocks.length, `${doc} should have bash examples`);
    for (const b of blocks) {
      for (const m of b.matchAll(/(?:^|[\s"'(=])(\.\/[A-Za-z0-9_./-]+\.(?:sh|mjs))/g)) {
        const p = path.join(ROOT, m[1]);
        assert.ok(fs.existsSync(p), `${doc}: ${m[1]} does not exist`);
        if (p.endsWith('.sh')) assert.ok(fs.statSync(p).mode & 0o111, `${doc}: ${m[1]} not executable`);
      }
    }
  }
});

test('install-dry-run: prints targets and writes nothing', async () => {
  const target = tmpdir('f1k-target-');
  const home = tmpdir('f1k-home-');
  const env = { ...baseEnv(null), HOME: home };
  const a = await run('install.sh', ['--dry-run', '--target', target], { env });
  assert.equal(a.code, 0, a.out);
  assert.match(a.out, new RegExp(`${target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/first-1000-kit`));
  assert.deepEqual(fs.readdirSync(target), []);
  const b = await run('install.sh', ['--dry-run', '--codex'], { env });
  assert.equal(b.code, 0, b.out);
  assert.match(b.out, /\.claude\/skills\/first-1000-kit/);
  assert.match(b.out, /\.codex\/skills\/first-1000-kit/);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('install: real copy excludes .git, output, .env, brand-config.json, suppression.csv; uninstall removes it', async () => {
  const target = tmpdir('f1k-target-');
  const env = { ...baseEnv(null), HOME: tmpdir('f1k-home-') };
  const r = await run('install.sh', ['--target', target], { env });
  assert.equal(r.code, 0, r.out);
  const dest = path.join(target, 'first-1000-kit');
  for (const f of ['SKILL.md', 'run.sh', 'lib/core.mjs', 'skills/outreach-writer/scripts/lint-emails.sh']) assert.ok(fs.existsSync(path.join(dest, f)), f);
  for (const f of ['.git', 'output', '.env', 'brand-config.json', 'suppression.csv', 'memory']) assert.ok(!fs.existsSync(path.join(dest, f)), `${f} must not be installed`);
  assert.ok(fs.statSync(path.join(dest, 'run.sh')).mode & 0o111);
  const u = await run('uninstall.sh', ['--target', target, '--force'], { env });
  assert.equal(u.code, 0, u.out);
  assert.ok(!fs.existsSync(dest));
});

test('.env.example lists exactly the keys the scripts read', () => {
  const used = new Set();
  for (const f of treeFiles().filter((x) => /^lib\/.*\.mjs$/.test(x))) {
    for (const m of read(f).matchAll(/(?:process\.env\.|requireKey\(')([A-Z][A-Z0-9_]*_(?:KEY|TOKEN))\b/g)) used.add(m[1]);
  }
  const listed = new Set([...read('.env.example').matchAll(/^#?\s*([A-Z][A-Z0-9_]*_(?:KEY|TOKEN))=/gm)].map((m) => m[1]));
  assert.deepEqual([...listed].sort(), [...used].sort());
  assert.match(read('.env.example'), /F1K_RAPIDAPI_HOST/);
});

test('skills: valid frontmatter, name matches folder, gates stated', () => {
  const dirs = fs.readdirSync(path.join(ROOT, 'skills')).filter((d) => fs.existsSync(path.join(ROOT, 'skills', d, 'SKILL.md')));
  assert.ok(dirs.length >= 11, `expected at least 11 skills, found ${dirs.length}`);
  for (const f of ['SKILL.md', ...dirs.map((d) => `skills/${d}/SKILL.md`)]) {
    const md = read(f);
    const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(fm, `${f}: missing frontmatter`);
    const name = (fm[1].match(/^name:\s*(.+)$/m) || [])[1];
    const desc = (fm[1].match(/^description:\s*(.+)$/m) || [])[1];
    assert.ok(name && desc && desc.length > 40, `${f}: needs name and a real description`);
    assert.equal(name.trim(), f === 'SKILL.md' ? 'first-1000-kit' : f.split('/')[1]);
    assert.match(md, /^## (Gates|Approval gates)/m, `${f}: state the gates`);
    assert.ok(!/ANTHROPIC_API_KEY|OPENAI_API_KEY/.test(md), `${f}: the kit needs no LLM key`);
  }
});

test('doctor: exits 0 with no .env and no brand-config (warnings only)', async () => {
  const r = await run('doctor.sh', [], { env: baseEnv(null, { RAPIDAPI_KEY: undefined, HUNTER_API_KEY: undefined, INSTANTLY_API_KEY: undefined, PERPLEXITY_API_KEY: undefined }), cwd: tmpdir() });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /WARN: RAPIDAPI_KEY not set/);
  assert.ok(!/test-key/.test(r.out));
});
