/**
 * Charts redraw once when a resize pauses, not on every step (src/hooks/useElementSize.ts). The
 * page's clock is paused during the drag, so a slow machine can't turn it into two.
 */
import { expect, test, type Page } from '@playwright/test';

const CHARTS = ['by_product', 'orders_vs_revenue', 'heatmap'];
const box = (page: Page, id: string) =>
  page.getByTestId(`panel-${id}`).getByRole('img').first().locator('> .chart-fill');
const drawnWidth = (page: Page, id: string) =>
  box(page, id)
    .locator('svg')
    .first()
    .evaluate((svg) => Math.round(svg.getBoundingClientRect().width));
const boxWidth = (page: Page, id: string) =>
  box(page, id).evaluate((el) => Math.round(el.getBoundingClientRect().width));

/** Load the dashboard, stop its clock, then resize it in steps the browser lays out one by one. */
async function drag(page: Page, from: number, to: number) {
  await page.setViewportSize({ width: from, height: 1000 });
  await page.clock.install();
  await page.goto('/#/d/revenue-overview');
  for (const id of CHARTS)
    await expect(page.locator(`#panel-${id}-summary`)).toHaveText(/data points/);
  await expect.poll(() => drawnWidth(page, 'heatmap')).toBeGreaterThan(0);
  await page.clock.pauseAt(Date.now() + 60_000);
  await box(page, 'orders_vs_revenue').evaluate((el) => {
    const count = { draws: 0 };
    Object.assign(window, { count });
    new MutationObserver(() => count.draws++).observe(el, { childList: true, subtree: true });
  });
  for (let step = 1; step <= 5; step++) {
    const width = from + ((to - from) * step) / 5;
    const before = await boxWidth(page, 'orders_vs_revenue');
    await page.setViewportSize({ width, height: 1000 });
    await expect.poll(() => boxWidth(page, 'orders_vs_revenue')).not.toBe(before);
  }
}
const draws = (page: Page) =>
  page.evaluate(() => (window as unknown as { count: { draws: number } }).count.draws);

for (const [name, from, to] of [
  ['narrower', 1400, 900],
  ['wider', 900, 1400],
] as const) {
  test(`dragging the window ${name} redraws each chart once, when it pauses`, async ({ page }) => {
    await drag(page, from, to);
    expect(await draws(page)).toBe(0);
    // The old, possibly wider, drawings don't make the page scroll sideways.
    const sideways = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(sideways).toBe(0);

    await page.clock.resume();
    for (const id of ['by_product', 'orders_vs_revenue'])
      await expect
        .poll(async () => (await drawnWidth(page, id)) - (await boxWidth(page, id)))
        .toBe(0);
    expect(await draws(page)).toBe(1);
  });
}
