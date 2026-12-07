// Shared eval helpers. Child processes get a clean env: PATH/HOME only, offline guard on,
// fake keys, no .env loading, every provider base pointed at the local mock.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { startMock, expandTokens } from '../mock-server.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FIX = path.join(ROOT, 'evals', 'fixtures');
export const S = (rel) => path.join(ROOT, rel);
export { startMock };

export const SCRIPTS = {
  import: 'skills/lead-import/scripts/import.sh',
  mine: 'skills/linkedin-miner/scripts/mine.sh',
  profile: 'skills/lead-enricher/scripts/profile-enrich.sh',
  enrich: 'skills/lead-enricher/scripts/enrich.sh',
  verify: 'skills/email-verifier/scripts/verify.sh',
  score: 'skills/icp-scorer/scripts/score.sh',
  signals: 'skills/signal-scanner/scripts/score-signals.sh',
  research: 'skills/signal-scanner/scripts/research-headless.sh',
  precall: 'skills/pre-call-research/scripts/research-headless.sh',
  draft: 'skills/outreach-writer/scripts/draft-template.sh',
  lint: 'skills/outreach-writer/scripts/lint-emails.sh',
  load: 'skills/instantly-loader/scripts/load.sh',
  campaigns: 'skills/instantly-loader/scripts/campaigns.sh',
  blocklist: 'skills/instantly-loader/scripts/sync-blocklist.sh',
  suppress: 'scripts/suppress.sh',
  purge: 'scripts/purge.sh',
};

export function tmpdir(prefix = 'f1k-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function baseEnv(mock, extra = {}) {
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    F1K_OFFLINE: '1',
    F1K_NO_DOTENV: '1',
    F1K_RATE_DELAY_MS: '0',
    F1K_BACKOFF_MS: '5',
    RAPIDAPI_KEY: 'test-key',
    HUNTER_API_KEY: 'test-key',
    INSTANTLY_API_KEY: 'test-key',
    PERPLEXITY_API_KEY: 'test-key',
    F1K_CONFIG: path.join(FIX, 'brand-config.test.json'),
    F1K_SUPPRESSION_FILE: path.join(tmpdir('f1k-supp-'), 'suppression.csv'),
    ...(mock ? mock.bases : {}),
    ...extra,
  };
  for (const [k, v] of Object.entries(env)) if (v === undefined || v === null) delete env[k];
  return env;
}

// Async on purpose: the mock server lives in this process, so a blocking spawnSync would deadlock.
export function run(script, args = [], { env, input, cwd } = {}) {
  return new Promise((resolve) => {
    const child = spawn(path.join(ROOT, script), args, { env: env || baseEnv(null), cwd: cwd || ROOT });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code) => resolve({ code, stdout, stderr, out: stdout + stderr }));
    child.stdin.on('error', () => {});
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

export function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

export function fixture(rel) {
  return JSON.parse(expandTokens(fs.readFileSync(path.join(FIX, rel), 'utf8')));
}

export function writeJson(p, obj) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(obj, null, 2));
  return p;
}

export function gitFiles(pattern) {
  const r = spawnSync('git', ['ls-files', '-s', ...(pattern ? [pattern] : [])], { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) return null;
  return r.stdout.trim().split('\n').filter(Boolean).map((l) => {
    const [mode, , , ...rest] = l.split(/\s+/);
    return { mode, file: rest.join(' ') };
  });
}

/** Every tracked (or, outside git, present) file under ROOT, minus .git and output. */
export function treeFiles() {
  const r = spawnSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' });
  if (r.status === 0) return r.stdout.trim().split('\n').filter((f) => f && fs.existsSync(path.join(ROOT, f)));
  const out = [];
  const walk = (d) => {
    for (const e of fs.readdirSync(path.join(ROOT, d), { withFileTypes: true })) {
      if (['.git', 'output', 'node_modules'].includes(e.name)) continue;
      const rel = d ? `${d}/${e.name}` : e.name;
      e.isDirectory() ? walk(rel) : out.push(rel);
    }
  };
  walk('');
  return out;
}
