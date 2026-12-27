/**
 * Rubric grader (docs/factory/eval.md): deterministic chart-choice checks over a parsed spec and
 * its fixture rows. Pure: no file or network access, so the same input always grades the same.
 */
import type { Row } from '../../src/data/transforms';
import { vegaLiteFieldRefs } from '../../src/spec/schema';
import type { DashboardSpec, PanelSpec } from '../../src/spec/types';

export type Severity = 'blocker' | 'should-fix' | 'nit';

/** Rule id → severity. The table in docs/factory/eval.md §2 is the contract. */
export const RULES = {
  'choice.pie-slices': 'blocker',
  'choice.dual-axis': 'blocker',
  'choice.bar-zero': 'blocker',
  'choice.sorted-bars': 'should-fix',
  'encoding.max-series': 'should-fix',
  'encoding.utc-time': 'should-fix',
  'text.tooltip-format': 'should-fix',
  'text.title-specific': 'nit',
  'layout.kpis-first': 'should-fix',
  'layout.kpi-row-max': 'should-fix',
  'layout.panel-count': 'should-fix',
  'filters.applies-to-all': 'should-fix',
  'tokens.no-config': 'should-fix',
} as const satisfies Record<string, Severity>;
export type RuleId = keyof typeof RULES;

export interface Finding {
  rule: RuleId;
  severity: Severity;
  /** Panel id, or `dashboard` for rules about the whole page. */
  panel: string;
  evidence: string;
}

const MAX_PIE_SLICES = 3;
const MAX_SERIES = 8;
const MAX_KPIS_PER_ROW = 3;
const MAX_PANELS = 8;
const GENERIC_TITLE = /\b(chart|graph|plot|visuali[sz]ation)s?\b/i;

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

/** A Vega-Lite unit view (one with a `mark`) and the encoding it inherits from enclosing layers. */
interface UnitView {
  mark: string;
  encoding: Json;
  path: string;
}

function unitViews(view: Json, inherited: Json = {}, path = 'spec'): UnitView[] {
  const encoding = { ...inherited, ...(isObj(view.encoding) ? view.encoding : {}) };
  const out: UnitView[] = [];
  if ('mark' in view) {
    const m = view.mark;
    const mark = typeof m === 'string' ? m : isObj(m) && typeof m.type === 'string' ? m.type : '';
    out.push({ mark, encoding, path });
  }
  for (const key of ['layer', 'concat', 'hconcat', 'vconcat'] as const) {
    const children = view[key];
    if (!Array.isArray(children)) continue;
    children.forEach((c, i) => {
      if (isObj(c))
        out.push(...unitViews(c, key === 'layer' ? encoding : {}, `${path}.${key}[${i}]`));
    });
  }
  if (isObj(view.spec)) out.push(...unitViews(view.spec, {}, `${path}.spec`)); // facet, repeat
  return out;
}

/** Every object in a JSON tree, with its path. */
function objects(node: unknown, path: string, out: { obj: Json; path: string }[] = []) {
  if (Array.isArray(node)) node.forEach((n, i) => objects(n, `${path}[${i}]`, out));
  else if (isObj(node)) {
    out.push({ obj: node, path });
    for (const [k, v] of Object.entries(node)) objects(v, `${path}.${k}`, out);
  }
  return out;
}

const channel = (enc: Json, name: string): Json | undefined =>
  isObj(enc[name]) ? (enc[name] as Json) : undefined;

const isCategorical = (def: Json | undefined) => def?.type === 'nominal' || def?.type === 'ordinal';

