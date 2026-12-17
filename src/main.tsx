import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './theme/generated/tokens.css';
import './theme/tailwind.css';
import './styles.css';
import { TooltipGroup } from './components/ui/tooltip';
import { PanelErrorBoundary } from './renderers/PanelRenderer';
import { ThemeProvider } from './theme/ThemeProvider';

createRoot(document.getElementById('root')!).render(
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
