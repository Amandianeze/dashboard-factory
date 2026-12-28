/**
 * Render every valid dashboard in a real browser: each panel must draw something, no console
 * errors, and the page must match its screenshot baseline (update with --update-snapshots).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { ROOT } from '../../scripts/lib/root';
import { checkSpecFile, listSpecFiles } from '../../scripts/lib/specs';

const specs = listSpecFiles()
  .map((f) => checkSpecFile(f).spec)
  .filter((s) => s !== undefined);

for (const spec of specs) {
  test(`${spec.id} renders every panel`, async ({ page }) => {
    const errors: string[] = [];
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`/#/d/${spec.id}`);
    await expect(page.getByTestId(`dashboard-${spec.id}`)).toBeVisible();

    for (const [id, panel] of Object.entries(spec.panels)) {
      const el = page.getByTestId(`panel-${id}`);
      await expect(el, `panel ${id}`).toBeVisible();
      await expect(el.getByRole('alert'), `panel ${id} error`).toHaveCount(0);
      // Until then the panel may show the build's picture of the chart.
      await expect(el.getByTestId('skeleton'), `panel ${id} loads`).toHaveCount(0, {
        timeout: 15_000,
      });
      const drawn =
        panel.renderer === 'kpi'
          ? el.locator('.kpi-value')
          : el.locator(panel.renderer === 'table' ? 'table' : 'svg').first();
      await expect(drawn, `panel ${id} drew nothing`).toBeVisible({ timeout: 15_000 });
    }

    expect(errors).toEqual([]);

    // Per-panel baselines: small layout regressions (a moved legend, a collapsed chart) are a
    // large share of one panel's pixels but vanish inside a full-page diff. Soft, so one run reports
    // every image that changed instead of stopping at the first.
    for (const id of Object.keys(spec.panels))
      await expect
        .soft(page.getByTestId(`panel-${id}`), `panel ${id} visual`)
        .toHaveScreenshot(`${spec.id}--${id}.png`, { animations: 'disabled' });
    // Full page for humans reviewing PRs.
    await expect.soft(page).toHaveScreenshot(`${spec.id}.png`, {
      fullPage: true,
      animations: 'disabled',
    });
  });
}

test('no built chunk holds Zod or the YAML parser: specs are validated by the build', () => {
  const assets = join(ROOT, 'dist/assets');
  const chunks = readdirSync(assets).filter((f) => f.endsWith('.js'));
  expect(chunks).not.toEqual([]);
  // Error names, which minifying keeps.
  const holds = chunks.filter((f) =>
    /ZodError|YAMLParseError/.test(readFileSync(join(assets, f), 'utf8')),
  );
  expect(holds).toEqual([]);
});
