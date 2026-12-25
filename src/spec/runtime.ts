/** The parts of the spec contract the browser needs too. No Zod here: it would join the bundle. */

/**
 * Vega-Lite x time units a brushed axis may use, and the period each bins to. UTC only: local
 * units would bin differently per viewer, while the data and filters work in UTC.
 */
export const INTERVAL_TIME_UNITS = {
  utcyearmonthdate: 'day',
  utcyearweek: 'week',
  utcyearmonth: 'month',
} as const;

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
