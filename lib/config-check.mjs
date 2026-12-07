// doctor helper: validate a brand config. Prints problems; exit 1 on errors.
import fs from 'node:fs';
import { die } from './core.mjs';
import { readConfigFile, validateConfig } from './config.mjs';

const [file, mode] = process.argv.slice(2);
if (!file || !fs.existsSync(file)) die(`config not found: ${file}`, 2);
const { errors, warnings } = validateConfig(readConfigFile(file), { forSending: mode === '--for-sending' });
for (const w of warnings) process.stdout.write(`WARN: ${file}: ${w}\n`);
for (const e of errors) process.stdout.write(`FAIL: ${file}: ${e}\n`);
process.exit(errors.length ? 1 : 0);
