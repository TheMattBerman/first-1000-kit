// brand-config.json: resolution, defaults and validation. No script hardcodes an offer or sender.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, die } from './core.mjs';

export const DEFAULT_UNSUBSCRIBE = "Not relevant? Reply 'no' and I won't email again.";
export const DEFAULT_EXCLUDE_REGIONS = ['EU', 'EEA', 'UK', 'CH', 'CA'];
export const PLACEHOLDER = /^REPLACE_ME/i;

export function resolveConfigPath(explicit) {
  const candidates = [explicit, process.env.F1K_CONFIG, path.resolve('brand-config.json'), path.join(ROOT, 'brand-config.json')];
  for (const c of candidates) {
    if (c && fs.existsSync(c)) return path.resolve(c);
  }
  return null;
}

export function readConfigFile(p) {
  try {
    return JSON.parse(fs.readFileSync(p, 'utf8'));
  } catch (e) {
    die(`brand config ${p} is not valid JSON: ${e.message}`, 2);
  }
}

export function withDefaults(cfg) {
  const c = JSON.parse(JSON.stringify(cfg || {}));
  c.brand = c.brand || {};
  c.icp = c.icp || {};
  c.outreach = c.outreach || {};
  c.sender = c.sender || {};
  if (!c.sender.unsubscribe_text) c.sender.unsubscribe_text = DEFAULT_UNSUBSCRIBE;
  if (!Array.isArray(c.claims_allowlist)) c.claims_allowlist = [];
  if (!Array.isArray(c.exclude_regions)) c.exclude_regions = DEFAULT_EXCLUDE_REGIONS.slice();
  if (!Number.isFinite(c.retention_days)) c.retention_days = 30;
  if (!Number.isFinite(c.max_prospect_lookups)) c.max_prospect_lookups = 10;
  if (!Array.isArray(c.competitors)) c.competitors = [];
  for (const k of ['target_titles', 'target_industries', 'keywords', 'exclude_titles', 'exclude_companies']) {
    if (!Array.isArray(c.icp[k])) c.icp[k] = [];
  }
  c.icp.company_size = c.icp.company_size || {};
  return c;
}

/**
 * Load config or exit. Returns { config, path }.
 * opts.required (default true): exit 2 when no config file is found.
 */
export function loadConfig(explicit, opts = {}) {
  const required = opts.required !== false;
  const p = resolveConfigPath(explicit);
  if (!p) {
    if (!required) return { config: withDefaults({}), path: null };
    die('no brand-config.json found. Run: cp brand-config.example.json brand-config.json (or pass --config FILE / set F1K_CONFIG).', 2);
  }
  return { config: withDefaults(readConfigFile(p)), path: p };
}

function isBlank(v) {
  return v === undefined || v === null || String(v).trim() === '';
}

/**
 * Validate a config. `forSending` makes sender fields hard errors (they are needed before any
 * draft can pass lint); otherwise they are warnings so a fresh copy of the example still validates.
 */
export function validateConfig(raw, { forSending = false } = {}) {
  const errors = [];
  const warnings = [];
  const c = withDefaults(raw);
  const senderIssue = (msg) => (forSending ? errors : warnings).push(msg);

  if (!raw || typeof raw !== 'object') return { errors: ['config is not a JSON object'], warnings };
  if (!raw.sender) senderIssue('missing "sender" block (name, title, company, postal_address, reply_to, unsubscribe_text)');
  for (const k of ['name', 'company', 'postal_address']) {
    const v = c.sender[k];
    if (isBlank(v)) senderIssue(`sender.${k} is required`);
    else if (PLACEHOLDER.test(String(v))) senderIssue(`sender.${k} is still a placeholder ("${v}")`);
  }
  if (!Array.isArray(raw.claims_allowlist)) warnings.push('claims_allowlist missing: drafts may not state any $, % or Nx numbers');
  if (!c.icp.target_titles.length) warnings.push('icp.target_titles is empty: title scoring will be weak');
  const size = c.icp.company_size;
  if (size.min !== undefined && !Number.isFinite(size.min)) errors.push('icp.company_size.min must be a number');
  if (size.max !== undefined && !Number.isFinite(size.max)) errors.push('icp.company_size.max must be a number');
  if (!Array.isArray(c.exclude_regions)) errors.push('exclude_regions must be an array');
  if (!Number.isFinite(c.retention_days) || c.retention_days < 1) errors.push('retention_days must be a positive number');
  if (raw.linkedin_mining && raw.linkedin_mining.competitors) warnings.push('linkedin_mining.competitors moved to top-level "competitors"');
  return { errors, warnings };
}
