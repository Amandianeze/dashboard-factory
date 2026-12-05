/** Factory Phase 4 (docs/factory/phase-4.md): briefs, run arguments, grading and telemetry. */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { COMPILE_SKIPPED } from '../../scripts/lib/specs';
import {
  briefStats,
  checkBrief,
  checkExpect,
  claudeArgs,
  errorKind,
  errorPanel,
  findRunFiles,
  listBriefFiles,
  loadBrief,
  nothingToDownload,
  panelOutcomes,
  parseBrief,
  planCollection,
  readEvents,
  readTranscript,
  rendererStats,
  reportMarkdown,
  REVISIT_RUNS_PER_BRIEF,
  RunReport,
  runReportJsonSchema,
  uniqueRuns,
  wilson,
  type Brief,
  type RunFile,
} from '../../scripts/factory/lib';

const RUN = join(import.meta.dirname, '../fixtures/factory/sample-run');
const BODY =
  'For the product team. Questions it should answer: how the mix shifts, month by month.';
const brief = (fm: string, body = BODY) => `---\n${fm}\n---\n\n${body}\n`;

describe('briefs', () => {
  // Not `beforeRun`: during a run the agent creates the brief's dashboard, and verify must pass.
  it('every committed brief is valid', () => {
    const files = listBriefFiles();
    expect(files.length).toBeGreaterThanOrEqual(3);
    for (const f of files) {
      const { brief: b, errors } = loadBrief(f);
      expect(errors, f).toEqual([]);
      expect(checkBrief(b!), f).toEqual([]);
    }
  });

  it('parses front matter and prose', () => {
    const { brief: b, errors } = parseBrief(
      brief(
        'id: mix\ntitle: Mix\ndata: [sales_daily.json]\nexpect: { renderers: [flint], minPanels: 3 }',
      ),
      'briefs/mix.brief.md',
    );
    expect(errors).toEqual([]);
    expect(b).toMatchObject({ id: 'mix', data: ['sales_daily.json'], expect: { minPanels: 3 } });
    expect(b!.body).toBe(BODY);
  });

  it('rejects what a run could not use', () => {
    expect(parseBrief(BODY, 'x').errors).toEqual(['missing front matter (--- … ---) at the top']);
    expect(parseBrief(brief('id: Mix!\ntitle: M\ndata: [a.json]'), 'x').errors[0]).toMatch(/^id:/);
    expect(parseBrief(brief('id: m\ntitle: M\ndata: [a.json]\nowner: me'), 'x').errors[0]).toMatch(
      /Unrecognized key/,
    );
    expect(parseBrief(brief('id: m\ntitle: M\ndata: [a.json]', 'Too short.'), 'x').errors).toEqual([
      'the brief needs a paragraph or more of prose',
    ]);
  });

  it('checks the file name, the data, and (before a run) that the id is free', () => {
    const b = parseBrief(
      brief('id: revenue-overview\ntitle: R\ndata: [nope.json]'),
      'briefs/other.brief.md',
    ).brief as Brief;
    expect(checkBrief(b)).toEqual([
      'id: "revenue-overview" must match the file name (other.brief.md)',
      'data: nope.json is not in public/data/',
    ]);
    expect(checkBrief(b, { beforeRun: true }).at(-1)).toMatch(
      /already exists; a run must build it/,
    );
  });
});

