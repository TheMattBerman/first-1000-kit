// Add emails/domains to the do-not-contact list (e.g. after a "no" reply). Local only.
import { parseArgs, usage, log, die, isMain } from './core.mjs';
import { appendSuppression, loadSuppression, suppressionPath } from './suppression.mjs';

const HELP = `
Usage: suppress.sh <email|domain> [more...] [--reason "replied no"]
       suppress.sh --list

Appends to suppression.csv (or $F1K_SUPPRESSION_FILE). Suppressed people are skipped at enrich,
verify and load. Honor opt-outs promptly (CAN-SPAM: within 10 business days).
`;

export async function main(argv) {
  const args = parseArgs(argv, { flags: ['list'], options: ['reason'] });
  usage(HELP, args);
  if (args.list) {
    const s = loadSuppression();
    process.stdout.write(`${s.file}: ${s.emails.size} email(s), ${s.domains.size} domain(s)\n`);
    return;
  }
  if (!args._.length) die('give at least one email or domain. See --help.', 2);
  const added = appendSuppression(args._, args.reason || 'manual');
  const ignored = args._.length - added.length;
  log(`added ${added.length} to ${suppressionPath()}${ignored ? ` (${ignored} already present or not an email/domain)` : ''}`);
}

if (isMain(import.meta.url)) main(process.argv.slice(2)).catch((e) => die(e.stack || e.message));
