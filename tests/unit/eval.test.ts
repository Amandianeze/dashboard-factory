/** Eval rubric grader (docs/factory/eval.md): each rule fires on a bad spec and stays quiet on a good one. */
import { describe, expect, it } from 'vitest';
import { diffFindings, reportMarkdown, uncoveredRules } from '../../scripts/eval/cli';
import { gradeSpec, summarize, type Finding } from '../../scripts/eval/grade';
import type { Row } from '../../src/data/transforms';
import { DashboardSpec } from '../../src/spec/schema';

type Panels = Record<string, Record<string, unknown>>;

/** One panel per full-width row, in the order given, unless `rows` lays them out. */
function dash(panels: Panels, opts: { rows?: string[][]; filters?: unknown[] } = {}) {
  const rows = opts.rows ?? Object.keys(panels).map((id) => [id]);
  return DashboardSpec.parse({
    version: 1,
    id: 'case',
    title: 'Case',
    datasets: {
      sales: {
        source: 'fixture',
        path: 'sales.json',
        fields: {
          date: 'temporal',
          region: 'nominal',
          product: 'nominal',
          day: 'nominal',
          revenue: 'quantitative',
        },
      },
      other: { source: 'fixture', path: 'other.json', fields: { v: 'quantitative' } },
    },
    filters: opts.filters ?? [],
    layout: {
      rows: rows.map((cells) => ({
        cells: cells.map((panel) => ({ panel, span: Math.floor(12 / cells.length) })),
      })),
    },
    panels,
  });
}

/** 4 regions, 3 products, 10 days. */
const DATA: Record<string, Row[]> = {
  sales: Array.from({ length: 40 }, (_, i) => ({
    date: `2026-01-${String((i % 10) + 1).padStart(2, '0')}`,
    region: ['north', 'south', 'east', 'west'][i % 4]!,
    product: ['a', 'b', 'c'][i % 3]!,
    day: `d${i % 10}`,
    revenue: i * 10,
  })),
  other: [{ v: 1 }],
};

const vl = (spec: Record<string, unknown>, title = 'Revenue by region') => ({
  title,
  kind: 'chart-panel',
  renderer: 'vega-lite',
  dataset: 'sales',
  spec,
});
const kpi = (title = 'Revenue') => ({
  title,
  kind: 'kpi-card',
  renderer: 'kpi',
  dataset: 'sales',
  field: 'revenue',
  aggregate: 'sum',
});
const bar = (x: Record<string, unknown>, y: Record<string, unknown>) =>
  vl({ mark: 'bar', encoding: { x, y } });
const REV = { field: 'revenue', type: 'quantitative', aggregate: 'sum' };

const ids = (f: Finding[]) => f.map((x) => `${x.rule}@${x.panel}`).sort();
const grade = (panels: Panels, opts?: Parameters<typeof dash>[1]) =>
  ids(gradeSpec(dash(panels, opts), DATA));

describe('choice.pie-slices', () => {
  const arc = (color: string) =>
    vl({ mark: 'arc', encoding: { theta: REV, color: { field: color, type: 'nominal' } } });
  it('fires on more than 3 slices', () => {
    expect(grade({ p: arc('region') })).toEqual(['choice.pie-slices@p']);
  });
  it('allows 3 slices', () => {
    expect(grade({ p: arc('product') })).toEqual([]);
  });
  it('fires on a Flint pie with more than 3 slices', () => {
    const flint = {
      title: 'Revenue by region',
      kind: 'chart-panel',
      renderer: 'flint',
      dataset: 'sales',
      chart: { chartType: 'Pie Chart', encodings: { theta: 'revenue', color: 'region' } },
    };
    expect(grade({ p: flint })).toEqual(['choice.pie-slices@p']);
  });
});

