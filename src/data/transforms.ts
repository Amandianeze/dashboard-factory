/** Pure data helpers shared by every renderer. Keep these framework-free and unit-tested. */
import type { FilterSpec, KpiPanel } from '../spec/types';

export type Row = Record<string, unknown>;
/** filter id → selected values; an empty or missing array means "no filter". */
export type FilterState = Record<string, string[]>;

export function applyFilters(
  rows: Row[],
  panelId: string,
  filters: FilterSpec[],
  state: FilterState,
): Row[] {
  const active = filters.filter((f) => f.appliesTo.includes(panelId) && state[f.id]?.length);
  if (!active.length) return rows;
  return rows.filter((r) => active.every((f) => state[f.id]!.includes(String(r[f.field]))));
}

/**
 * What a screen reader hears after a filter change (a polite status, not on first load): the
 * selection in force, and how many panels it leaves empty.
 */
export function filterAnnouncement(
  filters: FilterSpec[],
  state: FilterState,
  emptyPanels: number,
): string {
  const active = filters
    .filter((f) => state[f.id]?.length)
    .map((f) => `${f.label}: ${state[f.id]!.join(', ')}`);
  if (!active.length) return 'Filters cleared. Showing all data.';
  const empty =
    emptyPanels === 0
      ? ''
      : ` ${emptyPanels} ${emptyPanels === 1 ? 'panel has' : 'panels have'} no matching data.`;
  return `Filtered by ${active.join('; ')}.${empty}`;
}

export function distinctValues(rows: Row[], field: string): string[] {
  return [...new Set(rows.map((r) => String(r[field])))].sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );
}

const num = (v: unknown) => (typeof v === 'number' ? v : Number(v));

export function aggregate(rows: Row[], field: string, op: KpiPanel['aggregate'] | 'count'): number {
  if (op === 'count') return rows.length;
  if (op === 'distinct') return new Set(rows.map((r) => r[field])).size;
  const values = rows.map((r) => num(r[field])).filter((v) => Number.isFinite(v));
  if (!values.length) return NaN;
  switch (op) {
    case 'sum':
      return values.reduce((a, b) => a + b, 0);
    case 'mean':
      return values.reduce((a, b) => a + b, 0) / values.length;
    case 'min':
      return Math.min(...values);
    case 'max':
      return Math.max(...values);
  }
}

/** Group rows by `keys` and aggregate `field` per group. Groups keep first-seen order. */
export function groupAggregate(
  rows: Row[],
  keys: string[],
  field: string,
  op: 'sum' | 'mean' | 'count',
): Row[] {
  const groups = new Map<string, Row[]>();
  for (const r of rows) {
    const k = JSON.stringify(keys.map((key) => r[key]));
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  return [...groups.values()].map((g) => {
    const out: Row = {};
    keys.forEach((key) => (out[key] = g[0]![key]));
    out[field] = aggregate(g, field, op);
    return out;
  });
}

/** Sort key for an ordered field value: numbers as numbers, dates as epoch ms, else NaN. */
function orderKey(v: unknown): number {
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  const n = Number(v);
  return Number.isFinite(n) ? n : Date.parse(String(v));
}

const DAY_MS = 86_400_000;

/** Start (epoch ms) of the whole UTC period holding `t`; weeks start on Sunday and split at 1 Jan. */
export function periodStart(t: number, unit: 'week' | 'month'): number {
  const d = new Date(t);
  const y = d.getUTCFullYear();
  if (unit === 'month') return Date.UTC(y, d.getUTCMonth(), 1);
  const day = Date.UTC(y, d.getUTCMonth(), d.getUTCDate());
  return Math.max(day - d.getUTCDay() * DAY_MS, Date.UTC(y, 0, 1));
}

/**
 * A KPI's trend (sparkline): `op` of `field` per distinct value of `x`, in `x` order. Rows with a
 * missing or unorderable `x` are left out; a group with no finite value is null (a gap, not 0).
 * With `timeUnit`, `x` is binned into whole UTC periods first, and a first or last period that
 * covers fewer days than the typical period is dropped as partial.
 */
export function trendSeries(
  rows: Row[],
  x: string,
  field: string,
  op: KpiPanel['aggregate'],
  timeUnit?: 'week' | 'month',
): (number | null)[] {
  const groups = new Map<number, { rows: Row[]; days: Set<number> }>();
  for (const r of rows) {
    if (r[x] == null || r[x] === '') continue;
    const t = orderKey(r[x]);
    if (Number.isNaN(t)) continue;
    const k = timeUnit ? periodStart(t, timeUnit) : t;
    const g = groups.get(k) ?? { rows: [], days: new Set<number>() };
    g.rows.push(r);
    g.days.add(Math.floor(t / DAY_MS));
    groups.set(k, g);
  }
  let ordered = [...groups.entries()].sort(([a], [b]) => a - b).map(([, g]) => g);
  if (timeUnit && ordered.length > 2) {
    const sizes = ordered.map((g) => g.days.size).sort((a, b) => a - b);
    const typical = sizes[Math.floor(sizes.length / 2)]!;
    const full = (g: (typeof ordered)[number]) => g.days.size >= typical;
    ordered = ordered.filter((g, i) => (i > 0 && i < ordered.length - 1) || full(g));
  }
  return ordered.map((g) => {
    const v = aggregate(g.rows, field, op);
    return Number.isFinite(v) ? v : null;
  });
}
