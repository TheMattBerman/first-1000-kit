// node:test reporter that prints one PASS/FAIL line per test and a summary.
export default async function* reporter(source) {
  let pass = 0;
  let fail = 0;
  const failures = [];
  for await (const ev of source) {
    if (ev.type === 'test:pass' && ev.data.details?.type !== 'suite' && ev.data.nesting === 0 && !ev.data.skip) {
      pass++;
      yield `PASS: ${ev.data.name}\n`;
    } else if (ev.type === 'test:fail' && ev.data.details?.type !== 'suite') {
      fail++;
      const err = ev.data.details?.error;
      const msg = String(err?.cause?.message || err?.message || err || 'failed').split('\n').slice(0, 6).join('\n    ');
      failures.push(`${ev.data.name}: ${msg}`);
      yield `FAIL: ${ev.data.name}${ev.data.file ? ` (${ev.data.file.split('/').slice(-1)[0]})` : ''}\n    ${msg}\n`;
    } else if (ev.type === 'test:diagnostic' && /^(tests|pass|fail) /.test(ev.data.message || '')) {
      // node's own totals; ours below are per top-level test
    }
  }
  yield `\nSummary: ${pass} passed, ${fail} failed\n`;
  if (fail) yield `FAILED:\n${failures.map((f) => `  - ${f.split('\n')[0]}`).join('\n')}\n`;
}
