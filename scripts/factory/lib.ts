/**
 * Factory Phase 4 (docs/factory/phase-4.md): briefs, the run report, transcript reading, grading
 * against a brief's `expect`, and validation telemetry. Pure functions; the CLIs do the I/O.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { basename, join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { computeDeltas } from '../../src/components/panels/kpi-value';
import { aggregate, type Row } from '../../src/data/transforms';
import { ID_PATTERN } from '../../src/spec/schema';
import type { DashboardSpec } from '../../src/spec/types';
import { summarize, type Finding, type RuleId, type Severity } from '../eval/grade';
import { DASHBOARD_DIR, FIXTURE_DIR } from '../lib/specs';
import { ROOT } from '../lib/root';

export const BRIEF_DIR = join(ROOT, 'briefs');
export const RUN_DIR = join(ROOT, 'factory-runs');
export const AGENT_DIR = join(ROOT, '.claude/agents');

/* ------------------------------------------------------------------ briefs */

export const BriefFrontMatter = z
  .object({
    id: z.string().regex(ID_PATTERN, 'id: a-z0-9_- only'),
    title: z.string().min(1),
    data: z.array(z.string().endsWith('.json')).min(1),
    expect: z
      .object({
        minPanels: z.number().int().positive().optional(),
        /** Ground truth: each number must be what some KPI panel computes from the fixture. */
        kpis: z.array(z.number()).min(1).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type BriefFrontMatter = z.infer<typeof BriefFrontMatter>;
export type Brief = BriefFrontMatter & { file: string; body: string };

const FRONT_MATTER = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/;
const AGENT_FRONT_MATTER = /^---\n([\s\S]*?)\n---(?:\n|$)/;

/** Read each `.claude/agents/*.md` front-matter `model:` setting (e.g. `spec-author` → `sonnet`). */
export function readAgentModels(agentsDir = AGENT_DIR): Record<string, string> {
  if (!existsSync(agentsDir) || !statSync(agentsDir).isDirectory()) return {};
  const models: Record<string, string> = {};
  for (const file of readdirSync(agentsDir)
    .filter((f) => f.endsWith('.md'))
    .sort()) {
    const text = readFileSync(join(agentsDir, file), 'utf8').replace(/\r\n/g, '\n');
    const m = AGENT_FRONT_MATTER.exec(text);
    if (!m) continue;
    try {
      const fm = parseYaml(m[1]!) as Record<string, unknown> | null;
      if (fm && typeof fm === 'object' && typeof fm.model === 'string' && fm.model.trim()) {
        models[basename(file, '.md')] = fm.model.trim();
      }
    } catch {
      // skip malformed front matter
    }
  }
  return models;
}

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
  JSON.stringify(z.toJSONSchema(RunReport, { target: 'draft-07' }));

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
  'title and data files the prompt names. Do not commit, push or open pull requests.',
  'To inspect data fixtures before or after writing a spec, use `Read` or',
  '`pnpm run data:profile public/data/<file>.json` — never run ad-hoc `node`, `python`, or `jq`',
  'commands (they are not allowlisted and cause permission denials).',
  'To inspect rendered panels, themes (`--theme dark|hc`), mobile layout (`--viewport 390x844`),',
  'or range/brush states, use `pnpm run panel:render <id> --all` (with those flags) and `Read` on',
  'the written PNGs — never ad-hoc Playwright scripts or Playwright MCP.',
  'When the pipeline is finished, end with the run report.',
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

/** How far a KPI may be from a brief's expected number: a tenth of a percent (briefs round). */
const KPI_TOLERANCE = 0.001;

/**
 * Whether a Vega-Lite spec declares data anywhere in it: a view's `data`, a lookup's `from.data`.
 * `usermeta` is free-form and is not read.
 */
const carriesData = (v: unknown): boolean =>
  Array.isArray(v)
    ? v.some(carriesData)
    : !!v &&
      typeof v === 'object' &&
      ('data' in v || Object.entries(v).some(([k, x]) => k !== 'usermeta' && carriesData(x)));

/**
 * The brief against the spec the run built; empty when it holds. Surviving `verify` is not enough:
 * the spec must carry the brief's title, read exactly the brief's data, and show the brief's
 * numbers. `rowsOf` loads a fixture by its `public/data/` path, as `loadFixture` does.
 */
export function checkExpect(
  b: Brief,
  spec: Pick<DashboardSpec, 'title' | 'datasets' | 'panels'>,
  rowsOf: (path: string) => Row[] | string,
): string[] {
  const panels = Object.values(spec.panels);
  const errors: string[] = [];

  const norm = (t: string) => t.trim().replace(/\s+/g, ' ').toLowerCase();
  if (norm(spec.title) !== norm(b.title))
    errors.push(`title: expected "${b.title}", got "${spec.title}"`);

  const read = new Set(panels.map((p) => p.dataset));
  const used = new Set<string>();
  const loaded = new Map<string, Row[]>();
  for (const [id, ds] of Object.entries(spec.datasets)) {
    if (ds.source !== 'fixture') errors.push(`data: dataset "${id}" is not a fixture`);
    else if (!b.data.includes(ds.path)) errors.push(`data: ${ds.path} is not in the brief`);
    else {
      if (read.has(id)) used.add(ds.path);
      const rows = rowsOf(ds.path);
      if (typeof rows === 'string') errors.push(`data: ${rows}`);
      else loaded.set(id, rows);
    }
  }
  for (const d of b.data) if (!used.has(d)) errors.push(`data: no panel uses ${d}`);
  for (const [id, p] of Object.entries(spec.panels))
    if (p.renderer === 'vega-lite' && carriesData(p.spec))
      errors.push(`data: panel "${id}" carries its own data; a chart reads its dataset`);

  const min = b.expect?.minPanels;
  if (min && panels.length < min)
    errors.push(`expected at least ${min} panels, got ${panels.length}`);

  if (b.expect?.kpis) {
    // What each KPI card shows: its value and, with a comparison, the change next to it.
    const shown = panels.flatMap((p) => {
      const rows = loaded.get(p.dataset);
      if (p.renderer !== 'kpi' || !rows) return [];
      const value = aggregate(rows, p.field, p.aggregate);
      if (!p.comparison) return [value];
      const previous = aggregate(rows, p.comparison.compareTo.field, p.aggregate);
      const { delta, deltaPct } = computeDeltas(value, previous);
      const changes = { delta, 'delta-pct': deltaPct };
      return [value, ...p.comparison.show.map((s) => changes[s])].filter((v) => v !== null);
    });
    for (const want of b.expect.kpis)
      if (!shown.some((got) => Math.abs(got - want) <= Math.abs(want) * KPI_TOLERANCE))
        errors.push(
          `kpis: no KPI panel shows ${want} (KPI panels show: ${shown.join(', ') || 'none'})`,
        );
  }
  return errors;
}

/** Paths a dashboard run has no reason to touch: the gates, the inputs, and other dashboards. */
const PROTECTED = [
  /^(scripts|\.claude|\.github|\.storybook|briefs|public\/data|tests\/e2e)\//,
  /^(package\.json|pnpm-lock\.yaml|pnpm-workspace\.yaml|eslint\.config\.js|tsconfig\.json|vite\.config\.ts|playwright\.config\.ts|\.mcp\.json|\.gitignore|\.prettierrc\.json|\.prettierignore|\.nvmrc|CLAUDE\.md|AGENTS\.md)$/,
  /^dashboards\/.*\.dashboard\.yaml$/,
];

/**
 * The run's changes that it may not make, as `<status> <path>` lines; empty when it kept to its
 * own work. `nameStatus` is `git diff --name-status --no-renames -z` between the tree before and
 * after the run. A run owns its spec and the baselines of its page and its panels (`panelIds`); it
 * may add or edit app code, tokens, LLDs, stories and unit tests (a new D3 component needs them).
 * It may not change what grades it, what it was given, or another dashboard, and it may not
 * delete a test.
 */
export function protectedChanges(nameStatus: string, id: string, panelIds: string[]): string[] {
  // Baselines are <id>-chromium-<os>.png and <id>--<panel>-chromium-<os>.png (dashboards.spec.ts).
  // Playwright writes `-` for each run of characters that are not a letter, a digit or `-`, so the
  // panel `day_high` has the baseline `<id>--day-high`.
  const fileName = (s: string) => s.replace(/[^0-9A-Za-z-]+/g, '-');
  const baselines = new Set([id, ...panelIds.map((p) => `${id}--${p}`)].map(fileName));
  const own = (path: string) =>
    path === `dashboards/${id}.dashboard.yaml` ||
    baselines.has(
      /^tests\/e2e\/dashboards\.spec\.ts-snapshots\/(.+)-chromium-[a-z0-9]+\.png$/.exec(
        path,
      )?.[1] ?? '',
    );
  const fields = nameStatus.split('\0').filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const [status, path] = [fields[i]!, fields[i + 1]!];
    if (own(path)) continue;
    if (PROTECTED.some((p) => p.test(path)) || (status === 'D' && path.startsWith('tests/')))
      out.push(`${status} ${path}`);
  }
  return out;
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
  /** False when the panel was renamed, removed, or switched to another renderer by the final conclusive event; undefined/true when still present with the same renderer. */
  presentAtEnd?: boolean;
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
        const outcome: PanelOutcome = {
          panel,
          renderer,
          firstPass: !mine.length,
          finalValid: false,
          errors: [],
        };
        s = { count: 0, outcome };
        seen.set(key, s);
      }
      s.count++;
      s.outcome.errors.push(...mine);
      s.outcome.finalValid = !mine.length;
      if (!mine.length && s.outcome.attempts === undefined) s.outcome.attempts = s.count;
    }
  }
  const finalPanels =
    [...events]
      .reverse()
      .find(
        (e) =>
          e.panels &&
          (e.complete !== false || e.errors.some((err) => errorPanel(err) !== undefined)),
      )?.panels ?? [...events].reverse().find((e) => e.panels)?.panels;
  if (finalPanels) {
    for (const s of seen.values()) {
      if (finalPanels[s.outcome.panel] !== s.outcome.renderer) {
        s.outcome.presentAtEnd = false;
      }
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
    .replace(/^Invalid input: /, 'Invalid input, ') // keep zod's expected and received types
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
        invalidAtEnd: list.filter((o) => !o.finalValid && o.presentAtEnd !== false).length,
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
  caps?: { maxBudgetUsd: number; maxTurns: number };
  result?: Pick<RunResult, 'numTurns' | 'costUsd'>;
  validation: { events?: number; panels: PanelOutcome[] };
  /** What the run ran on; absent when the runner could not tell (or a hand-made run). */
  model?: string;
  /** Per-agent model pins from `.claude/agents/*.md`, e.g. `{ 'spec-author': 'sonnet' }`. */
  agentModels?: Record<string, string>;
  claudeCode?: string;
  gitSha?: string;
  gitDirty?: boolean;
  /** Absent on a run recorded before runs were graded, and when the run built no valid spec. */
  eval?: RunEval;
}

/**
 * A run's rubric grade (docs/factory/eval.md): the findings and their counts, or why the spec
 * could not be graded. Recorded in run.json and reported; never part of `passed`.
 */
export type RunEval = (ReturnType<typeof summarize> & { findings: Finding[] }) | { error: string };

/** Grade a run's spec. A grader that fails is recorded as an error, not as a clean grade. */
export function runEval(grade: () => Finding[] | string): RunEval {
  try {
    const got = grade();
    return typeof got === 'string' ? { error: got } : { ...summarize(got), findings: got };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export interface EvalRuleStats {
  rule: RuleId;
  severity: Severity;
  findings: number;
  /** Graded runs with at least one finding of this rule. */
  runs: number;
}

const SEVERITY_ORDER: Severity[] = ['blocker', 'should-fix', 'nit'];

/** Findings per rule over the graded runs: blockers first, then the rule most runs break. */
export function evalRuleStats(runs: RunFile[]): EvalRuleStats[] {
  const by = new Map<RuleId, EvalRuleStats>();
  for (const r of runs) {
    if (!r.eval || 'error' in r.eval) continue;
    const seen = new Set<RuleId>();
    for (const f of r.eval.findings) {
      const s = by.get(f.rule) ?? { rule: f.rule, severity: f.severity, findings: 0, runs: 0 };
      s.findings++;
      if (!seen.has(f.rule)) s.runs++;
      seen.add(f.rule);
      by.set(f.rule, s);
    }
  }
  return [...by.values()].sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
      b.runs - a.runs ||
      b.findings - a.findings ||
      a.rule.localeCompare(b.rule),
  );
}

/**
 * A setup: the model and Claude Code version a run used. Runs from different setups (and from
 * different commits, which change the harness under test) are not one sample, so the report says
 * which it pools rather than mixing them silently.
 */
export interface Setup {
  id: string;
  model: string;
  agentModels?: Record<string, string>;
  claudeCode: string;
  runs: number;
  briefs: string[];
  /** Short commits its runs started from, oldest run first; `dirty` counts runs from a dirty tree. */
  commits: string[];
  dirty: number;
}

const UNKNOWN = 'unknown';
const formatAgentModels = (models?: Record<string, string>) => {
  if (!models) return '';
  return Object.entries(models)
    .filter(([, v]) => Boolean(v))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join(', ');
};
const setupKey = (r: Pick<RunFile, 'model' | 'agentModels' | 'claudeCode'>) =>
  `${r.model ?? UNKNOWN}\u0000${formatAgentModels(r.agentModels)}\u0000${r.claudeCode ?? UNKNOWN}`;
const shortSha = (r: RunFile) => r.gitSha?.slice(0, 7) ?? UNKNOWN;

/** The setups in a set of runs, S1, S2, … by model then Claude Code version. */
export function setups(runs: RunFile[]): Setup[] {
  const by = new Map<string, RunFile[]>();
  for (const r of runs) by.set(setupKey(r), [...(by.get(setupKey(r)) ?? []), r]);
  return [...by.values()]
    .map((list) => {
      const am = list[0]!.agentModels;
      const hasAm = am && Object.keys(am).length > 0;
      return {
        model: list[0]!.model ?? UNKNOWN,
        ...(hasAm ? { agentModels: am } : {}),
        claudeCode: list[0]!.claudeCode ?? UNKNOWN,
        runs: list.length,
        briefs: [...new Set(list.map((r) => r.brief))].sort(),
        commits: [...new Set(list.map(shortSha))],
        dirty: list.filter((r) => r.gitDirty).length,
      };
    })
    .sort(
      (a, b) =>
        a.model.localeCompare(b.model) ||
        formatAgentModels(a.agentModels).localeCompare(formatAgentModels(b.agentModels)) ||
        a.claudeCode.localeCompare(b.claudeCode),
    )
    .map((s, i) => ({ id: `S${i + 1}`, ...s }));
}

/** Keep the runs that match every given value (`factory:report --model … --claude-code …`). */
export const filterRuns = (runs: RunFile[], only: { model?: string; claudeCode?: string }) =>
  runs.filter(
    (r) =>
      (only.model === undefined || (r.model ?? UNKNOWN) === only.model) &&
      (only.claudeCode === undefined || (r.claudeCode ?? UNKNOWN) === only.claudeCode),
  );

/** Runs per brief before the ADR-002 revisit reads the numbers (§10.4). */
export const REVISIT_RUNS_PER_BRIEF = 10;

/**
 * 95% Wilson score interval for k successes in n, as fractions. With the handful of panels per
 * renderer a run set gives, the point estimate alone overstates what is known.
 */
export function wilson(k: number, n: number, z = 1.96): [number, number] | undefined {
  if (!n) return undefined;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const centre = (p + (z * z) / (2 * n)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, centre - half), Math.min(1, centre + half)];
}

/** k of n trials that passed in one cluster: here, one run's panels in one renderer. */
export interface Cluster {
  k: number;
  n: number;
}

/**
 * 95% Wilson interval for a share whose trials come in clusters. Panels written in one run share
 * a session, a brief and the agent's habits, so they pass or fail together more often than
 * independent trials; plain `wilson` over panels then reads too narrow.
 *
 * The share is Σk / Σn. Its variance is the cluster-robust (between-run) one, and the interval is
 * Wilson's at the effective sample size that variance implies, p(1−p) / variance (the panel count
 * over the design effect), kept within [runs, panels]: never fewer than one trial per run (panels in a run
 * fully alike), never more than every panel independent. When the share is 0 or 1, or there is
 * one run, the data can't show how alike a run's panels are, so it takes the cautious end: one
 * trial per run.
 */
export function clusteredWilson(
  clusters: Cluster[],
  z = 1.96,
): { interval: [number, number]; runs: number; effectiveN: number } | undefined {
  const used = clusters.filter((c) => c.n > 0);
  const n = used.reduce((s, c) => s + c.n, 0);
  if (!n) return undefined;
  const p = used.reduce((s, c) => s + c.k, 0) / n;
  const g = used.length;
  let effectiveN = g;
  if (p > 0 && p < 1 && g > 1) {
    const variance = ((g / (g - 1)) * used.reduce((s, c) => s + (c.k - p * c.n) ** 2, 0)) / (n * n);
    effectiveN = variance > 0 ? (p * (1 - p)) / variance : n;
    effectiveN = Math.min(n, Math.max(g, effectiveN));
  }
  return { interval: wilson(p * effectiveN, effectiveN, z)!, runs: g, effectiveN };
}

/** Per renderer, each run's first-pass count: the clusters `clusteredWilson` reads. */
export function firstPassClusters(runs: RunFile[]): Map<string, Cluster[]> {
  const by = new Map<string, Cluster[]>();
  for (const r of runs) {
    const mine = new Map<string, Cluster>();
    for (const o of r.validation.panels) {
      const c = mine.get(o.renderer) ?? { k: 0, n: 0 };
      c.n++;
      if (o.firstPass) c.k++;
      mine.set(o.renderer, c);
    }
    for (const [renderer, c] of mine) by.set(renderer, [...(by.get(renderer) ?? []), c]);
  }
  return by;
}

const median = (xs: number[]) => {
  if (!xs.length) return undefined;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export interface BriefStats {
  brief: string;
  runs: number;
  passed: number;
  medianTurns?: number;
  medianCostUsd?: number;
  maxCostUsd?: number;
  /** The highest cap any of its runs had. */
  capUsd?: number;
}

/** Per brief: pass rate and what a run costs (§7: the baseline the cap is tuned from). */
export function briefStats(runs: RunFile[], briefs: string[] = []): BriefStats[] {
  const ids = [...new Set([...briefs, ...runs.map((r) => r.brief)])].sort();
  return ids.map((brief) => {
    const mine = runs.filter((r) => r.brief === brief);
    const costs = mine.flatMap((r) => (r.result ? [r.result.costUsd] : []));
    const caps = mine.flatMap((r) => (r.caps ? [r.caps.maxBudgetUsd] : []));
    return {
      brief,
      runs: mine.length,
      passed: mine.filter((r) => r.passed).length,
      medianTurns: median(mine.flatMap((r) => (r.result ? [r.result.numTurns] : []))),
      medianCostUsd: median(costs),
      maxCostUsd: costs.length ? Math.max(...costs) : undefined,
      capUsd: caps.length ? Math.max(...caps) : undefined,
    };
  });
}

/** One copy of each run: collected dispatches and local runs can overlap. */
export const uniqueRuns = (runs: RunFile[]): RunFile[] =>
  [...new Map(runs.map((r) => [r.runId, r])).values()].sort((a, b) =>
    a.runId.localeCompare(b.runId),
  );

/* -------------------------------------------------------- collecting runs */

/** A completed `factory.yml` dispatch, from `gh run list --json databaseId,createdAt,conclusion`. */
export interface Dispatch {
  databaseId: number;
  createdAt: string;
  conclusion: string;
}

/**
 * Which dispatches `factory:collect` downloads: every completed one not collected yet, oldest
 * first. A cancelled or failed dispatch can still hold finished runs, so the conclusion doesn't
 * filter; one with no artifact left (expired, or nothing ran) is skipped when downloading.
 */
export function planCollection(
  dispatches: Dispatch[],
  collected: string[],
): { download: Dispatch[]; already: Dispatch[] } {
  const have = new Set(collected);
  const sorted = [...dispatches].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    download: sorted.filter((d) => !have.has(String(d.databaseId))),
    already: sorted.filter((d) => have.has(String(d.databaseId))),
  };
}

/**
 * Whether a failed `gh run download` only means the dispatch holds nothing for us: its artifacts
 * expired or none was uploaded, or none is a `factory-*` one. Any other failure (network, rate
 * limit, sign-in) is a real one, so a message this doesn't know must not read as "nothing".
 */
export const nothingToDownload = (ghOutput: string): boolean =>
  /no valid artifacts found to download|no artifact matches any of the names or patterns/.test(
    ghOutput,
  );

/**
 * Every run.json under `dir`: the dir itself if it is a run, else its subfolders, recursively.
 * Dot-folders are skipped: `factory:collect` downloads into `.<id>.partial`, and an interrupted
 * download leaves one behind with some of a dispatch's runs, possibly cut short.
 */
export const findRunFiles = (dir: string): string[] =>
  !existsSync(dir) || !statSync(dir).isDirectory()
    ? []
    : existsSync(join(dir, 'run.json'))
      ? [join(dir, 'run.json')]
      : readdirSync(dir)
          .filter((d) => !d.startsWith('.'))
          .sort()
          .flatMap((d) => findRunFiles(join(dir, d)));

/**
 * Markdown for a CI job summary: one row per run, the setups the runs came from, a row per brief
 * (cost and pass rate), how close the set is to the ADR-002 revisit, then the per-renderer table
 * and, when a run has an eval record, the rubric findings per rule.
 * `briefs` lists the committed briefs, so one with no runs yet still shows. When the runs span
 * more than one setup or commit, the pooled tables say so.
 */
export function reportMarkdown(runs: RunFile[], briefs: string[] = []): string {
  if (!runs.length) return 'No factory runs found (no run.json).';
  const money = (n?: number) => (n === undefined ? '–' : `$${n.toFixed(2)}`);
  const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '–');
  const range = (w: [number, number]) => `${Math.round(100 * w[0])}–${Math.round(100 * w[1])}%`;
  const interval = (a: number, b: number) => {
    const w = wilson(a, b);
    return w ? `${pct(a, b)} (${range(w)})` : '–';
  };
  const cell = (s: string) => s.replace(/\|/g, '/').replace(/\s+/g, ' ').trim();
  const perBrief = briefStats(runs, briefs);
  const short = perBrief.filter((b) => b.runs < REVISIT_RUNS_PER_BRIEF);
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

  const sets = setups(runs);
  const setupId = new Map(sets.map((s) => [setupKey(s), s.id]));
  const formatSetupModel = (s: Setup) =>
    s.agentModels ? `${s.model} (${formatAgentModels(s.agentModels)})` : s.model;
  const commits = new Set(runs.map(shortSha)).size;
  const dirty = runs.filter((r) => r.gitDirty).length;
  const shown = (xs: string[], max = 5) =>
    xs.length > max ? `${xs.slice(0, max).join(', ')} +${xs.length - max} more` : xs.join(', ');
  const pooled =
    sets.length > 1 || commits > 1
      ? `Pooled: these tables mix ${runs.length} runs from ${sets.length} setup${sets.length > 1 ? 's' : ''} and ${commits} commit${commits > 1 ? 's' : ''} (see Setups). To read one setup alone, pass \`--model\` and \`--claude-code\`.`
      : `One setup (${sets[0]!.id}) and one commit.`;

  const graded = runs.flatMap((r) => (r.eval && !('error' in r.eval) ? [r.eval] : []));
  const ungraded = runs.filter((r) => r.eval && 'error' in r.eval).length;
  const unrecorded = runs.filter((r) => !r.eval).length;
  const blocked = graded.filter((g) => !g.pass).length;
  const grade = ({ eval: e }: RunFile) =>
    !e
      ? '–'
      : 'error' in e
        ? 'error'
        : `${e.pass ? 'pass' : 'fail'} (${e.blocker}/${e['should-fix']}/${e.nit})`;
  const rules = evalRuleStats(runs);
  const evalSection =
    unrecorded === runs.length
      ? []
      : [
          '',
          '## Eval findings by rule',
          '',
          "The rubric grade of each run's spec (`docs/factory/eval.md`): the Eval column shows pass (no blocker) or fail, then the blocker/should-fix/nit counts. It is recorded, not part of Result.",
          '',
          `Graded ${graded.length} of ${runs.length} run${runs.length > 1 ? 's' : ''}: ${blocked} with a blocker${ungraded ? `; ${ungraded} could not be graded` : ''}${unrecorded ? `; ${unrecorded} ${unrecorded > 1 ? 'have' : 'has'} no eval record` : ''}.`,
          '',
          ...(rules.length
            ? [
                '| Rule | Severity | Findings | Runs |',
                '| --- | --- | --: | --: |',
                ...rules.map(
                  (s) =>
                    `| ${s.rule} | ${s.severity} | ${s.findings} | ${s.runs} of ${graded.length} |`,
                ),
              ]
            : graded.length
              ? [`No findings in the ${graded.length} graded run${graded.length > 1 ? 's' : ''}.`]
              : []),
        ];

  const clusters = firstPassClusters(runs);
  const clustered = (renderer: string) => {
    const c = clusteredWilson(clusters.get(renderer) ?? []);
    return c ? range(c.interval) : '–';
  };

  return [
    `## Factory runs (${runs.length})`,
    '',
    '| Run | Setup | Result | Failed checks | Eval | Turns | Cost |',
    '| --- | --- | --- | --- | --- | --: | --: |',
    ...runs.map(
      (r) =>
        `| ${r.runId} | ${setupId.get(setupKey(r))} | ${r.passed ? 'pass' : 'fail'} | ${failed(r)} | ${grade(r)} | ${r.result?.numTurns ?? '–'} | ${money(r.result?.costUsd)} |`,
    ),
    '',
    `Passed ${runs.filter((r) => r.passed).length} of ${runs.length}; total ${money(cost)} (client-side estimate).`,
    '',
    '## Setups',
    '',
    '| Setup | Model | Claude Code | Runs | Briefs | Commits |',
    '| --- | --- | --- | --: | --- | --- |',
    ...sets.map(
      (s) =>
        `| ${s.id} | ${cell(formatSetupModel(s))} | ${cell(s.claudeCode)} | ${s.runs} | ${s.briefs.join(', ')} | ${shown(s.commits)}${s.dirty ? ` (${s.dirty} from a dirty tree)` : ''} |`,
    ),
    '',
    pooled,
    ...(dirty
      ? [
          '',
          `${dirty} run${dirty > 1 ? 's' : ''} started from uncommitted changes: the commit doesn't say what ran.`,
        ]
      : []),
    '',
    '## By brief',
    '',
    '| Brief | Runs | Passed | Median turns | Median cost | Max cost | Cap |',
    '| --- | --: | --: | --: | --: | --: | --: |',
    ...perBrief.map(
      (b) =>
        `| ${b.brief} | ${b.runs} | ${interval(b.passed, b.runs)} | ${b.medianTurns ?? '–'} | ${money(b.medianCostUsd)} | ${money(b.maxCostUsd)} | ${money(b.capUsd)} |`,
    ),
    '',
    short.length
      ? `ADR-002 revisit: waits for ${REVISIT_RUNS_PER_BRIEF} runs per brief; short: ${short.map((b) => `${b.brief} ${b.runs}`).join(', ')}.`
      : `ADR-002 revisit: every brief has ${REVISIT_RUNS_PER_BRIEF} or more runs here.`,
    '',
    '## Spec validation by renderer (ADR-002)',
    '',
    'Valid first time shows a 95% interval with the run, not the panel, as the unit: panels written in one run tend to pass or fail together. With few runs, read the range.',
    '',
    '| Renderer | Panels | Runs | Valid first time | Mean validations to valid | Never valid | Invalid at end | Top error kinds |',
    '| --- | --: | --: | --: | --: | --: | --: | --- |',
    ...rendererStats(runs.flatMap((r) => r.validation.panels)).map(
      (s) =>
        `| ${s.renderer} | ${s.panels} | ${clusters.get(s.renderer)?.length ?? 0} | ${pct(s.firstPass, s.panels)} (${clustered(s.renderer)}) | ${s.meanAttempts.toFixed(1)} | ${s.neverValid} | ${s.invalidAtEnd} | ${topKinds(s.kinds)} |`,
    ),
    ...evalSection,
  ].join('\n');
}
