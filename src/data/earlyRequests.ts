/**
 * Data requests that the prerendered page (src/prerender/showPage.ts) starts before the app is
 * there to ask. Handed over as requests, not as `<link rel="preload">`: WebKit never gives such a
 * preload to `fetch()`, so Safari would load every file twice.
 */
interface EarlyRequest {
  response: Promise<Response>;
  stop: () => void;
}
// On globalThis, because the page's inline script and the app are separate bundles.
declare global {
  var earlyRequests: Record<string, EarlyRequest> | undefined;
}

/** Starts the requests of the page now shown, and drops those only an earlier page needed. */
export function requestEarly(urls: string[]) {
  const before = globalThis.earlyRequests ?? {};
  const requests: Record<string, EarlyRequest> = {};
  for (const [url, request] of Object.entries(before))
    if (urls.includes(url)) requests[url] = request;
    else request.stop();
  for (const url of urls) {
    if (requests[url]) continue;
    const ctrl = new AbortController();
    const response = fetch(url, { signal: ctrl.signal });
    // The app reports a failure when it takes the request; until then nobody listens.
    response.catch(() => {});
    requests[url] = { response, stop: () => ctrl.abort() };
  }
  globalThis.earlyRequests = requests;
}

/** `fetch()`, but the first call for a URL takes the request that is already on the way. */
export function fetchOrTake(
  url: string,
  signal?: AbortSignal,
  cache?: RequestCache,
): Promise<Response> {
  const early = globalThis.earlyRequests?.[url];
  if (!early) return fetch(url, { signal, cache });
  delete globalThis.earlyRequests![url];
  if (signal?.aborted) early.stop();
  signal?.addEventListener('abort', early.stop, { once: true });
  return early.response;
}
