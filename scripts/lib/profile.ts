/**
 * Pure data profiling helpers shared by `scripts/profile-fixture.ts` and unit tests.
 * Validates declared field types on dashboard specs, infers types on raw JSON fixtures,
 * prints distinct values when cardinality is low (<= 20), and flags partial UTC calendar periods.
 */
import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import { nextPeriodStart, periodStart, type Row } from '../../src/data/transforms';
import type { FieldType } from '../../src/spec/schema';
import { DASHBOARD_DIR, FIXTURE_DIR, ROOT } from './root';

export const ROW_BUDGET = 5_000;
export const DISTINCT_VALUE_LIMIT = 20;
export const ISO_DATE = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}.*)?$/;

const DAY_MS = 86_400_000;
const ISO_PARTS =
  /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,9}))?)?(Z|[+-]\d{2}:?\d{2})?)?$/i;

export interface PartialPeriod {
  period: string;
  daysSeen: number;
  expectedDays: number;
}

export interface CalendarPeriodAnalysis {
  maxDaysInAnyWeek: number;
  maxDaysInAnyMonth: number;
  partialWeeks: PartialPeriod[];
  partialMonths: PartialPeriod[];
}

export interface FieldProfile {
  field: string;
  type: FieldType;
  inferred: boolean;
  mixedTypes: FieldType[];
  distinct: number;
  distinctValues?: unknown[];
  nulls: number;
  missing: number;
  problems: string[];
  notes: string[];
  periods?: CalendarPeriodAnalysis;
}

export interface TargetProfile {
  rows: number;
  overBudget: boolean;
  fields: FieldProfile[];
}

/**
 * Parse an ISO date/datetime string into UTC epoch milliseconds.
 * Strings without a timezone offset (e.g. `2026-10-29T09:30:00`) are interpreted in UTC via
 * `Date.UTC` so local machine timezones never shift the calendar day.
 */
export function parseUtcMs(v: string): number | null {
  const m = ISO_PARTS.exec(v);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = m[4] ? Number(m[4]) : 0;
  const minute = m[5] ? Number(m[5]) : 0;
  const second = m[6] ? Number(m[6]) : 0;
  const ms = m[7] ? Number(m[7].slice(0, 3).padEnd(3, '0')) : 0;
  const tz = m[8];

  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;

  // Not Date.UTC: it reads the years 0 to 99 as 1900 to 1999.
  const utcDate = new Date(0);
  utcDate.setUTCFullYear(year, month - 1, day);
  utcDate.setUTCHours(hour, minute, second, ms);
  if (
    utcDate.getUTCFullYear() !== year ||
    utcDate.getUTCMonth() !== month - 1 ||
    utcDate.getUTCDate() !== day
  ) {
    return null;
  }

  if (!tz) return utcDate.getTime();
  const normalized = v.includes(' ') ? v.replace(' ', 'T') : v;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? null : parsed;
}

export const conforms = (type: FieldType, v: unknown): boolean =>
  type === 'quantitative'
    ? typeof v === 'number' && Number.isFinite(v)
    : type === 'temporal'
      ? typeof v === 'string' && ISO_DATE.test(v) && parseUtcMs(v) !== null
      : typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean';

/** Infer candidate FieldType across all non-null values, reporting mixed types when present. */
export function inferFieldType(present: unknown[]): { type: FieldType; mixedTypes: FieldType[] } {
  const seen = new Set<FieldType>();
  for (const v of present) {
    if (conforms('temporal', v)) seen.add('temporal');
    else if (conforms('quantitative', v)) seen.add('quantitative');
    else seen.add('nominal');
  }
  if (seen.size === 0) return { type: 'nominal', mixedTypes: [] };
  if (seen.size === 1) return { type: [...seen][0]!, mixedTypes: [] };
  return { type: 'nominal', mixedTypes: [...seen] };
}

/**
 * Group valid temporal values by UTC day, UTC Sunday-start week, and UTC calendar month
 * (matching `src/data/transforms.ts`). Checks first/last week completeness only when
 * `maxDaysInAnyWeek > 1`, and first/last month completeness only when `maxDaysInAnyMonth > 1`.
 */
