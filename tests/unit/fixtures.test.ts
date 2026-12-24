import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../../scripts/lib/root';
import { loadFixture } from '../../scripts/lib/specs';
import type { Row } from '../../src/data/transforms';

const DAYS_IN_MONTH: Record<string, number> = {
  '2026-01': 31,
  '2026-02': 28,
  '2026-03': 31,
  '2026-04': 30,
  '2026-05': 31,
  '2026-06': 30,
};

const REGIONS = ['East', 'North', 'South', 'West'];
const PRODUCTS = ['Atlas', 'Beacon', 'Cobalt', 'Drift'];

function rankProductsForMonth(rows: Row[], monthLabel: string): string[] {
  const totals = new Map<string, number>();
  for (const row of rows) {
    if (!String(row.date).startsWith(monthLabel)) continue;
    const product = String(row.product);
    totals.set(product, (totals.get(product) ?? 0) + Number(row.revenue));
  }
  return [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([product]) => product);
}

describe('committed fixtures invariance', () => {
  it('preserves sales_daily.json row count, date span, and exact total revenue', () => {
    const rows = loadFixture('sales_daily.json');
    expect(Array.isArray(rows)).toBe(true);
    const list = rows as Row[];
    expect(list).toHaveLength(1904);

    const totalRevenue = list.reduce((sum, row) => sum + Number(row.revenue), 0);
    expect(totalRevenue).toBe(3496113);

    const dates = [...new Set(list.map((r) => String(r.date)))].sort();
    expect(dates[0]).toBe('2026-04-05');
    expect(dates[dates.length - 1]).toBe('2026-08-01');
  });

  it('preserves sp500_intraday.json and sp500_session.json shapes', () => {
    const intraday = loadFixture('sp500_intraday.json');
    const session = loadFixture('sp500_session.json');
    expect(Array.isArray(intraday)).toBe(true);
    expect(Array.isArray(session)).toBe(true);
    expect(intraday as Row[]).toHaveLength(79);
    expect(session as Row[]).toHaveLength(1);
  });
});

describe('product_trajectories.json', () => {
  const rows = loadFixture('product_trajectories.json') as Row[];

  it('covers 6 complete UTC calendar months × 4 regions × 4 products = 2,896 rows', () => {
    expect(Array.isArray(rows)).toBe(true);
    expect(rows).toHaveLength(2896);

    const datesByMonth = new Map<string, Set<string>>();
    const regions = new Set<string>();
    const products = new Set<string>();
    const keys = new Set<string>();

    for (const row of rows) {
      const date = String(row.date);
      const region = String(row.region);
      const product = String(row.product);
      const month = date.slice(0, 7);

      if (!datesByMonth.has(month)) datesByMonth.set(month, new Set());
      datesByMonth.get(month)!.add(date);
      regions.add(region);
      products.add(product);
      keys.add(`${date}\u0000${region}\u0000${product}`);

      expect(Number.isInteger(row.orders)).toBe(true);
      expect(Number(row.orders)).toBeGreaterThan(0);
      expect(Number.isInteger(row.revenue)).toBe(true);
      expect(Number(row.revenue)).toBeGreaterThan(0);
    }

    expect([...datesByMonth.keys()].sort()).toEqual(Object.keys(DAYS_IN_MONTH));
    for (const [month, expectedDays] of Object.entries(DAYS_IN_MONTH)) {
      expect(datesByMonth.get(month)!.size).toBe(expectedDays);
    }
    expect([...regions].sort()).toEqual(REGIONS);
    expect([...products].sort()).toEqual(PRODUCTS);
    expect(keys.size).toBe(2896);
  });

  it('exhibits clear rank crossovers between Jan 2026 and Jun 2026', () => {
    const janRanks = rankProductsForMonth(rows, '2026-01');
    const junRanks = rankProductsForMonth(rows, '2026-06');

    expect(janRanks[0]).toBe('Cobalt');
    expect(janRanks[1]).toBe('Atlas');
    expect(janRanks[3]).toBe('Beacon');

    expect(junRanks[0]).toBe('Atlas');
    expect(junRanks[1]).toBe('Beacon');
    expect(['Drift', 'Cobalt']).toContain(junRanks[2]);
    expect(junRanks.indexOf('Drift')).toBeLessThan(junRanks.indexOf('Cobalt'));
    expect(junRanks.indexOf('Cobalt')).toBeGreaterThanOrEqual(2);
  });
});

