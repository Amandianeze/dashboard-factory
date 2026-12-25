import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

const waiting = new Set<() => void>();
let scheduled = false;

function schedule() {
  if (scheduled || !waiting.size) return;
  scheduled = true;
  // The timer lets the frame paint first. A hidden tab has no frames, so it only uses the timer.
  if (document.hidden) setTimeout(drawNext);
  else requestAnimationFrame(() => setTimeout(drawNext));
}

function drawNext() {
  scheduled = false;
  const [draw] = waiting;
  if (!draw) return;
  waiting.delete(draw);
  // Before the draw, so one that throws doesn't stop the rest.
  schedule();
  draw();
}

/** Paper must not show a chart that still waits. */
function drawAll() {
  while (waiting.size) drawNext();
}

/** Run `draw` after the next paint, one draw per frame. Returns a cancel for one still waiting. */
export function queueDraw(draw: () => void): () => void {
  waiting.add(draw);
  schedule();
  window.addEventListener('beforeprint', drawAll);
  return () => void waiting.delete(draw);
}

/**
 * `value` as a chart should draw it: a change waits in the queue, so the click that caused it
 * paints before any chart redraws. The first value is never held back. With `wait` false, no
 * change is.
 */
export function useDrawTurn<T>(value: T, wait = true): T {
  const [drawn, setDrawn] = useState(() => value);
  useEffect(() => {
    if (!wait || value === drawn) return;
    // flushSync: the engine starts within this turn, not in a later task.
    return queueDraw(() => flushSync(() => setDrawn(() => value)));
  }, [value, drawn, wait]);
  return wait ? drawn : value;
}
