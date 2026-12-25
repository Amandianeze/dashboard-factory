/**
 * Inlined after #root by vite.config.ts. Until the app starts, #root (marked `data-prerendered`)
 * shows the dashboard the build rendered for this address, while its data is already on the way.
 */
import { currentId } from '../dashboard/route';
import { initial, THEME_LABELS } from '../theme/choice';

const root = document.getElementById('root')!;
const waiting = () => root.hasAttribute('data-prerendered');
const template = (id: string) => document.getElementById(id) as HTMLTemplateElement | null;

function show() {
  if (!waiting()) return;
  const page = template(`page-${currentId()}`);
  root.replaceChildren(...(page ? [page.content.cloneNode(true)] : []));
  if (!page) return;
  const { theme, explicit } = initial();
  const picker = root.querySelector<HTMLSelectElement>('.dashboard-header-actions select');
  if (picker && explicit) picker.value = THEME_LABELS[theme];
  for (const href of page.dataset.preload!.split(' '))
    document.head.append(
      Object.assign(document.createElement('link'), {
        rel: 'preload',
        as: 'fetch',
        crossOrigin: 'anonymous',
        href,
      }),
    );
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
