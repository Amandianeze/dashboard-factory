/** Node-side helpers shared by scripts and tests: find specs, load fixtures, deep-check panels. */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { validateChart, validateSemanticTypes } from 'flint-chart/validate';
import { parse, View } from 'vega';
import { compile, type TopLevelSpec } from 'vega-lite';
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
 * Dual y-axes anywhere in a Vega-Lite view tree: layered views (one plot) whose y scales or y
 * axes are independent. Concatenated or faceted views are separate plots with an axis each.
 */
function dualAxes(spec: unknown): string[] {
  if (Array.isArray(spec)) return spec.flatMap(dualAxes);
  if (!isRecord(spec)) return [];
  const out: string[] = [];
  const layered = Array.isArray(spec.layer) || (isRecord(spec.repeat) && 'layer' in spec.repeat);
  const resolve = isRecord(spec.resolve) ? spec.resolve : {};
  for (const how of ['scale', 'axis']) {
    const of = resolve[how];
    if (layered && isRecord(of) && of.y === 'independent')
      out.push(
        `dual y-axes (resolve.${how}.y: independent) need an ADR; use two panels or index both series ${DONTS}`,
      );
  }
  for (const key of ['layer', 'concat', 'hconcat', 'vconcat', 'spec'])
    out.push(...dualAxes(spec[key]));
  return out;
}

interface SceneNode {
  marktype?: string;
  items?: { items?: SceneNode[] }[];
}

/**
 * The most arcs one arc mark draws when the chart runs: the slices of a pie or donut. Counted
 * from Vega's scenegraph, so it is what the reader sees after transforms, time units and grouping,
 * whichever channel slices the arc.
 */
async function slicesDrawn(vl: TopLevelSpec): Promise<number> {
  const view = new View(parse(compile(vl).spec), { renderer: 'none' });
  await view.runAsync();
  let most = 0;
  const walk = (node: SceneNode) => {
    if (node.marktype === 'arc') most = Math.max(most, node.items?.length ?? 0);
    for (const item of node.items ?? []) item.items?.forEach(walk);
  };
  // vega-typings types scenegraph() as the root Scene; at runtime it is the Scenegraph holding it.
  const graph: object = view.scenegraph();
  if ('root' in graph) walk(graph.root as SceneNode);
  view.finalize();
  return most;
}

/**
 * The DESIGN.md Don'ts a spec can be checked for, as `panels.<id>…` lines: dual y-axes, and a pie
 * or donut with more than 5 slices. `rowsOf` loads a fixture by its `public/data/` path, as
 * `loadFixture` does; a fixture that does not load fails its panels.
 *
 * Factory grading applies this to what a run authored. It is not part of `checkSpecFile`: the
 * Power BI importer maps a combo chart to two axes and a donut to an arc on purpose, and reports
 * them as approximated (docs/powerbi-importer/lld.md), so an imported dashboard may hold both.
 */
export async function designDonts(
  spec: Pick<DashboardSpec, 'datasets' | 'panels'>,
  rowsOf: (path: string) => Row[] | string,
): Promise<string[]> {
  const out: string[] = [];
  for (const [id, panel] of Object.entries(spec.panels)) {
    if (panel.renderer !== 'vega-lite' && panel.renderer !== 'flint') continue;
    const at = `panels.${id}.${panel.renderer === 'flint' ? 'chart' : 'spec'}`;
    const ds = spec.datasets[panel.dataset];
    const rows = ds?.source === 'fixture' ? rowsOf(ds.path) : [];
    if (typeof rows === 'string') {
      out.push(`${at}: ${rows}`);
      continue;
    }
    if (panel.renderer === 'vega-lite')
      for (const d of dualAxes(panel.spec)) out.push(`${at}: ${d}`);
    try {
      const slices = await slicesDrawn(
        panel.renderer === 'flint'
          ? buildFlintSpec(panel, rows, ds?.semantics, FLINT_CHECK_SIZE)
          : buildVegaLiteSpec(panel, rows),
      );
      if (slices > MAX_PIE_SLICES)
        out.push(
          `${at}: pie or donut with ${slices} slices; use a sorted bar above ${MAX_PIE_SLICES} ${DONTS}`,
        );
    } catch (e) {
      out.push(`${at}: could not be drawn to count its slices: ${(e as Error).message}`);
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
  let rows: unknown;
  try {
    rows = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return `fixture ${path} is not valid JSON: ${(e as Error).message}`;
  }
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
