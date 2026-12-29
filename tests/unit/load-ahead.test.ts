import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadAhead } from '../../src/renderers/loadAhead';
import type { DashboardSpec, DatasetSpec, PanelSpec } from '../../src/spec/types';

/** A dashboard with one panel per renderer, as far as loadAhead() reads it. */
const dashboard = (datasets: Partial<DatasetSpec>[], ...renderers: PanelSpec['renderer'][]) =>
  ({
    datasets: Object.fromEntries(datasets.map((ds, i) => [`d${i}`, ds])),
    panels: Object.fromEntries(renderers.map((renderer, i) => [`p${i}`, { renderer }])),
    layout: { rows: [{ cells: renderers.map((_, i) => ({ panel: `p${i}` })) }] },
  }) as unknown as DashboardSpec;

// Rows and files are remembered for the life of the module, so each test names its own.
let test = 0;
const file = (name: string) => `/${test}/${name}`;
const fixture = (name: string) => ({ source: 'fixture' as const, path: `${test}-${name}` });

let requests: { url: string; signal: AbortSignal }[];
let answers: ((url: string) => Response | Promise<Response>)[];
const asked = () => requests.map(({ url }) => url);
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

beforeEach(() => {
  test++;
  requests = [];
  answers = [];
  const engineFiles = { vega: [file('v'), file('v2')], flint: [file('f')], plotly: [file('p')] };
  const now = (run: () => void) => void queueMicrotask(run);
  vi.stubGlobal('document', {
    getElementById: () => ({ textContent: JSON.stringify(engineFiles) }),
  });
  vi.stubGlobal('window', { requestIdleCallback: now });
  vi.stubGlobal('requestIdleCallback', now);
  vi.stubGlobal('requestAnimationFrame', now);
  vi.stubGlobal('navigator', {});
  vi.stubGlobal('fetch', async (url: string, { signal }: { signal: AbortSignal }) => {
    requests.push({ url, signal });
    return answers.shift()?.(url) ?? new Response('[]');
  });
});
afterEach(() => void vi.unstubAllGlobals());

it('loads the rows, then one engine after another, the one most dashboards use first', async () => {
  const api = { source: 'api' as const, endpoint: '/api/rows' };
  loadAhead([
    dashboard([fixture('a')], 'plotly', 'kpi'),
    dashboard([fixture('b'), api], 'vega-lite', 'flint'),
    dashboard([fixture('b')], 'flint'),
    dashboard([], 'vega-lite'),
  ]);
  await settle();
  const rows = ['a', 'b'].map((name) => `/data/${test}-${name}`);
  expect(asked()).toEqual([...rows, ...['v', 'v2', 'f', 'p'].map(file)]);
});

it('waits for one engine before it asks for the next', async () => {
  let send = () => {};
  answers = [() => new Promise((resolve) => (send = () => resolve(new Response())))];
  loadAhead([dashboard([], 'flint', 'plotly'), dashboard([], 'plotly')]);
  await settle();
  expect(asked()).toEqual([file('p')]);
  send();
  await settle();
  expect(asked()).toEqual(['p', 'v', 'v2', 'f'].map(file));
});

it.each([
  { saveData: true, effectiveType: '4g' },
  { effectiveType: '2g' },
  { effectiveType: 'slow-2g' },
])('loads nothing on a connection that must save: %o', async (connection) => {
  vi.stubGlobal('navigator', { connection });
  loadAhead([dashboard([fixture('a')], 'vega-lite')]);
  await settle();
  expect(asked()).toEqual([]);
});

it('stops at once: drops what is on its way and asks for nothing more', async () => {
  answers = [() => new Promise(() => {})];
  const stop = loadAhead([dashboard([fixture('a')], 'vega-lite')]);
  await settle();
  stop();
  await settle();
  expect(requests.map(({ url, signal }) => [url, signal.aborted])).toEqual([
    [`/data/${test}-a`, true],
  ]);
});

it('says nothing about a failure, and tries again the next time the list opens', async () => {
  const missing = () => new Response('', { status: 404 });
  answers = [missing, missing];
  const specs = [dashboard([], 'vega-lite')];
  loadAhead(specs);
  await settle();
  loadAhead(specs);
  await settle();
  loadAhead(specs); // everything is here now
  await settle();
  expect(asked()).toEqual(['v', 'v2', 'v', 'v2'].map(file));
});
