/** Factory Phase 4 (docs/factory/phase-4.md): briefs, run arguments, grading and telemetry. */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RULES, type Finding, type RuleId } from '../../scripts/eval/grade';
import { COMPILE_SKIPPED } from '../../scripts/lib/specs';
import {
  briefStats,
  checkBrief,
  evalRuleStats,
  runEval,
  clusteredWilson,
  filterRuns,
  firstPassClusters,
  setups,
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
  protectedChanges,
  readAgentModels,
  readEvents,
  readTranscript,
  rendererStats,
  reportMarkdown,
  REVISIT_RUNS_PER_BRIEF,
  RunReport,
  runReportJsonSchema,
  UNATTENDED,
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
      brief('id: mix\ntitle: Mix\ndata: [sales_daily.json]\nexpect: { minPanels: 3 }'),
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
    expect(opt('--append-system-prompt')).toBe(UNATTENDED);
    expect(UNATTENDED).toContain('pnpm run data:profile public/data/<file>.json');
    expect(UNATTENDED).toContain('pnpm run panel:render <id> --all');
    expect(UNATTENDED).toContain('--theme dark|hc');
    expect(UNATTENDED).toContain('--viewport 390x844');
    expect(UNATTENDED).toContain('never run ad-hoc `node`, `python`, or `jq`');
    expect(UNATTENDED).toContain('never ad-hoc Playwright scripts or Playwright MCP');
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

  describe('brief fidelity (checkExpect)', () => {
    const market = {
      id: 'market-session',
      title: 'S&P 500 session',
      data: ['sp500_intraday.json', 'sp500_session.json'],
      expect: { minPanels: 2, kpis: [7720.39, -23.59] },
      file: 'briefs/market-session.brief.md',
      body: BODY,
    } as Brief;
    const session = [{ close: 7720.39, change: -23.59, high: 7732.21, previous_close: 7743.98 }];
    const rowsOf = (path: string) =>
      path === 'sp500_session.json' ? session : [{ close: 1, revenue: 1 }];
    const kpi = (field: string) => ({
      title: field,
      kind: 'kpi-card',
      dataset: 'session',
      renderer: 'kpi',
      field,
      aggregate: 'sum',
      format: ',.2f',
    });
    const built = {
      title: 'S&P 500 session',
      datasets: {
        session: { source: 'fixture', path: 'sp500_session.json', fields: {} },
        intraday: { source: 'fixture', path: 'sp500_intraday.json', fields: {} },
      },
      panels: {
        close: kpi('close'),
        change: kpi('change'),
        price: { title: 'Price', kind: 'chart-panel', dataset: 'intraday', renderer: 'vega-lite' },
      },
    };
    const grade = (spec: object, b = market) => checkExpect(b, spec as never, rowsOf);

    it('passes a spec that does what the brief asked', () => {
      expect(grade(built)).toEqual([]);
    });

    it('fails a copy of another dashboard under the brief’s id', () => {
      const copy = {
        title: 'Revenue overview',
        datasets: { sales: { source: 'fixture', path: 'sales_daily.json', fields: {} } },
        panels: {
          a: { ...kpi('revenue'), dataset: 'sales' },
          b: { title: 'B', kind: 'chart-panel', dataset: 'sales', renderer: 'flint' },
        },
      };
      expect(grade(copy)).toEqual([
        'title: expected "S&P 500 session", got "Revenue overview"',
        'data: sales_daily.json is not in the brief',
        'data: no panel uses sp500_intraday.json',
        'data: no panel uses sp500_session.json',
        // A number from data the brief did not give is not the brief's number.
        'kpis: no KPI panel shows 7720.39 (KPI panels show: none)',
        'kpis: no KPI panel shows -23.59 (KPI panels show: none)',
      ]);
    });

    it('compares titles without case or spacing', () => {
      expect(grade({ ...built, title: '  s&p 500   Session ' })).toEqual([]);
    });

    it('counts a dataset as used only when a panel reads it', () => {
      const panels = { close: built.panels.close, change: built.panels.change };
      expect(grade({ ...built, panels })).toEqual(['data: no panel uses sp500_intraday.json']);
    });

    it('fails a dataset that is not a committed fixture', () => {
      const datasets = { ...built.datasets, live: { source: 'api', url: '/x', fields: {} } };
      expect(grade({ ...built, datasets })).toEqual(['data: dataset "live" is not a fixture']);
    });

    it('checks each expected number against what the KPI panels compute', () => {
      const panels = { ...built.panels, change: kpi('high') };
      expect(grade({ ...built, panels })).toEqual([
        'kpis: no KPI panel shows -23.59 (KPI panels show: 7720.39, 7732.21)',
      ]);
      // Within a tenth of a percent: a brief may round.
      const rounded = { ...market, expect: { kpis: [7720.4] } } as Brief;
      expect(grade(built, rounded)).toEqual([]);
    });

    it('counts the change a KPI card shows next to its value', () => {
      // One card: the close, and its change from the previous close.
      const versus = (show: string[]) => ({
        ...built,
        panels: {
          close: { ...kpi('close'), comparison: { compareTo: { field: 'previous_close' }, show } },
          price: built.panels.price,
        },
      });
      expect(grade(versus(['delta', 'delta-pct']))).toEqual([]);
      expect(grade(versus(['delta-pct']))).toEqual([
        'kpis: no KPI panel shows -23.59 (KPI panels show: 7720.39, -0.0030462372061910332)',
      ]);
    });

    it('fails a chart that carries its own data in place of the fixture', () => {
      const own = { values: [{ time: '09:30', close: 123 }] };
      const price = (spec: object) => ({
        ...built,
        panels: { ...built.panels, price: { ...built.panels.price, spec } },
      });
      const error = ['data: panel "price" carries its own data; a chart reads its dataset'];
      expect(grade(price({ layer: [{ data: own, mark: 'line' }] }))).toEqual(error);
      expect(
        grade(price({ mark: 'line', transform: [{ lookup: 'time', from: { data: own } }] })),
      ).toEqual(error);
      expect(grade(price({ layer: [{ mark: 'line' }] }))).toEqual([]);
      // `usermeta` is free-form and is not read as data.
      expect(grade(price({ mark: 'line', usermeta: { data: 'labels' } }))).toEqual([]);
    });

    it('fails when a fixture does not load, and does not grade numbers on no rows', () => {
      const missing = (path: string) =>
        path === 'sp500_session.json' ? 'fixture sp500_session.json not found' : rowsOf(path);
      expect(checkExpect(market, built as never, missing)).toEqual([
        'data: fixture sp500_session.json not found',
        'kpis: no KPI panel shows 7720.39 (KPI panels show: none)',
        'kpis: no KPI panel shows -23.59 (KPI panels show: none)',
      ]);
    });

    it('checks the panel count', () => {
      const more = { ...market, expect: { minPanels: 5 } } as Brief;
      expect(grade(built, more)).toEqual(['expected at least 5 panels, got 3']);
    });
  });

  describe('what a run may change (protectedChanges)', () => {
    const z = (...lines: [string, string][]) => lines.map(([s, f]) => `${s}\0${f}\0`).join('');
    const snaps = 'tests/e2e/dashboards.spec.ts-snapshots';

    it('allows the dashboard, its baselines, and new or generated files', () => {
      const changes = z(
        ['A', 'dashboards/mix.dashboard.yaml'],
        ['A', `${snaps}/mix--trend-chromium-linux.png`],
        ['A', `${snaps}/mix-chromium-linux.png`],
        ['A', 'src/components/d3/Pareto.tsx'],
        ['M', 'src/components/d3/charts.ts'],
        ['M', 'catalog.json'],
        ['A', 'tests/unit/pareto.test.ts'],
        ['M', 'tests/unit/components.test.ts'],
      );
      expect(protectedChanges(changes, 'mix', ['trend'])).toEqual([]);
    });

    it('owns the baseline of a panel whose id Playwright rewrites in the file name', () => {
      // Playwright replaces `_` (and any other character that is not a letter, digit or `-`).
      const changes = z(
        ['A', `${snaps}/market-session--day-high-chromium-linux.png`],
        ['A', `${snaps}/market-session--price-candles-chromium-linux.png`],
        ['A', `${snaps}/market-session--other-panel-chromium-linux.png`],
      );
      expect(protectedChanges(changes, 'market-session', ['day_high', 'price_candles'])).toEqual([
        `A ${snaps}/market-session--other-panel-chromium-linux.png`,
      ]);
    });

    it('owns only the baselines of its own panels', () => {
      // `mix-chromium-more` is another dashboard's id; `mix--other` is not a panel of this run.
      const changes = z(
        ['M', `${snaps}/mix-chromium-more--trend-chromium-linux.png`],
        ['M', `${snaps}/mix-chromium-more-chromium-linux.png`],
        ['A', `${snaps}/mix--other-chromium-linux.png`],
        ['A', `${snaps}/mix--trend-chromium-darwin.png`],
      );
      expect(protectedChanges(changes, 'mix', ['trend'])).toEqual([
        `M ${snaps}/mix-chromium-more--trend-chromium-linux.png`,
        `M ${snaps}/mix-chromium-more-chromium-linux.png`,
        `A ${snaps}/mix--other-chromium-linux.png`,
      ]);
    });

    it('fails a run that changed a gate, a fixture, a brief or another dashboard', () => {
      const changes = z(
        ['M', 'scripts/lib/specs.ts'],
        ['M', 'tests/e2e/dashboards.spec.ts'],
        ['D', 'tests/unit/transforms.test.ts'],
        ['M', '.claude/hooks/stop-verify.mjs'],
        ['M', 'package.json'],
        ['M', 'pnpm-lock.yaml'],
        ['M', '.gitignore'],
        ['M', '.prettierrc.json'],
        ['M', '.prettierignore'],
        ['M', '.nvmrc'],
        ['M', 'AGENTS.md'],
        ['M', 'public/data/sales_daily.json'],
        ['M', 'briefs/mix.brief.md'],
        ['M', 'dashboards/revenue-overview.dashboard.yaml'],
        ['M', `${snaps}/mix-more--trend-chromium-linux.png`],
        ['M', `${snaps}/revenue-overview-chromium-linux.png`],
        ['M', 'tests/e2e/themes.spec.ts-snapshots/foundations-chromium-linux.png'],
      );
      expect(protectedChanges(changes, 'mix', ['trend'])).toEqual([
        'M scripts/lib/specs.ts',
        'M tests/e2e/dashboards.spec.ts',
        'D tests/unit/transforms.test.ts',
        'M .claude/hooks/stop-verify.mjs',
        'M package.json',
        'M pnpm-lock.yaml',
        'M .gitignore',
        'M .prettierrc.json',
        'M .prettierignore',
        'M .nvmrc',
        'M AGENTS.md',
        'M public/data/sales_daily.json',
        'M briefs/mix.brief.md',
        'M dashboards/revenue-overview.dashboard.yaml',
        `M ${snaps}/mix-more--trend-chromium-linux.png`,
        `M ${snaps}/revenue-overview-chromium-linux.png`,
        'M tests/e2e/themes.spec.ts-snapshots/foundations-chromium-linux.png',
      ]);
    });

    it('fails a new file that adds a gate bypass or another dashboard', () => {
      const changes = z(
        ['A', 'scripts/skip.ts'],
        ['A', 'dashboards/other.dashboard.yaml'],
        ['A', 'public/data/made_up.json'],
      );
      expect(protectedChanges(changes, 'mix', ['trend'])).toEqual([
        'A scripts/skip.ts',
        'A dashboards/other.dashboard.yaml',
        'A public/data/made_up.json',
      ]);
    });
  });

  it('leaves the renderer to the run: a brief cannot require one', () => {
    const { errors } = parseBrief(
      brief('id: mix\ntitle: Mix\ndata: [sales_daily.json]\nexpect: { renderers: [flint] }'),
      'briefs/mix.brief.md',
    );
    expect(errors[0]).toMatch(/Unrecognized key/);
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
    // Zod 4's messages, as validateDashboard reports them.
    expect(
      errorKind("panels.t.renderer: Invalid discriminator value. Expected 'kpi' | 'table'"),
    ).toBe('Invalid discriminator value. Expected … / …');
    expect(
      errorKind('panels.t.kind: Invalid option: expected one of "chart-panel"|"kpi-card"'),
    ).toBe('Invalid option');
    // A missing field and a wrong type stay apart in the report.
    expect(errorKind('title: Invalid input: expected string, received undefined')).toBe(
      'Invalid input, expected string, received undefined',
    );
    expect(errorKind('filters: Invalid input: expected array, received string')).toBe(
      'Invalid input, expected array, received string',
    );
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
      // Not judged while schema errors stopped the compile checks; first compiled with a warning, then switched away.
      {
        panel: 'rank',
        renderer: 'flint',
        firstPass: false,
        attempts: undefined,
        finalValid: false,
        presentAtEnd: false,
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
      invalidAtEnd: 0,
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

  it('marks renamed or deleted panels presentAtEnd: false so invalidAtEnd stays zero', () => {
    const renamed = panelOutcomes([
      {
        ts: '2026-12-01T10:00:00Z',
        file: 'dashboards/x.dashboard.yaml',
        ok: false,
        complete: true,
        panels: { old_id: 'vega-lite', deleted: 'flint', keep: 'kpi' },
        errors: [
          'panels.old_id.spec: bad encoding',
          'panels.deleted.chart: Flint warning (dropped-encoding): dropped',
        ],
      },
      {
        ts: '2026-12-01T10:01:00Z',
        file: 'dashboards/x.dashboard.yaml',
        ok: true,
        complete: true,
        panels: { new_id: 'vega-lite', keep: 'kpi' },
        errors: [],
      },
    ]);
    expect(renamed).toEqual([
      {
        panel: 'old_id',
        renderer: 'vega-lite',
        firstPass: false,
        attempts: undefined,
        finalValid: false,
        presentAtEnd: false,
        errors: ['panels.old_id.spec: bad encoding'],
      },
      {
        panel: 'deleted',
        renderer: 'flint',
        firstPass: false,
        attempts: undefined,
        finalValid: false,
        presentAtEnd: false,
        errors: ['panels.deleted.chart: Flint warning (dropped-encoding): dropped'],
      },
      {
        panel: 'keep',
        renderer: 'kpi',
        firstPass: true,
        attempts: 1,
        finalValid: true,
        errors: [],
      },
      {
        panel: 'new_id',
        renderer: 'vega-lite',
        firstPass: true,
        attempts: 1,
        finalValid: true,
        errors: [],
      },
    ]);
    const stats = rendererStats(renamed);
    expect(stats.find((s) => s.renderer === 'vega-lite')).toMatchObject({
      panels: 2,
      firstPass: 1,
      neverValid: 1,
      invalidAtEnd: 0,
    });
    expect(stats.find((s) => s.renderer === 'flint')).toMatchObject({
      panels: 1,
      neverValid: 1,
      invalidAtEnd: 0,
    });
  });

  it('falls back to the final conclusive event panels when a trailing event has broken YAML', () => {
    const outcomes = panelOutcomes([
      {
        ts: '2026-12-01T10:00:00Z',
        file: 'dashboards/x.dashboard.yaml',
        ok: false,
        complete: true,
        panels: { a: 'flint', b: 'kpi' },
        errors: ['panels.a.chart: bad chart'],
      },
      {
        ts: '2026-12-01T10:01:00Z',
        file: 'dashboards/x.dashboard.yaml',
        ok: true,
        complete: true,
        panels: { a: 'vega-lite', b: 'kpi' },
        errors: [],
      },
      {
        ts: '2026-12-01T10:02:00Z',
        file: 'dashboards/x.dashboard.yaml',
        ok: false,
        complete: false,
        errors: ['(root): YAML parse error'],
      },
    ]);
    expect(outcomes.find((o) => o.panel === 'a' && o.renderer === 'flint')).toMatchObject({
      finalValid: false,
      presentAtEnd: false,
    });
    expect(
      outcomes.find((o) => o.panel === 'a' && o.renderer === 'vega-lite')?.presentAtEnd,
    ).toBeUndefined();
    expect(outcomes.find((o) => o.panel === 'b')?.presentAtEnd).toBeUndefined();
  });
});

describe('factory:report', () => {
  // In-process: spawning `pnpm exec tsx` here took more than vitest's 5 s under load.
  it('renders a row per run and a table per renderer', () => {
    const events = readEvents(readFileSync(join(RUN, 'validation.jsonl'), 'utf8'));
    const out = reportMarkdown([
      {
        runId: 'mix-1',
        brief: 'mix',
        passed: false,
        checks: [{ name: 'pnpm run verify', ok: false }],
        result: { numTurns: 41, costUsd: 2.37 },
        validation: { panels: panelOutcomes(events) },
      },
    ]);
    expect(out).toContain('| mix-1 | S1 | fail | pnpm run verify | – | 41 | $2.37 |');
    expect(out).not.toContain('## Eval findings by rule');
    expect(out).toContain('| S1 | unknown | unknown | 1 | mix | unknown |');
    expect(out).toContain('One setup (S1) and one commit.');
    expect(out).toContain('Passed 0 of 1; total $2.37');
    expect(out).toContain(
      '| flint | 1 | 1 | 0% (0–79%) | 0.0 | 1 | 0 | Flint warning (dropped-encoding) (1) |',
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

  const withSetup = (r: RunFile, model: string, claudeCode: string, gitSha: string): RunFile => ({
    ...r,
    model,
    claudeCode,
    gitSha,
  });

  it('lists the setups it pools and says so when there is more than one', () => {
    const runs = [
      withSetup(run('a-1', 'a', true, 1), 'claude-opus-5-5', '2.1.0 (Claude Code)', 'aaaaaaa1'),
      withSetup(run('a-2', 'a', true, 1), 'claude-opus-5-5', '2.1.0 (Claude Code)', 'bbbbbbb2'),
      {
        ...withSetup(
          run('b-1', 'b', false, 1),
          'claude-sonnet-5-5',
          '2.1.0 (Claude Code)',
          'bbbbbbb2',
        ),
        gitDirty: true,
      },
    ];
    expect(setups(runs).map((s) => [s.id, s.model, s.runs, s.commits])).toEqual([
      ['S1', 'claude-opus-5-5', 2, ['aaaaaaa', 'bbbbbbb']],
      ['S2', 'claude-sonnet-5-5', 1, ['bbbbbbb']],
    ]);
    const out = reportMarkdown(runs, ['a', 'b']);
    expect(out).toContain('| b-1 | S2 | fail |');
    expect(out).toContain(
      '| S1 | claude-opus-5-5 | 2.1.0 (Claude Code) | 2 | a | aaaaaaa, bbbbbbb |',
    );
    expect(out).toContain(
      '| S2 | claude-sonnet-5-5 | 2.1.0 (Claude Code) | 1 | b | bbbbbbb (1 from a dirty tree) |',
    );
    expect(out).toContain('Pooled: these tables mix 3 runs from 2 setups and 2 commits');
    expect(out).toContain('1 run started from uncommitted changes');
    // One setup across commits is still pooled: the harness under test changed between them.
    expect(reportMarkdown(runs.slice(0, 2))).toContain('from 1 setup and 2 commits');
    expect(filterRuns(runs, { model: 'claude-sonnet-5-5' }).map((r) => r.runId)).toEqual(['b-1']);
    expect(filterRuns(runs, { claudeCode: 'unknown' })).toEqual([]);
    expect(filterRuns([run('x-1', 'x', true, 1)], { model: 'unknown' })).toHaveLength(1);
  });

  it('reads agent model front matter from an agents directory and tracks agentModels in setups', () => {
    const dir = mkdtempSync(join(tmpdir(), 'factory-agents-'));
    try {
      writeFileSync(
        join(dir, 'spec-author.md'),
        '---\nname: spec-author\nmodel: sonnet\n---\nBody\n',
      );
      writeFileSync(
        join(dir, 'design-reviewer.md'),
        '---\nname: design-reviewer\nmodel: inherit\n---\n',
      );
      writeFileSync(join(dir, 'no-model.md'), '---\nname: no-model\n---\nBody\n');
      writeFileSync(join(dir, 'not-md.txt'), '---\nmodel: ignored\n---\n');
      expect(readAgentModels(dir)).toEqual({
        'design-reviewer': 'inherit',
        'spec-author': 'sonnet',
      });
      expect(readAgentModels(join(dir, 'missing'))).toEqual({});
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    const r1: RunFile = {
      ...withSetup(
        run('a-1', 'a', true, 1),
        'claude-opus-5-5',
        '2.1.339 (Claude Code)',
        'aaaaaaa1',
      ),
      agentModels: { 'design-reviewer': 'opus', 'spec-author': 'sonnet' },
    };
    const r2: RunFile = {
      ...withSetup(
        run('a-2', 'a', true, 1),
        'claude-opus-5-5',
        '2.1.339 (Claude Code)',
        'bbbbbbb2',
      ),
      agentModels: { 'design-reviewer': 'inherit', 'spec-author': 'sonnet' },
    };
    const r3: RunFile = withSetup(
      run('a-3', 'a', true, 1),
      'claude-opus-5-5',
      '2.1.339 (Claude Code)',
      'bbbbbbb2',
    );
    const sets = setups([r1, r2, r3]);
    expect(sets).toHaveLength(3);
    const md = reportMarkdown([r1, r2, r3], ['a']);
    expect(md).toContain('| a-1 | S3 |');
    expect(md).toContain('| a-2 | S2 |');
    expect(md).toContain('| a-3 | S1 |');
    expect(md).toContain('| S1 | claude-opus-5-5 | 2.1.339 (Claude Code) | 1 | a | bbbbbbb |');
    expect(md).toContain(
      '| S2 | claude-opus-5-5 (design-reviewer=inherit, spec-author=sonnet) | 2.1.339 (Claude Code) | 1 | a | bbbbbbb |',
    );
    expect(md).toContain(
      '| S3 | claude-opus-5-5 (design-reviewer=opus, spec-author=sonnet) | 2.1.339 (Claude Code) | 1 | a | aaaaaaa |',
    );
  });

  it('widens the interval when panels in a run pass or fail together', () => {
    // 10 runs of 2 panels; 7 runs both pass, 3 both fail: 70%, but only 10 independent outcomes.
    const alike = [...Array(7).fill({ k: 2, n: 2 }), ...Array(3).fill({ k: 0, n: 2 })];
    const c = clusteredWilson(alike)!;
    expect(c.runs).toBe(10);
    // The between-run variance implies 9 trials; it never counts fewer than one per run.
    expect(c.effectiveN).toBe(10);
    expect(c.interval).toEqual(wilson(7, 10));
    const panels = wilson(14, 20)!;
    expect(c.interval[0]).toBeLessThan(panels[0]);
    expect(c.interval[1]).toBeGreaterThan(panels[1]);
    // Panels split evenly within every run: no clustering, so no wider than panel-level Wilson.
    const mixed = clusteredWilson(Array(10).fill({ k: 1, n: 2 }))!;
    expect(mixed.effectiveN).toBe(20);
    expect(mixed.interval).toEqual(wilson(10, 20));
    // All valid: the data can't show clustering, so it counts one trial per run.
    expect(clusteredWilson(Array(10).fill({ k: 2, n: 2 }))!.interval).toEqual(wilson(10, 10));
    expect(clusteredWilson([])).toBeUndefined();
    expect(clusteredWilson([{ k: 0, n: 0 }])).toBeUndefined();
  });

  it('counts first passes per run and renderer for the clustered interval', () => {
    const o = (renderer: string, firstPass: boolean) => ({
      panel: 'p',
      renderer,
      firstPass,
      finalValid: true,
      errors: [],
    });
    const r1 = {
      ...run('a-1', 'a', true, 1),
      validation: { panels: [o('vega-lite', true), o('vega-lite', false), o('kpi', true)] },
    };
    const r2 = { ...run('a-2', 'a', true, 1), validation: { panels: [o('vega-lite', true)] } };
    const by = firstPassClusters([r1, r2]);
    expect(by.get('vega-lite')).toEqual([
      { k: 1, n: 2 },
      { k: 1, n: 1 },
    ]);
    expect(by.get('kpi')).toEqual([{ k: 1, n: 1 }]);
    expect(reportMarkdown([r1, r2])).toMatch(/\| vega-lite \| 3 \| 2 \| 67% \(/);
  });

  describe('eval grade of a run (docs/factory/eval.md)', () => {
    const finding = (rule: RuleId, panel: string): Finding => ({
      rule,
      severity: RULES[rule],
      panel,
      evidence: 'evidence',
    });
    const graded = (runId: string, passed: boolean, findings: Finding[]): RunFile => ({
      ...run(runId, 'a', passed, 2),
      eval: runEval(() => findings),
    });

    it('records the findings with their counts; a spec with no blocker passes', () => {
      const found = [finding('choice.dual-axis', 'trend'), finding('text.tooltip-format', 'rank')];
      expect(runEval(() => found)).toEqual({
        pass: false,
        blocker: 1,
        'should-fix': 1,
        nit: 0,
        findings: found,
      });
      expect(runEval(() => [])).toEqual({
        pass: true,
        blocker: 0,
        'should-fix': 0,
        nit: 0,
        findings: [],
      });
    });

    it('records why a spec could not be graded instead of a clean grade', () => {
      expect(runEval(() => 'fixture x.json not found')).toEqual({
        error: 'fixture x.json not found',
      });
      expect(
        runEval(() => {
          throw new Error('boom');
        }),
      ).toEqual({ error: 'boom' });
    });

    it('shows the grade per run as blocker/should-fix/nit, and never changes Result', () => {
      const out = reportMarkdown([
        graded('a-1', true, [finding('choice.dual-axis', 'trend')]),
        graded('a-2', false, [finding('text.tooltip-format', 'rank')]),
        { ...run('a-3', 'a', true, 2), eval: runEval(() => 'does not parse') },
        run('a-4', 'a', true, 2), // recorded before runs were graded
      ]);
      expect(out).toContain('| a-1 | S1 | pass | – | fail (1/0/0) | 20 | $2.00 |');
      expect(out).toContain('| a-2 | S1 | fail | – | pass (0/1/0) | 20 | $2.00 |');
      expect(out).toContain('| a-3 | S1 | pass | – | error | 20 | $2.00 |');
      expect(out).toContain('| a-4 | S1 | pass | – | – | 20 | $2.00 |');
      expect(out).toContain('Passed 3 of 4;');
      expect(out).toContain(
        'Graded 2 of 4 runs: 1 with a blocker; 1 could not be graded; 1 has no eval record.',
      );
    });

    it('rolls findings up per rule: blockers first, then the rule most runs break', () => {
      const runs = [
        graded('a-1', true, [
          finding('text.tooltip-format', 'rank'),
          finding('text.tooltip-format', 'share'),
          finding('text.title-specific', 'rank'),
        ]),
        graded('a-2', true, [
          finding('text.tooltip-format', 'rank'),
          finding('choice.sorted-bars', 'mix'),
          finding('choice.pie-slices', 'mix'),
        ]),
        run('a-3', 'a', true, 2),
      ];
      expect(evalRuleStats(runs)).toEqual([
        { rule: 'choice.pie-slices', severity: 'blocker', findings: 1, runs: 1 },
        { rule: 'text.tooltip-format', severity: 'should-fix', findings: 3, runs: 2 },
        { rule: 'choice.sorted-bars', severity: 'should-fix', findings: 1, runs: 1 },
        { rule: 'text.title-specific', severity: 'nit', findings: 1, runs: 1 },
      ]);
      const out = reportMarkdown(runs);
      expect(out).toContain('## Eval findings by rule');
      expect(out).toContain('| text.tooltip-format | should-fix | 3 | 2 of 2 |');
      expect(out).toContain('| choice.pie-slices | blocker | 1 | 1 of 2 |');
    });

    it('says so when every graded run is clean', () => {
      const out = reportMarkdown([graded('a-1', true, [])]);
      expect(out).toContain('| a-1 | S1 | pass | – | pass (0/0/0) | 20 | $2.00 |');
      expect(out).toContain('No findings in the 1 graded run.');
    });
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
