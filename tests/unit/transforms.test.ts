import { describe, expect, it } from 'vitest';
import {
  aggregate,
  applyFilters,
  distinctValues,
  filterAnnouncement,
  groupAggregate,
  periodStart,
  trendSeries,
} from '../../src/data/transforms';
import { buildPlotlyFigure } from '../../src/renderers/plotlyFigure';
import type { FilterSpec, PlotlyPanel } from '../../src/spec/types';

const rows = [
  { region: 'North', product: 'A', revenue: 10, orders: 1 },
  { region: 'North', product: 'B', revenue: 30, orders: 2 },
  { region: 'South', product: 'A', revenue: 20, orders: 3 },
];

const regionFilter: FilterSpec = {
  id: 'region',
  label: 'Region',
  type: 'multiselect',
  dataset: 'sales',
  field: 'region',
  appliesTo: ['p1'],
};

describe('applyFilters', () => {
  it('filters only panels the filter applies to', () => {
    expect(applyFilters(rows, 'p1', [regionFilter], { region: ['South'] })).toHaveLength(1);
    expect(applyFilters(rows, 'p2', [regionFilter], { region: ['South'] })).toHaveLength(3);
  });
  it('treats an empty selection as no filter', () => {
    expect(applyFilters(rows, 'p1', [regionFilter], { region: [] })).toBe(rows);
  });
});

describe('filterAnnouncement', () => {
  const productFilter: FilterSpec = { ...regionFilter, id: 'product', label: 'Product' };
  it('names the selection in force', () => {
    expect(
      filterAnnouncement(
        [regionFilter, productFilter],
        { region: ['North', 'South'], product: ['A'] },
        0,
      ),
    ).toBe('Filtered by Region: North, South; Product: A.');
  });
  it('counts the panels left empty', () => {
    expect(filterAnnouncement([regionFilter], { region: ['East'] }, 1)).toBe(
      'Filtered by Region: East. 1 panel has no matching data.',
    );
    expect(filterAnnouncement([regionFilter], { region: ['East'] }, 3)).toMatch(/3 panels have/);
  });
  it('says when everything is cleared', () => {
    expect(filterAnnouncement([regionFilter], { region: [] }, 0)).toBe(
      'Filters cleared. Showing all data.',
    );
  });
});

describe('aggregate', () => {
  it.each([
    ['sum', 60],
    ['mean', 20],
    ['min', 10],
    ['max', 30],
    ['count', 3],
  ] as const)('%s', (op, expected) => expect(aggregate(rows, 'revenue', op)).toBe(expected));
  it('distinct', () => expect(aggregate(rows, 'region', 'distinct')).toBe(2));
  it('returns NaN for no numeric values', () => expect(aggregate([], 'revenue', 'sum')).toBeNaN());
});

describe('groupAggregate / distinctValues', () => {
  it('groups and sums', () => {
    expect(groupAggregate(rows, ['product'], 'revenue', 'sum')).toEqual([
      { product: 'A', revenue: 30 },
      { product: 'B', revenue: 30 },
    ]);
  });
  it('sorts distinct values', () =>
    expect(distinctValues(rows, 'region')).toEqual(['North', 'South']));
});

