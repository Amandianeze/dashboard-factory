import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './theme/generated/tokens.css';
import './theme/tailwind.css';
import './styles.css';
import { TooltipGroup } from './components/ui/tooltip';
import { dashboards } from './dashboard/registry';
import { currentId } from './dashboard/route';
import { preloadDatasets } from './data/useDatasets';
import { PanelErrorBoundary } from './renderers/PanelRenderer';
import { ThemeProvider } from './theme/ThemeProvider';

const root = document.getElementById('root')!;

/**
 * A prerendered dashboard stays on screen until its live data is here, then the app replaces it in
 * one step: no hydration, so numbers that changed since the build can't clash. If the data fails,
 * the app starts with that error; if it takes too long or the visitor moves on, the app starts
 * loading by itself.
 */
async function liveData() {
  const id = currentId();
  const entry = dashboards.find(({ result }) => result.ok && result.spec.id === id)?.result;
  if (!entry?.ok) return;
  const ctrl = new AbortController();
  const stop = () => ctrl.abort();
  window.addEventListener('hashchange', stop, { once: true });
  const timer = setTimeout(stop, 30_000);
  await preloadDatasets(entry.spec.datasets, ctrl.signal);
  clearTimeout(timer);
  window.removeEventListener('hashchange', stop);
}

function start() {
  root.removeAttribute('data-prerendered');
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
