/**
 * The first screen comes from HTML made at build time, before the app's JavaScript arrives. It must
 * never pass for the live page: no dead controls, no stale numbers, no silent failure, no flash of
 * another theme. Each test holds or breaks a request to look at the page in between.
 *
 * Runs in every project of playwright.config.ts. The phones there are emulated: the engine, screen
 * size and touch of a phone, not its processor or its browser app.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { listSpecFiles } from '../../scripts/lib/specs';
import { test } from './every-browser';

const APP = '**/assets/index-*.js';
const DATA = '**/data/sales_daily.json';
const URL = '/#/d/revenue-overview';
const BUILT_REVENUE = '$3,496,113';

const revenue = (page: Page) => page.getByTestId('panel-revenue_total').locator('.kpi-value');
const picker = (page: Page) => page.getByRole('combobox', { name: 'Theme' });
const heading = (page: Page) => page.getByRole('heading', { level: 1 });
const card = (page: Page, id: string) => page.locator(`.nav-card a[href="#/d/${id}"]`);

/** A finger on a phone, a mouse elsewhere. `force`: don't wait until the control is ready. */
const press = (control: Locator, force = false) =>
  test.info().project.use.hasTouch ? control.tap({ force }) : control.click({ force });

/** The live page: controls work, nothing is loading, and the numbers are those of the data now. */
async function expectLive(page: Page) {
  await expect(page.getByRole('button', { name: 'East', exact: true })).toBeEnabled();
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0);
  await expect(page.locator('#root[data-prerendered]')).toHaveCount(0);
  await expect(revenue(page)).toHaveText(BUILT_REVENUE);
}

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
  await press(east, true); // too early: does nothing, now or later

  release();
  await expect(east).toBeEnabled();
  await expect(east).toHaveAttribute('aria-pressed', 'false');
  await press(east);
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
    // The card, not the body: WebKit's phone mode paints the body right but reports it transparent.
    const colours = () =>
      page.getByTestId('panel-revenue_total').evaluate((card) => {
        const { color, backgroundColor } = getComputedStyle(card);
        return { color, backgroundColor };
      });

    await expect(revenue(page)).toBeVisible();
    await expect(html).toHaveAttribute('data-theme', theme);
    await expect(html).toHaveAttribute('data-density', density);
    await expect(picker(page)).toHaveValue(picked);
    const before = await colours();

    release();
    await expect(picker(page)).toBeEnabled();
    await expect(html).toHaveAttribute('data-theme', theme);
    await expect(html).toHaveAttribute('data-density', density);
    await expect(picker(page)).toHaveValue(picked);
    expect(await colours()).toEqual(before);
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
  for (const url of [URL, '/'])
    test(`says so when the app's script ${how}: ${url}`, async ({ page }) => {
      await breakApp(page);
      await page.goto(url);
      await expect(page.getByRole('alert')).toContainText("The page didn't start");
      await expect(page.locator('.kpi-value, .nav-card')).toHaveCount(0);
    });

test('a failed data request ends in an error, not in the built numbers', async ({ page }) => {
  await page.route(DATA, (route) => route.abort('connectionfailed'));
  await page.goto(URL);
  await expect(page.getByRole('alert')).toContainText("The data didn't load");
  await expect(page.locator('.kpi-value')).toHaveCount(0);
});

test('the list is there before the app, and a card opens its dashboard', async ({ page }) => {
  const errors = consoleErrors(page);
  const release = await holdApp(page);
  await page.goto('/', { waitUntil: 'commit' });
  await expect(heading(page)).toHaveText('Dashboards');
  await expect(page.locator('.nav-card')).toHaveCount(listSpecFiles().length);
  await expect(picker(page)).toBeDisabled();
  await press(card(page, 'revenue-overview'));
  await expect(revenue(page)).toHaveText(BUILT_REVENUE);
  await expect(page.locator('.nav-card')).toHaveCount(0);

  release();
  await expectLive(page);
  await page.goBack();
  await expect(card(page, 'revenue-overview')).toBeVisible();
  expect(errors).toEqual([]);
});

