/** Node-side helpers shared by scripts and tests: find specs, load fixtures, deep-check panels. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { validateChart, validateSemanticTypes } from 'flint-chart/validate';
import { compile } from 'vega-lite';
import type { Row } from '../../src/data/transforms';
import { buildFlintInput, buildFlintSpec } from '../../src/renderers/flintSpec';
import { buildVegaLiteSpec } from '../../src/renderers/vegaLiteSpec';
import type { DashboardSpec } from '../../src/spec/types';
import { parseDashboardYaml } from '../../src/spec/validate';
import { profileField } from './profile';
import { DASHBOARD_DIR, FIXTURE_DIR } from './root';

export { DASHBOARD_DIR, FIXTURE_DIR };
/** Printed by spec:validate when schema errors stopped it before the compile checks (§4.2 of
 * docs/factory/phase-4.md reads it: those panels are not yet known to compile). */
export const COMPILE_SKIPPED =
  '(fix these first: fixture and Vega-Lite/Flint compile checks did not run)';
/** A typical half-width layout cell; Flint's layout warnings depend on the size it is given. */
const FLINT_CHECK_SIZE = { width: 560, height: 300 };

/** DESIGN.md › Do's and Don'ts: "Don't use pie or donut charts with more than 5 slices". */
const MAX_PIE_SLICES = 5;
const DONTS = "(DESIGN.md › Do's and Don'ts)";
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The DESIGN.md Don'ts a Vega-Lite spec can be checked for, anywhere in its view tree: dual
 * y-axes, and a pie or donut (an arc with theta, coloured by a field) with too many slices.
 */
function vegaLiteDonts(spec: unknown, rows: Row[]): string[] {
  if (Array.isArray(spec)) return spec.flatMap((v) => vegaLiteDonts(v, rows));
  if (!isRecord(spec)) return [];
  const out: string[] = [];
  const resolve = spec.resolve;
  if (isRecord(resolve) && isRecord(resolve.scale) && resolve.scale.y === 'independent')
    out.push(
      `dual y-axes (resolve.scale.y: independent) need an ADR; use two panels or index both series ${DONTS}`,
    );
  const mark = isRecord(spec.mark) ? spec.mark.type : spec.mark;
  const encoding = spec.encoding;
  if (mark === 'arc' && isRecord(encoding) && encoding.theta && isRecord(encoding.color)) {
    const field = encoding.color.field;
    const slices = typeof field === 'string' ? new Set(rows.map((r) => r[field])).size : 0;
    if (slices > MAX_PIE_SLICES)
      out.push(
        `pie or donut with ${slices} slices ("${String(field)}"); use a sorted bar above ${MAX_PIE_SLICES} ${DONTS}`,
      );
  }
  for (const key of ['layer', 'concat', 'hconcat', 'vconcat', 'spec'])
    out.push(...vegaLiteDonts(spec[key], rows));
  return out;
}

/**
 * The DESIGN.md Don'ts a spec can be checked for, as `panels.<id>…` lines: dual y-axes, and a pie
 * or donut with more than 5 slices. `rowsOf` loads a fixture by its `public/data/` path.
 *
 * Factory grading applies this to what a run authored. It is not part of `checkSpecFile`: the
 * Power BI importer maps a combo chart to two axes and a donut to an arc on purpose, and reports
 * them as approximated (docs/powerbi-importer/lld.md), so an imported dashboard may hold both.
 */
export function designDonts(
  spec: Pick<DashboardSpec, 'datasets' | 'panels'>,
  rowsOf: (path: string) => Row[],
): string[] {
  const out: string[] = [];
  for (const [id, panel] of Object.entries(spec.panels)) {
    const ds = spec.datasets[panel.dataset];
    const rows = ds?.source === 'fixture' ? rowsOf(ds.path) : [];
    if (panel.renderer === 'vega-lite')
      for (const dont of vegaLiteDonts(panel.spec, rows)) out.push(`panels.${id}.spec: ${dont}`);
    if (panel.renderer === 'flint' && /^(Pie|Donut) Chart$/.test(panel.chart.chartType)) {
      const color = panel.chart.encodings.color;
      const field = isRecord(color) ? color.field : color;
      const slices = typeof field === 'string' ? new Set(rows.map((r) => r[field])).size : 0;
      if (slices > MAX_PIE_SLICES)
        out.push(
          `panels.${id}.chart: pie or donut with ${slices} slices ("${field as string}"); use a sorted bar above ${MAX_PIE_SLICES} ${DONTS}`,
        );
    }
  }
  return out;
}

