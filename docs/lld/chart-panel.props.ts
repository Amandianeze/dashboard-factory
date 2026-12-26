/** Chart panel (docs/lld/chart-panel.md). Built in src/components/panels/chart-panel.tsx. */
import type { ReactNode } from 'react';
import type { IntervalFilter, IntervalValue, Row } from '../../src/data/transforms';
import type { DatasetSpec, PanelSpec } from '../../src/spec/types';

/** Every panel spec that renders as a chart (every renderer except `kpi` and `table`). */
export type ChartPanelSpec = Exclude<PanelSpec, { renderer: 'kpi' | 'table' }>;

export interface ChartPanelProps {
  /** Panel id; names the heading, which also names the chart image. */
  id: string;
  /** Columns out of 12 in the dashboard row. */
  span: number;
  /** The validated panel; `renderer` picks the engine adapter (ADR-002). */
  panel: ChartPanelSpec;
  /** The panel's dataset declaration; Flint reads `semantics` from it. */
  dataset: DatasetSpec | undefined;
  /** The panel's rows after dashboard filters. */
  rows: Row[];
  /** Set when the panel is an interaction source: people brush its x axis (vega-lite only). */
  brush?: PanelBrush;
  /**
   * The build's picture of the chart (HTML from src/prerender/drawPictures.tsx), shown until the
   * engine has drawn. Pass it only while it matches the rows and the theme.
   */
  picture?: string;
  /** Shown in place of the chart when `rows` is empty; default: EmptyState `empty`. */
  empty?: ReactNode;
}

/** Brushing on a panel that is an interaction's source (docs/interactions/lld.md §4). */
export interface PanelBrush {
  /** The interval interaction this panel is the source of. */
  interval: IntervalFilter;
  /** The interaction's current range; undefined when nothing is selected. */
  value: IntervalValue | undefined;
  /** The range the brush selects, at the end of each drag; undefined when it is cleared. */
  onChange: (value: IntervalValue | undefined) => void;
}
