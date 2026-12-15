/**
 * Values the Power BI importer emits, against numbers worked out by hand from the CSVs below.
 * Each case writes a small PBIP project, imports it with --csv-dir, and reads the result back.
 */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parse, View, type Spec } from 'vega';
import { compile } from 'vega-lite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { importPowerBiPage, type ImportOptions } from '../../scripts/powerbi/emit';
import { aggregate, type Row } from '../../src/data/transforms';
import { buildVegaLiteSpec } from '../../src/renderers/vegaLiteSpec';
import type { KpiPanel, TablePanel, VegaLitePanel } from '../../src/spec/types';

/** Makes the rename onto `failOn` throw, after recording what `watch` holds at that moment. */
const rename = vi.hoisted(() => ({ failOn: '', watch: '', seen: '' }));
vi.mock('node:fs', async (original) => {
  const fs = await original<typeof import('node:fs')>();
  return {
    ...fs,
    renameSync: (from: string, to: string) => {
      if (to !== rename.failOn) return fs.renameSync(from, to);
      rename.seen = fs.readFileSync(rename.watch, 'utf8');
      throw new Error('disk full');
    },
  };
});

/* Eight sales, three customers, two products in two categories (Sales → Products → Categories).
 * Revenue: 1900 in total, 237.5 on average. Qty: 19, so revenue per unit is 100. */
const SALES = `SaleId,OrderDate,CustomerKey,ProductKey,Qty,Revenue,Rate,Discount
1,2024-01-05 00:00:00,C1,P1,1,100,0.125,
2,2024-01-06 00:00:00,C1,P2,2,200,0.125,5
3,2024-01-07 00:00:00,C2,P1,1,100,0.125,
4,2024-01-08 00:00:00,C2,P1,5,500,0.125,5
5,2024-02-05 00:00:00,C2,P2,1,100,0.125,5
6,2024-02-06 00:00:00,C3,P1,3,300,0.125,5
7,2024-02-07 00:00:00,C3,P1,1,100,0.125,5
8,2024-02-08 00:00:00,C3,P1,5,500,0.125,5
`;
const CSVS: Record<string, string> = {
  Sales: SALES,
  Customers: 'CustomerKey,Name,Metric\nC1,Ada,A\nC2,Ben,A\nC3,Cleo,B\n',
  Products: 'ProductKey,ListPrice,CategoryKey\nP1,10,K1\nP2,100,K2\n',
  Categories: 'CategoryKey,Category\nK1,Hardware\nK2,Services\n',
};

const without = (table: string) =>
  Object.fromEntries(Object.entries(CSVS).filter(([name]) => name !== table));

const TABLES: Record<string, Record<string, string>> = {
  Sales: {
    SaleId: 'string',
    OrderDate: 'dateTime',
    CustomerKey: 'string',
    ProductKey: 'string',
    Qty: 'int64',
    Revenue: 'double',
    Rate: 'double',
    Discount: 'double',
  },
  Customers: { CustomerKey: 'string', Name: 'string', Metric: 'string' },
  Products: { ProductKey: 'string', ListPrice: 'double', CategoryKey: 'string' },
  Categories: { CategoryKey: 'string', Category: 'string' },
};

const MEASURES: Record<string, string> = {
  'Total Revenue': 'SUM(Sales[Revenue])',
  'Avg Revenue': 'AVERAGE(Sales[Revenue])',
  Units: 'SUM(Sales[Qty])',
  'Revenue per Unit': 'DIVIDE(SUM(Sales[Revenue]), [Units])',
  'Revenue Scaled': 'DIVIDE(SUM(Sales[Revenue]), [Display Scale])',
  'Display Scale': 'SWITCH([Units], 1, 1, 2, 1000, 1000000)',
  'Sale Count': 'COUNTROWS(Sales)',
  'Customer Count': 'COUNTROWS(Customers)',
  'Discounted Sales': 'COUNT(Sales[Discount])',
  'List Price Sum': 'SUM(Products[ListPrice])',
  'Highest List Price': 'MAX(Products[ListPrice])',
};