describe('a run', () => {
  const b = parseBrief(
    brief('id: mix\ntitle: Mix\ndata: [sales_daily.json]'),
    'briefs/mix.brief.md',
  ).brief as Brief;

  it('runs /new-dashboard with the project harness, caps and no push', () => {
    const args = claudeArgs(b, { model: 'claude-opus-5-5', maxBudgetUsd: 5, maxTurns: 200 });
    expect(args[0]).toBe('-p');
    expect(args[1]).toMatch(/^\/new-dashboard Dashboard id: mix\. Title: Mix\./);
    expect(args[1]).toContain('public/data/sales_daily.json');
    expect(args).not.toContain('--bare');
    const opt = (name: string) => args[args.indexOf(name) + 1];
    expect(opt('--model')).toBe('claude-opus-5-5');
    expect(opt('--max-budget-usd')).toBe('5');
    expect(opt('--max-turns')).toBe('200');
    expect(opt('--output-format')).toBe('stream-json');
    expect(opt('--permission-prompts')).toBe('none');
    expect(opt('--disallowedTools')).toBe('Bash(git push:*)');
    expect(JSON.parse(opt('--json-schema')!)).toMatchObject({
      type: 'object',
      required: expect.arrayContaining(['specPath', 'panels', 'review', 'notes']),
    });
  });

  it('reads the last result of a transcript, with its run report', () => {
    const r = readTranscript(readFileSync(join(RUN, 'transcript.jsonl'), 'utf8'))!;
    expect(r).toMatchObject({ subtype: 'success', isError: false, numTurns: 41, costUsd: 2.37 });
    expect(r.permissionDenials).toHaveLength(1);
    expect(r.report?.panels.map((p) => p.renderer)).toEqual(['vega-lite', 'flint']);
    expect(r.reportError).toBeUndefined();
  });

  it('says why a run report is missing or malformed', () => {
    const line = (extra: object) =>
      JSON.stringify({ type: 'result', subtype: 'success', num_turns: 1, ...extra });
    expect(readTranscript(line({}))!.reportError).toBe('no structured output');
    expect(readTranscript(line({ structured_output: { specPath: 1 } }))!.reportError).toMatch(
      /specPath/,
    );
    expect(readTranscript('')).toBeUndefined();
    expect(RunReport.safeParse({}).success).toBe(false);
    expect(runReportJsonSchema()).not.toContain('$ref');
  });

  it('checks the brief’s expectations against the built spec', () => {
    const withExpect = {
      ...b,
      expect: { renderers: ['flint', 'kpi'] as const, minPanels: 3 },
    } as Brief;
    const spec = { panels: { a: { renderer: 'flint' }, b: { renderer: 'vega-lite' } } };
    expect(checkExpect(withExpect, spec as never)).toEqual([
      'expected at least 3 panels, got 2',
      'expected a kpi panel, found none',
    ]);
    expect(checkExpect(b, spec as never)).toEqual([]);
  });
});

describe('telemetry', () => {
  const events = readEvents(readFileSync(join(RUN, 'validation.jsonl'), 'utf8'));

  it('reads validation events and skips broken lines', () => {
    expect(events).toHaveLength(5);
  });

  it('matches the note spec:validate prints when schema errors stop it early', () => {
    // .claude/hooks/post-edit.mjs looks for this phrase to set `complete: false`.
    expect(COMPILE_SKIPPED).toContain('compile checks did not run');
  });

  it('finds the panel and kind of an error', () => {
    expect(errorPanel('panels.share.spec: field "x" is not declared')).toBe('share');
    expect(errorPanel('panels.share: unknown kind')).toBe('share');
    expect(errorPanel('layout.rows.0: span')).toBeUndefined();
    expect(
      errorKind('panels.rank.chart: Flint warning (dropped-encoding): color was dropped'),
    ).toBe('Flint warning (dropped-encoding)');
    expect(
      errorKind(
        "panels.t.renderer: Invalid enum value. Expected 'kpi' | 'table', received 'chart'",
      ),
    ).toBe('Invalid enum value. Expected … / …, received …');
    expect(errorKind('panels.share.spec: field "margin" is not declared in dataset "sales"')).toBe(
      'field … is not declared in dataset …',
    );
  });

  it('follows each panel and renderer through the validations that tell', () => {
    expect(panelOutcomes(events)).toEqual([
      // Failed on its own error, valid once compiled, then broken again.
      {
        panel: 'share',
        renderer: 'vega-lite',
        firstPass: false,
        attempts: 2,
        finalValid: false,
        errors: [expect.stringMatching(/margin/), expect.stringMatching(/compile failed/)],
      },
      // Not judged while schema errors stopped the compile checks; first compiled with a warning.
      {
        panel: 'rank',
        renderer: 'flint',
        firstPass: false,
        attempts: undefined,
        finalValid: false,
        errors: [expect.stringMatching(/Flint warning/)],
      },
      // Rewritten in Vega-Lite: a new outcome.
      {
        panel: 'rank',
        renderer: 'vega-lite',
        firstPass: true,
        attempts: 1,
        finalValid: true,
        errors: [],
      },
      {
        panel: 'total',
        renderer: 'kpi',
        firstPass: true,
        attempts: 1,
        finalValid: true,
        errors: [],
      },
    ]);
  });

  it('rolls outcomes up per renderer', () => {
    const stats = rendererStats(panelOutcomes(events));
    expect(stats.map((s) => s.renderer)).toEqual(['flint', 'kpi', 'vega-lite']);
    expect(stats[0]).toMatchObject({
      panels: 1,
      firstPass: 0,
      meanAttempts: 0,
      neverValid: 1,
      invalidAtEnd: 1,
    });
    expect(stats[2]).toMatchObject({
      panels: 2,
      firstPass: 1,
      meanAttempts: 1.5,
      neverValid: 0,
      invalidAtEnd: 1,
    });
    expect(stats[2]!.kinds).toEqual({
      'field … is not declared in dataset …': 1,
      'Vega-Lite compile failed': 1,
    });
  });
});

