import { describe, expect, it } from 'vitest';
import { renderPage, specs } from '../../src/prerender/pages';

const spec = specs.find((s) => s.id === 'revenue-overview')!;
const rows = [
  { date: '2026-01-05', region: 'East', product: 'Cobalt', orders: 2, revenue: 1200 },
  { date: '2026-01-06', region: 'West', product: 'Amber', orders: 1, revenue: 34 },
];

describe('prerendered dashboard page', () => {
  const page = renderPage(spec, () => rows)!;

  it('holds the title, the KPI number and the filter options', () => {
    expect(page).toContain('<h1>Revenue overview</h1>');
    expect(page).toContain('$1,234');
    expect(page).toMatch(/>East<\/button>/);
  });
  it('marks every control as not ready', () => {
    const controls = page.match(/<(button|select|input)[^>]*>/g)!;
    expect(controls.length).toBeGreaterThan(3);
    expect(controls.filter((c) => !c.includes('disabled=""'))).toEqual([]);
  });
  it('names the data files to load early', () => {
    expect(page).toContain('data-preload="/data/sales_daily.json"');
  });
  it('skips a dashboard with an API dataset, whose numbers would be stale', () => {
    const sales = spec.datasets.sales!;
    const live = {
      ...spec,
      datasets: { ...spec.datasets, live: { ...sales, source: 'api' as const, endpoint: '/x' } },
    };
    expect(renderPage(live, () => rows)).toBeUndefined();
  });
});
