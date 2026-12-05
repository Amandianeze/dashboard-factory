/**
 * Roll factory runs up for the ADR-002 revisit (docs/factory/phase-4.md §4.2): per brief, what a
 * run costs and how often it passes; per renderer, how often a panel's first validated version
 * was valid, and how many validations it took.
 *
 * Usage: npm run factory:report [-- <dir> ...]   Each dir is a run (holds run.json) or a folder
 * of runs, searched recursively; default factory-runs/ (which holds `factory:collect`'s
 * downloads too). A run found twice counts once. Prints Markdown for a CI job summary.
 */
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';
import {
  findRunFiles,
  listBriefFiles,
  RUN_DIR,
  reportMarkdown,
  uniqueRuns,
  type RunFile,
} from './lib';

const roots = process.argv.length > 2 ? process.argv.slice(2).map((d) => resolve(d)) : [RUN_DIR];
const runs = uniqueRuns(
  roots.flatMap(findRunFiles).map((f) => JSON.parse(readFileSync(f, 'utf8')) as RunFile),
);
const briefs = listBriefFiles().map((f) => basename(f, '.brief.md'));
console.log(reportMarkdown(runs, briefs));
