import { useEffect, useMemo, useRef, useState } from 'react';
import type { OnChartData } from '../data/chartData';
import type { Row } from '../data/transforms';
import { useElementSize } from '../hooks/useElementSize';
import type { PlotlyPanel } from '../spec/types';
import { useTheme } from '../theme/ThemeProvider';
import { engines } from './engines';
import { buildPlotlyFigure, plotlyChartData } from './plotlyFigure';

export function PlotlyChart({
  panel,
  rows,
  onData,
}: {
  panel: PlotlyPanel;
  rows: Row[];
  onData?: OnChartData;
}) {
  const [sizeRef, size] = useElementSize<HTMLDivElement>();
  const plotRef = useRef<HTMLDivElement>(null);
  /** Set once Plotly has drawn here, so unmounting never downloads it just to clean up. */
  const purge = useRef<() => void>(undefined);
  const [error, setError] = useState<string>();
  const { theme } = useTheme();
  const figure = useMemo(() => buildPlotlyFigure(panel, rows, theme), [panel, rows, theme]);

  useEffect(() => {
    onData?.(plotlyChartData(panel, figure));
  }, [panel, figure, onData]);

  useEffect(() => {
    const el = plotRef.current;
    if (!el || !size.width || !size.height) return;
    let cancelled = false;
    engines
      .plotly()
      .then((Plotly) => {
        if (cancelled) return;
        purge.current = () => Plotly.purge(el);
        return Plotly.react(
          el,
          figure.data,
          { ...figure.layout, width: size.width, height: size.height },
          { displayModeBar: false, responsive: false },
        );
      })
      .catch((e: unknown) => !cancelled && setError(String(e)));
    return () => {
      cancelled = true;
    };
  }, [figure, size.width, size.height]);

  useEffect(() => () => purge.current?.(), []);

  if (error) throw new Error(error);
  return (
    <div ref={sizeRef} className="chart-fill">
      <div ref={plotRef} />
    </div>
  );
}
