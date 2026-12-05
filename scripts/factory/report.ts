/**
 * Roll factory runs up for the ADR-002 revisit (docs/factory/phase-4.md §4.2): per brief, what a
 * run costs and how often it passes; per renderer, how often a panel's first validated version
 * was valid, and how many validations it took. It lists the setups (model, Claude Code version,
 * commits) the runs came from and says when its tables pool more than one.
 *
 * Usage: npm run factory:report [-- [--model ID] [--claude-code VERSION] <dir> ...]
 * Each dir is a run (holds run.json) or a folder of runs, searched recursively; default
 * factory-runs/ (which holds `factory:collect`'s downloads too). A run found twice counts once.
 * `--model` and `--claude-code` keep only the runs with that value, as the Setups table prints it
 * ("unknown" when a run didn't record one). Prints Markdown for a CI job summary.
 */
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  filterRuns,
  findRunFiles,
  listBriefFiles,
  RUN_DIR,
  reportMarkdown,
  uniqueRuns,
  type RunFile,
} from './lib';

const USAGE = 'usage: npm run factory:report [-- [--model ID] [--claude-code VERSION] <dir> ...]';
function args() {
  try {
    return parseArgs({
      options: { model: { type: 'string' }, 'claude-code': { type: 'string' } },
      allowPositionals: true,
    });
  } catch (e) {
    console.error(`${(e as Error).message}\n${USAGE}`);
    process.exit(2);
  }
}
const { values, positionals } = args();
const roots = positionals.length ? positionals.map((d) => resolve(d)) : [RUN_DIR];
const found = uniqueRuns(
  roots.flatMap(findRunFiles).map((f) => JSON.parse(readFileSync(f, 'utf8')) as RunFile),
);
const only = { model: values.model, claudeCode: values['claude-code'] };
const runs = filterRuns(found, only);
const briefs = listBriefFiles().map((f) => basename(f, '.brief.md'));
console.log(
  found.length && !runs.length
    ? `None of the ${found.length} runs found match ${JSON.stringify(only)}; the Setups table of an unfiltered report lists the values.`
    : reportMarkdown(runs, briefs),
);