describe('choice.dual-axis', () => {
  const layered = (resolve?: unknown) =>
    vl({
      encoding: { x: { field: 'date', type: 'temporal', timeUnit: 'utcyearweek' } },
      layer: [
        { mark: 'line', encoding: { y: REV } },
        { mark: 'line', encoding: { y: { ...REV, aggregate: 'mean' } } },
      ],
      ...(resolve ? { resolve } : {}),
    });
  it('fires on independent y scales', () => {
    expect(grade({ p: layered({ scale: { y: 'independent' } }) })).toEqual(['choice.dual-axis@p']);
  });
  it('allows a shared y scale', () => {
    expect(grade({ p: layered() })).toEqual([]);
  });
});

describe('choice.bar-zero', () => {
  const x = { field: 'region', type: 'nominal', sort: '-y' };
  it('fires on scale.zero: false', () => {
    expect(grade({ p: bar(x, { ...REV, scale: { zero: false } }) })).toEqual(['choice.bar-zero@p']);
  });
  it('fires on a domain that excludes 0', () => {
    expect(grade({ p: bar(x, { ...REV, scale: { domain: [10, 100] } }) })).toEqual([
      'choice.bar-zero@p',
    ]);
  });
  it('allows a domain from 0 and the default scale', () => {
    expect(grade({ p: bar(x, { ...REV, scale: { domain: [0, 100] } }) })).toEqual([]);
    expect(grade({ p: bar(x, REV) })).toEqual([]);
  });
  it('allows a range bar, whose length is x2 minus x', () => {
    const low = { field: 'revenue', type: 'quantitative', scale: { zero: false } };
    const y = { field: 'region', type: 'nominal', sort: '-x' };
    const range = (x2: Record<string, unknown>) => vl({ mark: 'bar', encoding: { y, x: low, x2 } });
    expect(grade({ p: range({ field: 'revenue' }) })).toEqual([]);
    // A constant end is a truncated baseline, not a range.
    expect(grade({ p: range({ datum: 10 }) })).toEqual(['choice.bar-zero@p']);
  });
  it('ignores lines', () => {
    expect(
      grade({
        p: vl({
          mark: 'line',
          encoding: {
            x: { field: 'region', type: 'nominal' },
            y: { ...REV, scale: { zero: false } },
          },
        }),
      }),
    ).toEqual([]);
  });
});

describe('choice.sorted-bars', () => {
  it('fires on a nominal bar axis with no sort', () => {
    expect(grade({ p: bar({ field: 'region', type: 'nominal' }, REV) })).toEqual([
      'choice.sorted-bars@p',
    ]);
  });
  it('allows sorted, ordinal and temporal axes', () => {
    expect(grade({ p: bar({ field: 'region', type: 'nominal', sort: '-y' }, REV) })).toEqual([]);
    expect(grade({ p: bar({ field: 'region', type: 'ordinal' }, REV) })).toEqual([]);
    expect(
      grade({ p: bar({ field: 'date', type: 'temporal', timeUnit: 'utcyearweek' }, REV) }),
    ).toEqual([]);
  });
  it('reads the encoding a layer inherits', () => {
    const p = vl({
      encoding: { y: { field: 'region', type: 'nominal' }, x: REV },
      layer: [{ mark: 'bar' }, { mark: { type: 'text', dx: 4 } }],
    });
    expect(grade({ p })).toEqual(['choice.sorted-bars@p']);
  });
});

describe('encoding.max-series', () => {
  const line = (color: string) =>
    vl({
      mark: 'line',
      encoding: {
        x: { field: 'date', type: 'temporal', timeUnit: 'utcyearmonthdate' },
        y: REV,
        color: { field: color, type: 'nominal' },
      },
    });
  it('fires on more than 8 coloured series', () => {
    expect(grade({ p: line('day') })).toEqual(['encoding.max-series@p']);
  });
  it('allows 8 or fewer', () => {
    expect(grade({ p: line('region') })).toEqual([]);
  });
  it('skips fields a transform derives', () => {
    const p = vl({
      transform: [{ calculate: 'datum.day', as: 'label' }],
      mark: 'line',
      encoding: {
        x: { field: 'date', type: 'temporal' },
        y: REV,
        color: { field: 'label', type: 'nominal' },
      },
    });
    expect(grade({ p })).toEqual([]);
  });
  it('fires on a Plotly groupBy with more than 8 groups', () => {
    const p = {
      title: 'Revenue by day',
      kind: 'chart-panel',
      renderer: 'plotly',
      dataset: 'sales',
      trace: { type: 'scatter', x: 'date', y: 'revenue', groupBy: 'day' },
    };
    expect(grade({ p })).toEqual(['encoding.max-series@p']);
  });
});