describe('product_monthly.json', () => {
  const trajectoryRows = loadFixture('product_trajectories.json') as Row[];
  const monthlyRows = loadFixture('product_monthly.json') as Row[];

  it('has 24 rows matching exact monthly sums and shares from product_trajectories.json', () => {
    expect(Array.isArray(monthlyRows)).toBe(true);
    expect(monthlyRows).toHaveLength(24);

    const expectedAgg = new Map<string, { orders: number; revenue: number }>();
    const monthTotals = new Map<string, number>();

    for (const row of trajectoryRows) {
      const monthLabel = String(row.date).slice(0, 7);
      const product = String(row.product);
      const key = `${monthLabel}\u0000${product}`;
      const prev = expectedAgg.get(key) ?? { orders: 0, revenue: 0 };
      prev.orders += Number(row.orders);
      prev.revenue += Number(row.revenue);
      expectedAgg.set(key, prev);
      monthTotals.set(monthLabel, (monthTotals.get(monthLabel) ?? 0) + Number(row.revenue));
    }

    const shareSums = new Map<string, number>();
    const seenKeys = new Set<string>();

    for (const row of monthlyRows) {
      const monthLabel = String(row.month_label);
      const product = String(row.product);
      const key = `${monthLabel}\u0000${product}`;
      seenKeys.add(key);

      expect(row.month).toBe(`${monthLabel}-01`);
      expect(DAYS_IN_MONTH[monthLabel]).toBeDefined();
      expect(PRODUCTS).toContain(product);

      const expected = expectedAgg.get(key)!;
      expect(row.orders).toBe(expected.orders);
      expect(row.revenue).toBe(expected.revenue);

      const totalMonthRev = monthTotals.get(monthLabel)!;
      const expectedShare = Math.round((expected.revenue / totalMonthRev) * 10000) / 10000;
      expect(row.revenue_share).toBe(expectedShare);

      shareSums.set(monthLabel, (shareSums.get(monthLabel) ?? 0) + Number(row.revenue_share));
    }

    expect(seenKeys.size).toBe(24);
    for (const monthLabel of Object.keys(DAYS_IN_MONTH)) {
      expect(Math.abs(shareSums.get(monthLabel)! - 1)).toBeLessThanOrEqual(0.0005);
    }
  });
});

// Invariants rather than exact totals: `pnpm run data:nyc311` replaces the snapshot.
describe('nyc_311_daily.json', () => {
  const rows = loadFixture('nyc_311_daily.json') as Row[];
  const snapshot = JSON.parse(
    readFileSync(join(ROOT, 'scripts', 'snapshots', 'nyc-311-30d.json'), 'utf8'),
  ) as { days: string[]; counts: Record<string, Record<string, number[]>> };

  const topTen = (totals: Map<string, number>) =>
    [...totals.values()].sort((a, b) => b - a).slice(0, 10);

  it('has one row per day × borough × complaint type over 30 days, within the row budget', () => {
    expect([...new Set(rows.map((r) => r.date))]).toEqual(snapshot.days);
    expect(snapshot.days).toHaveLength(30);
    expect(rows.length).toBeLessThanOrEqual(5000);
    const keys = rows.map((r) => [r.date, r.borough, r.complaint_type].join('|').toUpperCase());
    expect(new Set(keys).size).toBe(rows.length);
  });

  it.each(Object.keys(snapshot.counts))('keeps the total and exact top 10 for %s', (borough) => {
    const expected = new Map<string, number>();
    for (const [type, counts] of Object.entries(snapshot.counts[borough]!)) {
      const key = type.toUpperCase();
      expected.set(key, (expected.get(key) ?? 0) + counts.reduce((sum, n) => sum + n, 0));
    }
    const actual = new Map<string, number>();
    for (const r of rows.filter((r) => String(r.borough).toUpperCase() === borough.toUpperCase())) {
      const key = String(r.complaint_type);
      actual.set(key, (actual.get(key) ?? 0) + Number(r.requests));
    }
    const sum = (totals: Map<string, number>) => [...totals.values()].reduce((a, b) => a + b, 0);
    expect(sum(actual)).toBe(sum(expected));
    actual.delete('Other');
    expect(topTen(actual)).toEqual(topTen(expected));
  });
});
