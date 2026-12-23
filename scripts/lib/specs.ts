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
