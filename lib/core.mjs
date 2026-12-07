// Shared helpers for every first-1000-kit script: args, env, I/O, logging, spend gate.
// Node >= 20, stdlib only. Inputs come from a file path or stdin, keys from env — never argv.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function log(...parts) {
  const t = new Date().toTimeString().slice(0, 8);
  process.stderr.write(`[${t}] ${parts.join(' ')}\n`);
}

export function die(message, code = 1) {
  process.stderr.write(`ERROR: ${message}\n`);
  process.exit(code);
}

// True when this module is the entry point (lets scripts double as importable modules).
export function isMain(metaUrl) {
  if (!process.argv[1]) return false;
  try {
    return metaUrl === pathToFileURL(fs.realpathSync(process.argv[1])).href;
  } catch {
    return false;
  }
}

/**
 * Minimal flag parser.
 * spec: { flags: ['live', ...], options: ['out', ...], aliases: { o: 'out' } }
 * Returns { _: positionals, <name>: value }.
 */
export function parseArgs(argv, spec = {}) {
  const flags = new Set(['help', ...(spec.flags || [])]);
  const options = new Set(spec.options || []);
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h') { out.help = true; continue; }
    if (a === '-' || !a.startsWith('--')) { out._.push(a); continue; }
    let name = a.slice(2);
    let inline;
    const eq = name.indexOf('=');
    if (eq !== -1) { inline = name.slice(eq + 1); name = name.slice(0, eq); }
    const key = name.replace(/-/g, '_');
    if (flags.has(name)) { out[key] = true; continue; }
    if (options.has(name)) {
      const v = inline !== undefined ? inline : argv[++i];
      if (v === undefined) die(`--${name} needs a value`, 2);
      out[key] = v;
      continue;
    }
    die(`unknown option: ${a}`, 2);
  }
  return out;
}

// Load .env from the workspace (cwd), then the kit root. Never overrides variables already set.
export function loadDotenv() {
  if (process.env.F1K_NO_DOTENV === '1') return;
  for (const file of [path.resolve('.env'), path.join(ROOT, '.env')]) {
    if (!fs.existsSync(file)) continue;
    for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim().replace(/^export\s+/, '');
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq < 1) continue;
      const key = line.slice(0, eq).trim();
      let val = line.slice(eq + 1).trim();
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
      if (process.env[key] === undefined || process.env[key] === '') process.env[key] = val;
    }
    return;
  }
}

export function isLive(args) {
  return Boolean(args.live) || process.env.F1K_LIVE === '1';
}

export function requireKey(name, hint) {
  const v = process.env[name];
  if (!v) die(`${name} is not set${hint ? ` (${hint})` : ''}. Add it to .env — see .env.example.`, 2);
  return v;
}

export async function readInput(p) {
  let text;
  if (!p || p === '-') {
    const chunks = [];
    for await (const c of process.stdin) chunks.push(c);
    text = Buffer.concat(chunks).toString('utf8');
  } else {
    if (!fs.existsSync(p)) die(`input not found: ${p}`, 2);
    text = fs.readFileSync(p, 'utf8');
  }
  return text;
}

export async function readJson(p) {
  const text = await readInput(p);
  try {
    return JSON.parse(text);
  } catch (e) {
    die(`input is not valid JSON (${p || 'stdin'}): ${e.message}`, 2);
  }
}

export function writeJson(obj, outPath) {
  const text = JSON.stringify(obj, null, 2) + '\n';
  if (!outPath) {
    process.stdout.write(text);
    return;
  }
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  const tmp = `${outPath}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, outPath);
  log(`wrote ${outPath}`);
}

export function leadsOf(data) {
  if (Array.isArray(data)) return data;
  if (data && Array.isArray(data.leads)) return data.leads;
  return [];
}

export function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

export function sha256Text(t) {
  return crypto.createHash('sha256').update(t).digest('hex');
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function rateDelay() {
  const v = Number(process.env.F1K_RATE_DELAY_MS);
  return Number.isFinite(v) && v >= 0 ? v : 300;
}

/**
 * Spend gate. Prints the estimate; without --live (or F1K_LIVE=1) prints the dry-run line and returns false.
 */
export function spendGate(args, { calls, provider, what }) {
  const amount = provider ? `${calls} ${provider}` : `${calls}`;
  log(`estimate: ${amount} call(s) for ${what}`);
  if (isLive(args)) return true;
  log(`dry run: would spend ${amount} call(s). Nothing was sent. Re-run with --live (or F1K_LIVE=1) once the user approves the spend.`);
  return false;
}

export function usage(text, args) {
  if (args.help) {
    process.stdout.write(text.trim() + '\n');
    process.exit(0);
  }
}

// Lead helpers -----------------------------------------------------------

export function splitName(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return { first_name: parts[0] || '', last_name: parts.slice(1).join(' ') };
}

export function normalizeDomain(v) {
  if (!v) return null;
  let s = String(v).trim().toLowerCase();
  if (!s) return null;
  if (s.includes('@')) s = s.split('@').pop();
  s = s.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '');
  s = s.split(/[/?#]/)[0];
  return /^[a-z0-9.-]+\.[a-z]{2,}$/.test(s) ? s : null;
}

export function leadKey(lead) {
  if (lead.email) return String(lead.email).toLowerCase();
  if (lead.linkedin_url) return String(lead.linkedin_url).toLowerCase().replace(/\/+$/, '');
  return `${String(lead.name || '').toLowerCase()}|${String(lead.company || '').toLowerCase()}`;
}

export function truncate(s, n) {
  if (s == null) return s;
  const str = String(s);
  return str.length > n ? str.slice(0, n - 1) + '…' : str;
}

export function baseUrl(envName, fallback) {
  return (process.env[envName] || fallback).replace(/\/+$/, '');
}

export function isLocalBase(url) {
  try {
    const h = new URL(url).hostname;
    return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1';
  } catch {
    return false;
  }
}
