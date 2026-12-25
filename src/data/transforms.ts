/** Pure data helpers shared by every renderer. Keep these framework-free and unit-tested. */
import { max, min, utcFormat } from 'd3';
import { INTERVAL_TIME_UNITS } from '../spec/runtime';
import type { DashboardSpec, FilterSpec, KpiPanel } from '../spec/types';

export type Row = Record<string, unknown>;

/** A chosen range, bounds inclusive: epoch ms for temporal fields. */
export type IntervalValue = { from: number; to: number };
/**
 * Filter and interaction id → selection: values for a filter (empty or missing = no filter), a
 * range for an interval interaction (missing = no range).
 */
export type FilterState = Record<string, string[] | IntervalValue>;

export const isInterval = (v: FilterState[string] | undefined): v is IntervalValue =>
  !!v && !Array.isArray(v);
/** The values selected for a filter; [] when none (or when the id holds a range). */
export const selectedValues = (state: FilterState, id: string): string[] => {
  const v = state[id];
  return Array.isArray(v) ? v : [];
};

/**
 * An interval interaction resolved against its source panel (docs/interactions/lld.md): the field,
 * its type, and the period the source's x bins it to. A row matches when its value, floored to
 * that period, lies in the range: the test Vega-Lite applies to a brush on that axis.
 */
export interface IntervalFilter {
  id: string;
  label: string;
  field: string;
  fieldType: 'temporal' | 'quantitative';
  unit?: Period;
  source: string;
  dataset: string;
  appliesTo: string[];
}

export function resolveIntervals(
  spec: Pick<DashboardSpec, 'interactions' | 'panels' | 'datasets'>,
): IntervalFilter[] {
  return spec.interactions.flatMap((x) => {
    const src = spec.panels[x.source];
    if (src?.renderer !== 'vega-lite') return [];
    const fieldType = spec.datasets[src.dataset]?.fields[x.field];
    if (fieldType !== 'temporal' && fieldType !== 'quantitative') return [];
    const xEnc = (src.spec.encoding as Record<string, Record<string, unknown>> | undefined)?.x;
    const timeUnit = xEnc?.timeUnit as keyof typeof INTERVAL_TIME_UNITS | undefined;
    return [
      {
        id: x.id,
        label: x.label,
        field: x.field,
        fieldType,
        unit: timeUnit ? INTERVAL_TIME_UNITS[timeUnit] : undefined,
        source: x.source,
        dataset: src.dataset,
        appliesTo: x.appliesTo,
      },
    ];
  });
}

/**
 * The value an interval compares, floored to its period: a temporal field read as Vega reads it,
 * a quantitative one as a measure. NaN when missing.
 */
export function intervalKey(
  v: unknown,
  { fieldType, unit }: Pick<IntervalFilter, 'fieldType' | 'unit'>,
): number {
  const t = fieldType === 'temporal' ? temporalKey(v) : num(v);
  return unit && Number.isFinite(t) ? periodStart(t, unit) : t;
}

/**
 * A range as the interval tests it: bounds in order and floored to the period, so a typed From
 * or To includes its whole week (or month, or day).
 */
export function normalizeInterval({ from, to }: IntervalValue, unit?: Period): IntervalValue {
  const [lo, hi] = from <= to ? [from, to] : [to, from];
  return unit ? { from: periodStart(lo, unit), to: periodStart(hi, unit) } : { from: lo, to: hi };
}

/** Equal ranges, or both absent. */
export const sameInterval = (a?: IntervalValue, b?: IntervalValue): boolean =>
  a === b || (!!a && !!b && a.from === b.from && a.to === b.to);

/**
 * A brushed range (data units, as the chart's x scale reports it) as the interval it selects:
 * with a period, From becomes the first period start inside the brush and To the last, so the
 * bounds name the points the brush covers. Undefined when the brush covers none of them.
 */
export function brushToInterval(
  [a, b]: readonly [number, number],
  unit?: Period,
): IntervalValue | undefined {
  const [lo, hi] = a <= b ? [a, b] : [b, a];
  if (!Number.isFinite(lo) || !Number.isFinite(hi)) return undefined;
  if (!unit) return { from: lo, to: hi };
  const start = periodStart(lo, unit);
  const from = start === lo ? lo : nextPeriodStart(start, unit);
  const to = periodStart(hi, unit);
  return from <= to ? { from, to } : undefined;
}

/**
 * The brush that draws an interval. With a period, it reaches halfway to the points outside the
 * range, so the selected points sit inside it and their neighbours plainly don't.
 */
export function intervalToBrush(v: IntervalValue, unit?: Period): [number, number] {
  if (!unit) return [v.from, v.to];
  const before = periodStart(v.from - 1, unit);
  return [v.from - (v.from - before) / 2, v.to + (nextPeriodStart(v.to, unit) - v.to) / 2];
}

/** [min, max] of an interval's keys over `rows`; undefined when no row has a value. */
export function intervalExtent(rows: Row[], f: IntervalFilter): [number, number] | undefined {
  let lo = Infinity;
  let hi = -Infinity;
  for (const r of rows) {
    const k = intervalKey(r[f.field], f);
    if (!Number.isFinite(k)) continue;
    if (k < lo) lo = k;
    if (k > hi) hi = k;
  }
  return lo <= hi ? [lo, hi] : undefined;
}

