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

/**
 * Vega-Lite also warns of conflicting sorts when it goes on to keep the order, so that warning
 * counts only if a scale did lose its sort (`true` is Vega's natural order).
 */
function compileWarnings(vl: TopLevelSpec): string[] {
  const warnings: string[] = [];
  const logger = {
    level: () => logger,
    error: () => logger,
    warn: (...args: unknown[]) => {
      warnings.push(args.join(' '));
      return logger;
    },
    info: () => logger,
    debug: () => logger,
  };
  const { scales = [] } = compile(vl, { logger }).spec;
  const sortLost = scales.some(
    (s) => 'domain' in s && isRecord(s.domain) && s.domain.sort === true,
  );
  return warnings.filter((w) => sortLost || !w.includes('conflicting sort properties'));
}

/** DESIGN.md › Do's and Don'ts: "Don't use pie or donut charts with more than 5 slices". */
const MAX_PIE_SLICES = 5;
const DONTS = "(DESIGN.md › Do's and Don'ts)";
const isRecord = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * The most labelled y-axes any one plot of a compiled Vega spec has. A plot is the top level or a
 * group mark (a facet or concat cell); the grid lines Vega-Lite emits as an axis have no labels.
 */
function yAxesPerPlot(scope: unknown): number {
  if (!isRecord(scope)) return 0;
  const labelled = (group: Record<string, unknown>) =>
    (Array.isArray(group.axes) ? group.axes : []).filter(
      (a) => isRecord(a) && (a.orient === 'left' || a.orient === 'right') && a.labels !== false,
    ).length;
  const marks: unknown[] = Array.isArray(scope.marks) ? scope.marks : [];
  // A facet draws the axes of its plots in header and footer groups beside them.
  const beside = marks.filter(
    (m): m is Record<string, unknown> => isRecord(m) && /-(header|footer)$/.test(String(m.role)),
  );
  const own = labelled(scope) + beside.reduce((n, m) => n + labelled(m), 0);
  return Math.max(own, ...marks.map(yAxesPerPlot));
}

interface SceneNode {
  marktype?: string;
  items?: (Record<string, unknown> & { items?: SceneNode[] })[];
}

/**
 * What the reader sees when the chart runs, read from the compiled Vega spec and its scenegraph:
 * the y-axes of the plot with the most, and the slices of the pie or donut with the most. The
 * slices of one pie are the angles the arcs of one plot (its layers together) cover on one
 * ring: a layer that redraws a wedge, as an outline does, adds none. Arcs with a radius of their
 * own (a radial plot) are not slices of a pie.
 */
async function drawn(vl: TopLevelSpec): Promise<{ yAxes: number; slices: number }> {
  const vega = compile(vl).spec;
  const view = new View(parse(vega), { renderer: 'none' });
  await view.runAsync();
  let slices = 0;
  const walk = (group: SceneNode) => {
    for (const plot of group.items ?? []) {
      const rings = new Map<string, Set<string>>();
      for (const mark of plot.items ?? []) {
        if (mark.marktype !== 'arc') walk(mark);
        else
          for (const arc of mark.items ?? []) {
            if (arc.startAngle === arc.endAngle) continue;
            const ring = [arc.x, arc.y, arc.innerRadius, arc.outerRadius].join();
            const spans = rings.get(ring) ?? new Set();
            // To a millionth of a radian: two ways to compute one angle differ in the last bits.
            const span = [arc.startAngle, arc.endAngle].map((a) => Number(a).toFixed(6)).join();
            rings.set(ring, spans.add(span));
          }
      }
      slices = Math.max(slices, ...[...rings.values()].map((spans) => spans.size));
    }
  };
  // vega-typings types scenegraph() as the root Scene; at runtime it is the Scenegraph holding it.
  const graph: object = view.scenegraph();
  if ('root' in graph) walk(graph.root as SceneNode);
  view.finalize();
  return { yAxes: yAxesPerPlot(vega), slices };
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
    try {
      const { yAxes, slices } = await drawn(
        panel.renderer === 'flint'
          ? buildFlintSpec(panel, rows, ds?.semantics, FLINT_CHECK_SIZE)
          : buildVegaLiteSpec(panel, rows),
      );
      if (yAxes > 1)
        out.push(
          `${at}: dual y-axes (${yAxes} on one plot) need an ADR; use two panels or index both series ${DONTS}`,
        );
      if (slices > MAX_PIE_SLICES)
        out.push(
          `${at}: pie or donut with ${slices} slices; use a sorted bar above ${MAX_PIE_SLICES} ${DONTS}`,
        );
    } catch (e) {
      out.push(`${at}: could not be drawn to check it: ${(e as Error).message}`);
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
    return `fixture public/data/${path} not found (run pnpm run data:fixtures?)`;
  let rows: unknown;
  try {
    rows = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return `fixture ${path} could not be read as JSON: ${(e as Error).message}`;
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
        const rows = (data[panel.dataset] ?? []).slice(0, 50);
        for (const w of compileWarnings(buildVegaLiteSpec(panel, rows, 'light', brush)))
          errors.push(`panels.${id}.spec: Vega-Lite warning: ${w}`);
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
