import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadDataset } from '../../src/data/useDatasets';
import { retry } from '../../src/lib/loading';
import type { DatasetSpec } from '../../src/spec/types';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** Fails `times` times, then resolves to 'ok'. */
const flaky = (times: number) => {
  let calls = 0;
  return vi.fn(async () => {
    if (++calls <= times) throw new TypeError(`drop ${calls}`);
    return 'ok';
  });
};

describe('retry', () => {
  it('waits, then runs again after a failure', async () => {
    const run = flaky(1);
    const result = retry(run);
    await vi.advanceTimersByTimeAsync(0);
    expect(run).toHaveBeenCalledTimes(1);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe('ok');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('gives up with the last error after three tries', async () => {
    const run = flaky(Infinity);
    const result = expect(retry(run)).rejects.toThrow('drop 3');
    await vi.runAllTimersAsync();
    await result;
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('does not run again once aborted, before or during the wait', async () => {
    const ctrl = new AbortController();
    const run = flaky(Infinity);
    const result = expect(retry(run, ctrl.signal)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(0);
    ctrl.abort();
    await vi.runAllTimersAsync();
    await result;
    expect(run).toHaveBeenCalledTimes(1);

    const late = expect(retry(run, ctrl.signal)).rejects.toThrow('drop 2');
    await vi.runAllTimersAsync();
    await late;
    expect(run).toHaveBeenCalledTimes(2);
  });
});

describe('afterFirst', () => {
  // The first download is remembered per page load, so each test loads the module anew.
  const load = async () => {
    vi.resetModules();
    return (await import('../../src/lib/loading')).afterFirst;
  };

  it('starts the others together when the first ends, also when it failed', async () => {
    const afterFirst = await load();
    let drop = () => {};
    const first = afterFirst(
      () => new Promise((_, reject) => (drop = () => reject(new Error('x')))),
    );
    const others = [vi.fn(() => new Promise(() => {})), vi.fn(() => new Promise(() => {}))];
    for (const other of others) void afterFirst(other);
    await vi.advanceTimersByTimeAsync(100);
    for (const other of others) expect(other).not.toHaveBeenCalled();
    drop();
    await expect(first).rejects.toThrow('x');
    for (const other of others) expect(other).toHaveBeenCalledTimes(1);
  });

  it.each([
    { connection: 'fast', scriptArrived: 40, wait: 500 },
    { connection: 'slow', scriptArrived: 2000, wait: 3000 },
  ])(
    'stops waiting for a hanging download after $wait ms on a $connection connection',
    async (c) => {
      vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
        { initiatorType: 'fetch', responseEnd: 9000 },
        { initiatorType: 'script', responseEnd: c.scriptArrived },
      ] as PerformanceResourceTiming[]);
      const afterFirst = await load();
      void afterFirst(() => new Promise(() => {}));
      const next = vi.fn(async () => 'next');
      const result = afterFirst(next);
      await vi.advanceTimersByTimeAsync(c.wait - 1);
      expect(next).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await expect(result).resolves.toBe('next');
    },
  );
});

describe('loadDataset', () => {
  const ds = { source: 'fixture', path: 'x.json' } as DatasetSpec;
  const load = async (...responses: (Response | Error)[]) => {
    const fetch = vi.fn(async () => {
      const r = responses.shift()!;
      if (r instanceof Error) throw r;
      return r;
    });
    vi.stubGlobal('fetch', fetch);
    const result = loadDataset(ds).catch((e: unknown) => String(e));
    await vi.runAllTimersAsync();
    return { result: await result, requests: fetch.mock.calls.length };
  };

  it('asks again after a dropped connection or a server error', async () => {
    expect(
      await load(
        new TypeError('Failed to fetch'),
        new Response('', { status: 503 }),
        Response.json([{ a: 1 }]),
      ),
    ).toEqual({ result: [{ a: 1 }], requests: 3 });
  });

  it('reports an answer that asking again cannot change at once', async () => {
    const missing = await load(new Response('', { status: 404 }));
    expect(missing).toEqual({ result: 'Error: /data/x.json: HTTP 404', requests: 1 });
    const wrong = await load(Response.json({}));
    expect(wrong).toEqual({
      result: 'Error: /data/x.json: expected an array of rows',
      requests: 1,
    });
  });
});