describe('buildPlotlyFigure', () => {
  const panel: PlotlyPanel = {
    title: 't',
    dataset: 'sales',
    kind: 'chart-panel',
    renderer: 'plotly',
    trace: { type: 'bar', x: 'product', y: 'revenue', groupBy: 'region', aggregate: 'sum' },
    layout: {},
  };
  it('creates one trace per group with aggregated values', () => {
    const { data, layout } = buildPlotlyFigure(panel, rows);
    expect(data.map((d) => (d as { name: string }).name)).toEqual(['North', 'South']);
    expect((data[0] as { y: number[] }).y).toEqual([10, 30]);
    expect(layout.showlegend).toBe(true);
  });

  it('labels up to 4 scatter series directly at their rightmost point instead of a legend', () => {
    const scatter: PlotlyPanel = {
      ...panel,
      trace: { type: 'scatter', x: 'orders', y: 'revenue', groupBy: 'region', mode: 'markers' },
    };
    const points = [
      { region: 'North', orders: 1, revenue: 5 },
      { region: 'North', orders: 3, revenue: 7 },
      { region: 'North', orders: 3, revenue: 9 },
      { region: 'South', orders: 2, revenue: 4 },
    ];
    const { layout } = buildPlotlyFigure(scatter, points);
    expect(layout.showlegend).toBe(false);
    expect(layout.annotations?.map((a) => [a.x, a.y, a.text?.endsWith(' North')])).toEqual([
      [3, 9, true],
      [2, 4, false],
    ]);
    const many = ['A', 'B', 'C', 'D', 'E'].map((region) => ({ region, orders: 1, revenue: 1 }));
    expect(buildPlotlyFigure(scatter, many).layout).toMatchObject({ showlegend: true });
    expect(buildPlotlyFigure(scatter, many).layout.annotations).toBeUndefined();
  });

  it('merges axis overrides into the themed axis instead of replacing it', () => {
    const themed = buildPlotlyFigure(panel, rows).layout.yaxis!;
    const { layout } = buildPlotlyFigure(
      { ...panel, layout: { yaxis: { title: { text: 'Revenue' }, tickformat: '$,.0f' } } },
      rows,
    );
    expect(layout.yaxis?.tickformat).toBe('$,.0f');
    expect(layout.yaxis?.title).toEqual({ ...themed.title, text: 'Revenue' });
    expect(layout.yaxis?.gridcolor).toBe(themed.gridcolor);
    expect(layout.xaxis?.title?.text).toBe('product');
  });
});

describe('trendSeries (KPI sparkline)', () => {
  const daily = [
    { date: '2026-01-03', v: 5 },
    { date: '2026-01-01', v: 1 },
    { date: '2026-01-01', v: 2 },
    { date: '2026-01-02', v: 'n/a' },
    { date: null, v: 100 },
    { date: '2026-01-03', v: 4 },
  ];
  it('aggregates per x value in x order, with a gap where a group has no number', () => {
    expect(trendSeries(daily, 'date', 'v', 'sum')).toEqual([3, null, 9]);
    expect(trendSeries(daily, 'date', 'v', 'max')).toEqual([2, null, 5]);
  });
  it('orders numbers numerically, not as strings', () => {
    const rows = [
      { x: 10, v: 1 },
      { x: 9, v: 2 },
      { x: 100, v: 3 },
    ];
    expect(trendSeries(rows, 'x', 'v', 'sum')).toEqual([2, 1, 3]);
  });
  it('counts rows per x, and is empty without rows', () => {
    expect(trendSeries(daily, 'date', 'v', 'count')).toEqual([2, 1, 2]);
    expect(trendSeries([], 'date', 'v', 'sum')).toEqual([]);
  });
  it('bins into whole UTC weeks and drops a partial first or last week', () => {
    // Sat 3 Jan 2026, then Sun 4 – Sat 17 Jan (two full weeks), then Sun 18 Jan alone.
    const days = Array.from({ length: 16 }, (_, i) => ({
      date: new Date(Date.UTC(2026, 0, 3 + i)).toISOString().slice(0, 10),
      v: 1,
    }));
    expect(trendSeries(days, 'date', 'v', 'sum', 'week')).toEqual([7, 7]);
    expect(trendSeries(days, 'date', 'v', 'sum', 'month')).toEqual([16]);
  });
  it('keeps every period when rows are already one per period', () => {
    const weekly = [
      { date: '2026-01-04', v: 1 },
      { date: '2026-01-11', v: 2 },
      { date: '2026-01-18', v: 3 },
    ];
    expect(trendSeries(weekly, 'date', 'v', 'sum', 'week')).toEqual([1, 2, 3]);
  });
});

describe('periodStart', () => {
  const utc = (s: string) => Date.parse(`${s}T12:00:00Z`);
  it('starts weeks on Sunday and splits them at 1 January, like utcyearweek', () => {
    expect(periodStart(utc('2026-04-08'), 'week')).toBe(Date.UTC(2026, 3, 5));
    expect(periodStart(utc('2026-01-02'), 'week')).toBe(Date.UTC(2026, 0, 1));
    expect(periodStart(utc('2026-04-08'), 'month')).toBe(Date.UTC(2026, 3, 1));
  });
});
