/**
 * Roll factory runs up for the ADR-002 revisit (docs/factory/phase-4.md §4.2): per renderer, how
 * often a panel's first validated version was valid, and how many validations it took.
 *
 * Usage: npm run factory:report [-- factory-runs/<run> ...]   (default: every run in factory-runs/)
 * Prints Markdown, so a CI job can append it to its summary.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { RUN_DIR, rendererStats, type PanelOutcome, type RunResult } from './lib';

interface RunFile {
  runId: string;
  brief: string;
  passed: boolean;
  checks: { name: string; ok: boolean }[];
  result?: RunResult;
  validation: { panels: PanelOutcome[] };
}

const dirs = process.argv.slice(2).length
  ? process.argv.slice(2).map((d) => resolve(d))
  : existsSync(RUN_DIR)
    ? readdirSync(RUN_DIR).map((d) => join(RUN_DIR, d))
    : [];
const runs = dirs
  .map((d) => join(d, 'run.json'))
  .filter((f) => existsSync(f))
  .map((f) => JSON.parse(readFileSync(f, 'utf8')) as RunFile);

if (!runs.length) {
  console.log(
    `No factory runs found (no run.json in ${process.argv.length > 2 ? 'the given folders' : 'factory-runs/'}).`,
  );
  process.exit(0);
}

const money = (n?: number) => (n === undefined ? '–' : `$${n.toFixed(2)}`);
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');

console.log(`## Factory runs (${runs.length})\n`);
console.log('| Run | Result | Failed checks | Turns | Cost |');
console.log('| --- | --- | --- | --: | --: |');
for (const r of runs)
  console.log(
    `| ${r.runId} | ${r.passed ? 'pass' : 'fail'} | ${
      r.checks
        .filter((c) => !c.ok)
        .map((c) => c.name)
        .join(', ') || '–'
    } | ${r.result?.numTurns ?? '–'} | ${money(r.result?.costUsd)} |`,
  );
const cost = runs.reduce((n, r) => n + (r.result?.costUsd ?? 0), 0);
console.log(
  `\nPassed ${runs.filter((r) => r.passed).length} of ${runs.length}; total ${money(cost)} (client-side estimate).\n`,
);

const stats = rendererStats(runs.flatMap((r) => r.validation.panels));
console.log('## Spec validation by renderer (ADR-002)\n');
console.log(
  '| Renderer | Panels | Valid first time | Mean validations to valid | Never valid | Invalid at end | Top error kinds |',
);
console.log('| --- | --: | --: | --: | --: | --: | --- |');
for (const s of stats)
  console.log(
    `| ${s.renderer} | ${s.panels} | ${pct(s.firstPass, s.panels)} | ${s.meanAttempts.toFixed(1)} | ${s.neverValid} | ${s.invalidAtEnd} | ${
      Object.entries(s.kinds)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([k, n]) => `${k} (${n})`)
        .join('; ') || '–'
    } |`,
  );
