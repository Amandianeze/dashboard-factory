/** Waits before the second and the third try: a reset connection, then a short loss of signal. */
const RETRY_WAITS = [500, 3000];
/** Longest the first download holds up the others. A 425 kB engine takes about 9 s on 3G. */
const MAX_LEAD = 10_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Run again after a failure, three tries in all. An aborted `signal` stops it. */
export async function retry<T>(run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  for (const ms of RETRY_WAITS) {
    try {
      return await run();
    } catch (e) {
      if (signal?.aborted) throw e;
      await wait(ms);
      signal?.throwIfAborted();
    }
  }
  return run();
}

let first: Promise<unknown> | undefined;

/**
 * Give the first download the whole connection. The others start together when it ends, fails or
 * has had MAX_LEAD. Not one after another: every hand-over leaves the connection idle.
 */
export function afterFirst<T>(run: () => Promise<T>): Promise<T> {
  if (first) return first.then(run);
  const lead = run();
  first = Promise.race([lead, wait(MAX_LEAD)]).catch(() => {});
  return lead;
}
