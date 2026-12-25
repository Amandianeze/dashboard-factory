import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadRows, useDatasets } from '../../src/data/useDatasets';
import type { DatasetSpec } from '../../src/spec/types';

afterEach(() => void vi.unstubAllGlobals());

const fields = { n: 'quantitative' } as const;
// Rows are kept per file for the life of the module, so each test names its own.
const fixture = (path: string): DatasetSpec => ({ source: 'fixture', path, fields });
const api: DatasetSpec = { source: 'api', endpoint: '/api/rows', fields };

const signal = () => new AbortController().signal;
const answer = (rows: unknown, status = 200) => new Response(JSON.stringify(rows), { status });
const stubFetch = (...answers: Response[]) => {
  const fetch = vi.fn(async () => answers.shift() ?? answer([{ n: 1 }]));
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

/** A server that answers only when told to, and drops a request whose signal aborts. */
const stubSlowFetch = () => {
  const requests: { answer: () => void; signal: AbortSignal }[] = [];
  vi.stubGlobal(
    'fetch',
    (_url: string, { signal }: { signal: AbortSignal }) =>
      new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason as Error));
        requests.push({ answer: () => resolve(answer([{ n: 1 }])), signal });
      }),
  );
  return requests;
};

describe('loadRows', () => {
  it('asks for a fixture once, and for an api dataset every time', async () => {
    const fetch = stubFetch();
    await loadRows(fixture('once.json'), signal());
    await loadRows(fixture('once.json'), signal());
    expect(fetch).toHaveBeenCalledTimes(1);

    await loadRows(api, signal());
    await loadRows(api, signal());
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('gives each caller its own rows, so what a chart engine writes on them stays there', async () => {
    stubFetch();
    const drawn = await loadRows(fixture('own.json'), signal());
    Object.assign(drawn[0]!, { n: 99, [Symbol('vega_id')]: 1 });
    drawn.reverse().push({ n: 2 });
    const next = await loadRows(fixture('own.json'), signal());
    expect(next).toEqual([{ n: 1 }]);
    expect(Object.getOwnPropertySymbols(next[0])).toEqual([]);
  });

  it('does not keep a failed load', async () => {
    stubFetch(answer(null, 404), answer({ not: 'rows' }));
    await expect(loadRows(fixture('fail.json'), signal())).rejects.toThrow('HTTP 404');
    await expect(loadRows(fixture('fail.json'), signal())).rejects.toThrow('array of rows');
    await expect(loadRows(fixture('fail.json'), signal())).resolves.toEqual([{ n: 1 }]);
  });

  it('shares one request between loads, which goes on while one of them still waits', async () => {
    const requests = stubSlowFetch();
    const left = new AbortController();
    void loadRows(fixture('shared.json'), left.signal);
    const waiting = loadRows(fixture('shared.json'), signal());
    left.abort();
    expect(requests).toHaveLength(1);
    requests[0]!.answer();
    await expect(waiting).resolves.toEqual([{ n: 1 }]);
  });

  it('drops a request nobody waits for, and the next load starts its own', async () => {
    const requests = stubSlowFetch();
    const left = new AbortController();
    const dropped = expect(loadRows(fixture('left.json'), left.signal)).rejects.toThrow();
    left.abort();
    // At once, as when one dashboard replaces another: before the dropped request has failed.
    const next = loadRows(fixture('left.json'), signal());
    await dropped;
    expect(requests.map((r) => r.signal.aborted)).toEqual([true, false]);
    requests[1]!.answer();
    await expect(next).resolves.toEqual([{ n: 1 }]);
    await loadRows(fixture('left.json'), signal());
    expect(requests).toHaveLength(2);
  });
});

describe('useDatasets', () => {
  const firstRender = (datasets: Record<string, DatasetSpec>) => {
    const Probe = () => JSON.stringify(useDatasets(datasets));
    return JSON.parse(
      renderToStaticMarkup(createElement(Probe)).replaceAll('&quot;', '"'),
    ) as unknown;
  };

  it('has kept rows on its first render, so no skeleton shows on a revisit', async () => {
    stubFetch();
    const datasets = { a: fixture('first-a.json'), b: fixture('first-b.json') };
    await loadRows(datasets.a, signal());
    expect(firstRender(datasets)).toEqual({ status: 'loading' });
    await loadRows(datasets.b, signal());
    expect(firstRender(datasets)).toEqual({
      status: 'ready',
      data: { a: [{ n: 1 }], b: [{ n: 1 }] },
    });
    await loadRows(api, signal());
    expect(firstRender({ ...datasets, api })).toEqual({ status: 'loading' });
  });
});
