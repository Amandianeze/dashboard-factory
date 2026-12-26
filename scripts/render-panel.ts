/**
 * Render one, several, or all panels of a dashboard in a single Vite + Chromium boot and print
 * what an agent needs to inspect them: screenshot paths, console errors, panel sizes, alerts, and
 * (for Vega-Lite and Flint) the compiled Vega specs.
 *
 * Usage:
 *   pnpm run panel:render <dashboard-id> [<panel-id> ... | --all]
 *     [--filter <id>=<v1,v2>]...
 *     [--theme light|dark|hc]
 *     [--viewport <WxH>]
 *     [--range <[id=]from,to>]
 *     [--brush [x0,x1]]
 *
 * Output (test-results/render-panel/):
 *   Default (light + 1440x1000): <dashboard>--<panel>.{png,vega.json,vl.json}
 *   Non-default theme/viewport:   <dashboard>--<panel>--<theme>-<WxH>.{png,vega.json,vl.json}
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { compile } from 'vega-lite';
import { createServer } from 'vite';
import type { Row } from '../src/data/transforms';
import { buildFlintSpec } from '../src/renderers/flintSpec';
import { buildVegaLiteSpec } from '../src/renderers/vegaLiteSpec';
import { THEMES, type ThemeName } from '../src/theme/generated/themes';
import { ROOT } from './lib/root';
import { checkSpecFile, listSpecFiles, loadFixture } from './lib/specs';

interface FilterArg {
  id: string;
  values: string[];
}

interface RangeArg {
  id?: string;
  from: string;
  to: string;
}

interface ParsedCli {
  dashboardId: string;
  panelIds: string[];
  all: boolean;
  filters: FilterArg[];
  theme: ThemeName;
  viewport: { width: number; height: number; raw: string };
  ranges: RangeArg[];
  brush?: [number, number];
}

const USAGE =
  'usage: pnpm run panel:render <dashboard-id> [<panel-id> ... | --all] ' +
  '[--filter <id>=<v1,v2>]... [--theme light|dark|hc] [--viewport <WxH>] ' +
  '[--range <[id=]from,to>] [--brush [x0,x1]]';

const BRUSH_PAIR_RE = /^-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/;
const VIEWPORT_RE = /^(\d+)x(\d+)$/;

function failUsage(msg: string): never {
  console.error(`${msg}\n${USAGE}`);
  process.exit(1);
}

function parseCli(argv: string[]): ParsedCli {
  const positionals: string[] = [];
  let all = false;
  const filters: FilterArg[] = [];
  let theme: ThemeName = 'light';
  let viewport = { width: 1440, height: 1000, raw: '1440x1000' };
  const ranges: RangeArg[] = [];
  let brush: [number, number] | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--all') {
      all = true;
      continue;
    }
    if (arg === '--filter') {
      const val = argv[++i];
      if (!val || !val.includes('=')) failUsage('invalid --filter (expected <id>=<v1,v2>)');
      const eq = val.indexOf('=');
      const id = val.slice(0, eq);
      const values = val
        .slice(eq + 1)
        .split(',')
        .map((v) => v.trim())
        .filter(Boolean);
      if (!id || !values.length) failUsage('invalid --filter (expected <id>=<v1,v2>)');
      filters.push({ id, values });
      continue;
    }
    if (arg === '--theme') {
      const val = argv[++i];
      if (!val || !(THEMES as readonly string[]).includes(val)) {
        failUsage(`invalid --theme "${val ?? ''}" (expected ${THEMES.join(' | ')})`);
      }
      theme = val as ThemeName;
      continue;
    }
    if (arg === '--viewport') {
      const val = argv[++i];
      const m = val ? VIEWPORT_RE.exec(val) : null;
      if (!m) failUsage(`invalid --viewport "${val ?? ''}" (expected <WxH>, e.g. 390x844)`);
      const width = Number(m[1]);
      const height = Number(m[2]);
      if (width <= 0 || height <= 0) failUsage(`invalid --viewport "${val}" (must be positive)`);
      viewport = { width, height, raw: val! };
      continue;
    }
    if (arg === '--range') {
      const val = argv[++i];
      if (!val) failUsage('missing value for --range (expected <[id=]from,to>)');
      const eq = val.indexOf('=');
      const id = eq >= 0 ? val.slice(0, eq) : undefined;
      const bounds = eq >= 0 ? val.slice(eq + 1) : val;
      const parts = bounds.split(',');
      if (parts.length !== 2) failUsage(`invalid --range "${val}" (expected <[id=]from,to>)`);
      const from = parts[0]!.trim();
      const to = parts[1]!.trim();
      if (!from && !to) failUsage(`invalid --range "${val}" (at least one bound is required)`);
      if (eq >= 0 && !id) failUsage(`invalid --range "${val}" (empty interaction id)`);
      ranges.push({ id, from, to });
      continue;
    }
    if (arg === '--brush') {
      const next = argv[i + 1];
      if (next && BRUSH_PAIR_RE.test(next)) {
        i++;
        const [x0, x1] = next.split(',').map(Number) as [number, number];
        if (x0 < 0 || x0 > 1 || x1 < 0 || x1 > 1) {
          failUsage(`invalid --brush "${next}" (fractions must be between 0 and 1)`);
        }
        brush = [x0, x1];
      } else {
        brush = [0.35, 0.6];
      }
      continue;
    }
    if (arg.startsWith('--')) {
      failUsage(`unknown flag "${arg}"`);
    }
    positionals.push(arg);
  }

  const [dashboardId, ...panelIds] = positionals;
  if (!dashboardId) failUsage('missing <dashboard-id>');
  if (all && panelIds.length > 0) {
    failUsage('pass either panel IDs or --all, not both');
  }
  if (!all && panelIds.length === 0) {
    failUsage('pass at least one <panel-id> or --all');
  }

  return { dashboardId, panelIds, all, filters, theme, viewport, ranges, brush };
}

const cli = parseCli(process.argv.slice(2));
const found = listSpecFiles()
  .map((f) => checkSpecFile(f))
  .find((r) => r.spec?.id === cli.dashboardId);

if (!found?.spec) {
  console.error(`dashboard "${cli.dashboardId}" not found (does the spec validate?)`);
  process.exit(1);
}
if (found.errors.length) {
  console.warn(`spec has validation errors:\n  ${found.errors.join('\n  ')}`);
}

const spec = found.spec;
const targetPanels = cli.all ? Object.keys(spec.panels) : cli.panelIds;
for (const pid of targetPanels) {
  if (!spec.panels[pid]) {
    console.error(`no panel "${pid}" in dashboard "${cli.dashboardId}"`);
    process.exit(1);
  }
}

const outDir = join(ROOT, 'test-results', 'render-panel');
mkdirSync(outDir, { recursive: true });
const isDefaultSurface = cli.theme === 'light' && cli.viewport.raw === '1440x1000';

const server = await createServer({ root: ROOT, logLevel: 'error', server: { port: 0 } });
await server.listen();
const url = server.resolvedUrls?.local[0];
const browser = await chromium.launch(
  process.env.PW_CHROMIUM_PATH ? { executablePath: process.env.PW_CHROMIUM_PATH } : {},
);

let code = 0;
try {
  const page = await browser.newPage({
    viewport: { width: cli.viewport.width, height: cli.viewport.height },
  });
  const logs: string[] = [];
  page.on('console', (m) => m.type() === 'error' && logs.push(m.text()));
  page.on('pageerror', (e) => logs.push(e.message));

  await page.goto(`${url}?theme=${cli.theme}#/d/${cli.dashboardId}`);
  await page.getByTestId(`dashboard-${cli.dashboardId}`).waitFor({ timeout: 15_000 });
  await page
    .locator('.filter-bar[aria-busy="true"]')
    .waitFor({ state: 'detached', timeout: 15_000 });
  await page
    .locator('.panel[aria-busy="true"]')
    .first()
    .waitFor({ state: 'detached', timeout: 15_000 });

  const filtersGroup = page.getByRole('group', { name: 'Filters' });

  for (const f of cli.filters) {
    const fSpec = spec.filters.find((x) => x.id === f.id);
    if (!fSpec) {
      logs.push(`filter "${f.id}": unknown filter in dashboard "${cli.dashboardId}"`);
      continue;
    }
    if (fSpec.type === 'select') {
      if (f.values.length !== 1) {
        logs.push(`filter "${f.id}": select filter expects 1 value, got ${f.values.length}`);
        continue;
      }
      await filtersGroup
        .getByLabel(fSpec.label, { exact: true })
        .selectOption(f.values[0]!, { timeout: 5_000 })
        .catch(() => logs.push(`filter ${f.id}: no option "${f.values[0]}"`));
    } else {
      const group = filtersGroup.getByRole('group', { name: fSpec.label, exact: true });
      for (const v of f.values) {
        await group
          .getByRole('button', { name: v, exact: true })
          .click({ timeout: 5_000 })
          .catch(() => logs.push(`filter ${f.id}: no control for "${v}"`));
      }
    }
  }

  for (const r of cli.ranges) {
    const interaction = r.id
      ? spec.interactions.find((x) => x.id === r.id)
      : spec.interactions.length === 1
        ? spec.interactions[0]
        : undefined;
    if (!interaction) {
      logs.push(
        r.id
          ? `range "${r.id}": unknown interaction in dashboard "${cli.dashboardId}"`
          : `range: dashboard "${cli.dashboardId}" has ${spec.interactions.length} interactions; specify <id>=from,to`,
      );
      continue;
    }
    const fieldset = filtersGroup.getByRole('group', { name: interaction.label, exact: true });
    const fromInput = fieldset.getByLabel('From', { exact: true });
    const toInput = fieldset.getByLabel('To', { exact: true });
    await fromInput.fill(r.from);
    await toInput.fill(r.to);
    await (r.to !== '' ? toInput : fromInput).press('Enter');
    await page
      .waitForFunction(
        (label) => {
          const txt = document.querySelector('[data-testid="filter-status"]')?.textContent ?? '';
          return txt.includes(`${label}:`);
        },
        interaction.label,
        { timeout: 5_000 },
      )
      .catch(() =>
        logs.push(`range ${interaction.id}: "${r.from},${r.to}" did not update filter-status`),
      );
  }

  if (cli.brush) {
    const interaction = spec.interactions[0];
    if (!interaction) {
      logs.push(`brush: dashboard "${cli.dashboardId}" has no interactions`);
    } else {
      const [x0, x1] = cli.brush;
      const srcPanel = page.getByTestId(`panel-${interaction.source}`);
      const svgLoc = srcPanel.locator('.panel-body svg').first();
      await svgLoc.waitFor({ timeout: 15_000 }).catch(() => {
        logs.push(`brush: source panel "${interaction.source}" did not draw <svg>`);
      });
      const plot = await svgLoc.boundingBox();
      if (!plot || plot.width <= 0 || plot.height <= 0) {
        logs.push(`brush: source panel "${interaction.source}" has no measurable <svg>`);
      } else {
        const y = plot.y + plot.height / 2;
        await page.mouse.move(plot.x + plot.width * x0, y);
        await page.mouse.down();
        await page.mouse.move(plot.x + plot.width * x1, y, { steps: 8 });
        await page.mouse.up();
        await page
          .waitForFunction(
            ({ label, id }) => {
              const txt =
                document.querySelector('[data-testid="filter-status"]')?.textContent ?? '';
              const mark = document.querySelector(`.${id}_brush path`);
              const width = mark ? mark.getBoundingClientRect().width : 0;
              return txt.includes(`${label}:`) && width > 0;
            },
            { label: interaction.label, id: interaction.id },
            { timeout: 5_000 },
          )
          .catch(() =>
            logs.push(
              `brush: drag (${x0},${x1}) on "${interaction.source}" did not update filter-status`,
            ),
          );
      }
    }
  }

  let alertCount = 0;

  // Every panel is on the page already: wait until all are drawn, then let them settle once.
  for (const panelId of targetPanels) {
    const panel = spec.panels[panelId]!;
    const el = page.getByTestId(`panel-${panelId}`);
    await el.waitFor({ timeout: 10_000 });
    const drawn =
      panel.renderer === 'kpi'
        ? '.kpi-value'
        : panel.renderer === 'table'
          ? 'table'
          : 'svg, canvas';
    await el
      .locator('.panel-body')
      .locator(drawn)
      .first()
      .waitFor({ timeout: 15_000 })
      .catch(() => logs.push(`${panelId}: nothing matching "${drawn}" was drawn within 15s`));
  }
  await page.waitForTimeout(300);

  for (const panelId of targetPanels) {
    const panel = spec.panels[panelId]!;
    const suffix = isDefaultSurface ? '' : `--${cli.theme}-${cli.viewport.raw}`;
    const base = join(outDir, `${cli.dashboardId}--${panelId}${suffix}`);

    if (panel.renderer === 'vega-lite') {
      const ds = spec.datasets[panel.dataset];
      const rows = ds?.source === 'fixture' ? loadFixture(ds.path) : [];
      const brushName = spec.interactions.find((x) => x.source === panelId)?.id;
      const vl = buildVegaLiteSpec(
        panel,
        Array.isArray(rows) ? (rows as Row[]).slice(0, 5) : [],
        cli.theme,
        brushName,
      );
      writeFileSync(`${base}.vega.json`, JSON.stringify(compile(vl).spec, null, 2));
    }

    const el = page.getByTestId(`panel-${panelId}`);
    const bodyLoc = el.locator('.panel-body');

    const box = await el.boundingBox();
    const body = await bodyLoc.boundingBox();
    if (panel.renderer === 'flint' && body) {
      // Flint lays out for an exact size, so compile at the size the browser gave the panel body.
      const ds = spec.datasets[panel.dataset];
      const rows = ds?.source === 'fixture' ? loadFixture(ds.path) : [];
      const vl = buildFlintSpec(
        panel,
        Array.isArray(rows) ? rows : [],
        ds?.semantics,
        body,
        cli.theme,
      );
      writeFileSync(`${base}.vl.json`, JSON.stringify(vl, null, 2));
      writeFileSync(`${base}.vega.json`, JSON.stringify(compile(vl).spec, null, 2));
    }

    const alerts = await el.getByRole('alert').allTextContents();
    alertCount += alerts.length;
    const svgEl = bodyLoc.locator('svg').first();
    const svg = (await svgEl.count()) ? await svgEl.boundingBox() : null;
    await el.screenshot({ path: `${base}.png` });

    console.log(`panel      ${cli.dashboardId}/${panelId} (${panel.renderer})`);
    console.log(`screenshot ${base}.png`);
    if (panel.renderer === 'vega-lite') console.log(`vega spec  ${base}.vega.json`);
    if (panel.renderer === 'flint')
      console.log(`vega spec  ${base}.vega.json (Flint output as Vega-Lite: ${base}.vl.json)`);
    console.log(`panel box  ${JSON.stringify(box)}`);
    console.log(`body box   ${JSON.stringify(body)}`);
    console.log(`svg box    ${JSON.stringify(svg)}`);
    console.log(`alerts     ${alerts.length ? alerts.join(' | ') : 'none'}`);
  }

  console.log(`console    ${logs.length ? '\n  ' + logs.join('\n  ') : 'no errors'}`);
  if (alertCount > 0 || logs.length > 0) code = 1;
} finally {
  await browser.close();
  await server.close();
}
process.exit(code);
