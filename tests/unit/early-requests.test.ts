import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchOrTake, requestEarly } from '../../src/data/earlyRequests';

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.earlyRequests = undefined;
});

/** A server that never answers; a request fails when its signal aborts. */
const stubHangingFetch = () => {
  const fetch = vi.fn(
    (_url: string, { signal }: { signal?: AbortSignal }) =>
      new Promise<Response>((_, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason as Error));
      }),
  );
  vi.stubGlobal('fetch', fetch);
  return fetch;
};

describe('early data requests', () => {
  it('gives the app the request that is on the way, once', async () => {
    const fetch = vi.fn(async () => new Response('[1]'));
    vi.stubGlobal('fetch', fetch);
    requestEarly(['/data/a.json']);
    requestEarly(['/data/a.json']);
    expect(await (await fetchOrTake('/data/a.json')).json()).toEqual([1]);
    expect(fetch).toHaveBeenCalledTimes(1);

    await fetchOrTake('/data/a.json');
    await fetchOrTake('/data/b.json');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('drops what the next page does not need, so nothing old is left for a later visit', async () => {
    const fetch = stubHangingFetch();
    requestEarly(['/data/a.json', '/data/both.json']);
    requestEarly(['/data/both.json', '/data/b.json']);
    expect(fetch.mock.calls.map(([url, { signal }]) => [url, signal?.aborted])).toEqual([
      ['/data/a.json', true],
      ['/data/both.json', false],
      ['/data/b.json', false],
    ]);
    void fetchOrTake('/data/a.json');
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('stops a request that hangs when the app gives up on it', async () => {
    stubHangingFetch();
    requestEarly(['/data/a.json']);
    const ctrl = new AbortController();
    const taken = fetchOrTake('/data/a.json', ctrl.signal);
    ctrl.abort();
    await expect(taken).rejects.toThrow('aborted');
  });
});
