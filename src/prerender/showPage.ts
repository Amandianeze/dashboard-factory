/**
 * Inlined after #root by vite.config.ts. Until the app starts, #root (marked `data-prerendered`)
 * shows what the build rendered for this address: a dashboard, while its data is already on the way,
 * or the list. Foundations and an unknown dashboard stay empty.
 */
import { currentId, isFoundations } from '../dashboard/route';
import type { ChartPictures } from '../data/chartPictures';
import { requestEarly } from '../data/earlyRequests';
import { initial, THEME_LABELS } from '../theme/choice';

const root = document.getElementById('root')!;
const waiting = () => root.hasAttribute('data-prerendered');
const template = (id: string) => document.getElementById(id) as HTMLTemplateElement | null;

function show() {
  if (!waiting()) return;
  const id = currentId();
  const page = isFoundations() ? null : template(id ? `page-${id}` : 'dashboard-list');
  root.replaceChildren(...(page ? [page.content.cloneNode(true)] : []));
  requestEarly(page?.dataset.preload?.split(' ') ?? []);
  globalThis.chartPictures = undefined;
  if (!page) return;
  const { theme, explicit } = initial();
  const picker = root.querySelector<HTMLSelectElement>('.dashboard-header-actions select');
  if (picker && explicit) picker.value = THEME_LABELS[theme];
  const pictures = page.getAttribute(`data-pictures-${theme}`);
  if (pictures) void showPictures(pictures, root.firstElementChild!);
}

/** Extra to the page, so a failure is ignored, and too late for this page or the app is too late. */
async function showPictures(url: string, shown: Element) {
  try {
    const response = await fetch(url, { priority: 'low' });
    const pictures = (await response.json()) as ChartPictures;
    if (!waiting() || !shown.isConnected) return;
    globalThis.chartPictures = pictures;
    for (const slot of shown.querySelectorAll<HTMLElement>('[data-picture]'))
      slot.innerHTML = pictures.charts[slot.dataset.picture!] ?? '';
  } catch {
    // The placeholders stay.
  }
}

root.setAttribute('data-prerendered', '');
show();
// Back, Forward or an edited address before the app is there to follow it.
window.addEventListener('hashchange', show);
// The app's script didn't arrive, or stopped before it could draw: numbers from the build must not
// pass for a working page. Capturing, because a failed <script> doesn't bubble.
window.addEventListener(
  'error',
  (e) => {
    const fromScript = e.target instanceof HTMLScriptElement || e.filename?.includes('/assets/');
    if (!waiting() || !fromScript) return;
    root.removeAttribute('data-prerendered');
    root.replaceChildren(template('start-error')!.content.cloneNode(true));
  },
  true,
);
