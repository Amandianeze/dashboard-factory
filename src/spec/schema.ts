/**
 * Dashboard Spec — the single source of truth for every dashboard.
 *
 * A dashboard is a YAML file in /dashboards validated by this schema. Code is generated or written
 * *from* specs; never the other way round. When you change this file, run `pnpm run spec:schema`
 * to regenerate dashboards/dashboard.schema.json (editor autocomplete) and `pnpm run spec:validate`.
 */
import { z } from 'zod';
import { D3FormatString } from './d3Format';
import { WholeNumber } from './wholeNumber';
import { TablePanel as TablePanelFields } from '../../docs/lld/data-table.props';
import { KpiComparison } from '../../docs/lld/kpi-value.props';
import { KpiTrend } from '../../docs/lld/sparkline.props';
import { PANEL_KINDS, type PanelKind as PanelKindId } from './generated/panel-kinds';

export const ID_PATTERN = /^[a-z][a-z0-9_-]*$/;
const Id = z
  .string()
  .regex(ID_PATTERN, 'ids are lowercase, start with a letter, and use only a-z 0-9 _ -');

/* ------------------------------------------------------------------ datasets */

export const FieldType = z.enum(['quantitative', 'temporal', 'nominal', 'ordinal']);
export type FieldType = z.infer<typeof FieldType>;

const Fields = z
  .record(z.string(), FieldType)
  .refine((f) => Object.keys(f).length > 0, 'declare at least one field');

const DatasetCommon = {
  description: z.string().optional(),
  /** Every field a panel may reference. Panels referencing undeclared fields fail validation. */
  fields: Fields,
  /**
   * Flint semantic types per field: a name (date: Date) or an annotation
   * ({ semanticType: Amount, unit: USD }). Flint derives scales, formats and colors from them.
   * Names are checked against Flint's registry by spec:validate.
   */
  semantics: z
    .record(
      z.string(),
      z.union([
        z.string().min(1),
        z.object({ semanticType: z.string().min(1), unit: z.string().optional() }).passthrough(),
      ]),
    )
    .optional(),
};

export const DatasetSpec = z.discriminatedUnion('source', [
  z
    .object({
      source: z.literal('fixture'),
      /** File name under public/data, e.g. sales_daily.json (an array of row objects). */
      path: z.string().endsWith('.json'),
      ...DatasetCommon,
    })
    .strict(),
  z
    .object({
      source: z.literal('api'),
      /** Phase 3: backend endpoint returning an array of row objects. */
      endpoint: z.string().startsWith('/'),
      ...DatasetCommon,
    })
    .strict(),
]);
export type DatasetSpec = z.infer<typeof DatasetSpec>;

/* ------------------------------------------------------------------- filters */

export const FilterSpec = z
  .object({
    id: Id,
    label: z.string().min(1),
    type: z.enum(['select', 'multiselect']),
    dataset: Id,
    field: z.string().min(1),
    /** Panel ids this filter applies to. Each must use the same dataset. */
    appliesTo: z.array(Id).min(1),
  })
  .strict();
export type FilterSpec = z.infer<typeof FilterSpec>;

/**
 * Cross-panel interaction (docs/interactions/lld.md): a range chosen on `source`'s x axis (or in
 * the filter bar's From/To inputs) filters the `appliesTo` panels. Shares filter state, so ids are
 * unique across filters and interactions.
 */
export const InteractionSpec = z
  .object({
    id: Id,
    label: z.string().min(1),
    /** `interval`: a range on a temporal or quantitative field. Point selections come later. */
    type: z.enum(['interval']),
    /** The vega-lite panel people brush; `field` must be its x field. */
    source: Id,
    field: z.string().min(1),
    /** Panels filtered by the range. Each must use the source's dataset; not the source itself. */
    appliesTo: z.array(Id).min(1),
  })
  .strict();
export type InteractionSpec = z.infer<typeof InteractionSpec>;

/**
 * Vega-Lite x time units a brushed axis may use, and the period each bins to. UTC only: local
 * units would bin differently per viewer, while the data and filters work in UTC.
 */
