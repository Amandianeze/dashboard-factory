import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  analyzeCalendarPeriods,
  formatFieldReport,
  inferFieldType,
  loadRawJsonFixture,
  parseUtcMs,
  profileField,
  profileRows,
  resolveTargetPath,
} from '../../scripts/lib/profile';
import { ROOT } from '../../scripts/lib/root';
import { loadFixture } from '../../scripts/lib/specs';
import type { Row } from '../../src/data/transforms';

const tempDirs: string[] = [];

function makeTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'df-profile-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('parseUtcMs', () => {
  it('parses date-only and timezone-naive timestamps in UTC without local timezone shift', () => {
    expect(parseUtcMs('2026-10-29')).toBe(Date.UTC(2026, 9, 29, 0, 0, 0, 0));
    expect(parseUtcMs('2026-10-29T09:30:00')).toBe(Date.UTC(2026, 9, 29, 9, 30, 0, 0));
    expect(parseUtcMs('2026-10-29 23:45:12')).toBe(Date.UTC(2026, 9, 29, 23, 45, 12, 0));
    expect(parseUtcMs('2026-10-29T09:30:00Z')).toBe(Date.UTC(2026, 9, 29, 9, 30, 0, 0));
  });

  it('rejects impossible calendar dates and times', () => {
    expect(parseUtcMs('2026-02-30')).toBeNull();
    expect(parseUtcMs('2026-10-29T25:00:00')).toBeNull();
    expect(parseUtcMs('not-a-date')).toBeNull();
  });
});

describe('inferFieldType', () => {
  it('infers temporal, quantitative, and nominal types across non-null values', () => {
    expect(inferFieldType(['2026-01-01', '2026-01-02T12:00:00'])).toEqual({
      type: 'temporal',
      mixedTypes: [],
    });
    expect(inferFieldType([10, 20.5, 0])).toEqual({
      type: 'quantitative',
      mixedTypes: [],
    });
    expect(inferFieldType(['Atlas', 'Beacon', 'Cobalt'])).toEqual({
      type: 'nominal',
      mixedTypes: [],
    });
  });

  it('flags mixed types across non-null values', () => {
    const res = inferFieldType([10, 'N/A', 20]);
    expect(res.type).toBe('nominal');
    expect(res.mixedTypes).toEqual(['quantitative', 'nominal']);
  });
});

describe('profileRows and distinct values', () => {
  it('includes sorted distinct values when distinct <= 20', () => {
    const rows: Row[] = [
      { product: 'Drift', rank: 10 },
      { product: 'Atlas', rank: 2 },
      { product: 'Cobalt', rank: 1 },
      { product: 'Beacon', rank: 2 },
    ];
    const profile = profileRows(rows);
    const product = profile.fields.find((f) => f.field === 'product')!;
    const rank = profile.fields.find((f) => f.field === 'rank')!;

    expect(product.type).toBe('nominal');
    expect(product.distinctValues).toEqual(['Atlas', 'Beacon', 'Cobalt', 'Drift']);
    expect(formatFieldReport(product)).toContain('values: "Atlas", "Beacon", "Cobalt", "Drift"');

    expect(rank.type).toBe('quantitative');
    expect(rank.distinctValues).toEqual([1, 2, 10]);
    expect(formatFieldReport(rank)).toContain('values: 1, 2, 10');
  });

  it('omits distinct values list when distinct > 20', () => {
    const rows: Row[] = Array.from({ length: 21 }, (_, i) => ({ item: `item-${i}` }));
    const profile = profileRows(rows);
    expect(profile.fields[0]!.distinct).toBe(21);
    expect(profile.fields[0]!.distinctValues).toBeUndefined();
    expect(formatFieldReport(profile.fields[0]!)).not.toContain('values:');
  });

  it('reports problems when declared fields are missing or mistyped', () => {
    const rows: Row[] = [{ revenue: 100 }, { revenue: 'oops' }, {}];
    const f = profileField('revenue', rows, 'quantitative');
    expect(f.problems).toEqual([
      '1 rows missing the key',
      '1 values do not fit "quantitative" (e.g. "oops")',
    ]);
  });
});

