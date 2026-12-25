/**
 * A chart that must redraw waits for its turn (src/hooks/useDrawTurn.ts), so the click that caused
 * it paints first. While it waits it keeps its old drawing, which still works.
 */
import { expect, test, type Page } from '@playwright/test';

const CHARTS = ['trend', 'orders_vs_revenue', 'heatmap'];
const chart = (page: Page, id: string) => page.getByTestId(`panel-${id}`).getByRole('img').first();
const summary = (page: Page, id: string) => page.locator(`#panel-${id}-summary`);
const east = (page: Page) =>
  page.getByRole('group', { name: 'Region' }).getByRole('button', { name: 'East', exact: true });

/** Stop handing out frames, so every redraw keeps waiting until `releaseFrames`. */
const holdFrames = (page: Page) =>
  page.evaluate(() => {
    const real = window.requestAnimationFrame;
    const held: FrameRequestCallback[] = [];
    window.requestAnimationFrame = (cb) => held.push(cb);
    Object.assign(window, {
      releaseFrames: () => {
        window.requestAnimationFrame = real;
        held.forEach((cb) => real(cb));
      },
    });
  });
const releaseFrames = (page: Page) =>
  page.evaluate(() => (window as unknown as { releaseFrames: () => void }).releaseFrames());

test.beforeEach(async ({ page }) => {
  await page.goto('/#/d/revenue-overview');
  for (const id of CHARTS) await expect(summary(page, id)).toHaveText(/data points/);
  await expect(summary(page, 'trend')).toHaveText(/68 data points/);
});

const expectEast = async (page: Page) => {
  await expect(summary(page, 'trend')).toHaveText(/17 data points/);
  await expect(summary(page, 'heatmap')).toHaveText(/4 data points/);
  await expect(page.locator('.panel [aria-busy]')).toHaveCount(0);
};

test('a filter click paints before the charts redraw', async ({ page }) => {
  const firstFrame = await east(page).evaluate(async (button: HTMLElement, ids) => {
    const read = () => ({
      revenue: document.querySelector('[data-testid=panel-revenue_total] .kpi-value')!.textContent,
      plots: ids.map(
        (id) => document.querySelector(`[data-testid=panel-${id}] [role=img]`)!.firstElementChild!,
      ),
    });
    const before = read();
    const html = before.plots.map((p) => p.innerHTML);
    button.click();
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const now = read();
    return {
      pressed: button.getAttribute('aria-pressed'),
      revenueChanged: now.revenue !== before.revenue,
      oldPlots: now.plots.map((p, i) => p.innerHTML === html[i]),
      busy: now.plots.map((p) => p.parentElement!.getAttribute('aria-busy')),
    };
  }, CHARTS);
  expect(firstFrame).toEqual({
    pressed: 'true',
    revenueChanged: true,
    oldPlots: [true, true, true],
    busy: ['true', 'true', 'true'],
  });
  await expectEast(page);
});

test('after a theme switch, a chart that waits stays on the panel colour it was drawn for', async ({
  page,
}) => {
  const background = () =>
    chart(page, 'heatmap').evaluate((e) => getComputedStyle(e).backgroundColor);
  await holdFrames(page);
  await page.getByRole('combobox', { name: 'Theme' }).selectOption('Dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(chart(page, 'heatmap')).toHaveAttribute('aria-busy', 'true');
  expect(await background()).toBe('rgb(255, 255, 255)');
  await releaseFrames(page);
  await expect(page.locator('.panel [aria-busy], .panel [data-theme]')).toHaveCount(0);
  expect(await background()).toBe('rgba(0, 0, 0, 0)');
});

test('charts redraw in a hidden tab, which has no frames', async ({ page }) => {
  await holdFrames(page);
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { get: () => true }));
  await east(page).click();
  await expectEast(page);
});

test('printing draws the charts that wait', async ({ page }) => {
  await holdFrames(page);
  await east(page).click();
  for (const id of CHARTS) await expect(chart(page, id)).toHaveAttribute('aria-busy', 'true');
  await page.pdf();
  await expectEast(page);
});

test('a chart that waits can be brushed, and a redraw drops a drag it interrupts', async ({
  page,
}) => {
  const from = page.getByRole('group', { name: 'Weeks' }).getByRole('textbox', { name: 'From' });
  const plot = (await chart(page, 'trend').locator('svg').first().boundingBox())!;
  const drag = async () => {
    await page.mouse.move(plot.x + plot.width * 0.35, plot.y + plot.height / 2);
    await page.mouse.down();
    await page.mouse.move(plot.x + plot.width * 0.6, plot.y + plot.height / 2, { steps: 5 });
  };

  await holdFrames(page);
  await east(page).click();
  await drag();
  await releaseFrames(page);
  await expectEast(page);
  await page.mouse.up();
  await expect(from).toHaveValue('');

  await holdFrames(page);
  await east(page).click();
  await drag();
  await page.mouse.up();
  await expect(from).not.toHaveValue('');
  const picked = await from.inputValue();
  await releaseFrames(page);
  await expect(summary(page, 'trend')).toHaveText(/68 data points/);
  await expect(page.locator('.panel [aria-busy]')).toHaveCount(0);
  await expect(from).toHaveValue(picked);
  const brush = chart(page, 'trend').locator('.weeks_brush path');
  expect((await brush.boundingBox())!.width).toBeGreaterThan(10);
});