export const INTERVAL_TIME_UNITS = {
  utcyearmonthdate: 'day',
  utcyearweek: 'week',
  utcyearmonth: 'month',
} as const;

/* -------------------------------------------------------------------- panels */

/**
 * The catalog organism a panel renders as. Generated from catalog.json (docs/lld front matter):
 * only built panel organisms are allowed, and each allows a fixed set of renderers.
 */
export const PanelKind = z
  .enum(Object.keys(PANEL_KINDS) as [PanelKindId, ...PanelKindId[]])
  .describe(
    `Catalog organism this panel renders as (catalog.json): ${Object.keys(PANEL_KINDS).join(', ')}.`,
  );

const PanelCommon = {
  title: z.string().min(1),
  description: z.string().optional(),
  kind: PanelKind,
  dataset: Id,
};

export const KpiPanel = z
  .object({
    ...PanelCommon,
    renderer: z.literal('kpi'),
    field: z.string().min(1),
    aggregate: z.enum(['sum', 'mean', 'min', 'max', 'count', 'distinct']),
    /** d3-format specifier, e.g. "$,.0f" or ".1%". */
    format: D3FormatString.default(',.0f'),
    /** Period comparison (kpi-value): delta and delta % against the same aggregate of another field. */
    comparison: KpiComparison.optional(),
    /** Sparkline (sparkline): the same aggregate per value of `trend.x`, in order. */
    trend: KpiTrend.optional(),
  })
  .strict();

export const VegaLitePanel = z
  .object({
    ...PanelCommon,
    renderer: z.literal('vega-lite'),
    /** A Vega-Lite spec WITHOUT `data`, `width` or `height` — the runtime injects those. */
    spec: z
      .record(z.string(), z.unknown())
      .refine((s) => !('data' in s), 'omit `data`; the runtime injects the panel dataset')
      .refine(
        (s) => !('width' in s) && !('height' in s),
        'omit `width`/`height`; panels size to their layout cell',
      ),
  })
  .strict();