export function applyFilters(
  rows: Row[],
  panelId: string,
  filters: FilterSpec[],
  state: FilterState,
  intervals: IntervalFilter[] = [],
): Row[] {
  const active = filters.filter(
    (f) => f.appliesTo.includes(panelId) && selectedValues(state, f.id).length,
  );
  const ranges = intervals.flatMap((f) => {
    const v = state[f.id];
    return f.appliesTo.includes(panelId) && isInterval(v) ? [{ f, v }] : [];
  });
  if (!active.length && !ranges.length) return rows;
  return rows.filter(
    (r) =>
      active.every((f) => selectedValues(state, f.id).includes(String(r[f.field]))) &&
      ranges.every(({ f, v }) => {
        const k = intervalKey(r[f.field], f);
        return k >= v.from && k <= v.to;
      }),
  );
}

const formatDay = utcFormat('%-d %b %Y');
/** A range for people: UTC dates for temporal fields, grouped numbers otherwise. */
export function formatInterval(v: IntervalValue, f: Pick<IntervalFilter, 'fieldType'>): string {
  const show = (n: number) =>
    f.fieldType === 'temporal' ? formatDay(new Date(n)) : n.toLocaleString('en-US');
  return `${show(v.from)} – ${show(v.to)}`;
}

/**
 * What a screen reader hears after a filter change (a polite status, not on first load): the
 * selection in force, and how many panels it leaves empty.
 */
export function filterAnnouncement(
  filters: FilterSpec[],
  state: FilterState,
  emptyPanels: number,
  intervals: IntervalFilter[] = [],
): string {
  const active = [
    ...filters
      .filter((f) => selectedValues(state, f.id).length)
      .map((f) => `${f.label}: ${selectedValues(state, f.id).join(', ')}`),
    ...intervals.flatMap((f) => {
      const v = state[f.id];
      return isInterval(v) ? [`${f.label}: ${formatInterval(v, f)}`] : [];
    }),
  ];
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

/** A measure as a number: numbers and non-blank numeric strings; anything else (null, '') is NaN. */
const num = (v: unknown) =>
  typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;

/** `op` over `field`, skipping missing and non-finite values as Vega-Lite does; NaN when none. */
export function aggregate(rows: Row[], field: string, op: KpiPanel['aggregate'] | 'count'): number {
  if (op === 'count') return rows.length;
  if (op === 'distinct') return new Set(rows.map((r) => r[field]).filter((v) => v != null)).size;
  const values = rows.map((r) => num(r[field])).filter((v) => Number.isFinite(v));
  if (!values.length) return NaN;
  switch (op) {
    case 'sum':
      return values.reduce((a, b) => a + b, 0);
    case 'mean':
      return values.reduce((a, b) => a + b, 0) / values.length;
    case 'min':
      return min(values)!;
    case 'max':
      return max(values)!;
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

/** A temporal value as epoch ms, read as Vega's toDate does: "2026" is 1 Jan 2026, not 2026 ms. */
function temporalKey(v: unknown): number {
  if (typeof v === 'number') return v;
  if (v instanceof Date) return v.getTime();
  return Date.parse(String(v));
}

const DAY_MS = 86_400_000;

/** A UTC calendar period; weeks start on Sunday and split at 1 Jan (Vega-Lite's utcyearweek). */
export type Period = 'day' | 'week' | 'month';

/** Start (epoch ms) of the whole UTC period holding `t`. */
export function periodStart(t: number, unit: Period): number {
  const d = new Date(t);
  const y = d.getUTCFullYear();
  if (unit === 'month') return Date.UTC(y, d.getUTCMonth(), 1);
  const day = Date.UTC(y, d.getUTCMonth(), d.getUTCDate());
  if (unit === 'day') return day;
  return Math.max(day - d.getUTCDay() * DAY_MS, Date.UTC(y, 0, 1));
}

/** Start of the UTC period after the one holding `t` (a week also ends at 1 Jan). */
export function nextPeriodStart(t: number, unit: Period): number {
  const d = new Date(periodStart(t, unit));
  const y = d.getUTCFullYear();
  if (unit === 'month') return Date.UTC(y, d.getUTCMonth() + 1, 1);
  if (unit === 'day') return d.getTime() + DAY_MS;
  return Math.min(periodStart(d.getTime() + 7 * DAY_MS, 'week'), Date.UTC(y + 1, 0, 1));
}

/**
 * A KPI's trend (sparkline): `op` of `field` per distinct value of `x`, in `x` order. Rows with a
 * missing or unorderable `x` are left out; a group with no finite value is null (a gap, not 0).
 * With `timeUnit`, `x` is a date binned into whole UTC periods first, and a first or last period
 * is dropped as partial when it has data on fewer days than both the typical period and the
 * calendar period (so a complete February stays, and so do weekday-only weeks).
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
    const t = timeUnit ? temporalKey(r[x]) : orderKey(r[x]);
    if (Number.isNaN(t)) continue;
    const k = timeUnit ? periodStart(t, timeUnit) : t;
    const g = groups.get(k) ?? { rows: [], days: new Set<number>() };
    g.rows.push(r);
    g.days.add(Math.floor(t / DAY_MS));
    groups.set(k, g);
  }
  let ordered = [...groups.entries()].sort(([a], [b]) => a - b);
  if (timeUnit && ordered.length > 2) {
    const sizes = ordered.map(([, g]) => g.days.size).sort((a, b) => a - b);
    const typical = sizes[Math.floor(sizes.length / 2)]!;
    const full = ([k, g]: (typeof ordered)[number]) =>
      g.days.size >= Math.min(typical, (nextPeriodStart(k, timeUnit) - k) / DAY_MS);
    ordered = ordered.filter((e, i) => (i > 0 && i < ordered.length - 1) || full(e));
  }
  return ordered.map(([, g]) => {
    const v = aggregate(g.rows, field, op);
    return Number.isFinite(v) ? v : null;
  });
}
