/**
 * One headless factory run (docs/factory/phase-4.md §3): a brief through `/new-dashboard` with
 * `claude -p`, then grading by this script, not by Claude. Evidence goes to factory-runs/<run>/.
 *
 * Usage: pnpm run factory:run <brief id | path> [--dry-run] [--max-budget-usd 5]
 *        [--max-turns 200] [--model claude-opus-5-5]
 * Env:   ANTHROPIC_API_KEY (or a logged-in `claude`), CLAUDE_BIN (default: claude).
 * Exit:  0 when every check in §3.3 passes, 1 otherwise, 2 on bad arguments.
 */
import { spawn, spawnSync } from 'node:child_process';
import {
  copyFileSync,
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { gradeFile } from '../eval/cli';
import { checkSpecFile, DASHBOARD_DIR, designDonts, loadFixture } from '../lib/specs';
import { ROOT } from '../lib/root';
import {
  BRIEF_DIR,
  checkBrief,
  checkExpect,
  protectedChanges,
  claudeArgs,
  DEFAULT_RUN,
  loadBrief,
  panelOutcomes,
  readAgentModels,
  readEvents,
  readTranscript,
  runEval,
  RUN_DIR,
  type RunFile,
  type RunOptions,
} from './lib';

const USAGE =
  'usage: pnpm run factory:run <brief id | path> [--dry-run] [--max-budget-usd N] [--max-turns N] [--model ID]';
const fail = (why: string): never => {
  console.error(`${why}\n${USAGE}`);
  process.exit(2);
};
const argv = process.argv.slice(2);
const flag = (name: string) => {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const value = argv[i + 1];
  if (value === undefined || value.startsWith('--')) fail(`${name} needs a value`);
  argv.splice(i, 2);
  return value;
};
/** Plain decimal only: Number() would also take "0x10", "1e3" or "". */
const decimal = (v: string | undefined, fallback: number) =>
  v === undefined ? fallback : /^\d+(\.\d+)?$/.test(v) ? Number(v) : NaN;
const dryRun = argv.includes('--dry-run');
if (dryRun) argv.splice(argv.indexOf('--dry-run'), 1);
const opts: RunOptions = {
  model: flag('--model') ?? DEFAULT_RUN.model,
  maxBudgetUsd: decimal(flag('--max-budget-usd'), DEFAULT_RUN.maxBudgetUsd),
  maxTurns: decimal(flag('--max-turns'), DEFAULT_RUN.maxTurns),
};
if (!(Number.isFinite(opts.maxBudgetUsd) && opts.maxBudgetUsd > 0))
  fail('--max-budget-usd must be a positive number');
if (!(Number.isInteger(opts.maxTurns) && opts.maxTurns > 0))
  fail('--max-turns must be a positive whole number');
if (argv.length !== 1 || argv[0]!.startsWith('--')) fail('name exactly one brief');
const target = argv[0]!;

const briefFile = target.endsWith('.md') ? resolve(target) : join(BRIEF_DIR, `${target}.brief.md`);
const { brief, errors } = existsSync(briefFile)
  ? loadBrief(briefFile)
  : { brief: undefined, errors: [`${briefFile} not found`] };
const problems = brief ? checkBrief(brief, { beforeRun: true }) : errors;
if (!brief || problems.length) {
  console.error(`✗ ${relative(ROOT, briefFile)}\n    ${problems.join('\n    ')}`);
  process.exit(2);
}

const bin = process.env.CLAUDE_BIN ?? 'claude';
const args = claudeArgs(brief, opts);
if (dryRun) {
  // POSIX single quotes: safe to paste into a shell (the prompt has newlines and backticks).
  const q = (a: string) => (/^[\w./:,=@-]+$/.test(a) ? a : `'${a.replace(/'/g, `'\\''`)}'`);
  console.log([bin, ...args.map(q)].join(' '));
  process.exit(0);
}

const runId = `${brief.id}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
const out = join(RUN_DIR, runId);
mkdirSync(out, { recursive: true });
const telemetry = join(out, 'validation.jsonl');
const transcriptPath = join(out, 'transcript.jsonl');
const started = Date.now();
// Grading runs Playwright as CI does: never reuse a local preview built before this run's dashboard.
const env = { ...process.env, CI: '1' };
const sh = (cmd: string, cmdArgs: string[]) => {
  const r = spawnSync(cmd, cmdArgs, { cwd: ROOT, encoding: 'utf8', env });
  return { ok: r.status === 0, output: `${r.stdout ?? ''}${r.stderr ?? ''}`.trim() };
};
// What the run starts from: HEAD, and whether the tree already had uncommitted changes.
const git = sh('git', ['rev-parse', 'HEAD']);
const dirty = sh('git', ['status', '--porcelain']);

/**
 * The working tree (tracked + untracked, .gitignore applied) as a git tree object, built in a
 * scratch index so your own index is never touched. Diffing the snapshots before and after the
 * run gives exactly the run's changes, even on a dirty tree. Undefined if git failed.
 */
function snapshotTree(label: string): string | undefined {
  const index = join(out, `git-index-${label}`);
  const g = (a: string[]) =>
    spawnSync('git', a, { cwd: ROOT, encoding: 'utf8', env: { ...env, GIT_INDEX_FILE: index } });
  try {
    if (g(['read-tree', 'HEAD']).status !== 0 || g(['add', '-A']).status !== 0) return undefined;
    const tree = g(['write-tree']);
    return tree.status === 0 ? tree.stdout.trim() : undefined;
  } finally {
    rmSync(index, { force: true });
  }
}
const treeBefore = snapshotTree('before');
console.error(
  `▶ ${brief.id}: ${opts.model}, cap $${opts.maxBudgetUsd}, ${opts.maxTurns} turns → ${relative(ROOT, out)}`,
);

/* 1. The run. stdout is the stream-json transcript; a short progress line per tool call. */
const exitCode = await new Promise<number>((done) => {
  const child = spawn(bin, args, {
    cwd: ROOT,
    env: { ...process.env, FACTORY_TELEMETRY: telemetry },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const file = createWriteStream(transcriptPath);
  let buf = '';
  child.stdout.on('data', (chunk: Buffer) => {
    file.write(chunk);
    buf += chunk.toString();
    const lines = buf.split('\n');
    buf = lines.pop()!;
    for (const line of lines) progress(line);
  });
  child.on('close', (code) => file.end(() => done(code ?? 1)));
  child.on('error', (e) => {
    console.error(`✗ could not start ${bin}: ${e.message}`);
    file.end(() => done(127));
  });
});

function progress(line: string) {
  try {
    const msg = JSON.parse(line) as { type?: string; message?: { content?: unknown[] } };
    if (msg.type !== 'assistant') return;
    for (const b of (msg.message?.content ?? []) as {
      type?: string;
      name?: string;
      input?: Record<string, unknown>;
    }[])
      if (b.type === 'tool_use')
        console.error(
          `  · ${b.name} ${String(b.input?.command ?? b.input?.file_path ?? b.input?.subagent_type ?? '').slice(0, 90)}`,
        );
  } catch {
    // not a JSON line
  }
}

/* 2. Grading (§3.3), by this script. */
const result = readTranscript(
  existsSync(transcriptPath) ? readFileSync(transcriptPath, 'utf8') : '',
);
const specFile = join(DASHBOARD_DIR, `${brief.id}.dashboard.yaml`);
const checks: { name: string; ok: boolean; detail?: string }[] = [];
const check = (name: string, ok: boolean, detail?: string) => {
  checks.push({ name, ok, detail });
  console.error(
    `${ok ? '✓' : '✗'} ${name}${detail && !ok ? `\n    ${detail.split('\n').slice(-15).join('\n    ')}` : ''}`,
  );
};

check(
  'run finished',
  exitCode === 0 && result?.subtype === 'success' && !result.isError,
  `exit ${exitCode}, result ${result?.subtype ?? 'missing'}`,
);
const spec = existsSync(specFile) ? checkSpecFile(specFile) : undefined;
check(
  'spec exists and validates',
  !!spec?.spec && spec.errors.length === 0,
  spec?.errors.join('\n') ?? `${relative(ROOT, specFile)} missing`,
);
if (spec?.spec) {
  const verify = sh('pnpm', ['run', '--silent', 'verify']);
  check('pnpm run verify', verify.ok, verify.output);
  // Baselines are written, so this checks that every panel draws without errors, not pixels.
  const render = sh('pnpm', [
    'exec',
    'playwright',
    'test',
    'tests/e2e/dashboards.spec.ts',
    '-g',
    // -g is a regex over the full title; anchored so brief "mix" can't select "product-mix".
    `(^| )${brief.id} renders every panel$`,
    '--update-snapshots',
    '--reporter=line',
  ]);
  check('every panel renders', render.ok, render.output);
  const alts = sh('pnpm', [
    'exec',
    'playwright',
    'test',
    'tests/e2e/chart-alternatives.spec.ts',
    '-g',
    `(^| )${brief.id}: every chart`,
    '--reporter=line',
  ]);
  check('chart text alternatives', alts.ok, alts.output);
  const expect = checkExpect(brief, spec.spec, loadFixture);
  check('brief expectations', expect.length === 0, expect.join('\n'));
  const donts = await designDonts(spec.spec, loadFixture);
  check("DESIGN.md Don'ts", donts.length === 0, donts.join('\n'));
}
// The rubric grade (docs/factory/eval.md) is recorded in run.json; it is not a check.
const graded =
  spec?.spec && spec.errors.length === 0 ? runEval(() => gradeFile(specFile)) : undefined;
if (graded)
  console.error(
    'error' in graded
      ? `· eval: not graded (${graded.error.split('\n')[0]})`
      : `· eval: ${graded.pass ? 'pass' : 'fail'} (${graded.blocker} blocker, ${graded['should-fix']} should-fix, ${graded.nit} nit); recorded, not a check`,
  );

/* 3. Evidence. */
const events = readEvents(existsSync(telemetry) ? readFileSync(telemetry, 'utf8') : '');
const specRel = relative(ROOT, specFile);
if (existsSync(specFile)) copyFileSync(specFile, join(out, `${brief.id}.dashboard.yaml`));
const snaps = join(ROOT, 'tests/e2e/dashboards.spec.ts-snapshots');
if (existsSync(snaps)) {
  mkdirSync(join(out, 'screenshots'), { recursive: true });
  // <id>--<panel>-chromium-<os>.png and the full page <id>-chromium-<os>.png, not "<id>-more--…".
  const mine = new RegExp(`^${brief.id}(--|-chromium-)`);
  for (const f of readdirSync(snaps).filter((f) => mine.test(f)))
    copyFileSync(join(snaps, f), join(out, 'screenshots', f));
}
// The run's own changes (new files and binary baselines included) for the opt-in draft PR (§5).
// Written by git straight to the file: no output buffer to overflow on large baselines.
const treeAfter = snapshotTree('after');
const patchFile = join(out, 'changes.patch');
const between = treeBefore && treeAfter ? [treeBefore, treeAfter] : undefined;
const patch = between && sh('git', ['diff', '--binary', `--output=${patchFile}`, ...between]);
const names =
  between &&
  spawnSync('git', ['diff', '--name-status', '--no-renames', '-z', ...between], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  });
const nameStatus = names?.status === 0 ? names.stdout : '';
// -z output alternates status and path.
const changedFiles = nameStatus.split('\0').filter((_, i) => i % 2 === 1);
check(
  'changes recorded',
  !!patch?.ok && changedFiles.length > 0,
  !between ? 'git could not snapshot the working tree' : (patch?.output ?? 'no changes'),
);
// The checks above ran in this tree, so they count only if the run left them as it found them.
const offLimits = protectedChanges(nameStatus, brief.id, Object.keys(spec?.spec?.panels ?? {}));
check('gates, inputs and other dashboards untouched', offLimits.length === 0, offLimits.join('\n'));
const passed = checks.every((c) => c.ok);
const version = sh(bin, ['--version']);
const agentModels = readAgentModels();
const run = {
  runId,
  brief: brief.id,
  passed,
  checks,
  model: opts.model,
  agentModels: Object.keys(agentModels).length ? agentModels : undefined,
  caps: { maxBudgetUsd: opts.maxBudgetUsd, maxTurns: opts.maxTurns },
  claudeCode: version.ok ? version.output : undefined,
  gitSha: git.ok ? git.output : undefined,
  gitDirty: dirty.ok ? dirty.output !== '' : undefined,
  changedFiles,
  wallMs: Date.now() - started,
  result,
  eval: graded,
  validation: {
    events: events.filter((e) => e.file === specRel).length,
    panels: panelOutcomes(events.filter((e) => e.file === specRel)),
  },
} satisfies RunFile & { changedFiles: string[]; wallMs: number };
writeFileSync(join(out, 'run.json'), JSON.stringify(run, null, 2) + '\n');
console.error(
  `${passed ? '✓ passed' : '✗ failed'}: ${result?.numTurns ?? '?'} turns, $${result?.costUsd.toFixed(2) ?? '?'} → ${relative(ROOT, join(out, 'run.json'))}`,
);
process.exit(passed ? 0 : 1);