test('nothing moves when the app takes over the list, and focus and scroll stay', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  await page.setViewportSize({ width: 390, height: 300 }); // short enough to scroll
  const release = await holdApp(page);
  await page.goto('/', { waitUntil: 'commit' });
  const last = card(page, 'sp500-today');
  await last.focus();
  await page.evaluate(() => window.scrollTo(0, 120));
  // Where everything is, on the screen: also tells whether the page scrolled.
  const boxes = () =>
    page.locator('#root *').evaluateAll((all) =>
      all.map((e) => {
        const { x, y, width, height } = e.getBoundingClientRect();
        return [e.tagName, x, y, width, height].join(' ');
      }),
    );
  const before = await boxes();
  expect(await page.evaluate(() => window.scrollY)).toBe(120);

  release();
  await expect(picker(page)).toBeEnabled();
  expect(await boxes()).toEqual(before);
  await expect(last).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(heading(page)).toHaveText('S&P 500 today');
  expect(errors).toEqual([]);
});

test('only a page the build knows is shown early, and the address is followed before the app', async ({
  page,
}) => {
  const errors = consoleErrors(page);
  const release = await holdApp(page);
  await page.goto('/#/d/nope', { waitUntil: 'commit' });
  await expect(page.locator('#root[data-prerendered]')).toBeAttached();
  await expect(page.locator('#root > *')).toHaveCount(0);
  const go = (hash: string) => page.evaluate((h) => void (window.location.hash = h), hash);
  await go('#/d/revenue-overview');
  await expect(revenue(page)).toHaveText(BUILT_REVENUE);
  await go('#/foundations');
  await expect(page.locator('#root > *')).toHaveCount(0);
  await go('#/');
  await expect(heading(page)).toHaveText('Dashboards');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await go('#/d/nope');
  await expect(page.locator('#root > *')).toHaveCount(0);

  release();
  await expect(page.getByRole('alert')).toContainText('No dashboard with id “nope”');
  await go('#/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboards');
  expect(errors).toEqual([]);
});

test('Back and Forward move between dashboards, before the app and after it', async ({ page }) => {
  const errors = consoleErrors(page);
  const release = await holdApp(page);
  await page.goto('/', { waitUntil: 'commit' });
  await expect(heading(page)).toHaveText('Dashboards');
  await page.evaluate(() => void (window.location.hash = '#/d/revenue-overview'));
  await expect(revenue(page)).toHaveText(BUILT_REVENUE);
  await page.evaluate(() => window.history.back());
  await expect(heading(page)).toHaveText('Dashboards');
  await page.evaluate(() => window.history.forward());
  await expect(revenue(page)).toHaveText(BUILT_REVENUE);

  release();
  await expectLive(page);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboards');
  await page.goForward();
  await expectLive(page);
  expect(errors).toEqual([]);
});

// Playwright switches the browser's back/forward cache off, so these load the page again.
for (const [when, hold] of [
  ['live', undefined],
  ['waiting for its data', DATA],
  ['waiting for the app', APP],
] as const)
  test(`Back returns to a working page that was left while ${when}`, async ({ page }) => {
    let left = false;
    if (hold)
      await page.route(hold, async (route) => {
        if (left) await route.continue(); // never answered on the page that is left
      });
    await page.goto(URL, { waitUntil: 'commit' });
    await (hold ? expect(revenue(page)).toHaveText(BUILT_REVENUE) : expectLive(page));
    left = true;
    // Another document. Loaded, not only committed: Chromium refuses goBack() while it swaps pages.
    await page.goto('/?theme=light#/foundations');
    const errors = consoleErrors(page);
    await page.goBack();
    await expectLive(page);
    expect(errors).toEqual([]);
  });

test('built numbers go when the data hangs, and its one request still counts', async ({ page }) => {
  const errors = consoleErrors(page);
  let requests = 0;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(DATA, async (route) => {
    requests++;
    await held;
    await route.continue();
  });
  await page.goto(URL, { waitUntil: 'commit' });
  await expect(revenue(page)).toHaveText(BUILT_REVENUE);
  // Follows the connection: here the script is quick, so the shortest limit applies.
  await expect(page.locator('.kpi-value')).toHaveCount(0);
  await expect(picker(page)).toBeEnabled();
  answer();
  await expectLive(page);
  expect(requests).toBe(1);
  expect(errors).toEqual([]);
});

test('data that hung is asked for again when the visitor leaves and comes back', async ({
  page,
}) => {
  let requests = 0;
  await page.route(DATA, async (route) => {
    if (++requests > 1) await route.continue(); // the first is never answered
  });
  await page.goto(URL, { waitUntil: 'commit' });
  await expect(picker(page)).toBeEnabled(); // the app has started without the data
  // Not to the list of dashboards: that one asks for the data too, to have it ready.
  await page.evaluate(() => void (window.location.hash = '#/foundations'));
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Revenue overview');
  await page.evaluate(() => void (window.location.hash = '#/d/revenue-overview'));
  await expectLive(page);
  expect(requests).toBe(2);
});
