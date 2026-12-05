/**
 * Download the evidence of past `factory.yml` dispatches, so the ADR-002 revisit can read runs
 * from many dispatches at once (docs/factory/phase-4.md §5, "As built (PR 3)"). Each dispatch
 * lands in factory-runs/collected/<dispatch id>/; one already there is not downloaded again.
 * Artifacts expire after 90 days: collect before then.
 *
 * Usage: npm run factory:collect [-- --limit 100] [--repo owner/name]
 *        then: npm run factory:report -- factory-runs/collected
 * Needs: `gh`, logged in with read access to the repo's Actions.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ROOT } from '../lib/specs';
import { nothingToDownload, planCollection, RUN_DIR, type Dispatch } from './lib';

const USAGE = 'usage: npm run factory:collect [-- --limit N] [--repo owner/name]';
const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const value = argv[i + 1];
  if (value === undefined || value.startsWith('--')) {
    console.error(`${name} needs a value\n${USAGE}`);
    process.exit(2);
  }
  argv.splice(i, 2);
  return value;
};
const limit = flag('--limit') ?? '100';
const repo = flag('--repo');
if (!/^[1-9]\d*$/.test(limit) || argv.length) {
  console.error(USAGE);
  process.exit(2);
}

const out = join(RUN_DIR, 'collected');
const gh = (args: string[]) => {
  const r = spawnSync('gh', [...args, ...(repo ? ['--repo', repo] : [])], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  if (r.error) {
    console.error(`✗ could not start gh: ${r.error.message}`);
    process.exit(1);
  }
  return { ok: r.status === 0, stdout: r.stdout, output: `${r.stdout}${r.stderr}`.trim() };
};

const list = gh([
  'run',
  'list',
  '--workflow',
  'factory.yml',
  '--status',
  'completed',
  '--limit',
  limit,
  '--json',
  'databaseId,createdAt,conclusion',
]);
if (!list.ok) {
  console.error(`✗ gh run list failed\n    ${list.output}`);
  process.exit(1);
}

mkdirSync(out, { recursive: true });
// A download interrupted last time left its scratch folder behind.
for (const d of readdirSync(out).filter((d) => /^\.\d+\.partial$/.test(d)))
  rmSync(join(out, d), { recursive: true, force: true });
const collected = readdirSync(out).filter((d) => /^\d+$/.test(d));
const { download, already } = planCollection(JSON.parse(list.stdout) as Dispatch[], collected);
console.error(`${already.length} dispatch(es) already in ${relative(ROOT, out)}/`);

let got = 0;
let failed = 0;
for (const d of download) {
  const id = String(d.databaseId);
  const label = `${id} (${d.createdAt}, ${d.conclusion})`;
  // Into a scratch folder first: an interrupted download must not count as collected.
  const partial = join(out, `.${id}.partial`);
  rmSync(partial, { recursive: true, force: true });
  const r = gh(['run', 'download', id, '--dir', partial, '--pattern', 'factory-*']);
  if (r.ok && existsSync(partial)) {
    renameSync(partial, join(out, id));
    got++;
    console.error(`✓ ${label}`);
    continue;
  }
  rmSync(partial, { recursive: true, force: true });
  if (r.ok || nothingToDownload(r.output)) {
    // Expired artifacts, or a dispatch that failed before any run uploaded evidence.
    console.error(`– ${label}: nothing to download`);
    continue;
  }
  // Not collected, so the next run tries it again. Said loudly: near the 90 days, a failure
  // taken for "expired" is a lost sample.
  failed++;
  console.error(`✗ ${label}: download failed\n    ${r.output.replaceAll('\n', '\n    ')}`);
}
console.error(
  `Collected ${got} new dispatch(es). Report: npm run factory:report -- ${relative(ROOT, out)}`,
);
if (failed) {
  console.error(`✗ ${failed} dispatch(es) failed to download; run factory:collect again.`);
  process.exit(1);
}
