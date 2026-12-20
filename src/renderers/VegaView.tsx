import { useEffect, useRef, useState } from 'react';
import type { View } from 'vega';
import type { TopLevelSpec } from 'vega-lite';
import type { OnChartData } from '../data/chartData';
import { brushRange, hideBrushMarks, withBrushRange } from './vegaLiteSpec';

/** Lazy-load Vega and the code that reads it, fetched only by dashboards that use them. */
const load = () =>
  Promise.all([import('vega-embed'), import('./vegaChartData')]).then(([embed, reader]) => ({
    embed: embed.default,
    vega: embed.vega,
    read: reader.vegaChartData,
  }));
let loading: ReturnType<typeof load> | undefined;
const loadVega = () => (loading ??= load());

export type RenderedSize = { width: number; height: number };

/** An x interval selection the spec declares as a param (see `buildVegaLiteSpec`). */
export interface VegaBrush {
  /** The param's name. */
  name: string;
  /** The range (x data units) to draw whenever the view embeds. */
  range: readonly [number, number] | undefined;
  /** Change it to re-embed with `range`: for changes made outside the brush (typed bounds). */
  redraw: number;
  /**
   * Called once per gesture, when the pointer is released, and when the brush is cleared.
   * Returns the range the brush should show (snapped to what it selects), or undefined to leave it.
   */
  onChange: (range: [number, number] | undefined) => readonly [number, number] | undefined;
}

/**
 * Embed a compiled Vega-Lite spec. Shared by the vega-lite and flint renderers. `onRendered`
 * reports the drawn chart's full size (plot, axes and legends) so a caller can fit it to its box.
 * With `brush`, the brushed range survives re-embeds (new rows, a theme switch) and is reported
 * at the end of each drag, so the panels it filters re-render once per gesture.
 */
export function VegaView({
  spec,
  onData,
  onRendered,
  brush,
}: {
  spec: TopLevelSpec;
  onData?: OnChartData;
  onRendered?: (size: RenderedSize) => void;
  brush?: VegaBrush;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string>();
  // Read when the view embeds or the brush moves, so a new range never re-embeds by itself.
  const brushRef = useRef(brush);
  useEffect(() => {
    brushRef.current = brush;
  });
  const brushName = brush?.name;
  const redraw = brush?.redraw;

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let cancelled = false;
    let finalize: (() => void) | undefined;
    let view: View | undefined;
    let dragging = false;
    let pending: { range: [number, number] | undefined } | undefined;
    const report = (range: [number, number] | undefined) => {
      const show = brushRef.current?.onChange(range);
      if (view && brushName && range && show) snapBrush(view, brushName, range, show);
    };
    const onDown = () => (dragging = true);
    const onUp = () => {
      if (!dragging) return;
      dragging = false;
      if (pending) report(pending.range);
      pending = undefined;
    };
    if (brushName) {
      el.addEventListener('pointerdown', onDown, true);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    }
    loadVega()
      .then(async ({ embed, vega, read }) => {
        if (cancelled) return;
        const drawn = brushName ? withBrushRange(spec, brushName, brushRef.current?.range) : spec;
        // Vega logs dataflow and encode errors and still resolves, which leaves a blank chart:
        // surface the first one as this panel's error (later ones are its knock-on effects).
        let failed: string | undefined;
        const logger = vega.logger(vega.Warn, undefined, (method, level, args) => {
          console[method](level, ...args);
          if (method !== 'error' || cancelled || failed) return;
          failed = String(args[0]);
          setError(failed);
        });
        const result = await embed(el, drawn, {
          actions: false,
          renderer: 'svg',
          logger,
          ...(brushName && { patch: (vg) => hideBrushMarks(vg, brushName) }),
        });
        // A failed view drew nothing worth reading, sizing or brushing.
        if (cancelled || failed) result.finalize();
        else {
          finalize = result.finalize;
          view = result.view;
          onData?.(read(spec, result.vgSpec, (name) => result.view.data(name)));
          const svg = el.querySelector('svg')?.getBoundingClientRect();
          if (svg) onRendered?.({ width: svg.width, height: svg.height });
          if (brushName)
            result.view.addSignalListener(brushName, (_, value) => {
              const range = brushRange(value);
              if (dragging) pending = { range };
              else report(range); // cleared by a double-click
            });
        }
      })
      .catch((e: unknown) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
      finalize?.();
      el.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [spec, onData, onRendered, brushName, redraw]);

  if (error) throw new Error(error);
  // vega-embed injects `.vega-embed { position: relative; display: inline-block }`, so embed into
  // an inner host and let the outer .chart-fill own absolute sizing (see .vl-host in styles.css).
  return <div ref={ref} className="vl-host" data-brushable={brushName ? '' : undefined} />;
}

/**
 * Move a released brush to `show` by setting its pixel extent (`<name>_x`), without re-embedding,
 * so it looks the same as when it is redrawn from state. Skipped when under half a pixel away,
 * which also ends the round trip: the move reports `show`, and `show` snaps to itself.
 */
function snapBrush(
  view: View,
  name: string,
  range: readonly [number, number],
  show: readonly [number, number],
) {
  const x = view.scale('x') as ((v: number) => number) | undefined;
  if (!x) return;
  const now = [x(Math.min(...range)), x(Math.max(...range))];
  const next = [x(show[0]), x(show[1])];
  if (now.every((p, i) => Math.abs(p - next[i]!) < 0.5)) return;
  void view.signal(`${name}_x`, next).runAsync();
}
