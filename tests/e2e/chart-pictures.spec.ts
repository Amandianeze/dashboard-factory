/**
 * Until a chart is drawn, its panel shows a picture of it that the build made. The picture must look
 * like the live chart (first half) and never pass for one that is not true (second half).
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { checkSpecFile, listSpecFiles } from '../../scripts/lib/specs';
import { test } from './every-browser';

const APP = '**/assets/index-*.js';
const DATA = '**/data/sales_daily.json';
const ENGINES = /\/assets\/(embed|flintSpec|plotly)/;
const PICTURES = /\/assets\/[\w-]+\.(light|dark|hc)-[\w-]+\.json$/;
const URL = '/#/d/revenue-overview';
/** The Vega-Lite, D3 and Flint panels of revenue-overview; D3 is live as soon as the app is. */
const DRAWN = ['trend', 'by_product', 'heatmap'];

/** Holds back matching requests until the returned function is called. */
async function hold(page: Page, url: string | RegExp) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(url, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}
/** The pictures a person can see: each panel holds one per screen size and shows at most one. */
const pictures = (page: Page, panel = '') =>
  page.locator(`${panel && `[data-testid="panel-${panel}"] `}.chart-picture svg:visible`);
const started = (page: Page) => expect(page.locator('#root[data-prerendered]')).toHaveCount(0);
/** For engines to load and draw: a busy machine needs more than the default 5 s. */
const DRAWS = { timeout: 15_000 };
const allLive = (page: Page) =>
  expect(page.locator('[aria-busy="true"], [data-testid="skeleton"]')).toHaveCount(0, DRAWS);

/** Each text and mark of a chart: what it looks like, and its edges in % of the panel's body. */
const drawing = (page: Page, panel: string, svg: string) =>
  page.getByTestId(`panel-${panel}`).evaluate((el, selector) => {
    const root = [...el.querySelectorAll(selector)].find((s) => s.getClientRects().length)!;
    const body = el.querySelector('.panel-body')!.getBoundingClientRect();
    return [...root.querySelectorAll('text, path, rect, line, circle')].flatMap((e) => {
      const box = e.getBoundingClientRect();
      const style = getComputedStyle(e);
      // Gradients have other ids in a picture.
      const [fill, stroke] = [style.fill, style.stroke].map((c) =>
        c === 'rgba(0, 0, 0, 0)' ? 'none' : c.replace(/^url.*?\)/, 'url()'),
      );
      const unseen = style.opacity === '0' || (fill === 'none' && stroke === 'none');
      // Vega fills a picture's background with a rect, and a live chart's with a style.
      const background = e.parentElement === root && e.tagName === 'rect';
      if (e.closest('defs, clipPath') || unseen || background || !(box.width || box.height))
        return [];
      const text = e.tagName === 'text' ? e.textContent : '';
      const look = [e.tagName, text, e.tagName === 'text' ? fill : `${fill} ${stroke}`].join('|');
      const place = [
        ...[box.left, box.right].map((x) => (100 * (x - body.x)) / body.width),
        ...[box.top, box.bottom].map((y) => (100 * (y - body.y)) / body.height),
      ];
      return [{ look, place }];
    });
  }, svg);

const specs = listSpecFiles()
  .map((f) => checkSpecFile(f).spec)
  .filter((s) => s !== undefined)
  .filter((s) => Object.values(s.datasets).every((d) => d.source === 'fixture'));