export const D3Panel = z
  .object({
    ...PanelCommon,
    renderer: z.literal('d3'),
    /** Name of a chart in src/components/d3/charts.ts. */
    component: z.string().min(1),
    /** Validated against that chart's propsSchema. */
    props: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

export const PlotlyPanel = z
  .object({
    ...PanelCommon,
    renderer: z.literal('plotly'),
    trace: z
      .object({
        /** Limited to what plotly.js-basic-dist-min ships (keeps the bundle small). */
        type: z.enum(['scatter', 'bar']),
        x: z.string().min(1),
        y: z.string().min(1),
        /** Split into one trace per distinct value of this field. */
        groupBy: z.string().optional(),
        /** Aggregate y per x (and group) before plotting. Omit to plot raw rows. */
        aggregate: z.enum(['sum', 'mean']).optional(),
        mode: z.enum(['markers', 'lines', 'lines+markers']).optional(),
      })
      .strict(),
    layout: z.record(z.string(), z.unknown()).default({}),
  })
  .strict();

const FlintEncoding = z.union([z.string().min(1), z.record(z.string(), z.unknown())]);

export const FlintPanel = z
  .object({
    ...PanelCommon,
    renderer: z.literal('flint'),
    /**
     * A Flint chart_spec WITHOUT data, size or title — the runtime injects rows, sizes the chart to
     * its layout cell and the panel header shows the title. Compiled to Vega-Lite.
     */
    chart: z
      .object({
        /** A Flint Vega-Lite template, e.g. "Line Chart", "Heatmap", "Bar Chart". */
        chartType: z.string().min(1),
        /** Channel → field name, or { field, aggregate, sortOrder, … }. Arrays fold measures. */
        encodings: z
          .record(z.string(), z.union([FlintEncoding, z.array(FlintEncoding).min(1)]))
          .refine((e) => Object.keys(e).length > 0, 'declare at least one encoding'),
        /** Template-specific options (see getChartOptions in flint-chart). */
        chartProperties: z.record(z.string(), z.unknown()).optional(),
      })
      .strict(),
  })
  .strict();

/** A data table (data-table organism). Column and sort contract: docs/lld/data-table.props.ts. */
export const TablePanel = z.object({ ...PanelCommon, ...TablePanelFields.shape }).strict();

export const PanelSpec = z.discriminatedUnion('renderer', [
  KpiPanel,
  VegaLitePanel,
  D3Panel,
  PlotlyPanel,
  FlintPanel,
  TablePanel,
]);
export type PanelSpec = z.infer<typeof PanelSpec>;
export type Renderer = PanelSpec['renderer'];

/* -------------------------------------------------------------------- layout */

export const LayoutCell = z
  .object({
    panel: Id,
    /** Columns out of 12. */
    span: WholeNumber().min(1).max(12),
  })
  .strict();

export const LayoutRow = z
  .object({
    /** Row height in px on desktop. */
    height: WholeNumber().min(80).max(900).default(320),
    cells: z.array(LayoutCell).min(1),
  })
  .strict()
  .refine((r) => r.cells.reduce((n, c) => n + c.span, 0) <= 12, 'row spans must total 12 or less');

/* ----------------------------------------------------------------- dashboard */

const DashboardObject = z
  .object({
    version: z.literal(1),
    id: Id,
    title: z.string().min(1),
    description: z.string().optional(),
    datasets: z.record(z.string(), DatasetSpec),
    filters: z.array(FilterSpec).default([]),
    interactions: z.array(InteractionSpec).default([]),
    layout: z.object({ rows: z.array(LayoutRow).min(1) }).strict(),
    panels: z.record(z.string(), PanelSpec),
  })
  .strict();

type DashboardShape = z.infer<typeof DashboardObject>;

/** Collect every `field` referenced in a Vega-Lite spec, minus fields created by transforms. */
export function vegaLiteFieldRefs(spec: Record<string, unknown>): {
  used: string[];
  derived: string[];
} {
  const used = new Set<string>();
  const derived = new Set<string>();
  const walk = (node: unknown, key?: string) => {
    if (Array.isArray(node)) return node.forEach((n) => walk(n, key));
    if (!node || typeof node !== 'object') return;
    for (const [k, v] of Object.entries(node)) {
      if (k === 'field' && typeof v === 'string') used.add(v.split('.')[0]!);
      else if (k === 'as' && key === 'transform') {
        (Array.isArray(v) ? v : [v]).forEach((a) => typeof a === 'string' && derived.add(a));
      } else walk(v, k === 'transform' ? 'transform' : key);
    }
  };
  walk(spec);
  return { used: [...used], derived: [...derived] };
}

/** Field names referenced by Flint encodings (bare strings, `{ field }`, or arrays of either). */
export function flintFieldRefs(encodings: Record<string, unknown>): string[] {
  const refs = (e: unknown): string[] => {
    if (typeof e === 'string') return [e];
    if (Array.isArray(e)) return e.flatMap(refs);
    if (e && typeof e === 'object' && 'field' in e && typeof e.field === 'string') return [e.field];
    return [];
  };
  return [...new Set(Object.values(encodings).flatMap(refs))];
}

/** A spec-supplied name looked up among own keys only, so "constructor" is not a dataset. */
const own = <T>(record: Record<string, T>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;
const ownField = (ds: { fields: Record<string, FieldType> } | undefined, field: string) =>
  ds && own(ds.fields, field);

function crossReferences(d: DashboardShape, ctx: z.RefinementCtx) {
  const issue = (path: (string | number)[], message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });

  for (const [key, ds] of Object.entries(d.datasets)) {
    if (!ID_PATTERN.test(key)) issue(['datasets', key], `invalid dataset id "${key}"`);
    for (const f of Object.keys(ds.semantics ?? {}))
      if (!Object.hasOwn(ds.fields, f))
        issue(['datasets', key, 'semantics', f], `field "${f}" is not declared in "${key}".fields`);
  }
  for (const key of Object.keys(d.panels))
    if (!ID_PATTERN.test(key)) issue(['panels', key], `invalid panel id "${key}"`);

  // Layout: every cell points at a panel, every panel is placed exactly once.
  const placed = new Map<string, number>();
  d.layout.rows.forEach((row, r) =>
    row.cells.forEach((cell, c) => {
      if (!own(d.panels, cell.panel))
        issue(['layout', 'rows', r, 'cells', c, 'panel'], `unknown panel "${cell.panel}"`);
      placed.set(cell.panel, (placed.get(cell.panel) ?? 0) + 1);
    }),
  );
  for (const id of Object.keys(d.panels)) {
    const n = placed.get(id) ?? 0;
    if (n === 0) issue(['panels', id], `panel "${id}" is not placed in layout.rows`);
    if (n > 1) issue(['panels', id], `panel "${id}" is placed ${n} times`);
  }

  // Panels: kind allows the renderer, dataset exists and every referenced field is declared.
  for (const [id, p] of Object.entries(d.panels)) {
    const allowed: readonly string[] = PANEL_KINDS[p.kind].renderers;
    if (!allowed.includes(p.renderer))
      issue(
        ['panels', id, 'kind'],
        `kind "${p.kind}" renders with ${allowed.join(' | ')}, not "${p.renderer}"`,
      );
    const ds = own(d.datasets, p.dataset);
    if (!ds) {
      issue(['panels', id, 'dataset'], `unknown dataset "${p.dataset}"`);
      continue;
    }
    const has = (f: string) => Object.hasOwn(ds.fields, f);
    const need = (path: (string | number)[], f: string | undefined) => {
      if (f !== undefined && !has(f))
        issue(['panels', id, ...path], `field "${f}" is not declared in dataset "${p.dataset}"`);
    };
    switch (p.renderer) {
      case 'kpi':
        if (p.aggregate !== 'count') need(['field'], p.field);
        if (
          ['sum', 'mean'].includes(p.aggregate) &&
          has(p.field) &&
          ds.fields[p.field] !== 'quantitative'
        )
          issue(['panels', id, 'aggregate'], `"${p.aggregate}" needs a quantitative field`);
        if (p.comparison) {
          const f = p.comparison.compareTo.field;
          need(['comparison', 'compareTo', 'field'], f);
          if (has(f) && ds.fields[f] !== 'quantitative')
            issue(['panels', id, 'comparison'], `compareTo field "${f}" must be quantitative`);
          if (p.aggregate === 'count' || p.aggregate === 'distinct')
            issue(
              ['panels', id, 'comparison'],
              `a comparison needs sum, mean, min or max, not ${p.aggregate}`,
            );
        }
        if (p.trend) {
          const x = p.trend.x;
          need(['trend', 'x'], x);
          if (has(x) && !['temporal', 'quantitative'].includes(ds.fields[x]!))
            issue(
              ['panels', id, 'trend', 'x'],
              `trend x "${x}" must be temporal or quantitative, so its order means something`,
            );
          if (p.trend.timeUnit && has(x) && ds.fields[x] !== 'temporal')
            issue(
              ['panels', id, 'trend', 'timeUnit'],
              `timeUnit "${p.trend.timeUnit}" needs a temporal x, not ${ds.fields[x]}`,
            );
        }
        break;
      case 'plotly':
        need(['trace', 'x'], p.trace.x);
        need(['trace', 'y'], p.trace.y);
        need(['trace', 'groupBy'], p.trace.groupBy);
        break;
      case 'vega-lite': {
        const { used, derived } = vegaLiteFieldRefs(p.spec);
        used.filter((f) => !derived.includes(f)).forEach((f) => need(['spec'], f));
        break;
      }
      case 'flint':
        flintFieldRefs(p.chart.encodings).forEach((f) => need(['chart', 'encodings'], f));
        break;
      case 'd3':
        break; // props are checked against the D3 chart registry in validate.ts
      case 'table': {
        p.columns.forEach((c, i) => need(['columns', i, 'field'], c.field));
        if (p.sort && !p.columns.some((c) => c.field === p.sort!.field))
          issue(['panels', id, 'sort', 'field'], `sort field "${p.sort.field}" is not a column`);
        p.columns.forEach((c, i) => {
          if (c.conditional === 'sign' && has(c.field) && ds.fields[c.field] !== 'quantitative')
            issue(['panels', id, 'columns', i, 'conditional'], `"sign" needs a quantitative field`);
        });
        break;
      }
    }
  }

  // Filters: dataset + field exist, targets exist and share the dataset.
  const filterIds = new Set<string>();
  d.filters.forEach((f, i) => {
    if (filterIds.has(f.id)) issue(['filters', i, 'id'], `duplicate filter id "${f.id}"`);
    filterIds.add(f.id);
    const ds = own(d.datasets, f.dataset);
    if (!ds) return issue(['filters', i, 'dataset'], `unknown dataset "${f.dataset}"`);
    if (!Object.hasOwn(ds.fields, f.field))
      issue(['filters', i, 'field'], `field "${f.field}" is not declared in "${f.dataset}"`);
    f.appliesTo.forEach((pid, j) => {
      const p = own(d.panels, pid);
      if (!p) issue(['filters', i, 'appliesTo', j], `unknown panel "${pid}"`);
      else if (p.dataset !== f.dataset)
        issue(
          ['filters', i, 'appliesTo', j],
          `panel "${pid}" uses dataset "${p.dataset}", not "${f.dataset}"`,
        );
    });
  });

  // Interactions: a single-view vega-lite source brushed on its x field; targets share its data.
  d.interactions.forEach((x, i) => {
    const at = (...path: (string | number)[]) => ['interactions', i, ...path];
    if (filterIds.has(x.id)) issue(at('id'), `duplicate filter or interaction id "${x.id}"`);
    filterIds.add(x.id);
    const src = own(d.panels, x.source);
    if (!src) return issue(at('source'), `unknown panel "${x.source}"`);
    if (src.renderer !== 'vega-lite')
      return issue(
        at('source'),
        `panel "${x.source}" (${src.renderer}) can't be an interaction source; use a vega-lite panel`,
      );
    const fieldType = ownField(own(d.datasets, src.dataset), x.field);
    if (!fieldType) issue(at('field'), `field "${x.field}" is not declared in "${src.dataset}"`);
    else if (fieldType !== 'temporal' && fieldType !== 'quantitative')
      issue(at('field'), `interval field "${x.field}" must be temporal or quantitative`);
    const vl = src.spec as Record<string, unknown>;
    const composite = ['layer', 'facet', 'concat', 'hconcat', 'vconcat', 'repeat'].find(
      (k) => k in vl,
    );
    if (composite)
      issue(
        at('source'),
        `panel "${x.source}" is a composite view (${composite}); brushing needs a single view`,
      );
    if ('params' in vl)
      issue(
        at('source'),
        `panel "${x.source}" declares its own params; remove them or drop the interaction`,
      );
    const xEnc = (vl.encoding as Record<string, unknown> | undefined)?.x as
      Record<string, unknown> | undefined;
    if (xEnc?.field !== x.field)
      issue(at('field'), `"${x.field}" is not the x field of panel "${x.source}"`);
    else if (
      xEnc.timeUnit !== undefined &&
      !(typeof xEnc.timeUnit === 'string' && Object.hasOwn(INTERVAL_TIME_UNITS, xEnc.timeUnit))
    )
      issue(
        at('source'),
        `panel "${x.source}" x timeUnit ${JSON.stringify(xEnc.timeUnit)} can't be brushed; use ${Object.keys(INTERVAL_TIME_UNITS).join(', ')} or none`,
      );
    x.appliesTo.forEach((pid, j) => {
      const p = own(d.panels, pid);
      if (!p) issue(at('appliesTo', j), `unknown panel "${pid}"`);
      else if (pid === x.source)
        issue(at('appliesTo', j), `panel "${pid}" is the source; a chart doesn't filter itself`);
      else if (p.dataset !== src.dataset)
        issue(
          at('appliesTo', j),
          `panel "${pid}" uses dataset "${p.dataset}", not "${src.dataset}"`,
        );
    });
  });
}

export const DashboardSpec = DashboardObject.superRefine(crossReferences);
export type DashboardSpec = z.infer<typeof DashboardSpec>;