describe('factory:report', () => {
  // In-process: spawning `npx tsx` here took more than vitest's 5 s under load.
  it('renders a row per run and a table per renderer', () => {
    const events = readEvents(readFileSync(join(RUN, 'validation.jsonl'), 'utf8'));
    const out = reportMarkdown([
      {
        runId: 'mix-1',
        brief: 'mix',
        passed: false,
        checks: [{ name: 'npm run verify', ok: false }],
        result: { numTurns: 41, costUsd: 2.37 },
        validation: { panels: panelOutcomes(events) },
      },
    ]);
    expect(out).toContain('| mix-1 | fail | npm run verify | 41 | $2.37 |');
    expect(out).toContain('Passed 0 of 1; total $2.37');
    expect(out).toContain(
      '| flint | 1 | 0% (0–79%) | 0.0 | 1 | 1 | Flint warning (dropped-encoding) (1) |',
    );
    expect(out).toContain('| mix | 1 | 0% (0–79%) | 41 | $2.37 | $2.37 | – |');
    expect(reportMarkdown([])).toMatch(/^No factory runs/);
  });

  const run = (runId: string, brief: string, passed: boolean, costUsd: number): RunFile => ({
    runId,
    brief,
    passed,
    checks: [],
    caps: { maxBudgetUsd: 5, maxTurns: 200 },
    result: { numTurns: Math.round(costUsd * 10), costUsd },
    validation: { panels: [] },
  });

  it('rolls runs up per brief: pass rate, median and max cost, the cap', () => {
    const runs = [run('a-1', 'a', true, 2), run('a-2', 'a', false, 5), run('a-3', 'a', true, 3)];
    expect(briefStats(runs, ['a', 'b'])).toEqual([
      {
        brief: 'a',
        runs: 3,
        passed: 2,
        medianTurns: 30,
        medianCostUsd: 3,
        maxCostUsd: 5,
        capUsd: 5,
      },
      { brief: 'b', runs: 0, passed: 0, medianCostUsd: undefined, maxCostUsd: undefined },
    ]);
    expect(briefStats([run('a-1', 'a', true, 2), run('a-2', 'a', true, 3)])[0]).toMatchObject({
      medianCostUsd: 2.5,
    });
  });

  it('says which briefs are short of the ADR-002 revisit sample', () => {
    const few = reportMarkdown([run('a-1', 'a', true, 2)], ['a', 'b']);
    expect(few).toContain(`waits for ${REVISIT_RUNS_PER_BRIEF} runs per brief; short: a 1, b 0.`);
    expect(few).toContain('| b | 0 | – | – | – | – | – |');
    const enough = Array.from({ length: REVISIT_RUNS_PER_BRIEF }, (_, i) =>
      run(`a-${i}`, 'a', true, 1),
    );
    expect(reportMarkdown(enough, ['a'])).toContain('every brief has 10 or more runs here');
  });

  it('counts a run found twice once', () => {
    const runs = uniqueRuns([
      run('b-1', 'b', true, 1),
      run('a-1', 'a', true, 1),
      run('b-1', 'b', true, 1),
    ]);
    expect(runs.map((r) => r.runId)).toEqual(['a-1', 'b-1']);
  });

  it('gives a 95% Wilson interval, not just the share', () => {
    expect(wilson(0, 0)).toBeUndefined();
    const [lo, hi] = wilson(5, 10)!;
    expect(lo).toBeCloseTo(0.2366, 3);
    expect(hi).toBeCloseTo(0.7634, 3);
    expect(wilson(10, 10)![1]).toBe(1);
    expect(wilson(0, 10)![0]).toBe(0);
  });

  it('finds run.json in a run folder or anywhere under a folder of runs', () => {
    // CI downloads each brief's artifact into its own folder: all-runs/factory-<id>/<run>/run.json.
    const root = mkdtempSync(join(tmpdir(), 'factory-runs-'));
    for (const p of ['factory-a/a-1', 'factory-b/b-1', 'factory-b/b-2'])
      mkdirSync(join(root, p), { recursive: true });
    for (const p of ['factory-a/a-1', 'factory-b/b-1', 'factory-b/b-2'])
      writeFileSync(join(root, p, 'run.json'), '{}');
    writeFileSync(join(root, 'factory-b', 'notes.txt'), 'not a run');
    // An interrupted factory:collect download: some of a dispatch's runs, maybe cut short.
    mkdirSync(join(root, '.123.partial/factory-c/c-1'), { recursive: true });
    writeFileSync(join(root, '.123.partial/factory-c/c-1/run.json'), '{"runId":"c-1","bri');
    const rel = (fs: string[]) => fs.map((f) => f.slice(root.length + 1));
    expect(rel(findRunFiles(root))).toEqual([
      'factory-a/a-1/run.json',
      'factory-b/b-1/run.json',
      'factory-b/b-2/run.json',
    ]);
    expect(rel(findRunFiles(join(root, 'factory-a', 'a-1')))).toEqual(['factory-a/a-1/run.json']);
    expect(findRunFiles(join(root, 'missing'))).toEqual([]);
  });
});

