/**
 * Renders each dashboard's first screen at build time (vite.config.ts), with the app's own
 * components: the title, the filters (disabled) and the KPI numbers.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { EmptyState } from '../components/ui/empty-state';
import { DashboardView } from '../dashboard/DashboardView';
import { dashboards } from '../dashboard/registry';
import type { Row } from '../data/transforms';
import type { DashboardSpec } from '../spec/types';
import { ThemePicker } from '../theme/ThemePicker';

/**
 * The page and the data files it needs; undefined when a dataset isn't part of the build. Numbers
 * from an API would be stale, so such a dashboard starts with the loading view.
 */
export function renderPage(spec: DashboardSpec, readFixture: (path: string) => Row[]) {
  const snapshot: Record<string, Row[]> = {};
  const preload = new Set<string>();
  for (const [id, ds] of Object.entries(spec.datasets)) {
    if (ds.source !== 'fixture') return undefined;
    snapshot[id] = readFixture(ds.path);
    preload.add(`${import.meta.env.BASE_URL}data/${ds.path}`);
  }
  const html = renderToStaticMarkup(
    <DashboardView spec={spec} snapshot={snapshot} actions={<ThemePicker disabled />} />,
  );
  return `<template id="page-${spec.id}" data-preload="${[...preload].join(' ')}">${html}</template>`;
}

export const specs = dashboards.flatMap((d) => (d.result.ok ? [d.result.spec] : []));

export const startError = `<template id="start-error">${renderToStaticMarkup(
  <main className="dashboard">
    <EmptyState
      variant="error"
      title="The page didn't start"
      description="Reload the page to try again."
    />
  </main>,
)}</template>`;
