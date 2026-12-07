// Structured buying signals. A signal only counts when it has a source_url and a date within
// the window (default 180 days). Keyword greps over model prose are not signals.
export const SIGNAL_TYPES = ['funding', 'hiring', 'launch', 'expansion', 'ads'];
export const WINDOW_DAYS = 180;

export function validSignal(s, now = new Date(), windowDays = WINDOW_DAYS) {
  if (!s || typeof s !== 'object') return { ok: false, reason: 'not an object' };
  if (!SIGNAL_TYPES.includes(s.type)) return { ok: false, reason: `unknown type "${s.type}"` };
  if (!s.evidence || !String(s.evidence).trim()) return { ok: false, reason: 'no evidence' };
  if (!/^https?:\/\/\S+$/.test(String(s.source_url || ''))) return { ok: false, reason: 'no source_url' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s.date || ''))) return { ok: false, reason: 'no YYYY-MM-DD date' };
  const d = new Date(`${s.date}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return { ok: false, reason: 'bad date' };
  const ageDays = (now.getTime() - d.getTime()) / 86400000;
  if (ageDays > windowDays) return { ok: false, reason: `older than ${windowDays} days` };
  if (ageDays < -2) return { ok: false, reason: 'date in the future' };
  return { ok: true };
}

export function countedSignals(signals, now = new Date()) {
  if (!Array.isArray(signals)) return [];
  const seen = new Set();
  const out = [];
  for (const s of signals) {
    if (!validSignal(s, now).ok) continue;
    const k = `${s.type}|${s.source_url}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(s);
  }
  return out;
}

// Priority: 1 = 3+ counted signals, 2 = 2, 3 = 1, 0 = none.
export function priorityFor(n) {
  if (n >= 3) return 1;
  if (n === 2) return 2;
  if (n === 1) return 3;
  return 0;
}

// Score component 0-10.
export function signalPoints(n) {
  if (n >= 3) return 10;
  if (n === 2) return 8;
  if (n === 1) return 5;
  return 0;
}
