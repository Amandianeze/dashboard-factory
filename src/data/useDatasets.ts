import { useEffect, useMemo, useState } from 'react';
import { retry } from '../lib/loading';
import type { DatasetSpec } from '../spec/types';
import { currentPictures, noteData, type ChartPictures } from './chartPictures';
import { fetchOrTake } from './earlyRequests';
import type { Row } from './transforms';

export async function loadDataset(
  ds: DatasetSpec,
  signal?: AbortSignal,
  cache?: RequestCache,
): Promise<Row[]> {
  const url = ds.source === 'fixture' ? `${import.meta.env.BASE_URL}data/${ds.path}` : ds.endpoint;
  // Ask again after a dropped connection or a server error; a 4xx would only answer the same.
  const { status, body } = await retry(async () => {
    const res = await fetchOrTake(url, signal, cache);
    if (res.status >= 500) throw new Error(`${url}: HTTP ${res.status}`);
    if (!res.ok) return { status: res.status, body: undefined };
    const text = await res.text();
    noteData(url, text);
    return { status: res.status, body: JSON.parse(text) as unknown };
  }, signal);
  if (body === undefined) throw new Error(`${url}: HTTP ${status}`);
  if (!Array.isArray(body)) throw new Error(`${url}: expected an array of rows`);
  return body as Row[];
}

interface Fixture {
  load: Promise<Row[]>;
  /** Set once loaded. */
  rows?: Row[];
  waiting: number;
  /** One load stopped waiting. */
  leave: () => void;
}
/**
 * Fixtures by path, for the life of the page: they are static files, released together with the
 * specs that read them. An `api` dataset can change, so it is never kept.
 */
const fixtures = new Map<string, Fixture>();

/** Vega writes a key on the row objects it draws, so nobody gets the kept ones. */
const copy = (rows: Row[]): Row[] => rows.map((r) => ({ ...r }));

/** A dataset's rows. Loads of one fixture share a request, dropped when nobody waits for it. */
export async function loadRows(
  ds: DatasetSpec,
  signal: AbortSignal,
  cache?: RequestCache,
): Promise<Row[]> {
  if (ds.source !== 'fixture') return loadDataset(ds, signal, cache);
  const { path } = ds;
  let fixture = fixtures.get(path);
  if (!fixture) {
    const ctrl = new AbortController();
    const drop = () => {
      if (fixtures.get(path) === started) fixtures.delete(path);
    };
    const started: Fixture = {
      load: loadDataset(ds, ctrl.signal, cache),
      waiting: 0,
      leave() {
        if (--started.waiting || started.rows) return;
        drop(); // now, not when the abort arrives: the next dashboard may ask before that
        ctrl.abort();
      },
    };
    started.load.then((rows) => (started.rows = rows), drop);
    fixtures.set(path, (fixture = started));
  }
  fixture.waiting++;
  signal.addEventListener('abort', fixture.leave, { once: true });
  return copy(await fixture.load);
}

/** Every dataset's rows, when all of them are kept. */
function keptRows(datasets: Record<string, DatasetSpec>): Record<string, Row[]> | undefined {
  const data: Record<string, Row[]> = {};
  for (const [id, ds] of Object.entries(datasets)) {
    const rows = ds.source === 'fixture' && fixtures.get(ds.path)?.rows;
    if (!rows) return undefined;
    data[id] = copy(rows);
  }
  return data;
}

type State =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; data: Record<string, Row[]>; pictures?: ChartPictures };

type Datasets = Record<string, DatasetSpec>;

/** Load every dataset a dashboard declares, in parallel. */
const loadAll = (datasets: Datasets, signal: AbortSignal): Promise<State> =>
  Promise.all(
    Object.entries(datasets).map(async ([id, ds]) => [id, await loadRows(ds, signal)] as const),
  ).then(
    (entries) => ({ status: 'ready', data: Object.fromEntries(entries) }),
    (e: unknown) => ({ status: 'error', error: String(e) }),
  );

/**
 * What main.tsx loaded before the app started; the first view of the dashboard takes it. Data that
 * is not here by `late` is left to that view, which joins the load still on its way (loadRows).
 */
const preloaded = new WeakMap<Datasets, State>();

export async function preloadDatasets(
  datasets: Datasets,
  signal: AbortSignal,
  late: Promise<undefined>,
) {
  const state = await Promise.race([loadAll(datasets, signal), late]);
  if (!state || signal.aborted) return;
  const pictures = currentPictures();
  preloaded.set(datasets, state.status === 'ready' ? { ...state, pictures } : state);
}

/** A dashboard's rows; ready at once when main.tsx loaded them or all of them are kept. */
export function useDatasets(datasets: Datasets): State {
  const ready = useMemo<State | undefined>(() => {
    const loaded = preloaded.get(datasets);
    if (loaded) return loaded;
    const data = keptRows(datasets);
    return data && { status: 'ready', data };
  }, [datasets]);
  const [state, setState] = useState<State>({ status: 'loading' });
  useEffect(() => {
    // Only the first view: a later visit uses the kept rows, without pictures, or loads again.
    preloaded.delete(datasets);
    if (ready) return;
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    void loadAll(datasets, ctrl.signal).then((next) => {
      if (!ctrl.signal.aborted) setState(next);
    });
    return () => ctrl.abort();
  }, [datasets, ready]);
  return ready ?? state;
}
