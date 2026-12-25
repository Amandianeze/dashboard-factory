/**
 * Going back to a dashboard: its rows are kept in memory, so it draws at once, and exactly as on
 * the first visit. Leaving one while it loads must not break the next, or the way back.
 */
import { expect, test, type Page } from '@playwright/test';

const open = (page: Page, id: string) =>
  page.evaluate((id) => void (window.location.hash = `#/d/${id}`), id);

/** Everything the panels drew: each mark's shape, place and text, and each chart's summary. */
const drawing = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.panel')].map((panel) => [
      panel.querySelector('[id$="-summary"]')?.textContent,
      ...[...panel.querySelectorAll('.panel-body *')].map((el) =>
        [el.tagName, el.getAttribute('d'), el.getAttribute('transform'), el.textContent].join(' '),
      ),
    ]),
  );

/** The drawing once every chart has its summary and nothing moves any more (Flint fits twice). */
async function settled(page: Page, charts: number) {
  await expect(page.locator('[id$="-summary"]')).toHaveCount(charts, { timeout: 15_000 });
  let last = await drawing(page);
  await expect(async () => {
    const before = last;
    last = await drawing(page);
    expect(last).toEqual(before);
  }).toPass({ intervals: [300] });
  return last;
}

test('a revisit draws the same dashboard without a request or a skeleton', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/data/')) requests.push(r.url());
  });
  await page.goto('/#/d/revenue-overview');
  const first = await settled(page, 4);
  await open(page, 'nyc-311');
  await settled(page, 3);
  expect(requests).toHaveLength(2);

  await page.evaluate(() => {
    const seen = () => {
      if (document.querySelector('.panel[aria-busy="true"]')) document.title = 'skeleton shown';
    };
    new MutationObserver(seen).observe(document.body, { childList: true, subtree: true });
  });
  await open(page, 'revenue-overview');
  expect(await settled(page, 4)).toEqual(first);
  await expect(page).not.toHaveTitle('skeleton shown');
  expect(requests).toHaveLength(2);
});

test('leaving a dashboard while it loads breaks neither the next one nor the way back', async ({
  page,
}) => {
  let send = () => {};
  const held = new Promise<void>((resolve) => (send = resolve));
  await page.route('**/data/sales_daily.json', async (route) => {
    await held;
    await route.continue().catch(() => {}); // the request of the first visit is gone
  });
  await page.goto('/#/d/revenue-overview');
  await expect(page.locator('.panel[aria-busy="true"]')).toHaveCount(7);
  await open(page, 'nyc-311');
  await settled(page, 3);
  await open(page, 'revenue-overview');
  await expect(page.locator('.panel[aria-busy="true"]')).toHaveCount(7);
  send();
  await settled(page, 4);
  await expect(page.getByRole('alert')).toHaveCount(0);
});
