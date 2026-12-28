/**
 * Renders the list and each dashboard's first screen at build time (vite.config.ts), with the app's
 * own components: the title, the filters (disabled), the KPI numbers and, in files of their own,
 * pictures of the charts.
 */
import { renderToStaticMarkup } from 'react-dom/server';
import { EmptyState } from '../components/ui/empty-state';
import { DashboardList } from '../dashboard/DashboardList';
import { DashboardView } from '../dashboard/DashboardView';
import { dashboards } from '../dashboard/registry';
import { fingerprint, type ChartPictures } from '../data/chartPictures';
import type { Row } from '../data/transforms';
import type { DashboardSpec } from '../spec/types';
import { THEMES } from '../theme/generated/themes';
import { ThemePicker } from '../theme/ThemePicker';
import { drawPictures } from './drawPictures';

/**
 * The page and the data files it needs; undefined when a dataset isn't part of the build. Numbers
 * from an API would be stale, so such a dashboard starts with the loading view.
 */
export async function renderPage(
  spec: DashboardSpec,
  readFixture: (path: string) => string,
  /** Adds a file to the build and returns its URL. */
  emit: (name: string, content: string) => string,
  warn: (message: string) => void,
) {
  const data: ChartPictures['data'] = {};
  const snapshot: Record<string, Row[]> = {};
  for (const [id, ds] of Object.entries(spec.datasets)) {
    if (ds.source !== 'fixture') return undefined;
    const text = readFixture(ds.path);
    snapshot[id] = JSON.parse(text) as Row[];
    data[`${import.meta.env.BASE_URL}data/${ds.path}`] = fingerprint(text);
  }
  const html = renderToStaticMarkup(
    <DashboardView spec={spec} snapshot={snapshot} actions={<ThemePicker disabled />} />,
  );
  let attributes = `id="page-${spec.id}" data-preload="${Object.keys(data).join(' ')}"`;
  for (const theme of THEMES) {
    const charts = await drawPictures(spec, snapshot, theme, warn);
    if (!Object.keys(charts).length) continue;
    const file: ChartPictures = { theme, data, charts };
    const url = emit(`${spec.id}.${theme}.json`, JSON.stringify(file));
    attributes += ` data-pictures-${theme}="${url}"`;
  }
  return `<template ${attributes}>${html}</template>`;
}

export const renderList = () =>
  `<template id="dashboard-list">${renderToStaticMarkup(
    <DashboardList actions={<ThemePicker disabled />} />,
  )}</template>`;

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
