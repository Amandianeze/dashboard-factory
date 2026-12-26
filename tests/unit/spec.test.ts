import { copyFileSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'yaml';
import { describe, expect, it } from 'vitest';
import { checkSpecFile, designDonts, listSpecFiles, loadFixture } from '../../scripts/lib/specs';
import type { Row } from '../../src/data/transforms';
import { parseDashboardYaml, validateDashboard } from '../../src/spec/validate';

const files = listSpecFiles();
const example = () =>
  parse(
    readFileSync(
      files.find((f) => f.includes('revenue-overview'))!,
      'utf8',
    ),
  );
const errorsFor = (spec: unknown) => {
  const r = validateDashboard(spec);
  return r.ok ? [] : r.errors;
};

describe('cross-reference validation', () => {
  it('rejects a KPI trend on an undeclared or unordered field', () => {
    const s = example();
    s.panels.revenue_total.trend = { x: 'week' };
    expect(errorsFor(s).join('\n')).toMatch(/field "week" is not declared/);
    s.panels.revenue_total.trend = { x: 'region' };
    expect(errorsFor(s).join('\n')).toMatch(/trend x "region" must be temporal or quantitative/);
    s.panels.revenue_total.trend = { x: 'orders', timeUnit: 'week' };
    expect(errorsFor(s).join('\n')).toMatch(/timeUnit "week" needs a temporal x/);
  });

  it('rejects a layout cell pointing at an unknown panel', () => {
    const s = example();
    s.layout.rows[0].cells.push({ panel: 'ghost', span: 1 });
    expect(errorsFor(s).join('\n')).toMatch(/unknown panel "ghost"/);
  });

  it('rejects a panel that is never placed', () => {
    const s = example();
    s.panels.orphan = { ...s.panels.orders_total, title: 'Orphan' };
    expect(errorsFor(s).join('\n')).toMatch(/"orphan" is not placed/);
  });

  it('rejects Vega-Lite encodings on undeclared fields', () => {
    const s = example();
    s.panels.trend.spec.encoding.color.field = 'segment';
    expect(errorsFor(s).join('\n')).toMatch(/field "segment" is not declared/);
  });

  it('rejects inline data in Vega-Lite panels', () => {
    const s = example();
    s.panels.trend.spec.data = { values: [] };
    expect(errorsFor(s).join('\n')).toMatch(/omit `data`/);
  });

  it('rejects unknown D3 components and bad props', () => {
    const s = example();
    s.panels.by_product.component = 'Sankey';
    expect(errorsFor(s).join('\n')).toMatch(/unknown D3 chart "Sankey"/);
    const t = example();
    t.panels.by_product.props.value = 'profit';
    expect(errorsFor(t).join('\n')).toMatch(/props.value: field "profit"/);
  });

  it('rejects rows wider than 12 columns', () => {
    const s = example();
    s.layout.rows[0].cells[0].span = 8;
    expect(errorsFor(s).join('\n')).toMatch(/row spans must total 12 or less/);
  });

  it('still reports the other errors when a span is not a whole number', () => {
    const s = example();
    s.layout.rows[0].cells[0].span = 6.5;
    s.layout.rows[0].cells.push({ panel: 'nope', span: 12 });
    const errors = errorsFor(s).join('\n');
    expect(errors).toMatch(/cells\.0\.span: expected a whole number/);
    expect(errors).toMatch(/row spans must total 12 or less/);
    expect(errors).toMatch(/unknown panel "nope"/);
  });

  it('rejects a span that is a hair below a whole number', () => {
    const s = example();
    s.layout.rows[0].cells[0].span = 3.999999999999999;
    expect(errorsFor(s).join('\n')).toMatch(/cells\.0\.span: expected a whole number/);
  });

  it('rejects invalid d3-format specifiers (e.g. an unquoted "$, .0f" in flow YAML)', () => {
    const s = example();
    s.panels.revenue_total.format = '$, .0f';
    expect(errorsFor(s).join('\n')).toMatch(/invalid d3-format specifier/);
  });

  it('rejects sum over a non-quantitative field', () => {
    const s = example();
    s.panels.revenue_total.field = 'region';
    expect(errorsFor(s).join('\n')).toMatch(/needs a quantitative field/);
  });

  describe('interactions', () => {
    const withInteraction = (patch: Record<string, unknown> = {}) => {
      const s = example();
      s.interactions = [{ ...s.interactions[0], ...patch }];
      return s;
    };
    const errs = (s: unknown) => errorsFor(s).join('\n');

    it('rejects an id shared with a filter', () => {
      expect(errs(withInteraction({ id: 'region' }))).toMatch(
        /duplicate filter or interaction id "region"/,
      );
    });
    it('rejects a source that is not a vega-lite panel', () => {
      expect(errs(withInteraction({ source: 'heatmap' }))).toMatch(
        /panel "heatmap" \(flint\) can't be an interaction source/,
      );
      expect(errs(withInteraction({ source: 'nope' }))).toMatch(/unknown panel "nope"/);
    });
    it('rejects a field that is undeclared, categorical, or not the x field', () => {
      expect(errs(withInteraction({ field: 'week' }))).toMatch(/field "week" is not declared/);
      expect(errs(withInteraction({ field: 'region' }))).toMatch(
        /interval field "region" must be temporal or quantitative/,
      );
      expect(errs(withInteraction({ field: 'revenue' }))).toMatch(
        /"revenue" is not the x field of panel "trend"/,
      );
    });
    it('rejects composite views, author params and local time units on the source', () => {
      let s = withInteraction();
      s.panels.trend.spec = { layer: [s.panels.trend.spec] };
      expect(errs(s)).toMatch(/composite view \(layer\)/);
      s = withInteraction();
      s.panels.trend.spec.params = [{ name: 'p', select: 'point' }];
      expect(errs(s)).toMatch(/declares its own params/);
      s = withInteraction();
      s.panels.trend.spec.encoding.x.timeUnit = 'yearweek';
      expect(errs(s)).toMatch(/x timeUnit "yearweek" can't be brushed/);
      s = withInteraction();
      s.panels.trend.spec.encoding.x.timeUnit = 'toString';
      expect(errs(s)).toMatch(/x timeUnit "toString" can't be brushed/);
    });
    it('rejects targets that are unknown, the source itself, or on another dataset', () => {
      expect(errs(withInteraction({ appliesTo: ['nope'] }))).toMatch(/unknown panel "nope"/);
      expect(errs(withInteraction({ appliesTo: ['trend'] }))).toMatch(
        /panel "trend" is the source; a chart doesn't filter itself/,
      );
      const s = withInteraction();
      s.datasets.other = { ...s.datasets.sales };
      s.panels.heatmap.dataset = 'other';
      expect(errs(s)).toMatch(/panel "heatmap" uses dataset "other", not "sales"/);
    });
  });
});

describe('names that are also Object.prototype properties', () => {
  const firstPanel = (s: { panels: Record<string, Record<string, unknown>> }) =>
    Object.values(s.panels)[0]!;

  it('reports "constructor" as an unknown dataset instead of throwing', () => {
    const s = example();
    firstPanel(s).dataset = 'constructor';
    expect(errorsFor(s).join('\n')).toMatch(/unknown dataset "constructor"/);
  });

  it('reports "constructor" as an undeclared field', () => {
    const s = example();
    s.filters[0].field = 'constructor';
    expect(errorsFor(s).join('\n')).toMatch(/field "constructor" is not declared in "sales"/);
  });

  it('reports "constructor" as an unknown panel and an unknown D3 chart', () => {
    const s = example();
    s.filters[0].appliesTo = ['constructor'];
    expect(errorsFor(s).join('\n')).toMatch(/unknown panel "constructor"/);
    const d3 = example();
    const panel = Object.values<Record<string, unknown>>(d3.panels).find(
      (p) => p.renderer === 'd3',
    )!;
    panel.component = 'constructor';
    expect(errorsFor(d3).join('\n')).toMatch(/unknown D3 chart "constructor"/);
  });
});

describe("DESIGN.md Don'ts that factory grading enforces (designDonts)", () => {
  const sales = loadFixture('sales_daily.json') as Row[];
  /** The example with its `trend` panel's Vega-Lite spec replaced, drawn from `rows`. */
  const errorsWithTrend = (spec: Record<string, unknown>, rows = sales) => {
    const s = example();
    s.panels.trend.spec = spec;
    s.interactions = [];
    const r = validateDashboard(s);
    if (!r.ok) throw new Error(r.errors.join('\n'));
    return designDonts(r.spec, () => rows);
  };
  const DONTS = "(DESIGN.md › Do's and Don'ts)";
  const tooMany = (n: number) => [
    `panels.trend.spec: pie or donut with ${n} slices; use a sorted bar above 5 ${DONTS}`,
  ];
  const dual = [
    `panels.trend.spec: dual y-axes (2 on one plot) need an ADR; use two panels or index both series ${DONTS}`,
  ];
  const y = (field: string) => ({ field, aggregate: 'sum', type: 'quantitative' });
  const pie = (slices: string) => ({
    mark: { type: 'arc', innerRadius: 40 },
    encoding: { theta: y('revenue'), color: { field: slices, type: 'nominal' } },
  });
  /**
   * Six products, in `orders` order; the last sells `last`. Not spread from a fixture row: Vega
   * keeps its tuple id on a row it has read, and six rows with one id are one row to it.
   */
  const six = (last = 1): Row[] =>
    [1, 1, 1, 1, 1, last].map((revenue, i) => ({ product: `p${i}`, orders: i, revenue }));

  it('refuses dual y-axes on one plot', async () => {
    const x = { field: 'date', type: 'temporal' };
    const layer = [
      { mark: 'bar', encoding: { x, y: y('revenue') } },
      { mark: 'line', encoding: { x, y: y('orders') } },
    ];
    expect(await errorsWithTrend({ layer, resolve: { scale: { y: 'independent' } } })).toEqual(
      dual,
    );
    expect(await errorsWithTrend({ layer, resolve: { axis: { y: 'independent' } } })).toEqual(dual);
    // Vega-Lite gives two axes without being asked when the y fields cannot share a scale.
    const byRegion = { mark: 'point', encoding: { x, y: { field: 'region', type: 'nominal' } } };
    expect(await errorsWithTrend({ layer: [layer[0], byRegion] })).toEqual(dual);
    // One shared axis, a second axis that is not drawn, and two plots with an axis each are fine.
    expect(await errorsWithTrend({ layer })).toEqual([]);
    const hidden = { mark: 'line', encoding: { x, y: { ...y('orders'), axis: null } } };
    expect(
      await errorsWithTrend({ layer: [layer[0], hidden], resolve: { axis: { y: 'independent' } } }),
    ).toEqual([]);
    expect(
      await errorsWithTrend({ vconcat: layer, resolve: { scale: { y: 'independent' } } }),
    ).toEqual([]);
    // Faceted: Vega puts a row's left and right axes in groups beside the cells.
    const row = { row: { field: 'region', type: 'nominal' } };
    expect(await errorsWithTrend({ facet: row, spec: { layer } })).toEqual([]);
    expect(
      await errorsWithTrend({
        facet: row,
        spec: { layer, resolve: { axis: { y: 'independent' } } },
      }),
    ).toEqual(dual);
  });

  it('refuses a pie or donut that draws more than 5 slices', async () => {
    // The fixture has 4 regions and 119 days in 5 months.
    expect(await errorsWithTrend(pie('region'))).toEqual([]);
    expect(await errorsWithTrend(pie('date'))).toEqual(tooMany(119));
    const theta = y('revenue');
    const byDay = { field: 'date', type: 'nominal' };
    // Sliced by `fill`, by an encoding the arc inherits, and by `detail` under 4 colours.
    expect(await errorsWithTrend({ mark: 'arc', encoding: { theta, fill: byDay } })).toEqual(
      tooMany(119),
    );
    expect(
      await errorsWithTrend({ encoding: { theta, color: byDay }, layer: [{ mark: 'arc' }] }),
    ).toEqual(tooMany(119));
    expect(
      await errorsWithTrend({
        mark: 'arc',
        encoding: { theta, color: { field: 'region', type: 'nominal' }, detail: byDay },
      }),
    ).toEqual(tooMany(476));
    // 119 days drawn as 5 months are 5 slices.
    expect(
      await errorsWithTrend({
        mark: 'arc',
        encoding: { theta, color: { field: 'date', timeUnit: 'month', type: 'ordinal' } },
      }),
    ).toEqual([]);
  });

  it('counts the slices of one pie: across its layers, apart from other pies', async () => {
    const byProduct = { field: 'product', type: 'nominal' };
    // One pie of six on one angle scale, drawn as two layers of three: wedge i spans i to i + 1.
    const wedges = six().map((r, i) => ({ ...r, orders: i, revenue: i + 1 }));
    const half = (filter: string) => ({
      transform: [{ filter }],
      mark: 'arc',
      encoding: {
        theta: { field: 'orders', type: 'quantitative', stack: null, scale: { domain: [0, 6] } },
        theta2: { field: 'revenue' },
        color: byProduct,
      },
    });
    expect(
      await errorsWithTrend(
        { layer: [half('datum.orders < 3'), half('datum.orders >= 3')] },
        wedges,
      ),
    ).toEqual(tooMany(6));
    // A second layer that outlines the same four wedges (for hover) adds no slice.
    const donut = pie('product');
    const outline = { ...donut, mark: { ...donut.mark, fillOpacity: 0, stroke: 'black' } };
    expect(await errorsWithTrend({ layer: [donut, outline] })).toEqual([]);
    // Also when the outline gets its angles another way (a share of the total, for a tooltip):
    // the same five wedges, with angles that differ in the last bits.
    const five = [25, 12, 30, 34, 20].map((revenue, i) => ({ product: `p${i}`, revenue }));
    const shares = {
      transform: [
        { joinaggregate: [{ op: 'sum', field: 'revenue', as: 'total' }] },
        { calculate: 'datum.revenue / datum.total', as: 'share' },
      ],
      mark: outline.mark,
      encoding: { theta: { field: 'share', type: 'quantitative' }, color: byProduct },
    };
    expect(
      await errorsWithTrend(
        { layer: [donut, shares], resolve: { scale: { theta: 'independent' } } },
        five,
      ),
    ).toEqual([]);
    // Four pies of 4 slices (one per region of the fixture) are not a pie of 16.
    expect(
      await errorsWithTrend({
        ...pie('product'),
        encoding: { ...pie('product').encoding, facet: { field: 'region', type: 'nominal' } },
      }),
    ).toEqual([]);
  });

  it('counts only wedges a reader sees as slices of a pie', async () => {
    // A product that sold nothing has no wedge.
    expect(await errorsWithTrend(pie('product'), six(0))).toEqual([]);
    expect(await errorsWithTrend(pie('product'), six())).toEqual(tooMany(6));
    // A radial plot (radius by value) is not a pie: its arcs are not on one ring.
    const radial = {
      mark: { type: 'arc', innerRadius: 20 },
      encoding: {
        theta: { field: 'revenue', type: 'quantitative', stack: true },
        radius: {
          field: 'orders',
          type: 'quantitative',
          scale: { type: 'sqrt', zero: true, rangeMin: 20 },
        },
        color: { field: 'product', type: 'nominal' },
      },
    };
    expect(await errorsWithTrend(radial, six())).toEqual([]);
  });

  it('finds no Don’t in the committed dashboards', async () => {
    for (const file of files) {
      const { spec } = checkSpecFile(file);
      expect(await designDonts(spec!, loadFixture), file).toEqual([]);
    }
  });

  it('fails a panel whose fixture does not load', async () => {
    const r = validateDashboard(example());
    if (!r.ok) throw new Error(r.errors.join('\n'));
    const donts = await designDonts(r.spec, () => 'fixture sales_daily.json not found');
    expect(donts).toContain('panels.trend.spec: fixture sales_daily.json not found');
  });
});

describe('what Vega-Lite changes or drops while compiling', () => {
  const errorsFor = (vl: object) => {
    const spec = example();
    spec.panels.by_product = {
      title: 'Revenue by product',
      dataset: 'sales',
      kind: 'chart-panel',
      renderer: 'vega-lite',
      spec: vl,
    };
    const file = join(
      mkdtempSync(join(tmpdir(), 'vl-warnings-')),
      'revenue-overview.dashboard.yaml',
    );
    writeFileSync(file, stringify(spec));
    return checkSpecFile(file).errors;
  };
  const revenue = { field: 'revenue', aggregate: 'sum', type: 'quantitative' };
  /** Bars and a label layer that reads its own data, so the two layers' y domains are merged. */
  const ranked = (barSort: unknown, labelSort = barSort) => ({
    layer: [
      {
        mark: 'bar',
        encoding: { x: revenue, y: { field: 'product', type: 'nominal', sort: barSort } },
      },
      {
        transform: [{ filter: 'datum.revenue > 0' }],
        mark: 'text',
        encoding: {
          x: revenue,
          y: { field: 'product', type: 'nominal', sort: labelSort },
          text: revenue,
        },
      },
    ],
  });

  it('fails a ranked bar whose sort is dropped, so it would draw alphabetically', () => {
    const errors = errorsFor(ranked('-x'));
    expect(errors[0]).toMatch(/^panels\.by_product\.spec: Vega-Lite warning: Dropping sort/);
  });

  it('fails layers that ask for different orders, so neither is drawn', () => {
    const errors = errorsFor(
      ranked(
        { field: 'revenue', op: 'max', order: 'descending' },
        { field: 'orders', op: 'max', order: 'descending' },
      ),
    );
    expect(errors).toEqual([
      expect.stringMatching(/^panels\.by_product\.spec: .*conflicting sort/),
    ]);
  });

  it('passes the same bars with a sort Vega-Lite can merge', () => {
    expect(errorsFor(ranked({ field: 'revenue', op: 'max', order: 'descending' }))).toEqual([]);
  });

  it('passes a sort Vega-Lite warns about but keeps (regional-margin, run 51445259474)', () => {
    const x = (field: string) => ({ field, type: 'quantitative' });
    expect(
      errorsFor({
        transform: [
          { aggregate: [{ op: 'sum', field: 'revenue', as: 'total' }], groupby: ['product'] },
          { calculate: 'datum.total * 1.15', as: 'label_room' },
        ],
        layer: [
          { mark: 'bar' },
          { mark: { type: 'rule', opacity: 0 }, encoding: { x: x('label_room') } },
          { mark: 'text', encoding: { text: x('total') } },
        ],
        encoding: { y: { field: 'product', type: 'nominal', sort: '-x' }, x: x('total') },
      }),
    ).toEqual([]);
  });

  it('fails a facet, which ignores the panel size and is cut off', () => {
    const errors = errorsFor({
      mark: 'bar',
      encoding: { facet: { field: 'region', type: 'nominal' }, x: revenue },
    });
    expect(errors[0]).toMatch(/^panels\.by_product\.spec: Vega-Lite warning: Width "container"/);
  });
});

describe('fixture rows (every row, not a sample)', () => {
  const source = listSpecFiles().find((f) => f.includes('revenue-overview'))!;
  /** The example spec checked against a copy of its fixture with `edit` applied to the rows. */
  const errorsWith = (edit: (rows: Row[]) => void) => {
    const dir = mkdtempSync(join(tmpdir(), 'fixture-rows-'));
    const spec = join(dir, 'revenue-overview.dashboard.yaml');
    copyFileSync(source, spec);
    const rows = structuredClone(loadFixture('sales_daily.json') as Row[]);
    edit(rows);
    writeFileSync(join(dir, 'sales_daily.json'), JSON.stringify(rows));
    return checkSpecFile(spec, dir).errors;
  };

  it('reports a declared field missing from a row after the first', () => {
    const errors = errorsWith((rows) => delete rows[7]!.revenue);
    expect(errors).toEqual(['datasets.sales.fields.revenue: 1 rows missing the key']);
  });

  it('reports a value that does not fit the declared type in any row', () => {
    const errors = errorsWith((rows) => (rows.at(-1)!.orders = 'twelve'));
    expect(errors).toEqual([
      'datasets.sales.fields.orders: 1 values do not fit "quantitative" (e.g. "twelve")',
    ]);
  });

  it('reports a row that is not an object', () => {
    const errors = errorsWith((rows) => ((rows as unknown[])[3] = null));
    expect(errors).toContain(
      'datasets.sales: fixture sales_daily.json must be an array of row objects',
    );
  });

  it('reports a fixture that cannot be read as JSON', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fixture-rows-'));
    const spec = join(dir, 'revenue-overview.dashboard.yaml');
    copyFileSync(source, spec);
    writeFileSync(join(dir, 'sales_daily.json'), '[{"date": ');
    expect(checkSpecFile(spec, dir).errors[0]).toMatch(
      /^datasets\.sales: fixture sales_daily\.json could not be read as JSON/,
    );
  });

  it('reports a value that cannot be turned into text', () => {
    const errors = errorsWith((rows) => (rows[5]!.region = { toString: 17 }));
    expect(errors).toContain(
      'datasets.sales.fields.region: 1 values do not fit "nominal" (e.g. {"toString":17})',
    );
  });

  it('accepts a date in the first century', () => {
    expect(errorsWith((rows) => (rows.at(-1)!.date = '0099-01-01'))).toEqual([]);
  });

  it('still names a field that no row has', () => {
    const errors = errorsWith((rows) => rows.forEach((r) => delete r.orders));
    expect(errors).toEqual(['datasets.sales.fields.orders: missing from fixture rows']);
  });
});

describe('a spec as the browser gets it (JSON written by the build)', () => {
  it.each(files)('%s survives JSON, defaults included', (file) => {
    const result = parseDashboardYaml(readFileSync(file, 'utf8'));
    expect(result.ok).toBe(true);
    expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
  });

  it('rejects a value JSON would change, and says where', () => {
    const s = example();
    s.panels.trend.spec.encoding.y.scale = { domain: [0, 'BIG'] };
    const yaml = (value: string) => stringify(s).replace('BIG', value);
    expect(parseDashboardYaml(yaml('100')).ok).toBe(true);
    for (const value of ['.inf', '.nan'])
      expect(parseDashboardYaml(yaml(value)).errors).toEqual([
        expect.stringMatching(/^panels\.trend\.spec\.encoding\.y\.scale\.domain\.1: /),
      ]);
  });
});
