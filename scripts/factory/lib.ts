/**
 * Factory Phase 4 (docs/factory/phase-4.md): briefs, the run report, transcript reading, grading
 * against a brief's `expect`, and validation telemetry. Pure functions; the CLIs do the I/O.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import { ID_PATTERN } from '../../src/spec/schema';
import type { DashboardSpec } from '../../src/spec/types';
import { DASHBOARD_DIR, FIXTURE_DIR, ROOT } from '../lib/specs';

export const BRIEF_DIR = join(ROOT, 'briefs');
export const RUN_DIR = join(ROOT, 'factory-runs');

/* ------------------------------------------------------------------ briefs */

const Renderer = z.enum(['kpi', 'table', 'vega-lite', 'flint', 'd3', 'plotly']);

export const BriefFrontMatter = z
  .object({
    id: z.string().regex(ID_PATTERN, 'id: a-z0-9_- only'),
    title: z.string().min(1),
    data: z.array(z.string().endsWith('.json')).min(1),
    expect: z
      .object({
        renderers: z.array(Renderer).min(1).optional(),
        minPanels: z.number().int().positive().optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type BriefFrontMatter = z.infer<typeof BriefFrontMatter>;
export type Brief = BriefFrontMatter & { file: string; body: string };

const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;

/** Parse a brief file's text; errors are readable lines, like spec validation's. */
export function parseBrief(text: string, file: string): { brief?: Brief; errors: string[] } {
  const m = FRONT_MATTER.exec(text.replace(/\r\n/g, '\n'));
  if (!m) return { errors: ['missing front matter (--- … ---) at the top'] };
  let raw: unknown;
  try {
    raw = parseYaml(m[1]!);
  } catch (e) {
    return { errors: [`front matter: ${(e as Error).message}`] };
  }
  const fm = BriefFrontMatter.safeParse(raw);
  if (!fm.success)
    return {
      errors: fm.error.issues.map((i) => `${i.path.join('.') || '(front matter)'}: ${i.message}`),
    };
  const body = m[2]!.trim();
  if (body.length < 40) return { errors: ['the brief needs a paragraph or more of prose'] };
  return { brief: { ...fm.data, file, body }, errors: [] };
}

/**
 * Repository checks: the file is named after its id and its data exists. With `beforeRun`, also
 * that no dashboard has the id yet: a run must build it. (`verify` runs without it, because during
 * a run the agent creates exactly that dashboard and verify must still pass.)
 */
export function checkBrief(
  brief: Brief,
  { dashboards = DASHBOARD_DIR, fixtures = FIXTURE_DIR, beforeRun = false } = {},
): string[] {
  const errors: string[] = [];
  if (basename(brief.file) !== `${brief.id}.brief.md`)
    errors.push(`id: "${brief.id}" must match the file name (${basename(brief.file)})`);
  for (const d of brief.data)
    if (!existsSync(join(fixtures, d))) errors.push(`data: ${d} is not in public/data/`);
  if (beforeRun && existsSync(join(dashboards, `${brief.id}.dashboard.yaml`)))
    errors.push(`id: dashboards/${brief.id}.dashboard.yaml already exists; a run must build it`);
  return errors;
}

export const listBriefFiles = (dir = BRIEF_DIR) =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.endsWith('.brief.md'))
        .sort()
        .map((f) => join(dir, f))
    : [];

export function loadBrief(file: string): { brief?: Brief; errors: string[] } {
  return parseBrief(readFileSync(file, 'utf8'), file);
}

/* -------------------------------------------------------------- the run */

/** What the run's final answer must be (`--json-schema`): the command's step 6 summary. */
export const RunReport = z
  .object({
    specPath: z.string(),
    panels: z.array(z.object({ id: z.string(), kind: z.string(), renderer: z.string() })),
    d3ComponentsAdded: z.array(z.string()),
    review: z.object({ applied: z.array(z.string()), deferred: z.array(z.string()) }),
    notes: z.string(),
  })
  .strict();
export type RunReport = z.infer<typeof RunReport>;
export const runReportJsonSchema = () =>
  JSON.stringify(zodToJsonSchema(RunReport, { $refStrategy: 'none', target: 'jsonSchema7' }));

export interface RunOptions {
  model: string;
  maxBudgetUsd: number;
  maxTurns: number;
}
export const DEFAULT_RUN: RunOptions = {
  model: 'claude-opus-5-5',
  maxBudgetUsd: 5,
  maxTurns: 200,
};

/** The unattended context, added to the system prompt. */
export const UNATTENDED = [
  'This is an unattended factory run (docs/factory/phase-4.md). Nobody can answer questions or',
  'approve anything: decide, and record what you decided in `notes`. Use only the dashboard id,',
  'title and data files the prompt names. Do not commit, push or open pull requests. When the',
  'pipeline is finished, end with the run report.',
].join(' ');

export const buildPrompt = (b: Brief) =>
  [
    `/new-dashboard Dashboard id: ${b.id}. Title: ${b.title}.`,
    `Data: ${b.data.map((d) => `public/data/${d}`).join(', ')} (committed fixtures; add no new data).`,
    '',
    b.body,
  ].join('\n');

/** The `claude` arguments for one brief. Not `--bare`: the project's hooks and agents are under test. */
export function claudeArgs(b: Brief, o: RunOptions = DEFAULT_RUN): string[] {
  return [
    '-p',
    buildPrompt(b),
    '--model',
    o.model,
    '--output-format',
    'stream-json',
    '--verbose',
    '--json-schema',
    runReportJsonSchema(),
    '--append-system-prompt',
    UNATTENDED,
    '--permission-mode',
    'acceptEdits',
    '--permission-prompts',
    'none',
    '--allowedTools',
    'Agent,Skill',
    '--disallowedTools',
    'Bash(git push:*)',
    '--max-turns',
    String(o.maxTurns),
    '--max-budget-usd',
    String(o.maxBudgetUsd),
  ];
}

/** The final `result` message of a `stream-json` transcript, with the fields a run records. */
export interface RunResult {
  subtype: string;
  isError: boolean;
  numTurns: number;
  costUsd: number;
  durationMs: number;
  sessionId: string;
  permissionDenials: unknown[];
  report?: RunReport;
  reportError?: string;
}

export function readTranscript(jsonl: string): RunResult | undefined {
  let last: Record<string, unknown> | undefined;
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    try {
      const msg = JSON.parse(line) as Record<string, unknown>;
      if (msg.type === 'result') last = msg; // a later turn can follow a result
    } catch {
      // a partial last line (killed run): skip it
    }
  }
  if (!last) return undefined;
  const parsed =
    last.structured_output === undefined ? undefined : RunReport.safeParse(last.structured_output);
  return {
    subtype: String(last.subtype ?? 'unknown'),
    isError: last.is_error === true,
    numTurns: Number(last.num_turns ?? 0),
    costUsd: Number(last.total_cost_usd ?? 0),
    durationMs: Number(last.duration_ms ?? 0),
    sessionId: String(last.session_id ?? ''),
    permissionDenials: Array.isArray(last.permission_denials) ? last.permission_denials : [],
    report: parsed?.success ? parsed.data : undefined,
    reportError: !parsed
      ? 'no structured output'
      : parsed.success
        ? undefined
        : parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
  };
}

/** The brief's `expect` against the spec the run built; empty when it holds. */
export function checkExpect(b: Brief, spec: Pick<DashboardSpec, 'panels'>): string[] {
  const panels = Object.values(spec.panels);
  const errors: string[] = [];
  const min = b.expect?.minPanels;
  if (min && panels.length < min)
    errors.push(`expected at least ${min} panels, got ${panels.length}`);
  for (const r of b.expect?.renderers ?? [])
    if (!panels.some((p) => p.renderer === r)) errors.push(`expected a ${r} panel, found none`);
  return errors;
}

/* ------------------------------------------------------------ telemetry */

/** One line of validation.jsonl, written by .claude/hooks/post-edit.mjs (FACTORY_TELEMETRY). */
export interface ValidationEvent {
  ts: string;
  file: string;
  ok: boolean;
  /**
   * false when schema errors stopped validation before the fixture and compile checks: a panel
   * with no error of its own is then not known to be valid. Absent means complete.
   */
  complete?: boolean;
  /** panel id → renderer, as the file stood when it was validated (absent if it didn't parse). */
  panels?: Record<string, string>;
  errors: string[];
}

export const readEvents = (jsonl: string): ValidationEvent[] =>
  jsonl
    .split('\n')
    .filter((l) => l.trim())
    .flatMap((l) => {
      try {
        return [JSON.parse(l) as ValidationEvent];
      } catch {
        return [];
      }
    });

/** The panel an error belongs to (`panels.<id>.…` or `panels.<id>:`), if any. */
export const errorPanel = (e: string) => /^panels\.([^.:\s]+)[.:]/.exec(e)?.[1];

/** One panel written in one renderer: switching renderer starts a new outcome. */
export interface PanelOutcome {
  panel: string;
  renderer: string;
  /** Its first conclusive validation had no errors. */
  firstPass: boolean;
  /** Conclusive validations until it first had no errors (inclusive); undefined if never. */
  attempts?: number;
  /** Its last conclusive validation had no errors. */
  finalValid: boolean;
  errors: string[];
}

/**
 * Per panel and renderer of one spec file, from the hook's events. A validation is conclusive
 * for a panel when the panel has errors of its own, or when the event is complete (the compile
 * checks ran); otherwise the panel is skipped for that event.
 */
export function panelOutcomes(events: ValidationEvent[]): PanelOutcome[] {
  const seen = new Map<string, { count: number; outcome: PanelOutcome }>();
  for (const ev of events) {
    for (const [panel, renderer] of Object.entries(ev.panels ?? {})) {
      const mine = ev.errors.filter((e) => errorPanel(e) === panel);
      if (!mine.length && ev.complete === false) continue;
      const key = `${panel}\u0000${renderer}`;
      let s = seen.get(key);
      if (!s) {
        const outcome = { panel, renderer, firstPass: !mine.length, finalValid: false, errors: [] };
        s = { count: 0, outcome };
        seen.set(key, s);
      }
      s.count++;
      s.outcome.errors.push(...mine);
      s.outcome.finalValid = !mine.length;
      if (!mine.length && s.outcome.attempts === undefined) s.outcome.attempts = s.count;
    }
  }
  return [...seen.values()].map((s) => s.outcome);
}

export interface RendererStats {
  renderer: string;
  panels: number;
  firstPass: number;
  /** Mean conclusive validations to valid, over outcomes that got there. */
  meanAttempts: number;
  neverValid: number;
  /** Outcomes whose last validation still had errors (never valid, or broken again). */
  invalidAtEnd: number;
  /** Error counts by kind (`errorKind`). */
  kinds: Record<string, number>;
}

/** Error kind: the message after the path, names in quotes replaced by …, cut at the next colon. */
export const errorKind = (e: string) =>
  e
    .replace(/^[^:]*:\s*/, '')
    .replace(/"[^"]*"|'[^']*'/g, '…')
    .replace(/\s*\|\s*/g, ' / ') // zod's 'Expected a | b' would split a Markdown table cell
    .split(':')[0]!
    .trim()
    .slice(0, 60) || 'other';

/** Roll panel outcomes from any number of runs up per renderer (the ADR-002 table). */
export function rendererStats(outcomes: PanelOutcome[]): RendererStats[] {
  const by = new Map<string, PanelOutcome[]>();
  for (const o of outcomes) by.set(o.renderer, [...(by.get(o.renderer) ?? []), o]);
  return [...by.entries()]
    .map(([renderer, list]) => {
      const valid = list.filter((o) => o.attempts !== undefined);
      const kinds: Record<string, number> = {};
      for (const e of list.flatMap((o) => o.errors))
        kinds[errorKind(e)] = (kinds[errorKind(e)] ?? 0) + 1;
      return {
        renderer,
        panels: list.length,
        firstPass: list.filter((o) => o.firstPass).length,
        meanAttempts: valid.length ? valid.reduce((n, o) => n + o.attempts!, 0) / valid.length : 0,
        neverValid: list.length - valid.length,
        invalidAtEnd: list.filter((o) => !o.finalValid).length,
        kinds,
      };
    })
    .sort((a, b) => a.renderer.localeCompare(b.renderer));
}

/* --------------------------------------------------------------- report */

/** The parts of a run.json that `factory:report` reads. */
export interface RunFile {
  runId: string;
  brief: string;
  passed: boolean;
  checks: { name: string; ok: boolean }[];
  result?: Pick<RunResult, 'numTurns' | 'costUsd'>;
  validation: { panels: PanelOutcome[] };
}

/** Every run.json under `dir`: the dir itself if it is a run, else its subfolders, recursively. */
export const findRunFiles = (dir: string): string[] =>
  !existsSync(dir) || !statSync(dir).isDirectory()
    ? []
    : existsSync(join(dir, 'run.json'))
      ? [join(dir, 'run.json')]
      : readdirSync(dir)
          .sort()
          .flatMap((d) => findRunFiles(join(dir, d)));

/** Markdown for a CI job summary: one row per run, then the per-renderer table (ADR-002). */
export function reportMarkdown(runs: RunFile[]): string {
  if (!runs.length) return 'No factory runs found (no run.json).';
  const money = (n?: number) => (n === undefined ? '–' : `$${n.toFixed(2)}`);
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');
  const failed = (r: RunFile) =>
    r.checks
      .filter((c) => !c.ok)
      .map((c) => c.name)
      .join(', ') || '–';
  const topKinds = (kinds: Record<string, number>) =>
    Object.entries(kinds)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, n]) => `${k} (${n})`)
      .join('; ') || '–';
  const cost = runs.reduce((n, r) => n + (r.result?.costUsd ?? 0), 0);
  return [
    `## Factory runs (${runs.length})`,
    '',
    '| Run | Result | Failed checks | Turns | Cost |',
    '| --- | --- | --- | --: | --: |',
    ...runs.map(
      (r) =>
        `| ${r.runId} | ${r.passed ? 'pass' : 'fail'} | ${failed(r)} | ${r.result?.numTurns ?? '–'} | ${money(r.result?.costUsd)} |`,
    ),
    '',
    `Passed ${runs.filter((r) => r.passed).length} of ${runs.length}; total ${money(cost)} (client-side estimate).`,
    '',
    '## Spec validation by renderer (ADR-002)',
    '',
    '| Renderer | Panels | Valid first time | Mean validations to valid | Never valid | Invalid at end | Top error kinds |',
    '| --- | --: | --: | --: | --: | --: | --- |',
    ...rendererStats(runs.flatMap((r) => r.validation.panels)).map(
      (s) =>
        `| ${s.renderer} | ${s.panels} | ${pct(s.firstPass, s.panels)} | ${s.meanAttempts.toFixed(1)} | ${s.neverValid} | ${s.invalidAtEnd} | ${topKinds(s.kinds)} |`,
    ),
  ].join('\n');
}
