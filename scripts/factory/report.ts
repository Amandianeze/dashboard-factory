/**
 * Roll factory runs up for the ADR-002 revisit (docs/factory/phase-4.md §4.2): per renderer, how
 * often a panel's first validated version was valid, and how many validations it took.
 *
 * Usage: npm run factory:report [-- <dir> ...]   Each dir is a run (holds run.json) or a folder
 * of runs, searched recursively; default factory-runs/. Prints Markdown for a CI job summary.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { findRunFiles, RUN_DIR, reportMarkdown, type RunFile } from './lib';

const roots = process.argv.length > 2 ? process.argv.slice(2).map((d) => resolve(d)) : [RUN_DIR];
const runs = roots
  .flatMap(findRunFiles)
  .map((f) => JSON.parse(readFileSync(f, 'utf8')) as RunFile)
  .sort((a, b) => a.runId.localeCompare(b.runId));
console.log(reportMarkdown(runs));
