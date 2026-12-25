/**
 * The first screen comes from HTML made at build time, before the app's JavaScript arrives. It must
 * never pass for the live page: no dead controls, no stale numbers, no silent failure, no flash of
 * another theme. Each test holds or breaks a request to look at the page in between.
 */
import { expect, test, type Page } from '@playwright/test';

const APP = '**/assets/index-*.js';
const DATA = '**/data/sales_daily.json';
const URL = '/#/d/revenue-overview';
const BUILT_REVENUE = '$3,496,113';

const revenue = (page: Page) => page.getByTestId('panel-revenue_total').locator('.kpi-value');
const picker = (page: Page) => page.getByRole('combobox', { name: 'Theme' });

/** Keeps the app's script back until the returned function is called. */
async function holdApp(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(APP, async (route) => {
    await held;
    await route.continue();
  });
  return release;
}

function consoleErrors(page: Page) {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

test('shows title, filters and KPI numbers before the app, with every control not ready', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  const dataRequests: string[] = [];
  page.on('request', (r) => r.url().includes('/data/') && dataRequests.push(r.url()));
  const release = await holdApp(page);
  await page.goto(URL, { waitUntil: 'commit' });

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Revenue overview');
  await expect(revenue(page)).toHaveText(BUILT_REVENUE);
  await expect(page.getByRole('status')).toHaveText('Loading Revenue overview');
  const east = page.getByRole('button', { name: 'East', exact: true });
  await expect(east).toBeDisabled();
  await expect(
    page.locator('main').locator('button:enabled, select:enabled, input:enabled, a'),
  ).toHaveCount(0);

  release();
  // Waits until the chip is enabled: the first click that can land, works.
  await east.click();
  await expect(east).toHaveAttribute('aria-pressed', 'true');
  await expect(revenue(page)).not.toHaveText(BUILT_REVENUE);
  expect(dataRequests).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('data that changed since the build replaces the built numbers', async ({ page }) => {
  const errors = consoleErrors(page);
  await page.route(DATA, async (route) => {
    const rows = (await (await route.fetch()).json()) as { revenue: number }[];
    await route.fulfill({ json: rows.map((r) => ({ ...r, revenue: r.revenue * 3 })) });
  });
  const release = await holdApp(page);
  await page.goto(URL, { waitUntil: 'commit' });
  await expect(revenue(page)).toHaveText(BUILT_REVENUE);
  release();
  await expect(revenue(page)).toHaveText('$10,488,339');
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe('another locale and time zone', () => {
  test.use({ locale: 'de-DE', timezoneId: 'Pacific/Auckland' });
  test('start without errors, on the same numbers', async ({ page }) => {
    const errors = consoleErrors(page);
    await page.goto(URL);
    await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(revenue(page)).toHaveText(BUILT_REVENUE);
    expect(errors).toEqual([]);
  });
});

for (const { name, query = '', saved, system, theme, picked, density = 'comfortable' } of [
  { name: 'a saved dark theme', saved: 'dark', theme: 'dark', picked: 'Dark' },
  { name: 'a saved high contrast theme', saved: 'hc', theme: 'hc', picked: 'High contrast' },
  { name: 'a dark system', system: { colorScheme: 'dark' }, theme: 'dark', picked: '' },
  { name: 'a high contrast system', system: { contrast: 'more' }, theme: 'hc', picked: '' },
  {
    name: '?theme= over a saved theme, and ?density=',
    query: '?theme=hc&density=compact',
    saved: 'dark',
    theme: 'hc',
    picked: 'High contrast',
    density: 'compact',
  },
] as const)
  test(`paints in the right theme from the start: ${name}`, async ({ page }) => {
    const errors = consoleErrors(page);
    if (system) await page.emulateMedia(system);
    if (saved)
      await page.addInitScript((t) => window.localStorage.setItem('factory.theme', t), saved);
    const release = await holdApp(page);
    await page.goto(`/${query}#/d/revenue-overview`, { waitUntil: 'commit' });
    const html = page.locator('html');
    const background = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);

    await expect(revenue(page)).toBeVisible();
    await expect(html).toHaveAttribute('data-theme', theme);
    await expect(html).toHaveAttribute('data-density', density);
    await expect(picker(page)).toHaveValue(picked);
    const before = await background();

    release();
    await expect(picker(page)).toBeEnabled();
    await expect(html).toHaveAttribute('data-theme', theme);
    await expect(html).toHaveAttribute('data-density', density);
    await expect(picker(page)).toHaveValue(picked);
    expect(await background()).toBe(before);
    expect(errors).toEqual([]);
  });

for (const [how, breakApp] of [
  ['never arrives', (page: Page) => page.route(APP, (r) => r.abort('connectionfailed'))],
  [
    'stops with an error',
    (page: Page) =>
      page.route(APP, (r) =>
        r.fulfill({ contentType: 'text/javascript', body: 'throw new Error("broken")' }),
      ),
  ],
] as const)
  test(`says so when the app's script ${how}`, async ({ page }) => {
    await breakApp(page);
    await page.goto(URL);
    await expect(page.getByRole('alert')).toContainText("The page didn't start");
    await expect(page.locator('.kpi-value')).toHaveCount(0);
  });

test('a failed data request ends in an error, not in the built numbers', async ({ page }) => {
  await page.route(DATA, (route) => route.abort('connectionfailed'));
  await page.goto(URL);
  await expect(page.getByRole('alert')).toContainText("The data didn't load");
  await expect(page.locator('.kpi-value')).toHaveCount(0);
});

test('only a known dashboard is shown early, and the address is followed before the app', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  const release = await holdApp(page);
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('#root[data-prerendered]')).toBeAttached();
  await expect(page.locator('#root > *')).toHaveCount(0);
  const go = (hash: string) => page.evaluate((h) => void (window.location.hash = h), hash);
  await go('#/d/revenue-overview');
  await expect(revenue(page)).toHaveText(BUILT_REVENUE);
  await go('#/d/nope');
  await expect(page.locator('#root > *')).toHaveCount(0);

  release();
  await expect(page.getByRole('alert')).toContainText('No dashboard with id “nope”');
  await go('#/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboards');
  expect(errors).toEqual([]);
});
