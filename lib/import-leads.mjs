// lead-import: turn a CSV (CRM export, event list, ICP-search results) or JSON list into the kit's
// lead format. This is the primary lead source. Local only: no network, no spend.
import path from 'node:path';
import { parseArgs, usage, readInput, writeJson, log, die, splitName, normalizeDomain, leadKey, truncate, isMain } from './core.mjs';
import { loadSuppression } from './suppression.mjs';

const HELP = `
Usage: import.sh <leads.csv|leads.json|-> [--out FILE] [--source csv|icp-search] [--format csv|json]

Recognised columns (case-insensitive, common aliases accepted):
  name | first_name, last_name · email · title · company · company_domain (or domain/website)
  linkedin_url · location (or city/state/country) · country · company_size (or employees)
  industry · notes · source_url
Other columns are ignored (data minimisation). Suppressed emails/domains are dropped.
With --source icp-search, every row must have a source_url (where the person/company was found).
`;

const ALIASES = {
  name: ['name', 'full_name', 'fullname', 'contact_name', 'contact'],
  first_name: ['first_name', 'firstname', 'first', 'given_name'],
  last_name: ['last_name', 'lastname', 'last', 'surname', 'family_name'],
  email: ['email', 'email_address', 'work_email', 'e_mail'],
  title: ['title', 'job_title', 'position', 'role', 'headline'],
  company: ['company', 'company_name', 'organization', 'organisation', 'account', 'account_name'],
  company_domain: ['company_domain', 'domain', 'website', 'company_website', 'company_url'],
  linkedin_url: ['linkedin_url', 'linkedin', 'linkedin_profile', 'person_linkedin_url', 'linkedin_profile_url'],
  location: ['location'],
  city: ['city'],
  state: ['state', 'region', 'province'],
  country: ['country', 'country_code'],
  company_size: ['company_size', 'employees', 'employee_count', 'headcount', 'size', 'company_employees'],
  company_industry: ['industry', 'company_industry', 'sector'],
  notes: ['notes', 'note', 'context'],
  source_url: ['source_url', 'source_link', 'evidence_url'],
};
const COLUMN_TO_FIELD = Object.fromEntries(Object.entries(ALIASES).flatMap(([field, names]) => names.map((n) => [n, field])));

/** RFC 4180-ish CSV parser: quoted fields, "" escapes, commas/newlines inside quotes, CRLF, BOM. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += c;
      continue;
    }
    if (c === '"' && field === '') q = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); if (row.some((x) => x !== '')) rows.push(row); }
  return rows;
}

const normHeader = (h) => String(h).trim().toLowerCase().replace(/[\s\-./]+/g, '_').replace(/[^a-z0-9_]/g, '');

export function rowsToRecords(rows) {
  if (!rows.length) return { records: [], ignored: [] };
  const headers = rows[0].map(normHeader);
  const ignored = headers.filter((h) => h && !COLUMN_TO_FIELD[h]);
  const records = rows.slice(1).map((r) => {
    const rec = {};
    headers.forEach((h, i) => {
      const f = COLUMN_TO_FIELD[h];
      const v = (r[i] ?? '').trim();
      if (f && v && rec[f] === undefined) rec[f] = v;
    });
    return rec;
  });
  return { records, ignored };
}

export function normalizeRecord(rec, source) {
  const r = {};
  for (const [k, v] of Object.entries(rec)) {
    const field = COLUMN_TO_FIELD[normHeader(k)] || k;
    if (v !== null && v !== undefined && String(v).trim() !== '' && r[field] === undefined) r[field] = typeof v === 'string' ? v.trim() : v;
  }
  let { name, first_name, last_name } = r;
  if (!name && (first_name || last_name)) name = [first_name, last_name].filter(Boolean).join(' ');
  if (name && (!first_name || !last_name)) {
    const sp = splitName(name);
    first_name = first_name || sp.first_name;
    last_name = last_name || sp.last_name;
  }
  let email = r.email ? String(r.email).trim().toLowerCase() : null;
  if (email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email)) email = null;
  const location = r.location || [r.city, r.state, r.country].filter(Boolean).join(', ') || null;
  const lead = {
    name: name || null,
    first_name: first_name || null,
    last_name: last_name || null,
    title: r.title || null,
    company: r.company || null,
    company_domain: normalizeDomain(r.company_domain) || null,
    email,
    linkedin_url: r.linkedin_url && /linkedin\.com\//i.test(r.linkedin_url) ? r.linkedin_url : null,
    location,
    country: r.country || null,
    company_size: r.company_size || null,
    company_industry: r.company_industry || null,
    notes: r.notes ? truncate(r.notes, 500) : null,
    source,
    source_url: r.source_url && /^https?:\/\//.test(r.source_url) ? r.source_url : null,
  };
  if (lead.company_domain) lead.domain_source = 'input';
  for (const k of Object.keys(lead)) if (lead[k] === null) delete lead[k];
  return lead;
}

export async function main(argv) {
  const args = parseArgs(argv, { options: ['out', 'source', 'format'] });
  usage(HELP, args);
  const file = args._[0];
  if (!file) die('give a CSV or JSON file (or - for stdin). See --help.', 2);
  const source = args.source || 'csv';
  if (!['csv', 'icp-search'].includes(source)) die('--source must be csv or icp-search', 2);
  const text = await readInput(file);
  const format = args.format || (/\.json$/i.test(file) || /^\s*[[{]/.test(text) ? 'json' : 'csv');

  let records;
  let ignored = [];
  if (format === 'json') {
    let j;
    try { j = JSON.parse(text); } catch (e) { die(`not valid JSON: ${e.message}`, 2); }
    records = Array.isArray(j) ? j : Array.isArray(j.leads) ? j.leads : die('JSON must be an array or {"leads":[...]}', 2);
  } else {
    ({ records, ignored } = rowsToRecords(parseCsv(text)));
  }

  const supp = loadSuppression();
  const seen = new Set();
  const leads = [];
  const stats = { rows: records.length, imported: 0, skipped_no_identity: 0, skipped_no_source_url: 0, suppressed: 0, duplicates: 0, invalid_email: 0 };
  for (const rec of records) {
    const lead = normalizeRecord(rec, source);
    if (rec.email && !lead.email) stats.invalid_email++;
    if (!lead.name && !lead.email) { stats.skipped_no_identity++; continue; }
    if (source === 'icp-search' && !lead.source_url) { stats.skipped_no_source_url++; continue; }
    if (supp.check(lead.email, lead.company_domain)) { stats.suppressed++; continue; }
    const k = leadKey(lead);
    if (seen.has(k)) { stats.duplicates++; continue; }
    seen.add(k);
    leads.push(lead);
  }
  stats.imported = leads.length;
  if (ignored.length) log(`ignored columns: ${ignored.join(', ')}`);
  log(`imported ${stats.imported}/${stats.rows} (suppressed ${stats.suppressed}, duplicates ${stats.duplicates}, no name/email ${stats.skipped_no_identity}${source === 'icp-search' ? `, no source_url ${stats.skipped_no_source_url}` : ''})`);
  writeJson({ meta: { source, file: file === '-' ? 'stdin' : path.basename(file), ...stats, ignored_columns: ignored, imported_at: new Date().toISOString() }, leads }, args.out);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