export function analyzeCalendarPeriods(temporalValues: unknown[]): CalendarPeriodAnalysis {
  const weeks = new Map<number, Set<string>>();
  const months = new Map<number, Set<string>>();

  for (const v of temporalValues) {
    if (typeof v !== 'string') continue;
    const t = parseUtcMs(v);
    if (t === null) continue;
    const dayKey = new Date(t).toISOString().slice(0, 10);
    const weekStart = periodStart(t, 'week');
    const monthStart = periodStart(t, 'month');

    let weekDays = weeks.get(weekStart);
    if (!weekDays) {
      weekDays = new Set();
      weeks.set(weekStart, weekDays);
    }
    weekDays.add(dayKey);

    let monthDays = months.get(monthStart);
    if (!monthDays) {
      monthDays = new Set();
      months.set(monthStart, monthDays);
    }
    monthDays.add(dayKey);
  }

  const weekEntries = [...weeks.entries()].sort(([a], [b]) => a - b);
  const monthEntries = [...months.entries()].sort(([a], [b]) => a - b);
  const maxDaysInAnyWeek = Math.max(0, ...weekEntries.map(([, days]) => days.size));
  const maxDaysInAnyMonth = Math.max(0, ...monthEntries.map(([, days]) => days.size));

  const partialWeeks: PartialPeriod[] = [];
  if (maxDaysInAnyWeek > 1 && weekEntries.length > 0) {
    const indices = weekEntries.length === 1 ? [0] : [0, weekEntries.length - 1];
    for (const idx of indices) {
      const [weekStart, days] = weekEntries[idx]!;
      const expectedDays = Math.round((nextPeriodStart(weekStart, 'week') - weekStart) / DAY_MS);
      if (days.size < expectedDays) {
        partialWeeks.push({
          period: new Date(weekStart).toISOString().slice(0, 10),
          daysSeen: days.size,
          expectedDays,
        });
      }
    }
  }

  const partialMonths: PartialPeriod[] = [];
  if (maxDaysInAnyMonth > 1 && monthEntries.length > 0) {
    const indices = monthEntries.length === 1 ? [0] : [0, monthEntries.length - 1];
    for (const idx of indices) {
      const [monthStart, days] = monthEntries[idx]!;
      const d = new Date(monthStart);
      const y = d.getUTCFullYear();
      const m = d.getUTCMonth();
      const expectedDays = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
      const period = `${y}-${String(m + 1).padStart(2, '0')}`;
      if (days.size < expectedDays) {
        partialMonths.push({
          period,
          daysSeen: days.size,
          expectedDays,
        });
      }
    }
  }

  return { maxDaysInAnyWeek, maxDaysInAnyMonth, partialWeeks, partialMonths };
}

/** A value as text. Fixture JSON can hold an object, and `String()` throws on some of those. */
const text = (v: unknown): string => (typeof v === 'object' ? JSON.stringify(v) : String(v));

function sortDistinct(values: unknown[]): unknown[] {
  if (values.every((v) => typeof v === 'number')) {
    return [...(values as number[])].sort((a, b) => a - b);
  }
  return [...values].sort((a, b) => text(a).localeCompare(text(b), undefined, { numeric: true }));
}

