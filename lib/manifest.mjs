// run.sh helper: build run-manifest.json from a TSV of stages (stage, file, mode, provider, note).
import fs from 'node:fs';
import path from 'node:path';

const [outDir, tsv, ...rest] = process.argv.slice(2);
const opts = Object.fromEntries(rest.map((kv) => kv.split('=')));
const count = (file) => {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(outDir, file), 'utf8'));
    if (Array.isArray(j.drafts)) return j.drafts.length;
    if (Array.isArray(j.leads)) return j.leads.length;
    if (Array.isArray(j)) return j.length;
    return null;
  } catch { return null; }
};
const meta = (file) => {
  try { return JSON.parse(fs.readFileSync(path.join(outDir, file), 'utf8')).meta || {}; } catch { return {}; }
};
const stages = fs.readFileSync(tsv, 'utf8').trim().split('\n').filter(Boolean).map((line) => {
  const [stage, file, mode, provider, note] = line.split('\t');
  const m = meta(file);
  const ESTIMATE = {
    mine: m.estimated_calls,
    'profile-enrich': m.profile_stage && m.profile_stage.lookups,
    enrich: m.enrich_estimate,
    verify: m.verify_estimate,
  };
  const est = m.dry_run && ESTIMATE[stage] !== undefined ? ESTIMATE[stage] : null;
  return { stage, file, count: count(file), mode, provider: provider || null, mocked: mode === 'fixture', ...(est !== null ? { estimate: est } : {}), ...(note ? { note } : {}) };
});
const manifest = {
  run_id: path.basename(outDir),
  mode: opts.mode,
  source: opts.source,
  started_at: opts.started_at,
  finished_at: new Date().toISOString(),
  providers_mocked: opts.mode === 'fixture',
  stages,
};
fs.writeFileSync(path.join(outDir, 'run-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
