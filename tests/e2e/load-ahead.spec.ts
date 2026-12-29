/**
 * The list page loads what its dashboards need while the visitor reads it. That must only ever help:
 * a load that hangs or fails there may not slow or break the dashboard that is opened next.
 *
 * Runs in every project of playwright.config.ts, because browsers differ in what they keep of a
 * download, and Safari remembers a failed `import()`.
 */
import { expect, type Page } from '@playwright/test';
import { test } from './every-browser';

const ENGINE = /\/assets\/(embed|flintSpec|plotly)[^/]*\.js$/;

/** The data files and engines the page asks for, in order. */
function requestsOf(page: Page) {
  const requests: string[] = [];
  page.on('request', (r) => {
    const name = ENGINE.exec(r.url())?.[1] ?? /\/data\/(.*)\.json$/.exec(r.url())?.[1];
    if (name) requests.push(name);
  });
  return requests;
}

async function openNyc(page: Page) {
  await page.locator('a[href="#/d/nyc-311"]').click();
  await expect(page.getByTestId('panel-daily').locator('[role=img] svg').first()).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.locator('[aria-busy="true"]')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.getByRole('alert')).toHaveCount(0);
}

test('the list loads the rows, then the engines, and a dashboard uses them', async ({ page }) => {
  const requests = requestsOf(page);
  await page.goto('/');
  await expect.poll(() => requests.length, { timeout: 15_000 }).toBe(7);
  expect(requests.slice(0, 4).sort()).toEqual([
    'nyc_311_daily',
    'sales_daily',
    'sp500_intraday',
    'sp500_session',
  ]);
  expect(requests.slice(4)).toEqual(['embed', 'flintSpec', 'plotly']);
  await openNyc(page);
  expect(requests.slice(7).filter((name) => name !== 'embed')).toEqual([]);
});

test('a load ahead that hangs is dropped when a dashboard opens', async ({ page }) => {
  const requests = requestsOf(page);
  let hung = false;
  await page.route(ENGINE, (route) => {
    if (hung) return route.continue();
    hung = true; // no answer, no error
  });
  await page.goto('/');
  await expect.poll(() => hung, { timeout: 15_000 }).toBe(true);
  await openNyc(page);
  expect(requests.slice(4)).toEqual(['embed', 'embed']);
});

test('a load ahead that fails is silent, and the dashboard loads it again', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  let failed = 0;
  let offline = true;
  await page.route(ENGINE, (route) => {
    if (!offline) return route.continue();
    failed++;
    return route.abort('connectionfailed');
  });
  await page.goto('/');
  await expect.poll(() => failed, { timeout: 15_000 }).toBe(1);
  await expect(page.getByRole('alert')).toHaveCount(0);
  offline = false;
  await openNyc(page);
  expect(errors).toEqual([]);
});