const RELATIONSHIPS: Array<[string, string]> = [
  ['Sales.CustomerKey', 'Customers.CustomerKey'],
  ['Sales.ProductKey', 'Products.ProductKey'],
  ['Products.CategoryKey', 'Categories.CategoryKey'],
];

type Projection = Record<string, unknown>;
const source = (Entity: string) => ({ Expression: { SourceRef: { Entity } } });
const measure = (name: string): Projection => ({
  field: { Measure: { ...source('Sales'), Property: name } },
  queryRef: `Sales.${name}`,
});
const column = (table: string, name: string): Projection => ({
  field: { Column: { ...source(table), Property: name } },
  queryRef: `${table}.${name}`,
});
const aggregation = (table: string, name: string, fn: number): Projection => ({
  field: {
    Aggregation: {
      Expression: { Column: { ...source(table), Property: name } },
      Function: fn,
    },
  },
  queryRef: `Agg${fn}(${table}.${name})`,
});

interface Visual {
  type: string;
  title: string;
  buckets: Record<string, Projection[]>;
}
const card = (title: string, value: Projection): Visual => ({
  type: 'card',
  title,
  buckets: { Values: [value] },
});

let dir: string;
let out: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pbi-values-'));
  out = join(dir, 'out');
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function write(path: string, text: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function writeProject(visuals: Visual[], csvs: Record<string, string> = CSVS) {
  const report = join(dir, 'Demo.Report');
  const model = join(dir, 'Demo.SemanticModel', 'definition');
  const page = join(report, 'definition', 'pages', 'p1');
  const json = (path: string, value: unknown) => write(path, JSON.stringify(value));
  json(join(dir, 'Demo.pbip'), { artifacts: [{ report: { path: 'Demo.Report' } }] });
  json(join(report, 'definition.pbir'), {
    version: '4.0',
    datasetReference: { byPath: { path: '../Demo.SemanticModel' } },
  });
  json(join(report, 'definition', 'pages', 'pages.json'), { pageOrder: ['p1'] });
  json(join(page, 'page.json'), { name: 'p1', displayName: 'Demo', width: 1280, height: 4000 });
  visuals.forEach((v, i) =>
    json(join(page, 'visuals', `v${i}`, 'visual.json'), {
      name: `v${i}`,
      position: { x: 0, y: i * 300, width: 1200, height: 280, z: i },
      visual: {
        visualType: v.type,
        query: {
          queryState: Object.fromEntries(
            Object.entries(v.buckets).map(([bucket, projections]) => [bucket, { projections }]),
          ),
        },
        visualContainerObjects: {
          title: [{ properties: { text: { expr: { Literal: { Value: `'${v.title}'` } } } } }],
        },
      },
    }),
  );
  write(join(model, 'model.tmdl'), 'model Model\n\tculture: en-US\n');
  write(
    join(model, 'relationships.tmdl'),
    RELATIONSHIPS.map(
      ([from, to], i) => `relationship r${i}\n\tfromColumn: ${from}\n\ttoColumn: ${to}\n`,
    ).join('\n'),
  );
  for (const [table, columns] of Object.entries(TABLES)) {
    const measures = table === 'Sales' ? Object.entries(MEASURES) : [];
    write(
      join(model, 'tables', `${table}.tmdl`),
      [
        `table ${table}`,
        ...measures.map(([name, dax]) => `\tmeasure '${name}' = ${dax}`),
        ...Object.entries(columns).map(([name, type]) => `\tcolumn ${name}\n\t\tdataType: ${type}`),
        '',
      ].join('\n'),
    );
  }
  for (const [table, text] of Object.entries(csvs)) write(join(dir, 'csv', `${table}.csv`), text);
}

const run = (opts: Partial<ImportOptions> = {}) =>
  importPowerBiPage({ pbipPath: dir, csvDir: join(dir, 'csv'), outDir: out, ...opts });

async function importVisuals(visuals: Visual[], csvs?: Record<string, string>) {
  writeProject(visuals, csvs);
  const res = await run();
  expect(res.report.validationErrors).toEqual([]);
  const rows = JSON.parse(readFileSync(res.writtenFiles.fixturePath!, 'utf8')) as Row[];
  const panel = (title: string) =>
    Object.values(res.spec.panels).find((p) => p.title === title) as unknown;
  return {
    rows,
    report: res.report,
    /** Report entries of one kind that mention `text`. */
    entries: (kind: 'mapped' | 'approximated' | 'skipped', text: string) =>
      res.report[kind].filter((e) => `${e.source} ${e.target} ${e.detail}`.includes(text)),
    panel,
    kpi: (title: string) => {
      const p = panel(title) as KpiPanel;
      return aggregate(rows, p.field, p.aggregate);
    },
    /** The rows behind a chart's marks, as Vega computes them. */
    marks: async (title: string) => {
      const spec = buildVegaLiteSpec(panel(title) as VegaLitePanel, rows);
      const sized = { ...spec, width: 300, height: 200 } as Parameters<typeof compile>[0];
      const compiled = compile(sized).spec as Spec;
      const view = new View(parse(compiled), { renderer: 'none' });
      await view.runAsync();
      // Vega-Lite names each derived table; the last one is what the marks draw.
      const data = view.data(compiled.data!.at(-1)!.name) as Row[];
      view.finalize();
      return data;
    },
  };
}

describe('Power BI importer — joins and cell values', () => {
  const byCategory: Visual = {
    type: 'columnChart',
    title: 'By category',
    buckets: {
      Category: [column('Categories', 'Category')],
      Y: [measure('Total Revenue')],
    },
  };

  it('joins across two hops and matches hand-calculated totals', async () => {
    const { rows, marks, report } = await importVisuals([byCategory]);
    const H = 'Hardware';
    const S = 'Services';
    expect(rows.map((r) => r.category)).toEqual([H, S, H, H, S, H, H, H]);
    expect(rows.map((r) => r.revenue)).toEqual([100, 200, 100, 500, 100, 300, 100, 500]);
    const totals = (await marks('By category')).map((r) => [r.category, r.sum_revenue]);
    expect(Object.fromEntries(totals)).toEqual({ Hardware: 1600, Services: 300 });
    expect(report.approximated).toEqual([]);
  });

  it('leaves an unmatched key empty and reports it, at either hop', async () => {
    const first = await importVisuals([byCategory], {
      ...CSVS,
      Products: 'ProductKey,ListPrice,CategoryKey\nP1,10,K1\n',
    });
    expect(first.rows.map((r) => r.category)).toEqual(
      [1, 0, 1, 1, 0, 1, 1, 1].map((hit) => (hit ? 'Hardware' : null)),
    );
    expect(first.entries('approximated', 'Categories[Category]')[0]?.detail).toContain('2 of 8');

    rmSync(dir, { recursive: true });
    const second = await importVisuals([byCategory], {
      ...CSVS,
      Categories: 'CategoryKey,Category\nK2,Services\n',
    });
    expect(second.rows.filter((r) => r.category === null)).toHaveLength(6);
    expect(second.entries('approximated', 'Categories[Category]')[0]?.detail).toContain('6 of 8');
  });

  it('does not guess between duplicate keys on the one side', async () => {
    const { rows, entries } = await importVisuals([byCategory], {
      ...CSVS,
      Categories: 'CategoryKey,Category\nK1,Hardware\nK1,Software\nK2,Services\n',
    });
    expect(rows.filter((r) => r.category === null)).toHaveLength(6);
    expect(entries('approximated', 'Categories[Category]')).toHaveLength(1);
  });

  it('leaves a column empty when its CSV or column is missing, and says why', async () => {
    const missingFile = await importVisuals([byCategory], without('Categories'));
    expect(new Set(missingFile.rows.map((r) => r.category))).toEqual(new Set([null]));
    expect(missingFile.entries('approximated', 'Categories.csv')).toHaveLength(1);

    rmSync(dir, { recursive: true });
    const missingColumn = await importVisuals([byCategory], {
      ...CSVS,
      Categories: 'CategoryKey,Label\nK1,Hardware\nK2,Services\n',
    });
    expect(new Set(missingColumn.rows.map((r) => r.category))).toEqual(new Set([null]));
    expect(missingColumn.entries('approximated', 'Categories[Category]')).toHaveLength(1);
  });

  it('refuses to invent rows when the fact CSV is missing', async () => {
    writeProject([byCategory], without('Sales'));
    await expect(run()).rejects.toThrow(/Sales\.csv/);
    expect(existsSync(out)).toBe(false);
  });

  it('keeps full precision and real blanks, and never turns bad numbers into 0', async () => {
    const { rows, kpi, entries } = await importVisuals(
      [
        card('Rate', aggregation('Sales', 'Rate', 1)),
        card('Discount', aggregation('Sales', 'Discount', 0)),
      ],
      {
        ...CSVS,
        Sales: SALES.replace('P2,2,200,0.125,5', 'P2,2,200,0.0625,n/a'),
      },
    );
    expect(rows.map((r) => r.rate)).toEqual([
      0.125, 0.0625, 0.125, 0.125, 0.125, 0.125, 0.125, 0.125,
    ]);
    expect(rows.map((r) => r.discount)).toEqual([null, null, null, 5, 5, 5, 5, 5]);
    expect(kpi('Rate')).toBe(0.1171875);
    expect(kpi('Discount')).toBe(25);
    // Two blanks are real; only the unreadable cell is a problem to report.
    const [entry, ...rest] = entries('approximated', 'Sales[Discount]');
    expect(rest).toEqual([]);
    expect(entry?.detail).toContain('1 of 8');
    expect(entry?.detail).toContain('n/a');
  });

  it('keeps the time of day and reads midnight as a date', async () => {
    const { rows } = await importVisuals(
      [
        {
          type: 'lineChart',
          title: 'Trend',
          buckets: { Category: [column('Sales', 'OrderDate')], Y: [measure('Total Revenue')] },
        },
      ],
      { ...CSVS, Sales: SALES.replace('2024-01-06 00:00:00', '2024-01-06 13:30:00') },
    );
    expect(rows.slice(0, 2).map((r) => r.orderdate)).toEqual(['2024-01-05', '2024-01-06T13:30:00']);
  });

  it('does not put synthetic placeholder values for complex DAX into real rows', async () => {
    const { rows, report, entries } = await importVisuals([
      card('Revenue', measure('Total Revenue')),
      card('Per unit', measure('Revenue per Unit')),
    ]);
    expect(Object.keys(rows[0]!)).toEqual(['revenue']);
    expect(entries('skipped', 'Revenue per Unit')).not.toEqual([]);
    expect(report.mapped.some((e) => e.source.includes('Per unit'))).toBe(false);
  });
});

describe('Power BI importer — aggregation grain', () => {
  it('counts 3 customers, not their 8 sales', async () => {
    const { kpi, entries } = await importVisuals([
      card('Customers', measure('Customer Count')),
      card('Sales', measure('Sale Count')),
    ]);
    expect(kpi('Customers')).toBe(3);
    expect(kpi('Sales')).toBe(8);
    expect(entries('approximated', 'Customer Count')).toHaveLength(1);
    expect(entries('mapped', 'Sales.Customer Count')).toEqual([]);
  });

  it('counts only non-blank values for COUNT and the Count aggregation', async () => {
    const { kpi, marks } = await importVisuals([
      card('Discounted', measure('Discounted Sales')),
      card('Discounted too', aggregation('Sales', 'Discount', 5)),
      {
        type: 'columnChart',
        title: 'Discounted by customer',
        buckets: { Category: [column('Customers', 'Name')], Y: [measure('Discounted Sales')] },
      },
    ]);
    expect(kpi('Discounted')).toBe(6);
    expect(kpi('Discounted too')).toBe(6);
    const bars = await marks('Discounted by customer');
    expect(bars.map((r) => [r.name, r.sum_discount_count])).toEqual([
      ['Ada', 1],
      ['Ben', 2],
      ['Cleo', 3],
    ]);
  });

  it('does not count a cell that is not a valid number', async () => {
    const { kpi, entries } = await importVisuals(
      [card('Discounted', measure('Discounted Sales'))],
      {
        ...CSVS,
        Sales: SALES.replace('P2,2,200,0.125,5', 'P2,2,200,0.125,n/a'),
      },
    );
    expect(kpi('Discounted')).toBe(5);
    expect(entries('approximated', 'Sales[Discount]')[0]?.detail).toContain('n/a');
  });

  it('refuses to add up a dimension column once per sale', async () => {
    // SUM(Products[ListPrice]) is 110 in Power BI; over the sales rows it would be 260.
    const { report, entries } = await importVisuals([
      card('Revenue', measure('Total Revenue')),
      card('List price', measure('List Price Sum')),
      card('Average list price', aggregation('Products', 'ListPrice', 1)),
      card('Top list price', measure('Highest List Price')),
    ]);
    expect(report.mapped.filter((e) => /List price|Average list price/.test(e.source))).toEqual([]);
    expect(entries('skipped', 'List Price Sum')).toHaveLength(1);
    expect(entries('skipped', 'Products[ListPrice]')).not.toEqual([]);
    expect(entries('approximated', 'Highest List Price')).toHaveLength(1);
  });

  it('uses the dimension itself as the dataset when nothing on the page needs the facts', async () => {
    const { kpi, rows } = await importVisuals([card('List price', measure('List Price Sum'))]);
    expect(rows).toHaveLength(2);
    expect(kpi('List price')).toBe(110);
  });
});

describe('Power BI importer — visual semantics', () => {
  const byName = { Category: [column('Customers', 'Name')] };

  it.each([
    ['hundredPercentStackedColumnChart', 'y'],
    ['hundredPercentStackedBarChart', 'x'],
  ])('keeps %s normalized', async (type, channel) => {
    const { marks } = await importVisuals([
      {
        type,
        title: 'Share',
        buckets: {
          ...byName,
          Series: [column('Categories', 'Category')],
          Y: [measure('Total Revenue')],
        },
      },
    ]);
    const data = await marks('Share');
    const end = `sum_revenue_end`;
    for (const name of ['Ada', 'Ben', 'Cleo']) {
      const tops = data.filter((r) => r.name === name).map((r) => Number(r[end]));
      expect(Math.max(...tops), `${name} ${channel}`).toBe(1);
    }
  });

  it('overlaps the series of an areaChart and stacks a stackedAreaChart', async () => {
    const buckets = {
      ...byName,
      Series: [column('Categories', 'Category')],
      Y: [measure('Total Revenue')],
    };
    const { panel } = await importVisuals([
      { type: 'areaChart', title: 'Overlap', buckets },
      { type: 'stackedAreaChart', title: 'Stack', buckets },
    ]);
    const y = (title: string) =>
      ((panel(title) as VegaLitePanel).spec.encoding as Record<string, Row>).y!;
    expect(y('Overlap').stack).toBe(null);
    expect(y('Stack').stack).not.toBe(null);
  });

  it('plots a total and an average of the same column as two measures', async () => {
    const { marks } = await importVisuals([
      {
        type: 'clusteredColumnChart',
        title: 'Total and average',
        buckets: { ...byName, Y: [measure('Total Revenue'), measure('Avg Revenue')] },
      },
    ]);
    const data = await marks('Total and average');
    const value = (name: string, metric: RegExp) =>
      data.find((r) => r.name === name && metric.test(String(r.metric)))?.value;
    expect(value('Ada', /total/)).toBe(300);
    expect(value('Ada', /avg/)).toBe(150);
    expect(value('Ben', /total/)).toBe(700);
    expect(value('Ben', /avg/)).toBeCloseTo(700 / 3);
    expect(value('Cleo', /total/)).toBe(900);
    expect(value('Cleo', /avg/)).toBe(300);
  });

  it('names the aggregate when one column is both summed and averaged', async () => {
    const { marks } = await importVisuals([
      {
        type: 'barChart',
        title: 'Same column twice',
        buckets: {
          ...byName,
          Y: [aggregation('Sales', 'Revenue', 0), aggregation('Sales', 'Revenue', 1)],
        },
      },
    ]);
    const ada = (await marks('Same column twice')).filter((r) => r.name === 'Ada');
    expect(Object.fromEntries(ada.map((r) => [r.metric, r.value]))).toEqual({
      sum_of_revenue: 300,
      average_of_revenue: 150,
    });
  });

  it('keeps the groups of a category called Metric', async () => {
    const { marks } = await importVisuals([
      {
        type: 'clusteredColumnChart',
        title: 'Awkward name',
        buckets: {
          Category: [column('Customers', 'Metric')],
          Y: [measure('Total Revenue'), measure('Avg Revenue')],
        },
      },
    ]);
    // Metric is A for Ada and Ben (5 sales, 1000) and B for Cleo (3 sales, 900).
    const groups = (await marks('Awkward name')).map((r) => [r.metric, r.metric_2, r.value]);
    expect(groups).toHaveLength(4);
    expect(groups).toEqual(
      expect.arrayContaining([
        ['A', 'total_revenue', 1000],
        ['A', 'avg_revenue', 200],
        ['B', 'total_revenue', 900],
        ['B', 'avg_revenue', 300],
      ]),
    );
  });

  it('keeps a total and an average of the same column on a combo chart', async () => {
    const { panel } = await importVisuals([
      {
        type: 'lineClusteredColumnComboChart',
        title: 'Combo',
        buckets: { ...byName, Y: [measure('Total Revenue')], Y2: [measure('Avg Revenue')] },
      },
    ]);
    const layers = (panel('Combo') as VegaLitePanel).spec.layer as Array<{
      encoding: { y: Row };
    }>;
    expect(layers.map((l) => l.encoding.y.aggregate)).toEqual(['sum', 'mean']);
  });

  it('reports every measure, series and size it leaves out of a chart', async () => {
    const { entries } = await importVisuals([
      {
        type: 'columnChart',
        title: 'Two measures and a legend',
        buckets: {
          ...byName,
          Series: [column('Categories', 'Category')],
          Y: [measure('Total Revenue'), measure('Units')],
        },
      },
      {
        type: 'lineStackedColumnComboChart',
        title: 'Combo with a legend',
        buckets: {
          ...byName,
          Series: [column('Categories', 'Category')],
          Y: [measure('Total Revenue')],
          Y2: [measure('Units')],
        },
      },
      {
        type: 'scatterChart',
        title: 'Bubbles',
        buckets: {
          ...byName,
          X: [measure('Units')],
          Y: [measure('Total Revenue')],
          Size: [measure('Sale Count')],
        },
      },
    ]);
    const omitted = (title: string) =>
      entries('approximated', title)
        .map((e) => e.detail)
        .filter((d) => d.startsWith('omitted'))
        .join();
    expect(omitted('Two measures and a legend')).toContain('Units');
    expect(omitted('Combo with a legend')).toContain('Category');
    expect(omitted('Bubbles')).toContain('Sale Count');
  });

  it('says that a table lists fact rows, and drops what cannot be read from one row', async () => {
    const { panel, entries } = await importVisuals([
      {
        type: 'tableEx',
        title: 'Detail',
        buckets: {
          Values: [
            column('Customers', 'Name'),
            measure('Total Revenue'),
            measure('Avg Revenue'),
            measure('Customer Count'),
          ],
        },
      },
    ]);
    expect((panel('Detail') as TablePanel).columns.map((c) => c.field)).toEqual([
      'name',
      'revenue',
    ]);
    const details = entries('approximated', 'Detail')
      .map((e) => e.detail)
      .join();
    expect(details).toContain('not aggregated');
    expect(details).toContain('Avg Revenue');
    expect(details).toContain('Customer Count');
  });

  it('skips aggregations it cannot compute instead of summing them', async () => {
    const { report, entries } = await importVisuals([
      card('Revenue', measure('Total Revenue')),
      card('Median', aggregation('Sales', 'Revenue', 6)),
    ]);
    expect(report.mapped.some((e) => e.source.includes('Median'))).toBe(false);
    expect(entries('skipped', 'Sales[Revenue]')).toHaveLength(1);
  });

  it('treats a denominator as unit scaling only when it is a constant power of ten', async () => {
    const { kpi, entries } = await importVisuals([
      card('Scaled', measure('Revenue Scaled')),
      card('Per unit', measure('Revenue per Unit')),
    ]);
    expect(kpi('Scaled')).toBe(1900);
    expect(entries('approximated', 'Revenue Scaled')).toHaveLength(1);
    expect(entries('approximated', 'Revenue per Unit')).toEqual([]);
    expect(entries('skipped', 'Revenue per Unit')).not.toEqual([]);
  });
});

describe('Power BI importer — writing files', () => {
  const paths = () => ({
    spec: join(out, 'dashboards', 'demo.dashboard.yaml'),
    fixture: join(out, 'public', 'data', 'demo.json'),
    report: join(out, 'docs', 'powerbi-importer', 'reports', 'demo.import-report.md'),
  });
  const revenue = [card('Revenue', measure('Total Revenue'))];

  it.each(['spec', 'fixture', 'report'] as const)(
    'refuses to replace an existing %s without force',
    async (kind) => {
      writeProject(revenue);
      write(paths()[kind], 'mine');
      await expect(run()).rejects.toThrow(/--force/);
      for (const [name, path] of Object.entries(paths()))
        expect(existsSync(path), name).toBe(name === kind);
      expect(readFileSync(paths()[kind], 'utf8')).toBe('mine');

      await expect(run({ dryRun: true })).resolves.toMatchObject({ writtenFiles: {} });
      await run({ force: true });
      expect(readFileSync(paths()[kind], 'utf8')).not.toBe('mine');
    },
  );

  it('writes nothing when the spec does not validate, even with force', async () => {
    // A fact CSV with a header and no rows: the spec declares fields the fixture does not have.
    writeProject(revenue, { ...CSVS, Sales: SALES.split('\n')[0]! + '\n' });
    const failed = await run();
    expect(failed.report.validationErrors).not.toEqual([]);
    expect(failed.writtenFiles).toEqual({});
    expect(existsSync(out)).toBe(false);

    for (const path of Object.values(paths())) write(path, 'mine');
    await run({ force: true });
    for (const path of Object.values(paths())) expect(readFileSync(path, 'utf8')).toBe('mine');
  });

  it('puts replaced files back when a later one cannot be replaced', async () => {
    writeProject(revenue);
    write(paths().fixture, 'mine');
    write(paths().report, 'mine');
    Object.assign(rename, { failOn: paths().report, watch: paths().fixture });
    await expect(run({ force: true })).rejects.toThrow('disk full');
    expect(rename.seen).toContain('"revenue":100'); // the fixture had been replaced by then
    expect(readFileSync(paths().fixture, 'utf8')).toBe('mine');
    expect(readFileSync(paths().report, 'utf8')).toBe('mine');
    expect(existsSync(paths().spec)).toBe(false); // it did not exist before
    expect(readdirSync(dirname(paths().fixture))).toEqual(['demo.json']);
  });
});
