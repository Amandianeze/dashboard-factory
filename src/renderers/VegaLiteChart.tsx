import { useMemo, useRef, useState, type RefObject } from 'react';
import type { PanelBrush } from '../../docs/lld/chart-panel.props';
import type { OnChartData } from '../data/chartData';
import {
  brushToInterval,
  intervalToBrush,
  sameInterval,
  type IntervalValue,
  type Row,
} from '../data/transforms';
import { useDrawTurn } from '../hooks/useDrawTurn';
import type { VegaLitePanel } from '../spec/types';
import { useTheme } from '../theme/ThemeProvider';
import { VegaView, type VegaBrush } from './VegaView';
import { buildVegaLiteSpec } from './vegaLiteSpec';

export function VegaLiteChart({
  panel,
  rows,
  onData,
  brush,
}: {
  panel: VegaLitePanel;
  rows: Row[];
  onData?: OnChartData;
  brush?: PanelBrush;
}) {
  const { theme } = useTheme();
  const name = brush?.interval.id;
  const spec = useMemo(
    () => buildVegaLiteSpec(panel, rows, theme, name),
    [panel, rows, theme, name],
  );
  const chart = useRef<HTMLDivElement>(null);
  const vegaBrush = useVegaBrush(brush, chart);
  return (
    <div ref={chart} className="chart-fill">
      <VegaView spec={spec} onData={onData} brush={vegaBrush} />
    </div>
  );
}

/**
 * Connects the chart's brush to the interaction's state. A range the brush reported comes back
 * as `value` and is already drawn; any other change (typed bounds, Clear) redraws the brush.
 */
function useVegaBrush(
  brush: PanelBrush | undefined,
  chart: RefObject<HTMLDivElement | null>,
): VegaBrush | undefined {
  const value = brush?.value;
  const unit = brush?.interval.unit;
  const [sent, setSent] = useState<IntervalValue>();
  const [seen, setSeen] = useState(value);
  const [redraw, setRedraw] = useState(0);
  const drawnRedraw = useDrawTurn(redraw, chart);
  if (value !== seen) {
    setSeen(value);
    if (!sameInterval(value, sent)) setRedraw((n) => n + 1);
  }
  if (!brush) return undefined;
  return {
    name: brush.interval.id,
    range: value && intervalToBrush(value, unit),
    redraw: drawnRedraw,
    onChange: (range) => {
      const next = range && brushToInterval(range, unit);
      setSent(next);
      // A brush between two points selects nothing: clear it rather than leave it drawn.
      if (range && !next) setRedraw((n) => n + 1);
      if (!sameInterval(next, value)) brush.onChange(next);
      return next && intervalToBrush(next, unit);
    },
  };
}
