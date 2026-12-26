import { describe, expect, it } from 'vitest';
import { rankRows } from '../../src/components/d3/chartRows';
import { RankedBarsProps } from '../../src/components/d3/charts';
import {
  aggregate,
  applyFilters,
  distinctValues,
  filterAnnouncement,
  formatInterval,
  groupAggregate,
  brushToInterval,
  intervalExtent,
  intervalToBrush,
  nextPeriodStart,
  normalizeInterval,
  periodStart,
  sameInterval,
  resolveIntervals,
  type IntervalFilter,
  type Row,
  trendSeries,
} from '../../src/data/transforms';
import { buildPlotlyFigure } from '../../src/renderers/plotlyFigure';
import {
  brushRange,
  buildVegaLiteSpec,
  hideBrushMarks,
  withBrushRange,
} from '../../src/renderers/vegaLiteSpec';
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

describe('interval interactions', () => {
  const day = (s: string) => Date.parse(`${s}T00:00:00Z`);
  const sales: Row[] = [
    { date: '2026-01-02', revenue: 1 }, // week of Thu 1 Jan (split at the year)
    { date: '2026-01-05', revenue: 2 }, // week of Sun 4 Jan
    { date: '2026-01-10', revenue: 4 }, // week of Sun 4 Jan
    { date: '2026-01-13', revenue: 8 }, // week of Sun 11 Jan
    { date: null, revenue: 16 },
  ];
  const weeks: IntervalFilter = {
    id: 'weeks',
    label: 'Weeks',
    field: 'date',
    fieldType: 'temporal',
    unit: 'week',
    source: 'trend',
    dataset: 'sales',
    appliesTo: ['p1'],
  };
  const revenue = (rs: Row[]) => rs.map((r) => r.revenue);

  it('keeps rows whose period start lies in the range, as a Vega-Lite brush tests them', () => {
    // A brush from Wed 7 Jan covers the week of 11 Jan's point but not the week of 4 Jan's.
    const state = { weeks: { from: day('2026-01-07'), to: day('2026-01-20') } };
    expect(revenue(applyFilters(sales, 'p1', [], state, [weeks]))).toEqual([8]);
    expect(applyFilters(sales, 'p2', [], state, [weeks])).toBe(sales);
  });
  it('floors typed bounds to whole periods, in order', () => {
    const typed = normalizeInterval({ from: day('2026-01-13'), to: day('2026-01-07') }, 'week');
    expect(typed).toEqual({ from: day('2026-01-04'), to: day('2026-01-11') });
    expect(revenue(applyFilters(sales, 'p1', [], { weeks: typed }, [weeks]))).toEqual([2, 4, 8]);
    expect(normalizeInterval({ from: 9, to: 3 })).toEqual({ from: 3, to: 9 });
  });
  it('combines with filters and ignores a filter id that holds a range', () => {
    const rows = sales.map((r, i) => ({ ...r, region: i % 2 ? 'North' : 'South' }));
    const state = { region: ['North'], weeks: { from: day('2026-01-04'), to: day('2026-01-04') } };
    expect(revenue(applyFilters(rows, 'p1', [regionFilter], state, [weeks]))).toEqual([2]);
  });
  it('reports the extent of the floored values, skipping missing ones', () => {
    expect(intervalExtent(sales, weeks)).toEqual([day('2026-01-01'), day('2026-01-11')]);
    expect(intervalExtent([], weeks)).toBeUndefined();
  });
  it('reads year-only temporal values as Vega does, so a brush over years keeps them', () => {
    const years: Row[] = [{ year: '2024' }, { year: '2025' }, { year: '2026' }];
    const byYear: IntervalFilter = { ...weeks, field: 'year', unit: undefined };
    const state = { weeks: { from: Date.UTC(2025, 0, 1), to: Date.UTC(2026, 0, 1) } };
    expect(applyFilters(years, 'p1', [], state, [byYear]).map((r) => r.year)).toEqual([
      '2025',
      '2026',
    ]);
    expect(intervalExtent(years, byYear)).toEqual([Date.UTC(2024, 0, 1), Date.UTC(2026, 0, 1)]);
  });
  it('resolves the period from the source x timeUnit', () => {
    const spec = {
      datasets: { sales: { source: 'fixture', path: 'x.json', fields: { date: 'temporal' } } },
      panels: {
        trend: {
          title: 't',
          kind: 'chart-panel',
          dataset: 'sales',
          renderer: 'vega-lite',
          spec: { mark: 'line', encoding: { x: { field: 'date', timeUnit: 'utcyearmonth' } } },
        },
      },
      interactions: [
        {
          id: 'm',
          label: 'Months',
          type: 'interval',
          source: 'trend',
          field: 'date',
          appliesTo: ['p'],
        },
      ],
    } as unknown as Parameters<typeof resolveIntervals>[0];
    expect(resolveIntervals(spec)).toEqual([
      expect.objectContaining({ id: 'm', unit: 'month', fieldType: 'temporal', dataset: 'sales' }),
    ]);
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
  it('names an active range with readable bounds', () => {
    const weeks = { id: 'weeks', label: 'Weeks', fieldType: 'temporal' } as IntervalFilter;
    const state = { weeks: { from: Date.UTC(2026, 0, 4), to: Date.UTC(2026, 1, 1) } };
    expect(filterAnnouncement([regionFilter], state, 0, [weeks])).toBe(
      'Filtered by Weeks: 4 Jan 2026 – 1 Feb 2026.',
    );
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
  it('skips null and blank cells, as Vega-Lite does', () => {
    const blanks = [{ v: 10 }, { v: 20 }, { v: null }, { v: '' }];
    expect(aggregate(blanks, 'v', 'mean')).toBe(15);
    expect(aggregate(blanks, 'v', 'min')).toBe(10);
  });
  it('skips text, whitespace and booleans, and reads numeric strings', () => {
    expect(aggregate([{ v: 10 }, { v: 'n/a' }, { v: 5 }], 'v', 'sum')).toBe(15);
    expect(aggregate([{ v: ' ' }, { v: false }, { v: '7' }], 'v', 'sum')).toBe(7);
  });
  it('returns NaN (no data) when every value is missing', () =>
    expect(aggregate([{ v: null }, { v: null }], 'v', 'sum')).toBeNaN());
  it('keeps real zeros', () => {
    expect(aggregate([{ v: 0 }, { v: 4 }, { v: null }], 'v', 'min')).toBe(0);
    expect(aggregate([{ v: 0 }, { v: 4 }, { v: '' }], 'v', 'mean')).toBe(2);
  });
  it('takes min and max of large inputs', () => {
    const many = Array.from({ length: 200_000 }, (_, i) => ({ v: i }));
    expect(aggregate(many, 'v', 'min')).toBe(0);
    expect(aggregate(many, 'v', 'max')).toBe(199_999);
  });
  it('does not count a missing value as distinct', () =>
    expect(aggregate([{ p: 'A' }, { p: null }, {}, { p: 'A' }], 'p', 'distinct')).toBe(1));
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
  it('sorts numeric filter options as numbers', () =>
    expect(distinctValues([{ n: '10' }, { n: '9' }, { n: '2' }], 'n')).toEqual(['2', '9', '10']));
  it('ranks bars without letting a null row lower a category', () => {
    const data = [
      { k: 'A', v: 10 },
      { k: 'A', v: null },
      { k: 'B', v: 8 },
      { k: 'C', v: null },
    ];
    const props = RankedBarsProps.parse({ category: 'k', value: 'v', aggregate: 'mean' });
    expect(rankRows(data, props)).toEqual([
      { key: 'A', value: 10 },
      { key: 'B', value: 8 },
    ]);
  });
});

describe('formatInterval', () => {
  it('groups the digits of a quantitative range', () =>
    expect(formatInterval({ from: 1234567, to: 2345678 }, { fieldType: 'quantitative' })).toBe(
      '1,234,567 – 2,345,678',
    ));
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

  it('keeps every row in its own group, in row order, with the series sorted by name', () => {
    const scatter: PlotlyPanel = {
      ...panel,
      trace: { type: 'scatter', x: 'orders', y: 'revenue', groupBy: 'region', mode: 'markers' },
    };
    const interleaved = [
      { region: 'West', orders: 3, revenue: 30 },
      { region: 'East', orders: 9, revenue: 90 },
      { region: 'West', orders: 1, revenue: 10 },
      { region: null, orders: 5, revenue: 50 },
      { region: 'East', orders: 2, revenue: 20 },
      { region: 'West', orders: 3, revenue: 30 },
    ];
    const { data } = buildPlotlyFigure(scatter, interleaved);
    expect(data).toMatchObject([
      { name: 'East', x: [9, 2], y: [90, 20] },
      { name: 'null', x: [5], y: [50] },
      { name: 'West', x: [3, 1, 3], y: [30, 10, 30] },
    ]);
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
  it('leaves a gap, not 0, where every value in a group is missing', () => {
    const gaps = [
      { date: '2026-01-01', v: 5 },
      { date: '2026-01-02', v: null },
      { date: '2026-01-02', v: '' },
      { date: '2026-01-03', v: 7 },
    ];
    expect(trendSeries(gaps, 'date', 'v', 'sum')).toEqual([5, null, 7]);
  });

  const everyDay = (from: string, to: string) => {
    const out: Row[] = [];
    for (let t = Date.parse(from); t <= Date.parse(to); t += 86_400_000)
      out.push({ date: new Date(t).toISOString().slice(0, 10), v: 1 });
    return out;
  };
  it('keeps complete edge months of any length and drops a partial one', () => {
    const month = (from: string, to: string) =>
      trendSeries(everyDay(from, to), 'date', 'v', 'sum', 'month');
    expect(month('2026-01-01', '2026-04-30')).toEqual([31, 28, 31, 30]);
    expect(month('2026-02-01', '2026-04-30')).toEqual([28, 31, 30]);
    expect(month('2026-01-15', '2026-04-30')).toEqual([28, 31, 30]);
  });
  it('keeps the edge weeks of weekday-only data', () => {
    // Mon 5 – Fri 23 Jan 2026 without weekends: three five-day weeks.
    const weekdays = everyDay('2026-01-05', '2026-01-23').filter(
      (r) => ![0, 6].includes(new Date(`${String(r.date)}T00:00:00Z`).getUTCDay()),
    );
    expect(trendSeries(weekdays, 'date', 'v', 'sum', 'week')).toEqual([5, 5, 5]);
  });
  it('reads year-only dates as dates when binning', () => {
    const years = [
      { date: '2025', v: 1 },
      { date: '2026', v: 2 },
    ];
    expect(trendSeries(years, 'date', 'v', 'sum', 'month')).toEqual([1, 2]);
  });
});

describe('periodStart', () => {
  const utc = (s: string) => Date.parse(`${s}T12:00:00Z`);
  it('starts weeks on Sunday and splits them at 1 January, like utcyearweek', () => {
    expect(periodStart(utc('2026-04-08'), 'week')).toBe(Date.UTC(2026, 3, 5));
    expect(periodStart(utc('2026-01-02'), 'week')).toBe(Date.UTC(2026, 0, 1));
    expect(periodStart(utc('2026-04-08'), 'month')).toBe(Date.UTC(2026, 3, 1));
    expect(periodStart(utc('2026-04-08'), 'day')).toBe(Date.UTC(2026, 3, 8));
  });
});

describe('brushing (docs/interactions/lld.md §4)', () => {
  const day = (iso: string) => Date.parse(`${iso}T00:00:00Z`);

  it('finds the next UTC period, ending weeks at 1 January', () => {
    expect(nextPeriodStart(day('2026-05-06'), 'week')).toBe(day('2026-05-10'));
    expect(nextPeriodStart(day('2026-12-29'), 'week')).toBe(day('2027-01-01'));
    expect(nextPeriodStart(day('2027-01-01'), 'week')).toBe(day('2027-01-03'));
    expect(nextPeriodStart(day('2026-01-31') + 5, 'month')).toBe(day('2026-02-01'));
    expect(nextPeriodStart(day('2026-05-06') + 9, 'day')).toBe(day('2026-05-07'));
  });

  it('turns a brushed range into the periods it covers', () => {
    // 6 May (Wed) to 30 May (Sat): week starts 10, 17 and 24 May lie inside.
    const brushed = [day('2026-05-06') + 3_600_000, day('2026-05-30')] as const;
    expect(brushToInterval(brushed, 'week')).toEqual({
      from: day('2026-05-10'),
      to: day('2026-05-24'),
    });
    // Dragged right to left, and starting exactly on a period start.
    expect(brushToInterval([day('2026-05-24'), day('2026-05-10')], 'week')).toEqual({
      from: day('2026-05-10'),
      to: day('2026-05-24'),
    });
    // Between two points: nothing selected.
    expect(brushToInterval([day('2026-05-11'), day('2026-05-15')], 'week')).toBeUndefined();
    // No period: the range as brushed.
    expect(brushToInterval([7, 3])).toEqual({ from: 3, to: 7 });
    expect(brushToInterval([NaN, 3])).toBeUndefined();
  });

  it('draws an interval halfway to its neighbours, and round-trips', () => {
    const v = { from: day('2026-05-10'), to: day('2026-05-17') };
    const [lo, hi] = intervalToBrush(v, 'week');
    expect(lo).toBe(day('2026-05-06') + 12 * 3_600_000);
    expect(hi).toBe(day('2026-05-20') + 12 * 3_600_000);
    expect(brushToInterval([lo, hi], 'week')).toEqual(v);
    expect(intervalToBrush({ from: 3, to: 7 })).toEqual([3, 7]);
  });

  it('compares ranges by value', () => {
    expect(sameInterval(undefined, undefined)).toBe(true);
    expect(sameInterval({ from: 1, to: 2 }, { from: 1, to: 2 })).toBe(true);
    expect(sameInterval({ from: 1, to: 2 }, undefined)).toBe(false);
    expect(sameInterval({ from: 1, to: 2 }, { from: 1, to: 3 })).toBe(false);
  });

  it('adds the brush param to a source panel, and draws a range into it', () => {
    const panel = {
      title: 'Trend',
      dataset: 'sales',
      kind: 'chart-panel',
      renderer: 'vega-lite',
      spec: {
        mark: 'line',
        encoding: {
          x: { field: 'date', type: 'temporal' },
          y: { field: 'v', type: 'quantitative' },
        },
      },
    } as const;
    const plain = buildVegaLiteSpec(panel, []);
    expect('params' in plain).toBe(false);
    const spec = buildVegaLiteSpec(panel, [], 'light', 'weeks');
    expect((spec as { params: unknown[] }).params).toEqual([
      { name: 'weeks', select: { type: 'interval', encodings: ['x'], zoom: false } },
    ]);
    const drawn = withBrushRange(spec, 'weeks', [1, 2]) as { params: { value: unknown }[] };
    expect(drawn.params[0]!.value).toEqual({ x: [1, 2] });
    expect(withBrushRange(spec, 'weeks', undefined)).toBe(spec);
    expect(withBrushRange(plain, 'weeks', [1, 2])).toBe(plain);
  });

  it('hides the compiled brush marks from assistive technology', () => {
    const vg = {
      marks: [
        { name: 'weeks_brush_bg', type: 'rect' },
        { name: 'layer', type: 'group', marks: [{ name: 'weeks_brush', type: 'rect' }] },
        { name: 'marks', type: 'line' },
      ],
    };
    const out = hideBrushMarks(vg, 'weeks');
    expect(out.marks).toEqual([
      { name: 'weeks_brush_bg', type: 'rect', aria: false },
      { name: 'layer', type: 'group', marks: [{ name: 'weeks_brush', type: 'rect', aria: false }] },
      { name: 'marks', type: 'line' },
    ]);
    expect(vg.marks[0]).not.toHaveProperty('aria');
  });

  it('reads the range from a selection signal', () => {
    expect(brushRange({ utcyearweek_date: [new Date(5), new Date(9)] })).toEqual([5, 9]);
    expect(brushRange({ x: [1, 2] })).toEqual([1, 2]);
    expect(brushRange({})).toBeUndefined();
    expect(brushRange(null)).toBeUndefined();
    expect(brushRange({ x: ['a', 'b'] })).toBeUndefined();
  });
});
