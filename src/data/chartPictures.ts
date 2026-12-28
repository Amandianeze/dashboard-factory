/**
 * The build's pictures of a dashboard's charts (src/prerender/drawPictures.tsx). The page's inline
 * script shows them; the app keeps them until its own charts are drawn, if they are still true.
 */
import type { ThemeName } from '../theme/generated/themes';

export interface ChartPictures {
  theme: ThemeName;
  /** The fingerprint of each data file they show, by URL. */
  data: Record<string, string>;
  /** HTML by panel id. */
  charts: Record<string, string>;
}
// On globalThis, because the page's inline script and the app are separate bundles.
declare global {
  var chartPictures: ChartPictures | undefined;
}

/** FNV-1a: tells two versions of a file apart; no protection against someone who wants a match. */
export function fingerprint(text: string) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) hash = Math.imul(hash ^ text.charCodeAt(i), 0x01000193);
  return (hash >>> 0).toString(36);
}

const read = new Map<string, string>();
/** Remembers which version of a data file the app loaded. */
export const noteData = (url: string, text: string) => read.set(url, fingerprint(text));

/** The pictures on screen, unless a data file changed since the build drew them. */
export function currentPictures() {
  const pictures = globalThis.chartPictures;
  const current = Object.entries(pictures?.data ?? {}).every(([url, f]) => read.get(url) === f);
  return current ? pictures : undefined;
}