export const listSpecFiles = () =>
  readdirSync(DASHBOARD_DIR)
    .filter((f) => f.endsWith('.dashboard.yaml'))
    .map((f) => join(DASHBOARD_DIR, f));

export function loadFixture(path: string, fixtureDir = FIXTURE_DIR): Row[] | string {
  const file = join(fixtureDir, path);
  if (!existsSync(file))
    return `fixture public/data/${path} not found (run npm run data:fixtures?)`;
  const rows: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!Array.isArray(rows)) return `fixture ${path} is not an array`;
  if (rows.some((r) => typeof r !== 'object' || r === null || Array.isArray(r)))
    return `fixture ${path} must be an array of row objects`;
  return rows as Row[];
}

/**
 * Full check of one spec file: schema + cross-refs + catalog props (validateDashboard), then
 * every fixture row has every declared field with a value of its declared type, Flint semantic
 * types exist, then every Vega-Lite panel compiles and every Flint panel passes Flint's validator
 * and compiles.
 */
export function checkSpecFile(
  file: string,
  fixtureDir = FIXTURE_DIR,
): { spec?: DashboardSpec; errors: string[] } {
  const name = basename(file);
  const result = parseDashboardYaml(readFileSync(file, 'utf8'));
  if (!result.ok) return { errors: result.errors };
  const spec = result.spec;
  const errors: string[] = [];

  if (`${spec.id}.dashboard.yaml` !== name)
    errors.push(`id: "${spec.id}" must match the file name (${name})`);

  const data: Record<string, Row[]> = {};
  for (const [id, ds] of Object.entries(spec.datasets)) {
    if (ds.source !== 'fixture') continue; // api datasets are checked by contract tests (phase 3)
    const rows = loadFixture(ds.path, fixtureDir);
    if (typeof rows === 'string') {
      errors.push(`datasets.${id}: ${rows}`);
      continue;
    }
    data[id] = rows;
    for (const [field, type] of Object.entries(ds.fields)) {
      const at = `datasets.${id}.fields.${field}`;
      if (!rows.some((r) => field in r)) errors.push(`${at}: missing from fixture rows`);
      else
        for (const problem of profileField(field, rows, type).problems)
          errors.push(`${at}: ${problem}`);
    }
  }

  for (const [id, ds] of Object.entries(spec.datasets))
    for (const w of validateSemanticTypes(ds.semantics))
      errors.push(`datasets.${id}.semantics: ${w.message}`);

  for (const [id, panel] of Object.entries(spec.panels)) {
    if (panel.renderer === 'vega-lite') {
      try {
        // Compiled as it runs: with the brush the runtime adds when it is an interaction source.
        const brush = spec.interactions.find((x) => x.source === id)?.id;
        compile(buildVegaLiteSpec(panel, (data[panel.dataset] ?? []).slice(0, 50), 'light', brush));
      } catch (e) {
        errors.push(`panels.${id}.spec: Vega-Lite compile failed: ${(e as Error).message}`);
      }
    } else if (panel.renderer === 'flint') {
      const rows = data[panel.dataset] ?? [];
      const semantics = spec.datasets[panel.dataset]?.semantics;
      // Flint warnings (truncated categories, dropped encodings, …) count as failures.
      const result = validateChart(
        buildFlintInput(panel, rows, semantics, FLINT_CHECK_SIZE),
        'vegalite',
      );
      const problems = new Set([...result.warnings, ...result.errors]);
      for (const w of [...problems].filter((w) => w.severity !== 'info'))
        errors.push(`panels.${id}.chart: Flint ${w.severity} (${w.code}): ${w.message}`);
      if (!result.valid) continue;
      try {
        compile(buildFlintSpec(panel, rows, semantics, FLINT_CHECK_SIZE));
      } catch (e) {
        errors.push(`panels.${id}.chart: Vega-Lite compile failed: ${(e as Error).message}`);
      }
    }
  }
  return { spec, errors };
}
