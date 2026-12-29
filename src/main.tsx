import { StrictMode } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './theme/generated/tokens.css';
import './theme/tailwind.css';
import './styles.css';
import { TooltipGroup } from './components/ui/tooltip';
import { dashboards } from './dashboard/registry';
import { currentId } from './dashboard/route';
import { preloadDatasets } from './data/useDatasets';
import { preloadEngines } from './renderers/engines';
import { PanelErrorBoundary } from './renderers/PanelRenderer';
import { ThemeProvider } from './theme/ThemeProvider';

const root = document.getElementById('root')!;

/**
 * A prerendered dashboard stays on screen until its live data is here, then the app replaces it in
 * one step: no hydration, so numbers that changed since the build can't clash. If the data fails,
 * the app starts with that error. If it is late, or the visitor moves on, the app starts without it,
 * so numbers from the build never stay for long.
 */
async function liveData() {
  const id = currentId();
  const entry = dashboards.find(({ result }) => result.ok && result.spec.id === id)?.result;
  if (!entry?.ok) return;
  const ctrl = new AbortController();
  // Also after the app has started: a load that hangs must not be there when the visitor comes back.
  window.addEventListener('hashchange', () => ctrl.abort(), { once: true });
  // Half as long again as the page took to get here, so it fits the connection: the data was asked
  // for together with this script. At least a second, for a script that came from the cache.
  const late = new Promise<undefined>((resolve) =>
    setTimeout(resolve, Math.max(1000, performance.now() / 2)),
  );
  const data = preloadDatasets(entry.spec.datasets, ctrl.signal, late);
  preloadEngines(entry.spec);
  await data;
}

function start() {
  root.removeAttribute('data-prerendered');
  // The links of a prerendered list work, so one can have the focus: give it to the app's own.
  const focused = root.querySelector('a:focus')?.getAttribute('href');
  if (!focused) return render();
  flushSync(render);
  root.querySelector<HTMLElement>(`a[href="${focused}"]`)?.focus({ preventScroll: true });
}

function render() {
  createRoot(root).render(
    <StrictMode>
      <ThemeProvider>
        <TooltipGroup>
          {/* Panels catch their own errors; this catches the rest (filter bar, announcements). */}
          <PanelErrorBoundary title="This page failed to render">
            <App />
          </PanelErrorBoundary>
        </TooltipGroup>
      </ThemeProvider>
    </StrictMode>,
  );
}

if (root.hasChildNodes()) void liveData().then(start);
else start();
