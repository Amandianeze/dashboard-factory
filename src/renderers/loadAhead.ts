import { loadRows } from '../data/useDatasets';
import type { DashboardSpec } from '../spec/types';
import { enginesOf, type EngineName } from './engines';

declare global {
  /** Chromium only. */
  interface Navigator {
    connection?: { saveData?: boolean; effectiveType?: string };
  }
}

/** The files of each engine, written by vite.config.ts engineFiles(); the dev server has none. */
function engineFiles(): Partial<Record<EngineName, string[]>> {
  const json = document.getElementById('engine-files')?.textContent;
  return json ? (JSON.parse(json) as Partial<Record<EngineName, string[]>>) : {};
}

/** The visitor asked for less data, or has a connection that needs seconds for one engine. */
function mustSave() {
  const { saveData, effectiveType = '' } = navigator.connection ?? {};
  return !!saveData || effectiveType.endsWith('2g');
}

/** After the page has painted, when the browser has nothing to do. Safari can't tell: soon. */
const idle = () =>
  new Promise<void>((resolve) =>
    requestAnimationFrame(() =>
      'requestIdleCallback' in window
        ? requestIdleCallback(() => resolve())
        : setTimeout(resolve, 200),
    ),
  );

const inCache = new Set<string>();

/**
 * Load what the listed dashboards need while the visitor reads the list: the fixture rows, then the
 * engine that most of them use, then the next. The returned function stops it, and must run before a
 * dashboard opens: that one then has the connection to itself, and asks anew for what is missing.
 *
 * An engine only goes into the browser's cache and does not run. Running it would block the page,
 * and Safari remembers a failed `import()`, so a drop here would break the dashboard later.
 */
export function loadAhead(specs: DashboardSpec[]): () => void {
  const ctrl = new AbortController();
  const { signal } = ctrl;
  const ready = async () => {
    await idle();
    signal.throwIfAborted();
    if (mustSave()) ctrl.abort();
    signal.throwIfAborted();
  };
  const load = async () => {
    await ready();
    // An `api` dataset is never kept, so to load it now would be for nothing.
    const fixtures = specs
      .flatMap((spec) => Object.values(spec.datasets))
      .filter((ds) => ds.source === 'fixture');
    // Not through the browser's cache: Chromium checks a file that was cut off there with the server
    // before it loads it again, so a dashboard opened now would wait a round trip longer.
    await Promise.allSettled(fixtures.map((ds) => loadRows(ds, signal, 'no-store')));

    const files = engineFiles();
    const uses = new Map<EngineName, number>();
    for (const engine of specs.flatMap(enginesOf)) uses.set(engine, (uses.get(engine) ?? 0) + 1);
    for (const [engine] of [...uses].sort(([, a], [, b]) => b - a)) {
      await ready();
      await Promise.all(
        (files[engine] ?? []).map(async (file) => {
          if (inCache.has(file)) return;
          const response = await fetch(file, { signal, priority: 'low' });
          if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`);
          await response.arrayBuffer();
          inCache.add(file);
        }),
      );
    }
  };
  // Nobody asked for this, so a failure is silent; the dashboard loads it again and reports.
  load().catch(() => {});
  return () => ctrl.abort();
}