/** Profile one field across all rows; infers type when `declaredType` is omitted. */
export function profileField(field: string, rows: Row[], declaredType?: FieldType): FieldProfile {
  const values = rows.map((r) => r[field]);
  const missing = values.filter((v) => v === undefined).length;
  const nulls = values.filter((v) => v === null).length;
  const present = values.filter((v) => v != null);

  const inferredInfo = declaredType === undefined ? inferFieldType(present) : undefined;
  const type = declaredType ?? inferredInfo!.type;
  const mixedTypes = inferredInfo?.mixedTypes ?? [];
  const bad = declaredType ? present.filter((v) => !conforms(declaredType, v)) : [];

  const uniquePresent = [...new Set(present)];
  const distinct = uniquePresent.length;
  const distinctList =
    distinct > 0 && distinct <= DISTINCT_VALUE_LIMIT ? sortDistinct(uniquePresent) : undefined;

  const notes: string[] = [];
  let periods: CalendarPeriodAnalysis | undefined;

  if (mixedTypes.length > 0) {
    notes.push(`⚠ mixed types: ${mixedTypes.join(', ')}`);
  }

  if (type === 'quantitative') {
    const nums = present.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (nums.length) {
      notes.push(`min ${Math.min(...nums)}, max ${Math.max(...nums)}`);
      if (nums.some((n) => n < 0)) notes.push('has negatives');
      if (nums.every((n) => n === 0)) notes.push('⚠ all zero');
    }
  } else if (type === 'temporal') {
    const sorted = present
      .filter((v): v is string => typeof v === 'string' && parseUtcMs(v) !== null)
      .sort((a, b) => (parseUtcMs(a) ?? 0) - (parseUtcMs(b) ?? 0));
    if (sorted.length) notes.push(`${sorted[0]} → ${sorted.at(-1)}`);
    periods = analyzeCalendarPeriods(present);
    if (periods.partialWeeks.length) {
      notes.push(
        `⚠ partial weeks: ${periods.partialWeeks.map((p) => `${p.period} (${p.daysSeen}/${p.expectedDays} days)`).join(', ')}`,
      );
    }
    if (periods.partialMonths.length) {
      notes.push(
        `⚠ partial months: ${periods.partialMonths.map((p) => `${p.period} (${p.daysSeen}/${p.expectedDays} days)`).join(', ')}`,
      );
    }
  } else {
    const longest = present.reduce<string>((m, v) => (text(v).length > m.length ? text(v) : m), '');
    notes.push(`longest label ${longest.length} chars`);
    if (distinct > 8) notes.push(`⚠ ${distinct} categories: >8 colored series is unreadable`);
  }

  if (distinctList) {
    notes.push(`values: ${distinctList.map((v) => JSON.stringify(v)).join(', ')}`);
  }

  const problems: string[] = [];
  if (missing) problems.push(`${missing} rows missing the key`);
  if (bad.length)
    problems.push(`${bad.length} values do not fit "${type}" (e.g. ${JSON.stringify(bad[0])})`);

  return {
    field,
    type,
    inferred: declaredType === undefined,
    mixedTypes,
    distinct,
    distinctValues: distinctList,
    nulls,
    missing,
    problems,
    notes,
    periods,
  };
}

/** Profile all declared fields (or all discovered keys in row order when `declaredFields` is omitted). */
export function profileRows(
  rows: Row[],
  declaredFields?: Record<string, FieldType>,
): TargetProfile {
  const fieldNames = declaredFields
    ? Object.keys(declaredFields)
    : [
        ...rows.reduce(
          (keys, r) => (Object.keys(r).forEach((k) => keys.add(k)), keys),
          new Set<string>(),
        ),
      ];

  return {
    rows: rows.length,
    overBudget: rows.length > ROW_BUDGET,
    fields: fieldNames.map((field) => profileField(field, rows, declaredFields?.[field])),
  };
}

export function formatFieldReport(f: FieldProfile): string {
  const tag = f.inferred ? `${f.type}, inferred` : f.type;
  return (
    `  ${f.problems.length ? '✗' : '✓'} ${f.field} [${tag}] distinct ${f.distinct}` +
    (f.nulls ? `, nulls ${f.nulls}` : '') +
    (f.notes.length ? `, ${f.notes.join(', ')}` : '') +
    (f.problems.length ? `\n      ${f.problems.join('\n      ')}` : '')
  );
}

/** Resolve a CLI target path against absolute path, `ROOT`, and `FIXTURE_DIR`/`DASHBOARD_DIR`. */
export function resolveTargetPath(arg: string, kind: 'spec' | 'json'): string {
  if (isAbsolute(arg)) return arg;
  const candidates =
    kind === 'json'
      ? [resolve(ROOT, arg), resolve(FIXTURE_DIR, arg)]
      : [resolve(ROOT, arg), resolve(DASHBOARD_DIR, arg)];
  return candidates.find((c) => existsSync(c)) ?? candidates[0]!;
}

/** Load and validate a raw JSON fixture file as an array of row objects. */
export function loadRawJsonFixture(filePath: string): Row[] | string {
  if (!existsSync(filePath)) return `fixture not found: ${filePath}`;
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (e) {
    return `invalid JSON in ${filePath}: ${(e as Error).message}`;
  }
  if (!Array.isArray(parsed)) return `fixture ${filePath} is not a JSON array`;
  if (parsed.some((r) => typeof r !== 'object' || r === null || Array.isArray(r))) {
    return `fixture ${filePath} must be an array of row objects`;
  }
  return parsed as Row[];
}