export function gradeSpec(spec: DashboardSpec, data: Record<string, Row[]>): Finding[] {
  const findings: Finding[] = [];
  const add = (rule: RuleId, panel: string, evidence: string) =>
    findings.push({ rule, severity: RULES[rule], panel, evidence });

  /** Distinct values of a fixture field; undefined when the rows don't have it (derived fields). */
  const distinct = (dataset: string, field: string): number | undefined => {
    const rows = data[dataset];
    if (!rows?.length || !(field in rows[0]!)) return undefined;
    return new Set(rows.map((r) => r[field])).size;
  };

  for (const [id, panel] of Object.entries(spec.panels)) {
    if (GENERIC_TITLE.test(panel.title))
      add('text.title-specific', id, `title "${panel.title}" names the chart, not what it shows`);
    gradePanel(id, panel);
  }

  function gradePanel(id: string, panel: PanelSpec) {
    const fieldTypes = spec.datasets[panel.dataset]?.fields ?? {};
    const count = (field: string) => distinct(panel.dataset, field);

    if (panel.renderer === 'plotly' && panel.trace.groupBy) {
      const n = count(panel.trace.groupBy);
      if (n !== undefined && n > MAX_SERIES)
        add('encoding.max-series', id, `trace.groupBy "${panel.trace.groupBy}" has ${n} values`);
    }

    if (panel.renderer === 'flint') {
      const fields = Object.entries(panel.chart.encodings).flatMap(([ch, e]) => {
        const f =
          typeof e === 'string' ? e : isObj(e) && typeof e.field === 'string' ? e.field : '';
        return f ? [{ ch, f }] : [];
      });
      const categorical = fields.filter(
        ({ f }) => fieldTypes[f] === 'nominal' || fieldTypes[f] === 'ordinal',
      );
      if (/pie|donut/i.test(panel.chart.chartType))
        for (const { ch, f } of categorical) {
          const n = count(f);
          if (n !== undefined && n > MAX_PIE_SLICES)
            add('choice.pie-slices', id, `chart.encodings.${ch} "${f}" has ${n} slices`);
        }
      for (const { ch, f } of categorical.filter((x) => x.ch === 'color')) {
        const n = count(f);
        if (n !== undefined && n > MAX_SERIES)
          add('encoding.max-series', id, `chart.encodings.${ch} "${f}" has ${n} values`);
      }
    }

    if (panel.renderer !== 'vega-lite') return;
    const vl = panel.spec as Json;
    const { derived } = vegaLiteFieldRefs(vl);
    const raw = (f: unknown): f is string => typeof f === 'string' && !derived.includes(f);

    if ('config' in vl) add('tokens.no-config', id, 'spec.config overrides the theme config');

    for (const { obj, path } of objects(vl, 'spec')) {
      if (isObj(obj.resolve) && isObj(obj.resolve.scale) && obj.resolve.scale.y === 'independent')
        add('choice.dual-axis', id, `${path}.resolve.scale.y: independent`);
      const tu = isObj(obj.timeUnit) ? obj.timeUnit.unit : obj.timeUnit;
      if (typeof tu === 'string' && !tu.startsWith('utc'))
        add('encoding.utc-time', id, `${path}.timeUnit: ${tu}`);
    }

    for (const { mark, encoding, path } of unitViews(vl)) {
      const color = channel(encoding, 'color');
      if (isCategorical(color) && raw(color?.field)) {
        const n = count(color.field);
        if (n !== undefined && n > (mark === 'arc' ? MAX_PIE_SLICES : MAX_SERIES))
          add(
            mark === 'arc' ? 'choice.pie-slices' : 'encoding.max-series',
            id,
            `${path}.encoding.color "${color.field}" has ${n} values`,
          );
      }

      if (mark === 'bar')
        for (const axis of ['x', 'y']) {
          const def = channel(encoding, axis);
          if (!def) continue;
          if (def.type === 'nominal' && !('sort' in def))
            add(
              'choice.sorted-bars',
              id,
              `${path}.encoding.${axis} "${String(def.field)}" has no sort`,
            );
          const scale = isObj(def.scale) ? def.scale : undefined;
          const domain = scale?.domain;
          const excludesZero =
            Array.isArray(domain) &&
            domain.length === 2 &&
            domain.every((d) => typeof d === 'number') &&
            (Math.min(...domain) > 0 || Math.max(...domain) < 0);
          // A range bar (x to x2 field) has no baseline: its length is the difference.
          const isRange = typeof channel(encoding, `${axis}2`)?.field === 'string';
          if (def.type === 'quantitative' && !isRange && (scale?.zero === false || excludesZero))
            add('choice.bar-zero', id, `${path}.encoding.${axis}.scale does not start at 0`);
        }

      const tooltip = encoding.tooltip;
      const tips = Array.isArray(tooltip) ? tooltip : isObj(tooltip) ? [tooltip] : [];
      for (const t of tips)
        if (isObj(t) && t.type === 'quantitative' && !('format' in t))
          add(
            'text.tooltip-format',
            id,
            `${path}.encoding.tooltip "${String(t.field)}" has no format`,
          );
    }
  }

  // Layout and filters.
  let belowChart = false;
  spec.layout.rows.forEach((row, r) => {
    const kpis = row.cells.filter((c) => spec.panels[c.panel]?.renderer === 'kpi');
    if (belowChart)
      for (const c of kpis) add('layout.kpis-first', c.panel, `layout.rows[${r}] is below a chart`);
    if (kpis.length > MAX_KPIS_PER_ROW)
      add('layout.kpi-row-max', 'dashboard', `layout.rows[${r}] has ${kpis.length} KPIs`);
    if (kpis.length < row.cells.length) belowChart = true;
  });

  const panelCount = Object.keys(spec.panels).length;
  if (panelCount > MAX_PANELS)
    add('layout.panel-count', 'dashboard', `${panelCount} panels; split into two dashboards`);

  spec.filters.forEach((f, i) => {
    for (const [id, p] of Object.entries(spec.panels))
      if (p.dataset === f.dataset && !f.appliesTo.includes(id))
        add('filters.applies-to-all', id, `filters[${i}] "${f.id}" leaves out this panel`);
  });

  // One finding per rule and panel; the first piece of evidence is enough to act on.
  const seen = new Set<string>();
  return findings.filter((f) => {
    const key = `${f.rule}@${f.panel}`;
    return !seen.has(key) && seen.add(key);
  });
}

export function summarize(findings: Finding[]) {
  const n = (s: Severity) => findings.filter((f) => f.severity === s).length;
  return {
    pass: n('blocker') === 0,
    blocker: n('blocker'),
    'should-fix': n('should-fix'),
    nit: n('nit'),
  };
}
