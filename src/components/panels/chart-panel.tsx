/**
 * Chart panel (docs/lld/chart-panel.md): a chart with its text alternative. The plot is one image,
 * described by a generated summary; the Table toggle swaps in a DataTable of the rows it drew.
 */
import { useMemo, useRef, useState } from 'react';
import type { ChartPanelProps } from '../../../docs/lld/chart-panel.props';
import { sourceData, summarize, type ChartData } from '../../data/chartData';
import { useDrawTurn } from '../../hooks/useDrawTurn';
import { cn } from '../../lib/cn';
import { PanelRenderer } from '../../renderers/PanelRenderer';
import { ThemeContext, useTheme } from '../../theme/ThemeProvider';
import { Button } from '../ui/button';
import { EmptyState } from '../ui/empty-state';
import { Skeleton } from '../ui/skeleton';
import { DataTable } from './data-table';
import { PanelFrame } from './panel-frame';

export type { ChartPanelProps };

/**
 * A chart in a panel frame, written as Vega-Lite, Flint, a D3 chart or Plotly.
 *
 * @import import { ChartPanel } from '../../components/panels/chart-panel';
 */
export function ChartPanel({
  id,
  span,
  panel,
  dataset,
  rows,
  brush,
  picture,
  empty,
}: ChartPanelProps) {
  const [showTable, setShowTable] = useState(false);
  const hasRows = rows.length > 0;

  const toggle = hasRows && (
    <Button
      variant={showTable ? 'secondary' : 'ghost'}
      size="sm"
      className="ms-auto"
      aria-pressed={showTable}
      // Starts with the visible word (WCAG 2.5.3) and tells the panels apart.
      aria-label={`Table view of ${panel.title}`}
      onClick={() => setShowTable((on) => !on)}
    >
      Table
    </Button>
  );

  return (
    <PanelFrame
      id={id}
      title={panel.title}
      description={panel.description}
      kind={panel.kind}
      span={span}
      actions={toggle}
      resetKey={rows}
    >
      {hasRows ? (
        <ChartBody
          id={id}
          panel={panel}
          dataset={dataset}
          rows={rows}
          brush={brush}
          picture={picture}
          showTable={showTable}
        />
      ) : (
        (empty ?? <EmptyState variant="empty" title="No data yet" />)
      )}
    </PanelFrame>
  );
}

/** The chart and its text alternative, inside the frame's error boundary: either can throw. */
function ChartBody({
  id,
  panel,
  dataset,
  rows,
  brush,
  picture,
  showTable,
}: Omit<ChartPanelProps, 'span' | 'empty'> & { showTable: boolean }) {
  const theme = useTheme();
  const latest = useMemo(() => ({ panel, dataset, rows, theme }), [panel, dataset, rows, theme]);
  // Engines are slow to redraw, so they take turns; D3 charts are plain React and never wait.
  const chart = useRef<HTMLDivElement>(null);
  const shown = useDrawTurn(latest, chart, panel.renderer !== 'd3');
  const busy = shown !== latest || undefined;

  // undefined until the engine draws; null when what it drew can't be read.
  const [drawn, setDrawn] = useState<ChartData | null>();

  const data = useMemo(
    () => (drawn === null ? sourceData(shown.rows, shown.dataset?.fields ?? {}) : drawn),
    [drawn, shown],
  );
  const summary = useMemo(() => data && summarize(data), [data]);

  return (
    <>
      {/* Stays mounted and sized under the table, so the rows follow filters and resizes. */}
      <div
        ref={chart}
        role="img"
        aria-labelledby={`panel-${id}-title`}
        aria-describedby={summary ? `panel-${id}-summary` : undefined}
        aria-busy={busy}
        data-theme={busy && shown.theme.theme}
        className={cn('chart-fill', showTable && 'invisible')}
      >
        <ThemeContext value={shown.theme}>
          <PanelRenderer
            panel={shown.panel}
            dataset={shown.dataset}
            rows={shown.rows}
            onData={setDrawn}
            brush={brush}
          />
        </ThemeContext>
      </div>
      {drawn === undefined && (
        <>
          <Skeleton variant="chart" />
          {picture && !showTable && (
            <div
              className="chart-picture"
              aria-hidden
              dangerouslySetInnerHTML={{ __html: picture }}
            />
          )}
        </>
      )}
      {summary && (
        <p id={`panel-${id}-summary`} hidden>
          {panel.description ? `${panel.description} ` : ''}
          {summary}
        </p>
      )}
      {showTable && data && (
        <div className="chart-fill" aria-busy={busy}>
          <DataTable columns={data.columns} rows={data.rows} caption={panel.title} />
        </div>
      )}
    </>
  );
}
