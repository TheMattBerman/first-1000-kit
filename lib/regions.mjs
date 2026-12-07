// Region detection from free-text location / country. Used to exclude regions whose privacy law
// needs the user's own lawful-basis review (default: EU, EEA, UK, CH, CA).
const EU = [
  'austria', 'belgium', 'bulgaria', 'croatia', 'cyprus', 'czech republic', 'czechia', 'denmark', 'estonia', 'finland',
  'france', 'germany', 'deutschland', 'greece', 'hungary', 'ireland', 'italy', 'latvia', 'lithuania', 'luxembourg',
  'malta', 'netherlands', 'the netherlands', 'poland', 'portugal', 'romania', 'slovakia', 'slovenia', 'spain', 'sweden',
  'european union',
];
const EU_CODES = ['AT', 'BE', 'BG', 'HR', 'CY', 'CZ', 'DK', 'EE', 'FI', 'FR', 'DE', 'GR', 'HU', 'IE', 'IT', 'LV', 'LT', 'LU', 'MT', 'NL', 'PL', 'PT', 'RO', 'SK', 'SI', 'ES', 'SE'];
const EEA_EXTRA = ['iceland', 'liechtenstein', 'norway'];
const EEA_CODES = ['IS', 'LI', 'NO'];
const UK = ['united kingdom', 'england', 'scotland', 'wales', 'northern ireland', 'great britain', 'london', 'manchester', 'edinburgh'];
const UK_CODES = ['GB', 'UK'];
const CH = ['switzerland', 'schweiz', 'suisse', 'zurich', 'zürich', 'geneva', 'genève'];
const CA = ['canada', 'ontario', 'quebec', 'québec', 'british columbia', 'alberta', 'manitoba', 'saskatchewan', 'nova scotia', 'new brunswick', 'toronto', 'montreal', 'montréal', 'vancouver', 'calgary', 'ottawa'];

const REGIONS = {
  EU: { names: EU, codes: EU_CODES },
  EEA: { names: [...EU, ...EEA_EXTRA], codes: [...EU_CODES, ...EEA_CODES] },
  UK: { names: UK, codes: UK_CODES },
  CH: { names: CH, codes: ['CH'] },
  CA: { names: CA, codes: ['CA'] },
};

function hasWord(text, word) {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}])${esc}($|[^\\p{L}])`, 'iu').test(text);
}

/** Returns the first excluded region code matching the lead, or null. */
export function matchRegion(lead, excluded) {
  const country = String(lead.country || '').trim();
  const loc = String(lead.location || '').trim();
  if (!country && !loc) return null;
  for (const code of excluded || []) {
    const r = REGIONS[String(code).toUpperCase()];
    if (!r) continue;
    if (country && country.length <= 3 && r.codes.includes(country.toUpperCase())) return code;
    const text = `${country} ${loc}`.toLowerCase();
    if (r.names.some((n) => hasWord(text, n))) return code;
    // "Paris, FR" style trailing ISO code. Skipped for CA: "San Francisco, CA" is a US state.
    const tail = loc.split(',').pop().trim();
    if (code !== 'CA' && /^[A-Z]{2}$/.test(tail) && r.codes.includes(tail)) return code;
  }
  return null;
}

export const KNOWN_REGIONS = Object.keys(REGIONS);
