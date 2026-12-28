import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  applyFilters,
  filterAnnouncement,
  isInterval,
  resolveIntervals,
  type FilterState,
  type IntervalFilter,
} from '../data/transforms';
import { useDatasets } from '../data/useDatasets';
import { preloadEngines } from '../renderers/engines';
import { PanelRenderer } from '../renderers/PanelRenderer';
import type { PanelBrush } from '../../docs/lld/chart-panel.props';
import type { DashboardTemplateProps } from '../../docs/lld/dashboard-template.props';
import { ChartPanel } from '../components/panels/chart-panel';
import { PanelFrame } from '../components/panels/panel-frame';
import { Button } from '../components/ui/button';
import { EmptyState } from '../components/ui/empty-state';
import { Skeleton, type SkeletonProps } from '../components/ui/skeleton';
import type { PanelSpec } from '../spec/types';
import { TitleBand } from '../components/ui/title-band';
import { useTheme } from '../theme/ThemeProvider';
import { FilterBar } from './FilterBar';

export type { DashboardTemplateProps };

/**
 * Title band, filter bar, then 12-column rows of panels; KPI band, primary chart, supporting
 * charts.
 *
 * @import import { DashboardView } from '../../dashboard/DashboardView';
 */
export function DashboardView({ spec, actions, snapshot }: DashboardTemplateProps) {
  const datasets = useDatasets(spec.datasets);
  const { theme } = useTheme();
  // While the data is on its way (its requests go out first), not after it.
  useEffect(() => preloadEngines(spec), [spec]);
  const intervals = useMemo(() => resolveIntervals(spec), [spec]);
  const [filterState, setFilterState] = useState<FilterState>({});
  // Silent until the first change: on load the page itself is the news.
  const [filtersChanged, setFiltersChanged] = useState(false);
  const changeFilters = (next: FilterState) => {
    setFilterState(next);
    setFiltersChanged(true);
  };
  /** The brush on an interaction's source panel; it reads and writes the bar's From/To state. */
  const brushFor = (panelId: string): PanelBrush | undefined => {
    const interval = intervals.find((f) => f.source === panelId);
    if (!interval) return undefined;
    const value = filterState[interval.id];
    return {
      interval,
      value: isInterval(value) ? value : undefined,
      onChange: (range) => {
        setFilterState((prev) => {
          const next = { ...prev };
          if (range) next[interval.id] = range;
          else delete next[interval.id];
          return next;
        });
        setFiltersChanged(true);
      },
    };
  };

  const panelRows = useMemo(() => {
    if (datasets.status !== 'ready') return {};
    return Object.fromEntries(
      Object.entries(spec.panels).map(([id, p]) => [
        id,
        applyFilters(datasets.data[p.dataset] ?? [], id, spec.filters, filterState, intervals),
      ]),
    );
  }, [datasets, spec, filterState, intervals]);

  // The pictures show every row, in one theme.
  const pictures =
    datasets.status === 'ready' && !filtersChanged && datasets.pictures?.theme === theme
      ? datasets.pictures.charts
      : undefined;

  const announcement = filtersChanged
    ? filterAnnouncement(
        spec.filters,
        filterState,
        Object.values(panelRows).filter((rows) => rows.length === 0).length,
        intervals,
      )
    : '';

  return (
    <main className="dashboard" data-testid={`dashboard-${spec.id}`}>
      <TitleBand title={spec.title} description={spec.description} actions={actions} />

      {datasets.status === 'loading' && (
        <>
          <p role="status" className="sr-only">
            Loading {spec.title}
          </p>
          {/* The page keeps its final shape while data loads, so nothing moves when it arrives. */}
          <FilterBar
            filters={spec.filters}
            intervals={intervals}
            data={snapshot ?? {}}
            state={filterState}
            onChange={changeFilters}
            loading
          />
          {spec.layout.rows.map((row, r) => (
            <div key={r} className="row" style={{ '--row-h': `${row.height}px` } as CSSProperties}>
              {row.cells.map(({ panel: id, span }) => {
                const panel = spec.panels[id]!;
                return (
                  <PanelFrame
                    key={id}
                    id={id}
                    title={panel.title}
                    kind={panel.kind}
                    span={span}
                    busy
                  >
                    {snapshot && panel.renderer === 'kpi' ? (
                      <PanelRenderer
                        panel={panel}
                        dataset={spec.datasets[panel.dataset]}
                        rows={snapshot[panel.dataset] ?? []}
                      />
                    ) : (
                      <>
                        <Skeleton variant={SKELETON[panel.renderer] ?? 'chart'} count={5} />
                        {/* showPage.ts puts the chart's picture here. */}
                        {snapshot && (
                          <div className="chart-picture" data-picture={id} aria-hidden />
                        )}
                      </>
                    )}
                  </PanelFrame>
                );
              })}
            </div>
          ))}
        </>
      )}
      {datasets.status === 'error' && (
        <EmptyState variant="error" title="The data didn't load" description={datasets.error} />
      )}

      {datasets.status === 'ready' && (
        <>
          <FilterBar
            filters={spec.filters}
            intervals={intervals}
            data={datasets.data}
            state={filterState}
            onChange={changeFilters}
          />
          <p role="status" className="sr-only" data-testid="filter-status">
            {announcement}
          </p>
          {spec.layout.rows.map((row, r) => (
            <div key={r} className="row" style={{ '--row-h': `${row.height}px` } as CSSProperties}>
              {row.cells.map(({ panel: id, span }) => {
                const panel = spec.panels[id]!;
                const rowsShown = panelRows[id] ?? [];
                const noRows = (
                  <NoRows
                    filtered={(datasets.data[panel.dataset] ?? []).length > 0}
                    onClear={() =>
                      changeFilters(clearFor(id, spec.filters, intervals, filterState))
                    }
                  />
                );
                if (panel.renderer !== 'kpi' && panel.renderer !== 'table')
                  return (
                    <ChartPanel
                      key={id}
                      id={id}
                      span={span}
                      panel={panel}
                      dataset={spec.datasets[panel.dataset]}
                      rows={rowsShown}
                      brush={brushFor(id)}
                      picture={pictures?.[id]}
                      empty={noRows}
                    />
                  );
                return (
                  <PanelFrame
                    key={id}
                    id={id}
                    title={panel.title}
                    description={panel.description}
                    kind={panel.kind}
                    span={span}
                    resetKey={rowsShown}
                  >
                    {panel.renderer === 'table' && rowsShown.length === 0 ? (
                      noRows
                    ) : (
                      <PanelRenderer
                        panel={panel}
                        dataset={spec.datasets[panel.dataset]}
                        rows={rowsShown}
                      />
                    )}
                  </PanelFrame>
                );
              })}
            </div>
          ))}
        </>
      )}
    </main>
  );
}

/** Placeholder shape per renderer while data loads; every chart engine takes the whole body. */
const SKELETON: Partial<Record<PanelSpec['renderer'], SkeletonProps['variant']>> = {
  kpi: 'kpi',
  table: 'table',
};

/** Filter state with every filter and range that applies to `panelId` cleared. */
function clearFor(
  panelId: string,
  filters: DashboardTemplateProps['spec']['filters'],
  intervals: IntervalFilter[],
  state: FilterState,
): FilterState {
  const next = { ...state };
  for (const f of [...filters, ...intervals]) if (f.appliesTo.includes(panelId)) delete next[f.id];
  return next;
}

function NoRows({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  return filtered ? (
    <EmptyState
      variant="filtered"
      title="Nothing matches these filters"
      action={
        <Button variant="secondary" size="sm" onClick={onClear}>
          Clear filters
        </Button>
      }
    />
  ) : (
    <EmptyState variant="empty" title="No data yet" />
  );
}
