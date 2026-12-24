/**
 * Deterministic fixture data so dashboards render (and screenshot-diff) identically everywhere.
 * Usage: pnpm run data:fixtures
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './lib/root';

const OUT = join(ROOT, 'public', 'data');

/** mulberry32 — tiny seeded PRNG. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function salesDaily() {
  const rand = rng(42);
  const regions = { North: 1.2, South: 0.8, East: 1.0, West: 1.4 };
  const products = { Atlas: 140, Beacon: 85, Cobalt: 220, Drift: 60 };
  const start = Date.UTC(2026, 3, 5); // a Sunday: 119 days = 17 whole Vega-Lite (Sunday-start) weeks
  const rows = [];
  for (let day = 0; day < 119; day++) {
    const d = new Date(start + day * 86_400_000);
    const weekday = d.getUTCDay();
    const seasonal = 1 + 0.25 * Math.sin((day / 119) * Math.PI * 2) + day * 0.002;
    const weekend = weekday === 0 || weekday === 6 ? 0.7 : 1;
    for (const [region, rw] of Object.entries(regions))
      for (const [product, price] of Object.entries(products)) {
        const orders = Math.max(0, Math.round(rw * seasonal * weekend * (8 + rand() * 10)));
        rows.push({
          date: d.toISOString().slice(0, 10),
          region,
          product,
          orders,
          revenue: Math.round(orders * price * (0.9 + rand() * 0.2)),
        });
      }
  }
  return rows;
}

type YahooSnapshot = {
  meta: { gmtoffset: number; regularMarketPrice: number; previousClose: number };
  timestamp: number[];
  quote: Record<'open' | 'high' | 'low' | 'close' | 'volume', (number | null)[]>;
};

const cents = (n: number) => Math.round(n * 100) / 100;

/** S&P 500 session from the committed Yahoo snapshot (`pnpm run data:yahoo` refreshes it). */
function sp500Session() {
  const snap = JSON.parse(
    readFileSync(join(import.meta.dirname, 'snapshots', 'yahoo-gspc-1d-5m.json'), 'utf8'),
  ) as YahooSnapshot;
  const { open, high, low, close, volume } = snap.quote;
  const bars = [];
  for (const [i, ts] of snap.timestamp.entries()) {
    const [o, h, l, c] = [open[i], high[i], low[i], close[i]];
    if (o == null || h == null || l == null || c == null) continue;
    // Exchange-local wall time without an offset, so axes read 09:30–16:00 in every browser.
    const time = new Date((ts + snap.meta.gmtoffset) * 1000).toISOString().slice(0, 19);
    bars.push({
      time,
      open: cents(o),
      high: cents(h),
      low: cents(l),
      close: cents(c),
      volume: volume[i] ?? 0,
    });
  }
  const first = bars[0];
  if (!first) throw new Error('Yahoo snapshot has no complete bars; rerun pnpm run data:yahoo');
  const { previousClose, regularMarketPrice: last } = snap.meta;
  const summary = {
    date: first.time.slice(0, 10),
    previous_close: previousClose,
    open: first.open,
    high: Math.max(...bars.map((b) => b.high)),
    low: Math.min(...bars.map((b) => b.low)),
    close: last,
    change: cents(last - previousClose),
    change_pct: (last - previousClose) / previousClose,
  };
  return { bars, summary: [summary] };
}

type TrajectoryRow = {
  date: string;
  region: string;
  product: string;
  orders: number;
  revenue: number;
};

type MonthlyRow = {
  month: string;
  month_label: string;
  product: string;
  orders: number;
  revenue: number;
  revenue_share: number;
};

const PRODUCTS = ['Atlas', 'Beacon', 'Cobalt', 'Drift'] as const;

/**
 * Six complete UTC calendar months (2026-01-01..2026-06-30 = 181 days) across 4 regions × 4 products
 * with diverging trajectories so product ranks cross and mix shifts between Jan and Jun.
 */
function productTrajectories(): TrajectoryRow[] {
  const rand = rng(101);
  const regions = { North: 1.2, South: 0.85, East: 1.0, West: 1.35 };
  const productSpecs: Record<
    (typeof PRODUCTS)[number],
    { price: number; trend: (t: number) => number }
  > = {
    Atlas: { price: 140, trend: (t) => 1.1 + 1.3 * t },
    Beacon: { price: 85, trend: (t) => 0.65 + 2.75 * t },
    Cobalt: { price: 220, trend: (t) => 1.2 - 0.9 * t },
    Drift: { price: 100, trend: (t) => 1.0 + 0.1 * Math.sin(t * Math.PI * 2) },
  };
  const start = Date.UTC(2026, 0, 1);
  const days = 181; // Jan (31) + Feb (28) + Mar (31) + Apr (30) + May (31) + Jun (30)
  const rows: TrajectoryRow[] = [];
  for (let day = 0; day < days; day++) {
    const d = new Date(start + day * 86_400_000);
    const t = day / (days - 1);
    const weekday = d.getUTCDay();
    const weekend = weekday === 0 || weekday === 6 ? 0.72 : 1;
    const date = d.toISOString().slice(0, 10);
    for (const [region, rw] of Object.entries(regions)) {
      for (const product of PRODUCTS) {
        const { price, trend } = productSpecs[product];
        const orders = Math.max(1, Math.round(rw * weekend * trend(t) * (8 + rand() * 8)));
        const revenue = Math.max(1, Math.round(orders * price * (0.9 + rand() * 0.2)));
        rows.push({ date, region, product, orders, revenue });
      }
    }
  }
  return rows;
}

