/**
 * Profile fixture data behind dashboard specs OR raw JSON fixtures. Unlike spec:validate (which
 * samples row 0), this checks EVERY row against declared (or inferred) field types and reports
 * cardinality, nulls, ranges, negatives, label lengths, distinct values (<= 20), partial UTC
 * calendar periods, and row counts.
 * Usage: npm run data:profile [-- <dashboards/<id>.dashboard.yaml | public/data/<file>.json> ...]
 * Exit code 1 when any target is missing/invalid or any declared field is missing or mistyped.
 */
import { existsSync, readFileSync } from 'node:fs';
import { relative } from 'node:path';
import { parseDashboardYaml } from '../src/spec/validate';
import {
  ROW_BUDGET,
  formatFieldReport,
  loadRawJsonFixture,
  profileRows,
  resolveTargetPath,
} from './lib/profile';
import { ROOT } from './lib/root';
import { listSpecFiles, loadFixture } from './lib/specs';

const args = process.argv.slice(2);
const targets = args.length ? args : listSpecFiles();

function printRowsSummary(rows: number, overBudget: boolean) {
  console.log(`  rows: ${rows}${overBudget ? `  ⚠ over budget (${ROW_BUDGET})` : ''}`);
  if (rows === 1) console.log('  ⚠ single row: charts will look degenerate');
}

let failed = 0;

for (const arg of targets) {
  if (arg.endsWith('.json')) {
    const file = resolveTargetPath(arg, 'json');
    const rel = relative(ROOT, file) || arg;
    const rows = loadRawJsonFixture(file);
    if (typeof rows === 'string') {
      console.error(`✗ ${rel}: ${rows}`);
      failed++;
      continue;
    }
    console.log(`\n${rel}`);
    const profile = profileRows(rows);
    printRowsSummary(profile.rows, profile.overBudget);
    for (const f of profile.fields) {
      if (f.problems.length) failed++;
      console.log(formatFieldReport(f));
    }
    continue;
  }

  if (arg.endsWith('.yaml') || arg.endsWith('.yml')) {
    const file = resolveTargetPath(arg, 'spec');
    const rel = relative(ROOT, file) || arg;
    if (!existsSync(file)) {
      console.error(`✗ ${rel}: spec file not found`);
      failed++;
      continue;
    }
    const parsed = parseDashboardYaml(readFileSync(file, 'utf8'));
    if (!parsed.ok) {
      console.error(`✗ ${rel}: spec invalid; run npm run spec:validate`);
      failed++;
      continue;
    }
    for (const [dsId, ds] of Object.entries(parsed.spec.datasets)) {
      if (ds.source !== 'fixture') continue;
      const rows = loadFixture(ds.path);
      console.log(`\n${parsed.spec.id} › dataset "${dsId}" (${ds.path})`);
      if (typeof rows === 'string') {
        console.error(`  ✗ ${rows}`);
        failed++;
        continue;
      }
      const profile = profileRows(rows, ds.fields);
      printRowsSummary(profile.rows, profile.overBudget);
      for (const f of profile.fields) {
        if (f.problems.length) failed++;
        console.log(formatFieldReport(f));
      }
    }
    continue;
  }

  console.error(`✗ ${arg}: expected a .yaml/.yml spec or .json fixture path`);
  failed++;
}

process.exit(failed ? 1 : 0);
