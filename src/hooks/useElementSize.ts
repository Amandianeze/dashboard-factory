import { useEffect, useRef, useState } from 'react';

/** How long a size must hold before a drawn chart redraws for it: longer than a gap in a drag. */
const SETTLE_MS = 120;

/**
 * Track an element's content-box size with ResizeObserver. The first size arrives at once; later
 * ones only when the resize pauses, so a drag redraws a chart once.
 */
export function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let sized = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ro = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      const apply = () => {
        sized = width > 0 && height > 0;
        setSize((s) =>
          Math.round(s.width) === Math.round(width) && Math.round(s.height) === Math.round(height)
            ? s
            : { width, height },
        );
      };
      clearTimeout(timer);
      if (!sized) return apply();
      // A slow frame can outlast the wait. The next frame reports any newer size, which clears the
      // second timer, so a redraw never starts in the middle of a drag.
      timer = setTimeout(() => {
        requestAnimationFrame(() => (timer = setTimeout(apply)));
      }, SETTLE_MS);
    });
    ro.observe(el);
    return () => {
      clearTimeout(timer);
      ro.disconnect();
    };
  }, []);
  return [ref, size] as const;
}
