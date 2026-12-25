/** Waits before the second and the third try. Short: a real outage shows its error after them. */
const RETRY_WAITS = [250, 1000];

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

/**
 * How long the first download may hold up the others: 1.5 times what the page took to get its own
 * script, which is about the size of an engine. So it fits the connection, and a download that
 * hangs costs the others half a second on a fast one.
 */
function longestLead(): number {
  const scripts = (performance.getEntriesByType('resource') as PerformanceResourceTiming[]).filter(
    (entry) => entry.initiatorType === 'script',
  );
  return Math.max(500, ...scripts.map((entry) => 1.5 * entry.responseEnd));
}

let first: Promise<unknown> | undefined;

/**
 * Give the first download the whole connection. The others start together when it ends, fails or
 * takes too long. Not one after another: every hand-over leaves the connection idle.
 */
export function afterFirst<T>(run: () => Promise<T>): Promise<T> {
  if (first) return first.then(run);
  const lead = run();
  first = Promise.race([lead, wait(longestLead())]).catch(() => {});
  return lead;
}
