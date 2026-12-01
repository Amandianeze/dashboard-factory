/**
 * Validate factory briefs (docs/factory/phase-4.md §2): front matter, file name, data, id free.
 * Usage: npm run factory:check [-- briefs/<id>.brief.md ...]   Part of `npm run verify`.
 */
import { relative, resolve } from 'node:path';
import { ROOT } from '../lib/specs';
import { checkBrief, listBriefFiles, loadBrief } from './lib';

const args = process.argv.slice(2);
const files = args.length ? args.map((a) => resolve(a)) : listBriefFiles();

let failed = 0;
for (const file of files) {
  const { brief, errors } = loadBrief(file);
  const all = brief ? checkBrief(brief) : errors;
  if (all.length) {
    failed++;
    console.error(`✗ ${relative(ROOT, file)}`);
    for (const e of all) console.error(`    ${e}`);
  } else console.log(`✓ ${relative(ROOT, file)}`);
}
if (!files.length) console.log('no briefs found');
process.exit(failed ? 1 : 0);
