// Delete run directories under output/ older than retention_days (brand-config, default 30).
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs, usage, log, die, isMain } from './core.mjs';
import { loadConfig } from './config.mjs';

const HELP = `
Usage: purge.sh [--days N] [--dir output] [--dry-run]

Deletes output/<run>/ directories whose last modification is older than N days
(default: retention_days in brand-config.json, else 30). Lead data should not outlive its use.
`;

export async function main(argv) {
  const args = parseArgs(argv, { flags: ['dry-run'], options: ['days', 'dir', 'config'] });
  usage(HELP, args);
  const { config } = loadConfig(args.config, { required: false });
  const days = Number(args.days ?? config.retention_days ?? 30);
  if (!Number.isFinite(days) || days < 0) die('--days must be a number >= 0', 2);
  const dir = path.resolve(args.dir || 'output');
  if (!fs.existsSync(dir)) { log(`nothing to purge (${dir} does not exist)`); return; }
  const cutoff = Date.now() - days * 86400000;
  let removed = 0;
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = fs.statSync(p);
    if (!st.isDirectory() || st.mtimeMs >= cutoff) continue;
    removed++;
    if (args.dry_run) log(`would delete ${p}`);
    else { fs.rmSync(p, { recursive: true, force: true }); log(`deleted ${p}`); }
  }
  log(`${args.dry_run ? 'would delete' : 'deleted'} ${removed} run(s) older than ${days} day(s)`);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
