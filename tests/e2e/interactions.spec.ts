/**
 * Cross-panel brush → filter (docs/interactions/lld.md §7): on revenue-overview, brushing weeks on
 * the trend chart filters the other panels, and the filter bar's From/To inputs share its range.
 */
import { expect, test, type Locator } from '@playwright/test';

const ALL_REVENUE = '$3,496,113';
// Weeks of 3 and 10 May 2026, summed from public/data/sales_daily.json.
const MAY_3_TO_10_REVENUE = '$483,168';

/** Width of the drawn brush, in px (0 when nothing is brushed). */
const brushWidth = (trend: Locator) =>
  trend.locator('.weeks_brush path').evaluate((e) => Math.round(e.getBoundingClientRect().width));

test('brushing the trend filters the other panels, and the From/To inputs follow', async ({
  page,
}) => {
  await page.goto('/#/d/revenue-overview');
  const trend = page.getByTestId('panel-trend');
  const revenue = page.getByTestId('panel-revenue_total').locator('.kpi-value');
  const weeks = page.getByRole('group', { name: 'Weeks' });
  const from = weeks.getByRole('textbox', { name: 'From' });
  const to = weeks.getByRole('textbox', { name: 'To' });
  await expect(revenue).toHaveText(ALL_REVENUE);
  const plot = (await trend.locator('.vl-host svg').boundingBox())!;

  // Drag across the middle of the plot.
  const y = plot.y + plot.height / 2;
  await page.mouse.move(plot.x + plot.width * 0.35, y);
  await page.mouse.down();
  await page.mouse.move(plot.x + plot.width * 0.6, y, { steps: 8 });
  await page.mouse.up();

  await expect(from).not.toHaveValue('');
  await expect(to).not.toHaveValue('');
  await expect(revenue).not.toHaveText(ALL_REVENUE);
  await expect(page.getByTestId('filter-status')).toHaveText(/^Filtered by Weeks: /);
  expect(await brushWidth(trend)).toBeGreaterThan(0);
  // The brushed chart doesn't filter itself: every region's line is still drawn in full.
  await expect(trend.locator('[id$="-summary"]')).toHaveText(/68 data points/);

  // Another filter redraws the source; the brush comes back exactly where it was.
  const brushed = await brushWidth(trend);
  const region = page.getByRole('group', { name: 'Region' });
  await region.getByRole('button', { name: 'East', exact: true }).click();
  await expect(trend.locator('[id$="-summary"]')).toHaveText(/17 data points/);
  await expect.poll(() => brushWidth(trend)).toBe(brushed);
  await region.getByRole('button', { name: 'East', exact: true }).click();

  // Clear in the filter bar removes the brush.
  await weeks.getByRole('button', { name: 'Clear Weeks' }).click();
  await expect(revenue).toHaveText(ALL_REVENUE);
  await expect(from).toHaveValue('');
  await expect.poll(() => brushWidth(trend)).toBe(0);

  // Typed bounds draw the brush (the keyboard route).
  await from.focus();
  await page.keyboard.type('05032026');
  await page.keyboard.press('Enter');
  await to.focus();
  await page.keyboard.type('05102026');
  await page.keyboard.press('Enter');
  await expect(revenue).toHaveText(MAY_3_TO_10_REVENUE);
  await expect.poll(() => brushWidth(trend)).toBeGreaterThan(0);
});
