// Do-not-contact list. suppression.csv (gitignored) holds one email or domain per line.
// Applied before paid lookups (enrich/verify) and again before load.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, normalizeDomain } from './core.mjs';

export function suppressionPath() {
  if (process.env.F1K_SUPPRESSION_FILE) return path.resolve(process.env.F1K_SUPPRESSION_FILE);
  const local = path.resolve('suppression.csv');
  if (fs.existsSync(local)) return local;
  const kit = path.join(ROOT, 'suppression.csv');
  if (fs.existsSync(kit)) return kit;
  return local;
}

export function parseEntry(raw) {
  const v = String(raw || '').trim().toLowerCase().replace(/^"|"$/g, '');
  if (!v || v.startsWith('#') || v === 'value' || v === 'email') return null;
  if (/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(v)) return { type: 'email', value: v };
  const d = normalizeDomain(v.replace(/^@/, ''));
  return d ? { type: 'domain', value: d } : null;
}

export function loadSuppression(file = suppressionPath()) {
  const emails = new Set();
  const domains = new Set();
  if (fs.existsSync(file)) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
      const e = parseEntry(line.split(',')[0]);
      if (!e) continue;
      (e.type === 'email' ? emails : domains).add(e.value);
    }
  }
  const check = (email, domain) => {
    const em = email ? String(email).toLowerCase().trim() : '';
    if (em && emails.has(em)) return 'email';
    const d = normalizeDomain(domain) || (em.includes('@') ? em.split('@').pop() : null);
    if (d) {
      const parts = d.split('.');
      for (let i = 0; i < parts.length - 1; i++) {
        if (domains.has(parts.slice(i).join('.'))) return 'domain';
      }
    }
    return null;
  };
  return { file, emails, domains, size: emails.size + domains.size, check };
}

export function appendSuppression(entries, reason, file = suppressionPath()) {
  const existing = loadSuppression(file);
  const added = [];
  const date = new Date().toISOString().slice(0, 10);
  let text = '';
  if (!fs.existsSync(file)) text += 'value,reason,added_at\n';
  for (const raw of entries) {
    const e = parseEntry(raw);
    if (!e) continue;
    const set = e.type === 'email' ? existing.emails : existing.domains;
    if (set.has(e.value)) continue;
    set.add(e.value);
    added.push(e.value);
    text += `${e.value},${String(reason || '').replace(/[,\n]/g, ' ')},${date}\n`;
  }
  if (text) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, text);
  }
  return added;
}
