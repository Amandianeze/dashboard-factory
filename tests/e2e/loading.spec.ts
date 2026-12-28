/**
 * Loading on a poor connection: one dropped request recovers without a reload, and a dashboard
 * downloads only the chart engines it uses, the first chart's engine before the others.
 */
import { expect, test, type Page } from '@playwright/test';

const ENGINE = /\/assets\/(embed|plotly|flintSpec)[^/]*\.js$/;

/** Fail the first request that matches, as a dropped connection does. */
async function dropOnce(page: Page, url: RegExp) {
  let dropped = false;
  await page.route(url, (route) => {
    if (dropped) return route.continue();
    dropped = true;
    return route.abort('connectionfailed');
  });
  return () => dropped;
}

/** The drawn chart, not the icon in the panel's header. */
const chart = (page: Page, panel: string) =>
  page.getByTestId(`panel-${panel}`).locator('[role=img] svg').first();

async function expectEveryPanelDrawn(page: Page) {
  for (const id of ['trend', 'by_product', 'orders_vs_revenue', 'heatmap'])
    await expect(chart(page, id)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
}

for (const [what, url] of [
  ['Vega', /\/assets\/embed/],
  ['Flint', /\/assets\/flintSpec/],
  ['Plotly', /\/assets\/plotly/],
  ['dataset', /\/data\/sales_daily\.json/],
] as const)
  test(`a dropped ${what} download recovers`, async ({ page }) => {
    const dropped = await dropOnce(page, url);
    await page.goto('/#/d/revenue-overview');
    await expectEveryPanelDrawn(page);
    expect(dropped()).toBe(true);
  });

test('a chart engine that never answers does not hold up the others', async ({ page }) => {
  await page.route(/\/assets\/embed/, () => {}); // no answer, no error
  await page.goto('/#/d/revenue-overview');
  await expect(chart(page, 'orders_vs_revenue')).toBeVisible({ timeout: 4_000 });
});

test('the first chart has its engine before the others start', async ({ page }) => {
  const events: string[] = [];
  await page.route(ENGINE, async (route) => {
    const name = ENGINE.exec(route.request().url())![1]!;
    events.push(`${name} starts`);
    await new Promise((r) => setTimeout(r, 200));
    events.push(`${name} ends`);
    await route.continue();
  });
  await page.goto('/#/d/revenue-overview');
  await expectEveryPanelDrawn(page);
  expect(events.slice(0, 2)).toEqual(['embed starts', 'embed ends']);
  expect(events.slice(2).filter((e) => e.endsWith('starts'))).toEqual([
    'plotly starts',
    'flintSpec starts',
  ]);
});

test('engines start before the data arrives, and only those the dashboard uses', async ({
  page,
}) => {
  const engines: string[] = [];
  page.on('request', (r) => {
    const name = ENGINE.exec(r.url())?.[1];
    if (name) engines.push(name);
  });
  let sendData = () => {};
  const held = new Promise<void>((resolve) => (sendData = resolve));
  await page.route(/\/data\//, async (route) => {
    await held;
    await route.continue();
  });
  await page.goto('/#/d/nyc-311');
  await expect.poll(() => engines).toEqual(['embed']);
  sendData();
  await expect(chart(page, 'daily')).toBeVisible();
  expect(engines).toEqual(['embed']);
});