describe('encoding.utc-time', () => {
  const line = (spec: Record<string, unknown>) =>
    vl({ mark: 'line', encoding: { y: REV }, ...spec });
  it('fires on a local time unit in an encoding', () => {
    expect(
      grade({
        p: line({
          encoding: { x: { field: 'date', type: 'temporal', timeUnit: 'yearweek' }, y: REV },
        }),
      }),
    ).toEqual(['encoding.utc-time@p']);
  });
  it('fires on a local time unit in a transform', () => {
    expect(
      grade({
        p: line({
          transform: [{ timeUnit: 'yearmonth', field: 'date', as: 'month' }],
          encoding: { x: { field: 'month', type: 'temporal' }, y: REV },
        }),
      }),
    ).toEqual(['encoding.utc-time@p']);
  });
  it('allows utc units', () => {
    expect(
      grade({
        p: line({
          encoding: { x: { field: 'date', type: 'temporal', timeUnit: 'utcyearweek' }, y: REV },
        }),
      }),
    ).toEqual([]);
  });
});

describe('text.tooltip-format', () => {
  const withTooltip = (tooltip: unknown) =>
    vl({
      mark: 'line',
      encoding: {
        x: { field: 'date', type: 'temporal', timeUnit: 'utcyearweek' },
        y: REV,
        tooltip,
      },
    });
  it('fires on an unformatted quantitative tooltip', () => {
    expect(grade({ p: withTooltip([{ field: 'region', type: 'nominal' }, REV]) })).toEqual([
      'text.tooltip-format@p',
    ]);
    expect(grade({ p: withTooltip(REV) })).toEqual(['text.tooltip-format@p']);
  });
  it('allows formatted numbers and non-quantitative fields', () => {
    expect(
      grade({
        p: withTooltip([
          { field: 'region', type: 'nominal' },
          { ...REV, format: '$,.0f' },
        ]),
      }),
    ).toEqual([]);
  });
  it('finds tooltips in nested layers', () => {
    const p = vl({
      encoding: { x: { field: 'date', type: 'temporal', timeUnit: 'utcyearweek' }, y: REV },
      layer: [{ layer: [{ mark: 'line', encoding: { tooltip: [REV] } }] }],
    });
    expect(grade({ p })).toEqual(['text.tooltip-format@p']);
  });
});

describe('text.title-specific', () => {
  const titled = (title: string) =>
    vl(
      {
        mark: 'line',
        encoding: { x: { field: 'date', type: 'temporal', timeUnit: 'utcyearweek' }, y: REV },
      },
      title,
    );
  it('fires on a generic title', () => {
    expect(grade({ p: titled('Revenue chart') })).toEqual(['text.title-specific@p']);
  });
  it('allows a title that says what is shown', () => {
    expect(grade({ p: titled('Weekly revenue by region') })).toEqual([]);
  });
});