describe('partial UTC calendar period detection', () => {
  it('flags partial first/last months on sales_daily.json without false partial weeks', () => {
    const rows = loadFixture('sales_daily.json') as Row[];
    const dateField = profileField('date', rows, 'temporal');
    expect(dateField.periods?.partialWeeks).toEqual([]);
    expect(dateField.periods?.partialMonths).toEqual([
      { period: '2026-04', daysSeen: 26, expectedDays: 30 },
      { period: '2026-08', daysSeen: 1, expectedDays: 31 },
    ]);
    expect(formatFieldReport(dateField)).toContain(
      '⚠ partial months: 2026-04 (26/30 days), 2026-08 (1/31 days)',
    );
  });

  it('detects partial first/last UTC weeks on daily data spanning partial boundary weeks', () => {
    // Starts Wed 2026-01-07 (4 days in week 2026-01-04) and ends Tue 2026-01-20 (3 days in week 2026-01-18)
    const dates: string[] = [];
    for (let day = 7; day <= 20; day++) {
      dates.push(`2026-01-${String(day).padStart(2, '0')}`);
    }
    const analysis = analyzeCalendarPeriods(dates);
    expect(analysis.maxDaysInAnyWeek).toBe(7);
    expect(analysis.partialWeeks).toEqual([
      { period: '2026-01-04', daysSeen: 4, expectedDays: 7 },
      { period: '2026-01-18', daysSeen: 3, expectedDays: 7 },
    ]);
    expect(analysis.partialMonths).toEqual([{ period: '2026-01', daysSeen: 14, expectedDays: 31 }]);
  });

  it('reports no partial months for complete calendar months (and treats Jan 1 split week as full)', () => {
    const dates: string[] = [];
    for (let t = Date.UTC(2026, 0, 1); t <= Date.UTC(2026, 2, 31); t += 86_400_000) {
      dates.push(new Date(t).toISOString().slice(0, 10));
    }
    const analysis = analyzeCalendarPeriods(dates);
    expect(analysis.partialMonths).toEqual([]);
    // 2026-01-01..03 is a complete 3-day Jan 1 split week; 2026-03-31 ends mid-week (3/7 days).
    expect(analysis.partialWeeks).toEqual([{ period: '2026-03-29', daysSeen: 3, expectedDays: 7 }]);
  });

  it('does not falsely flag intraday data (sp500_intraday.json)', () => {
    const rows = loadFixture('sp500_intraday.json') as Row[];
    const timeField = profileField('time', rows, 'temporal');
    expect(timeField.periods?.maxDaysInAnyWeek).toBe(1);
    expect(timeField.periods?.maxDaysInAnyMonth).toBe(1);
    expect(timeField.periods?.partialWeeks).toEqual([]);
    expect(timeField.periods?.partialMonths).toEqual([]);
  });

  it('does not falsely flag weekly or monthly pre-aggregated grains', () => {
    const monthly = ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01'];
    const monthlyAnalysis = analyzeCalendarPeriods(monthly);
    expect(monthlyAnalysis.maxDaysInAnyWeek).toBe(1);
    expect(monthlyAnalysis.maxDaysInAnyMonth).toBe(1);
    expect(monthlyAnalysis.partialWeeks).toEqual([]);
    expect(monthlyAnalysis.partialMonths).toEqual([]);

    const weekly = ['2026-01-04', '2026-01-11', '2026-01-18', '2026-01-25'];
    const weeklyAnalysis = analyzeCalendarPeriods(weekly);
    expect(weeklyAnalysis.maxDaysInAnyWeek).toBe(1);
    expect(weeklyAnalysis.partialWeeks).toEqual([]);
  });
});

describe('raw JSON resolution and CLI behavior', () => {
  it('resolves fixture paths from ROOT or FIXTURE_DIR', () => {
    expect(resolveTargetPath('public/data/sales_daily.json', 'json')).toBe(
      join(ROOT, 'public', 'data', 'sales_daily.json'),
    );
    expect(resolveTargetPath('sales_daily.json', 'json')).toBe(
      join(ROOT, 'public', 'data', 'sales_daily.json'),
    );
  });

  it('rejects missing, invalid JSON, and non-array files', () => {
    const dir = makeTempDir();
    const badJson = join(dir, 'bad.json');
    const objJson = join(dir, 'obj.json');
    writeFileSync(badJson, '{oops');
    writeFileSync(objJson, '{"a":1}');

    expect(loadRawJsonFixture(join(dir, 'missing.json'))).toContain('not found');
    expect(loadRawJsonFixture(badJson)).toContain('invalid JSON');
    expect(loadRawJsonFixture(objJson)).toContain('not a JSON array');
  });

  const TSX_BIN = join(ROOT, 'node_modules', '.bin', 'tsx');

  it('exits 0 on valid raw JSON via CLI', () => {
    const dir = makeTempDir();
    const valid = join(dir, 'ok.json');
    writeFileSync(
      valid,
      JSON.stringify([
        { day: '2026-05-01', region: 'North', amount: 10 },
        { day: '2026-05-02', region: 'South', amount: 20 },
      ]),
    );

    const okOut = execFileSync(TSX_BIN, ['scripts/profile-fixture.ts', valid], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(okOut).toContain('day [temporal, inferred]');
    expect(okOut).toContain('values: "North", "South"');
  }, 15_000);

  it('exits 1 on invalid JSON via CLI', () => {
    const dir = makeTempDir();
    const invalid = join(dir, 'bad.json');
    writeFileSync(invalid, '{"not":"array"}');

    const badRes = spawnSync(TSX_BIN, ['scripts/profile-fixture.ts', invalid], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    expect(badRes.status).toBe(1);
  }, 15_000);
});
