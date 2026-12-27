/**
 * Send factory runs to Langfuse (docs/factory/eval.md, "Langfuse").
 *
 *   pnpm run factory:langfuse [--dry-run] [<run dir> ...]      default: factory-runs/
 *
 * A brief is a dataset item, a run is one experiment item, and every check is a score. Runs of one
 * commit and model share an experiment. A sent run gets a `langfuse.json` marker and is skipped.
 * Env: LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL (through `op run`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LangfuseClient } from '@langfuse/client';
import { LangfuseSpanProcessor } from '@langfuse/otel';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import { gradeFile } from '../eval/cli';
import { summarize, type Finding } from '../eval/grade';
import { BRIEF_DIR, RUN_DIR, findRunFiles, loadBrief, type RunFile } from './lib';

export const DATASET = 'factory-briefs';
const MARKER = 'langfuse.json';

export interface Score {
  name: string;
  value: number;
  dataType: 'BOOLEAN' | 'NUMERIC';
  comment?: string;
}

const flag = (name: string, ok: boolean, comment?: string): Score => ({
  name,
  value: ok ? 1 : 0,
  dataType: 'BOOLEAN',
  comment,
});
const num = (name: string, value: number): Score => ({ name, value, dataType: 'NUMERIC' });

/** Everything a run measured. `findings` is the chart-choice rubric on the spec it built. */
export function scoresFor(run: RunFile, findings?: Finding[] | string): Score[] {
  const scores = [
    flag('passed', run.passed),
    // Runs from before the pnpm switch named this check "npm run verify"; keep one score series.
    ...run.checks.map((c) => flag(`check: ${c.name.replace(/^npm run /, 'pnpm run ')}`, c.ok)),
  ];
  if (run.result)
    scores.push(num('cost_usd', run.result.costUsd), num('turns', run.result.numTurns));
  const panels = run.validation.panels;
  if (panels.length)
    scores.push(
      num('first_pass_panel_rate', panels.filter((p) => p.firstPass).length / panels.length),
    );
  if (Array.isArray(findings)) {
    const s = summarize(findings);
    const why = findings.map((f) => `${f.severity} ${f.rule}@${f.panel}`).join(', ');
    scores.push(
      flag('rubric_pass', s.pass, why || undefined),
      num('rubric_blockers', s.blocker),
      num('rubric_should_fix', s['should-fix']),
    );
  }
  return scores;
}

export const experimentName = (run: RunFile) =>
  `${run.gitSha?.slice(0, 7) ?? 'unknown-commit'}${run.gitDirty ? '-dirty' : ''} ${run.model ?? 'unknown-model'}`;

interface Loaded {
  run: RunFile;
  dir: string;
  scores: Score[];
}

function load(file: string): Loaded {
  const run = JSON.parse(readFileSync(file, 'utf8')) as RunFile;
  const dir = dirname(file);
  const spec = join(dir, `${run.brief}.dashboard.yaml`);
  return { run, dir, scores: scoresFor(run, existsSync(spec) ? gradeFile(spec) : undefined) };
}

const itemId = (brief: string) => `${DATASET}-${brief}`;

/** Upsert one dataset item per brief. A brief no longer in the repo keeps only its id. */
async function upsertItems(langfuse: LangfuseClient, briefs: string[]) {
  await langfuse.api.datasets.create({
    name: DATASET,
    description: 'Factory briefs (briefs/*.brief.md)',
  });
  for (const id of briefs) {
    const file = join(BRIEF_DIR, `${id}.brief.md`);
    const brief = existsSync(file) ? loadBrief(file).brief : undefined;
    await langfuse.dataset.createItem({
      datasetName: DATASET,
      id: itemId(id),
      input: brief
        ? { brief: id, title: brief.title, data: brief.data, request: brief.body }
        : { brief: id },
      expectedOutput: brief?.expect,
    });
  }
}

/** Send one experiment and mark its runs. Returns how many runs did not arrive. */
async function send(langfuse: LangfuseClient, name: string, runs: Loaded[]): Promise<number> {
  const dataset = await langfuse.dataset.get(DATASET);
  const items = new Map(dataset.items.map((i) => [i.id, i]));
  const byId = new Map(runs.map((r) => [r.run.runId, r]));
  const of = (item: { metadata?: unknown }) =>
    byId.get((item.metadata as { runId: string }).runId)!;

  const result = await langfuse.experiment.run({
    name: DATASET,
    runName: name,
    data: runs.map((r) => ({
      ...items.get(itemId(r.run.brief))!,
      metadata: { runId: r.run.runId },
    })),
    // The run already happened: the task only reports what it built and cost.
    task: async (item) => {
      const { run } = of(item);
      return { runId: run.runId, passed: run.passed, checks: run.checks, panels: run.validation };
    },
    evaluators: [async ({ output }) => byId.get((output as { runId: string }).runId)!.scores],
  });

  for (const done of result.itemResults) {
    const { dir } = of(done.item as { metadata?: unknown });
    writeFileSync(
      join(dir, MARKER),
      JSON.stringify({ traceId: done.traceId, url: result.datasetRunUrl }, null, 2) + '\n',
    );
  }
  console.log(`✓ ${name}: ${result.itemResults.length} run(s) → ${result.datasetRunUrl ?? '?'}`);
  return runs.length - result.itemResults.length;
}

async function main(argv: string[]): Promise<number> {
  const dryRun = argv.includes('--dry-run');
  const paths = argv.filter((a) => a !== '--dry-run');
  const roots = paths.length ? paths.map((p) => resolve(p)) : [RUN_DIR];
  const files = roots.flatMap(findRunFiles);
  const fresh = files.filter((f) => !existsSync(join(dirname(f), MARKER))).map(load);
  console.log(`${files.length} run(s) found, ${files.length - fresh.length} already sent`);
  if (!fresh.length) return 0;

  const experiments = new Map<string, Loaded[]>();
  for (const r of fresh) {
    const name = experimentName(r.run);
    experiments.set(name, [...(experiments.get(name) ?? []), r]);
  }
  if (dryRun) {
    for (const [name, runs] of experiments) {
      console.log(`\n${name}`);
      for (const { run, scores } of runs)
        console.log(
          `  ${run.runId}: ${scores.map((s) => `${s.name}=${+s.value.toFixed(3)}`).join('; ')}`,
        );
    }
    return 0;
  }

  const missing = ['LANGFUSE_PUBLIC_KEY', 'LANGFUSE_SECRET_KEY', 'LANGFUSE_BASE_URL'].filter(
    (k) => !process.env[k],
  );
  if (missing.length) {
    console.error(`✗ not set: ${missing.join(', ')}`);
    return 2;
  }
  const otel = new NodeTracerProvider({ spanProcessors: [new LangfuseSpanProcessor()] });
  otel.register();
  const langfuse = new LangfuseClient();
  try {
    await upsertItems(langfuse, [...new Set(fresh.map((r) => r.run.brief))]);
    let lost = 0;
    for (const [name, runs] of experiments) lost += await send(langfuse, name, runs);
    if (lost) console.error(`✗ ${lost} run(s) not sent`);
    return lost ? 1 : 0;
  } finally {
    // flush() only waits for a batch already in flight, so the second call sends what queued behind it.
    await langfuse.flush();
    await langfuse.flush();
    await otel.shutdown();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  process.exitCode = await main(process.argv.slice(2));