test.describe('look like the live charts', () => {
  // The build's time zone and language must not show either.
  test.use({ locale: 'de-DE', timezoneId: 'Pacific/Auckland' });
  for (const spec of specs)
    // The sizes the build draws for, and one the pictures are stretched to.
    for (const [width, query, tolerance] of [
      [1440, '?theme=light', 2],
      [1080, '?theme=light', 2],
      [400, '?theme=hc', 2],
      [1280, '?theme=dark&density=compact', 8],
    ] as const)
      test(`${spec.id} at ${width}px, ${query}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 1000 });
        const release = await hold(page, APP);
        await page.goto(`/${query}#/d/${spec.id}`, { waitUntil: 'commit' });
        const charts = Object.entries(spec.panels)
          .filter(([, { renderer }]) => ['vega-lite', 'flint', 'd3'].includes(renderer))
          .map(([id]) => id);
        const before: Record<string, Awaited<ReturnType<typeof drawing>>> = {};
        for (const id of charts) {
          await expect(pictures(page, id), id).toHaveCount(1);
          before[id] = await drawing(page, id, '.chart-picture svg');
        }

        release();
        await allLive(page);
        await expect(page.locator('.chart-picture')).toHaveCount(0);
        for (const id of charts) {
          const live = await drawing(page, id, '[role="img"] svg');
          expect(live.length, id).toBeGreaterThan(3);
          expect(
            before[id]!.map((e) => e.look),
            id,
          ).toEqual(live.map((e) => e.look));
          const off = live.flatMap((e, i) =>
            e.place.map((v, side) => Math.abs(v - before[id]![i]!.place[side]!)),
          );
          expect(Math.max(...off), `${id}: furthest from its place, in %`).toBeLessThan(tolerance);
        }
      });
});

