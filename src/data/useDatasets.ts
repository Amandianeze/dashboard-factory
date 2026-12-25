import { useEffect, useState } from 'react';
import type { DatasetSpec } from '../spec/types';
import { fetchOrTake } from './earlyRequests';
import type { Row } from './transforms';

export async function loadDataset(ds: DatasetSpec, signal?: AbortSignal): Promise<Row[]> {
  const url = ds.source === 'fixture' ? `${import.meta.env.BASE_URL}data/${ds.path}` : ds.endpoint;
  const res = await fetchOrTake(url, signal);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const body: unknown = await res.json();
  if (!Array.isArray(body)) throw new Error(`${url}: expected an array of rows`);
  return body as Row[];
}

type State =
  | { status: 'loading' }
  | { status: 'error'; error: string }
  | { status: 'ready'; data: Record<string, Row[]> };

type Datasets = Record<string, DatasetSpec>;

/** Load every dataset a dashboard declares, in parallel. */
const loadAll = (datasets: Datasets, signal: AbortSignal): Promise<State> =>
  Promise.all(
    Object.entries(datasets).map(async ([id, ds]) => [id, await loadDataset(ds, signal)] as const),
  ).then(
    (entries) => ({ status: 'ready', data: Object.fromEntries(entries) }),
    (e: unknown) => ({ status: 'error', error: String(e) }),
  );

/** What main.tsx loaded before the app started; the first view of the dashboard takes it. */
const preloaded = new WeakMap<Datasets, State>();

export async function preloadDatasets(datasets: Datasets, signal: AbortSignal) {
  const state = await loadAll(datasets, signal);
  if (!signal.aborted) preloaded.set(datasets, state);
}

export function useDatasets(datasets: Datasets): State {
  const [state, setState] = useState<State>(() => preloaded.get(datasets) ?? { status: 'loading' });
  useEffect(() => {
    // Only once: a later visit to the same dashboard loads again.
    if (preloaded.delete(datasets)) return;
    const ctrl = new AbortController();
    setState({ status: 'loading' });
    void loadAll(datasets, ctrl.signal).then((next) => {
      if (!ctrl.signal.aborted) setState(next);
    });
    return () => ctrl.abort();
  }, [datasets]);
  return state;
}