/** Pre-aggregated monthly rollup of product_trajectories.json (6 months × 4 products = 24 rows). */
function productMonthly(trajectoryRows: TrajectoryRow[]): MonthlyRow[] {
  const byMonthProduct = new Map<string, { orders: number; revenue: number }>();
  const monthTotals = new Map<string, number>();
  const monthLabels = new Set<string>();

  for (const row of trajectoryRows) {
    const monthLabel = row.date.slice(0, 7);
    monthLabels.add(monthLabel);
    const key = `${monthLabel}\u0000${row.product}`;
    const prev = byMonthProduct.get(key) ?? { orders: 0, revenue: 0 };
    prev.orders += row.orders;
    prev.revenue += row.revenue;
    byMonthProduct.set(key, prev);
    monthTotals.set(monthLabel, (monthTotals.get(monthLabel) ?? 0) + row.revenue);
  }

  const sortedMonths = [...monthLabels].sort();
  const rows: MonthlyRow[] = [];
  for (const monthLabel of sortedMonths) {
    const totalRev = monthTotals.get(monthLabel) ?? 0;
    for (const product of PRODUCTS) {
      const agg = byMonthProduct.get(`${monthLabel}\u0000${product}`) ?? { orders: 0, revenue: 0 };
      rows.push({
        month: `${monthLabel}-01`,
        month_label: monthLabel,
        product,
        orders: agg.orders,
        revenue: agg.revenue,
        revenue_share: totalRev > 0 ? Math.round((agg.revenue / totalRev) * 10000) / 10000 : 0,
      });
    }
  }
  return rows;
}

type Nyc311Snapshot = { days: string[]; counts: Record<string, Record<string, number[]>> };

const titleCase = (s: string) => s.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());

/**
 * NYC 311 requests from the committed snapshot (`pnpm run data:nyc311` refreshes it), one row per
 * day × borough × complaint type. To stay in the row budget, only types in some borough's top 10
 * keep their name, so a top 10 is exact for the city and for each borough; the rest are 'Other'.
 */
function nyc311Daily() {
  const snap = JSON.parse(
    readFileSync(join(import.meta.dirname, 'snapshots', 'nyc-311-30d.json'), 'utf8'),
  ) as Nyc311Snapshot;

  // Agencies file the same type as "HEAT/HOT WATER" and "Heat/Hot Water": prefer the mixed case.
  const names = new Map<string, string>();
  for (const type of Object.values(snap.counts).flatMap((types) => Object.keys(types))) {
    const key = type.toUpperCase();
    if (!names.has(key) || type !== key) names.set(key, type);
  }

  const boroughs = Object.entries(snap.counts).map(([borough, types]) => {
    const daily = new Map<string, number[]>();
    for (const [type, counts] of Object.entries(types)) {
      const name = names.get(type.toUpperCase()) ?? type;
      const prev = daily.get(name);
      daily.set(name, prev ? prev.map((n, i) => n + (counts[i] ?? 0)) : counts);
    }
    return { borough: titleCase(borough), daily };
  });

  const total = (counts: number[]) => counts.reduce((sum, n) => sum + n, 0);
  const topTen = (types: Map<string, number[]>) =>
    [...types]
      .sort((a, b) => total(b[1]) - total(a[1]))
      .slice(0, 10)
      .map(([type]) => type);
  const city = new Map<string, number[]>();
  for (const { daily } of boroughs)
    for (const [type, counts] of daily) city.set(type, [...(city.get(type) ?? []), ...counts]);
  const named = new Set([city, ...boroughs.map((b) => b.daily)].flatMap(topTen));

  const rows = [];
  for (const [i, date] of snap.days.entries()) {
    for (const { borough, daily } of boroughs) {
      const requests = new Map<string, number>();
      for (const [type, counts] of daily) {
        const complaint_type = named.has(type) ? type : 'Other';
        requests.set(complaint_type, (requests.get(complaint_type) ?? 0) + (counts[i] ?? 0));
      }
      for (const [complaint_type, n] of requests)
        if (n > 0) rows.push({ date, borough, complaint_type, requests: n });
    }
  }
  return rows;
}

mkdirSync(OUT, { recursive: true });
const rows = salesDaily();
writeFileSync(join(OUT, 'sales_daily.json'), JSON.stringify(rows));
console.log(`wrote ${rows.length} rows → public/data/sales_daily.json`);

const { bars, summary } = sp500Session();
writeFileSync(join(OUT, 'sp500_intraday.json'), JSON.stringify(bars));
console.log(`wrote ${bars.length} rows → public/data/sp500_intraday.json`);
writeFileSync(join(OUT, 'sp500_session.json'), JSON.stringify(summary));
console.log(`wrote ${summary.length} rows → public/data/sp500_session.json`);

const trajectoryRows = productTrajectories();
writeFileSync(join(OUT, 'product_trajectories.json'), JSON.stringify(trajectoryRows));
console.log(`wrote ${trajectoryRows.length} rows → public/data/product_trajectories.json`);

const monthlyRows = productMonthly(trajectoryRows);
writeFileSync(join(OUT, 'product_monthly.json'), JSON.stringify(monthlyRows));
console.log(`wrote ${monthlyRows.length} rows → public/data/product_monthly.json`);

const nyc311Rows = nyc311Daily();
writeFileSync(join(OUT, 'nyc_311_daily.json'), JSON.stringify(nyc311Rows));
console.log(`wrote ${nyc311Rows.length} rows → public/data/nyc_311_daily.json`);