test.describe('never pass for a live chart', () => {
  /**
   * The app has started and its engines are held back, so only the D3 chart is live. It starts after
   * the pictures are shown: it ignores later ones, and a slow machine can bring them later.
   */
  async function waitingForEngines(page: Page, engines: string | RegExp = ENGINES) {
    const releaseApp = await hold(page, APP);
    const release = await hold(page, engines);
    await page.goto(URL, { waitUntil: 'commit' });
    await expect(pictures(page)).toHaveCount(DRAWN.length);
    releaseApp();
    await started(page);
    return release;
  }
  async function drag(page: Page, chart: Locator) {
    await chart.scrollIntoViewIfNeeded();
    const { x, y, width, height } = (await chart.boundingBox())!;
    await page.mouse.move(x + 0.4 * width, y + height / 2);
    await page.mouse.down();
    await page.mouse.move(x + 0.7 * width, y + height / 2, { steps: 4 });
    await page.mouse.up();
  }
  const placeholder = (page: Page, panel: string) =>
    page.getByTestId(`panel-${panel}`).getByTestId('skeleton');

  test('are hidden from assistive technology and the pointer; Plotly keeps its placeholder', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const shifts: number[] = [];
      Object.assign(window, { shifts });
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) shifts.push((e as unknown as { value: number }).value);
      }).observe({ type: 'layout-shift', buffered: true });
    });
    const releaseApp = await hold(page, APP);
    const release = await hold(page, ENGINES);
    await page.goto(URL, { waitUntil: 'commit' });
    await expect(pictures(page)).toHaveCount(DRAWN.length);
    for (const id of DRAWN)
      await expect(page.getByTestId(`panel-${id}`)).toHaveAttribute('aria-busy');
    releaseApp();
    await started(page);
    await expect(pictures(page)).toHaveCount(2);
    await expect(pictures(page, 'orders_vs_revenue')).toHaveCount(0);
    await expect(placeholder(page, 'orders_vs_revenue')).toBeVisible();

    const trend = page.getByTestId('panel-trend');
    await expect(trend.locator('.chart-picture')).toHaveAttribute('aria-hidden', 'true');
    await expect(trend).toMatchAriaSnapshot(`
      - region "Weekly revenue by region":
        - heading "Weekly revenue by region" [level=2]
        - button "Table view of Weekly revenue by region"
        - img "Weekly revenue by region"
    `);
    await drag(page, pictures(page, 'trend'));
    await expect(page.getByRole('textbox', { name: 'From' })).toHaveValue('');

    release();
    await allLive(page);
    await expect(page.locator('.chart-picture')).toHaveCount(0);
    // Only Chromium reports these.
    expect(await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts)).toEqual(
      [],
    );
  });

  const east = (page: Page) => page.getByRole('button', { name: 'East', exact: true });
  for (const [what, change, undo] of [
    ['a filter', (page: Page) => east(page).click(), (page: Page) => east(page).click()],
    [
      'a typed range',
      (page: Page) =>
        page
          .getByRole('textbox', { name: 'From' })
          .fill('2026-05-01')
          .then(() => page.keyboard.press('Enter')),
      (page: Page) => page.getByRole('textbox', { name: 'From' }).fill(''),
    ],
    [
      'another theme',
      (page: Page) => page.getByRole('combobox', { name: 'Theme' }).selectOption('Dark'),
    ],
  ] as const)
    test(`go when ${what} changes the chart`, async ({ page }) => {
      await waitingForEngines(page);
      await expect(pictures(page)).toHaveCount(2);
      await change(page);
      await expect(pictures(page)).toHaveCount(0);
      for (const id of ['trend', 'heatmap']) await expect(placeholder(page, id)).toBeVisible();
      await undo?.(page);
      await expect(pictures(page)).toHaveCount(0);
    });

  test('go when a live chart is brushed', async ({ page }) => {
    await waitingForEngines(page, /flintSpec/);
    const plot = page.getByTestId('panel-trend').locator('.vl-host svg');
    await expect(plot).toBeVisible(DRAWS);
    await expect(pictures(page, 'heatmap')).toHaveCount(1);
    await drag(page, plot);
    await expect(page.getByRole('textbox', { name: 'From' })).not.toHaveValue('');
    await expect(pictures(page, 'heatmap')).toHaveCount(0);
    await expect(placeholder(page, 'heatmap')).toBeVisible();
  });

  test('go when the data changed since the build', async ({ page }) => {
    await page.route(DATA, async (route) => {
      const rows = (await (await route.fetch()).json()) as { revenue: number }[];
      rows[0]!.revenue += 1;
      await route.fulfill({ json: rows });
    });
    await waitingForEngines(page);
    await expect(page.locator('.chart-picture')).toHaveCount(0);
    for (const id of ['trend', 'heatmap']) await expect(placeholder(page, id)).toBeVisible();
  });

  test('go with the built numbers when the data hangs, and stay away', async ({ page }) => {
    const answer = await hold(page, DATA);
    await waitingForEngines(page);
    await expect(page.locator('.kpi-value')).toHaveCount(0);
    await expect(page.locator('.chart-picture')).toHaveCount(0);
    answer();
    await expect(page.locator('.kpi-value').first()).toBeVisible();
    for (const id of ['trend', 'heatmap']) await expect(placeholder(page, id)).toBeVisible();
    await expect(page.locator('.chart-picture')).toHaveCount(0);
  });

  // A page each: WebKit gives a second visit the engines it already has.
  for (const [what, request, message] of [
    ['the app', APP, "The page didn't start"],
    ['the data', DATA, "The data didn't load"],
    ['an engine', ENGINES, 'This panel failed to render'],
  ] as const)
    test(`go when ${what} fails`, async ({ page }) => {
      await page.route(request, (route) => route.abort('connectionfailed'));
      await page.goto(URL);
      await expect(page.getByRole('alert').first()).toContainText(message);
      await expect(page.locator('.chart-picture')).toHaveCount(0);
    });

  test('are only extra: without them the page works as before', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route(PICTURES, (route) => route.abort('connectionfailed'));
    await page.goto(URL);
    await allLive(page);
    expect(errors).toEqual([]);
  });

  test('stay away when they arrive after the app has started', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    const release = await hold(page, PICTURES);
    await hold(page, ENGINES);
    // WebKit's load event waits for the engines.
    await page.goto(URL, { waitUntil: 'commit' });
    await started(page);
    const late = page.waitForResponse(PICTURES);
    release();
    await (await late).finished();
    await expect(placeholder(page, 'trend')).toBeVisible();
    await expect(page.locator('.chart-picture')).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test('show only in a panel close to a size they were drawn for', async ({ page }) => {
    await hold(page, APP);
    await page.goto(URL, { waitUntil: 'commit' });
    for (const [width, shown] of [
      [1920, 3],
      [1366, 3],
      [1270, 3],
      [1230, 0],
      [1200, 3],
      [960, 3],
      [900, 0],
      [600, 0],
      [440, 3],
      [360, 3],
      [320, 0],
    ] as const) {
      await page.setViewportSize({ width, height: 1000 });
      await expect(pictures(page), `at ${width}px`).toHaveCount(shown);
      await expect(placeholder(page, 'trend')).toBeVisible();
    }
  });
});
