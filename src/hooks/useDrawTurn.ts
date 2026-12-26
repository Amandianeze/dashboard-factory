import { useEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';

type Chart = RefObject<Element | null>;

/** A chart waits this long (ms) for changes to stop; then it goes first, however fast they come. */
const MAX_WAIT = 1000;

/** The draws that wait, in turn order, each with the chart it redraws and its first wait. */
const waiting = new Map<() => void, { chart: Chart; since: number }>();
let scheduled = false;
/** Where the pointer went down, until its release: a redraw there would drop the drag. */
let pressed: Node | null = null;

/** Every pointer event says what is down, so a release the page never saw can't hold a chart. */
function trackPress(e: PointerEvent) {
  pressed = e.buttons ? (pressed ?? (e.target as Node)) : null;
}

function schedule() {
  if (scheduled || !waiting.size) return;
  scheduled = true;
  // The timer lets the frame paint first. A hidden tab has no frames, so it only uses the timer.
  if (document.hidden) setTimeout(drawNext);
  else requestAnimationFrame(() => setTimeout(drawNext));
}

function drawNext() {
  scheduled = false;
  const ready = [...waiting].filter(([, { chart }]) => !chart.current?.contains(pressed));
  const since = Math.min(...ready.map(([, d]) => d.since));
  const overdue = performance.now() - since > MAX_WAIT;
  const next = overdue ? ready.find(([, d]) => d.since === since) : ready[0];
  if (next) waiting.delete(next[0]);
  // Before the draw, so one that throws doesn't stop the rest.
  schedule();
  next?.[0]();
}

/** Paper must not show a chart that still waits. */
function drawAll() {
  const draws = [...waiting.keys()];
  waiting.clear();
  for (const draw of draws) draw();
}

/**
 * Run `draw` after the next paint, one draw per frame. A draw that already waits starts again at
 * the back, so a burst of clicks doesn't redraw every chart for each click.
 */
export function queueDraw(draw: () => void, chart: Chart) {
  const since = waiting.get(draw)?.since ?? performance.now();
  waiting.delete(draw);
  waiting.set(draw, { chart, since });
  schedule();
  window.addEventListener('beforeprint', drawAll);
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const)
    window.addEventListener(type, trackPress, true);
}

export function cancelDraw(draw: () => void) {
  waiting.delete(draw);
}

/**
 * `value` as `chart` should draw it: a change waits in the queue, so the click that caused it
 * paints before any chart redraws. The first value is never held back. With `wait` false, no
 * change is.
 */
export function useDrawTurn<T>(value: T, chart: Chart, wait = true): T {
  const [drawn, setDrawn] = useState(() => value);
  const latest = useRef(value);
  // flushSync: the engine starts within this turn, not in a later task.
  const [draw] = useState(() => () => flushSync(() => setDrawn(() => latest.current)));
  useEffect(() => {
    latest.current = value;
    if (wait && value !== drawn) queueDraw(draw, chart);
  }, [value, drawn, wait, draw, chart]);
  useEffect(() => () => cancelDraw(draw), [draw]);
  return wait ? drawn : value;
}