describe('layout rules', () => {
  const chart = vl({
    mark: 'line',
    encoding: { x: { field: 'date', type: 'temporal', timeUnit: 'utcyearweek' }, y: REV },
  });
  it('layout.kpis-first fires on a KPI below a chart', () => {
    expect(grade({ c: chart, k: kpi() })).toEqual(['layout.kpis-first@k']);
    expect(grade({ k: kpi(), c: chart })).toEqual([]);
  });
  it('layout.kpi-row-max fires on 4 KPIs in a row', () => {
    const four = { a: kpi('A'), b: kpi('B'), c: kpi('C'), d: kpi('D') };
    expect(grade(four, { rows: [['a', 'b', 'c', 'd']] })).toEqual(['layout.kpi-row-max@dashboard']);
    expect(grade(four, { rows: [['a', 'b', 'c'], ['d']] })).toEqual([]);
  });
  it('layout.panel-count fires on more than 8 panels', () => {
    const many = (n: number): Panels =>
      Object.fromEntries(Array.from({ length: n }, (_, i) => [`p${i}`, chart]));
    expect(grade(many(9))).toEqual(['layout.panel-count@dashboard']);
    expect(grade(many(8))).toEqual([]);
  });
});

describe('filters.applies-to-all', () => {
  const chart = vl({
    mark: 'line',
    encoding: { x: { field: 'date', type: 'temporal', timeUnit: 'utcyearweek' }, y: REV },
  });
  const other = {
    title: 'Total',
    kind: 'kpi-card',
    renderer: 'kpi',
    dataset: 'other',
    field: 'v',
    aggregate: 'sum',
  };
  const filter = (appliesTo: string[]) => ({
    id: 'region',
    label: 'Region',
    type: 'multiselect',
    dataset: 'sales',
    field: 'region',
    appliesTo,
  });
  it('fires on a panel the filter leaves out', () => {
    expect(grade({ o: other, a: chart, b: chart }, { filters: [filter(['a'])] })).toEqual([
      'filters.applies-to-all@b',
    ]);
  });
  it('allows a filter that lists every panel on its dataset', () => {
    expect(grade({ o: other, a: chart, b: chart }, { filters: [filter(['a', 'b'])] })).toEqual([]);
  });
});

describe('tokens.no-config', () => {
  it('fires on a config override', () => {
    const p = vl({
      mark: 'line',
      encoding: { x: { field: 'date', type: 'temporal', timeUnit: 'utcyearweek' }, y: REV },
      config: { font: 'Comic Sans MS' },
    });
    expect(grade({ p })).toEqual(['tokens.no-config@p']);
  });
});

describe('summarize', () => {
  it('passes with no blockers and counts each severity', () => {
    const f = (severity: Finding['severity']): Finding => ({
      rule: 'text.title-specific',
      severity,
      panel: 'p',
      evidence: '',
    });
    expect(summarize([f('nit'), f('should-fix')])).toEqual({
      pass: true,
      blocker: 0,
      'should-fix': 1,
      nit: 1,
    });
    expect(summarize([f('blocker')]).pass).toBe(false);
  });
});

describe('golden comparison and report', () => {
  const finding = (rule: Finding['rule'], panel: string): Finding => ({
    rule,
    severity: 'should-fix',
    panel,
    evidence: 'spec.encoding',
  });

  it('diffFindings lists missing and extra findings', () => {
    const got = [finding('choice.sorted-bars', 'a'), finding('tokens.no-config', 'b')];
    expect(diffFindings(['choice.sorted-bars@a', 'text.title-specific@c'], got)).toEqual({
      missing: ['text.title-specific@c'],
      extra: ['tokens.no-config@b'],
    });
    expect(diffFindings(['tokens.no-config@b', 'choice.sorted-bars@a'], got)).toEqual({
      missing: [],
      extra: [],
    });
  });

  it('uncoveredRules names rules no golden case fires', () => {
    expect(uncoveredRules([['choice.sorted-bars@a']])).toContain('tokens.no-config');
    expect(uncoveredRules([['choice.sorted-bars@a']])).not.toContain('choice.sorted-bars');
  });

  it('reportMarkdown shows the verdict, counts and each finding', () => {
    const md = reportMarkdown([
      { file: 'dashboards/x.dashboard.yaml', findings: [finding('choice.sorted-bars', 'a')] },
    ]);
    expect(md).toContain('dashboards/x.dashboard.yaml: pass (0 blocker, 1 should-fix, 0 nit)');
    expect(md).toContain('| should-fix | choice.sorted-bars | a | spec.encoding |');
  });
});
