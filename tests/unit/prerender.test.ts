import { describe, expect, it } from 'vitest';
import type { ChartPictures } from '../../src/data/chartPictures';
import { drawPictures } from '../../src/prerender/drawPictures';
import { renderPage, specs } from '../../src/prerender/pages';

const spec = specs.find((s) => s.id === 'revenue-overview')!;
const rows = [
  { date: '2026-01-05', region: 'East', product: 'Cobalt', orders: 2, revenue: 1200 },
  { date: '2026-01-06', region: 'West', product: 'Amber', orders: 1, revenue: 34 },
];

async function render(dashboard = spec) {
  const files: Record<string, ChartPictures> = {};
  const warnings: string[] = [];
  const page = await renderPage(
    dashboard,
    () => JSON.stringify(rows),
    (name, content) => {
      files[name] = JSON.parse(content) as ChartPictures;
      return `/assets/${name}`;
    },
    (message) => warnings.push(message),
  );
  return { page, files, warnings };
}

describe('prerendered dashboard page', async () => {
  const { page = '', files, warnings } = await render();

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
  it('has a file of chart pictures per theme, without the Plotly chart', () => {
    for (const theme of ['light', 'dark', 'hc']) {
      const name = `revenue-overview.${theme}.json`;
      expect(page).toContain(`data-pictures-${theme}="/assets/${name}"`);
      expect(Object.keys(files[name]!.charts)).toEqual(['trend', 'by_product', 'heatmap']);
      expect(Object.keys(files[name]!.data)).toEqual(['/data/sales_daily.json']);
    }
    expect(warnings).toEqual([]);
  });
  it('skips a dashboard with an API dataset, whose numbers would be stale', async () => {
    const sales = spec.datasets.sales!;
    const live = await render({
      ...spec,
      datasets: { ...spec.datasets, live: { ...sales, source: 'api' as const, endpoint: '/x' } },
    });
    expect(live).toEqual({ page: undefined, files: {}, warnings: [] });
  });
});

it('leaves out a picture that is too large, says so, and keeps the others', async () => {
  const warnings: string[] = [];
  const many = Array.from({ length: 6000 }, (_, i) => ({
    date: new Date(Date.UTC(1990, 0, 1 + 7 * (i % 1500))).toISOString().slice(0, 10),
    region: ['East', 'North', 'South', 'West'][i % 4]!,
    product: 'Cobalt',
    orders: 1,
    revenue: (i * 7919) % 1009,
  }));
  const charts = await drawPictures(spec, { sales: many }, 'light', (m) => warnings.push(m));
  expect(Object.keys(charts)).toEqual(['by_product', 'heatmap']);
  expect(warnings).toEqual([expect.stringMatching(/no light picture of trend: .*PICTURES_BUDGET/)]);
});