describe('factory:collect', () => {
  it('downloads every completed dispatch not collected yet, oldest first', () => {
    const d = (databaseId: number, createdAt: string, conclusion = 'success') => ({
      databaseId,
      createdAt,
      conclusion,
    });
    const plan = planCollection(
      [
        d(30, '2026-12-03T00:00:00Z', 'cancelled'),
        d(10, '2026-12-01T00:00:00Z'),
        d(20, '2026-12-02T00:00:00Z', 'failure'),
      ],
      ['20'],
    );
    // A cancelled or failed dispatch can still hold finished runs.
    expect(plan.download.map((x) => x.databaseId)).toEqual([10, 30]);
    expect(plan.already.map((x) => x.databaseId)).toEqual([20]);
  });

  it('takes only "no artifacts" for nothing to download; any other gh failure is a failure', () => {
    // gh 2.106.0's messages: no artifact left (or none uploaded), and none named factory-*.
    expect(nothingToDownload('no valid artifacts found to download')).toBe(true);
    expect(nothingToDownload('no artifact matches any of the names or patterns provided')).toBe(
      true,
    );
    expect(nothingToDownload('error fetching artifacts: HTTP 403: API rate limit exceeded')).toBe(
      false,
    );
    expect(nothingToDownload('error downloading factory-a-1: unexpected EOF')).toBe(false);
    expect(nothingToDownload('')).toBe(false);
  });
});
