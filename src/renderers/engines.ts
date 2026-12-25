import { afterFirst, retry } from '../lib/loading';
import type { DashboardSpec, PanelSpec } from '../spec/types';

type PlotlyModule = typeof import('plotly.js');

/**
 * Load a chart engine when first asked, once. A failed load is not kept, so the next chart that
 * needs the engine asks again. Chromium then fetches the module anew; Safari remembers a failed
 * `import()` until the page reloads, and so does Firefox when the body was cut off.
 */
function lazy<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | undefined;
  return () => {
    if (!loading) {
      loading = retry(() => afterFirst(load));
      loading.catch(() => (loading = undefined));
    }
    return loading;
  };
}

export const engines = {
  /** Vega and the code that reads what it drew. */
  vega: lazy(() =>
    Promise.all([import('vega-embed'), import('./vegaChartData')]).then(([embed, reader]) => ({
      embed: embed.default,
      vega: embed.vega,
      read: reader.vegaChartData,
    })),
  ),
  /** Flint and its compiler; Vega draws the result. */
  flint: lazy(() => import('./flintSpec')),
  /** The basic Plotly bundle. */
  plotly: lazy(() =>
    import('plotly.js-basic-dist-min').then(
      (m) => ((m as { default?: PlotlyModule }).default ?? m) as PlotlyModule,
    ),
  ),
};

const USES: Partial<Record<PanelSpec['renderer'], (keyof typeof engines)[]>> = {
  'vega-lite': ['vega'],
  flint: ['vega', 'flint'],
  plotly: ['plotly'],
};

/** Start the engines a dashboard uses, and no others: first the one its first chart needs. */
export function preloadEngines(spec: DashboardSpec) {
  for (const { cells } of spec.layout.rows)
    for (const { panel } of cells)
      for (const engine of USES[spec.panels[panel]!.renderer] ?? []) void engines[engine]();
}
