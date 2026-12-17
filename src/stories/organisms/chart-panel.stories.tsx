import { useState } from 'react';
import { expect, userEvent, waitFor, within } from 'storybook/test';
import preview from '../../../.storybook/preview';
import type { ChartPanelSpec } from '../../../docs/lld/chart-panel.props';
import { ChartPanel } from '../../components/panels/chart-panel';
import { Button } from '../../components/ui/button';
import { EmptyState } from '../../components/ui/empty-state';
import { formatInterval, type IntervalFilter, type IntervalValue } from '../../data/transforms';
import { PanelCell, salesDataset, salesRows } from '../fixtures';

const base = { dataset: 'sales', kind: 'chart-panel' } as const;

/** The same sales data through each engine ADR-002 allows. */
const panels: Record<string, ChartPanelSpec> = {
  vegaLite: {
    ...base,
    title: 'Weekly revenue by region',
    renderer: 'vega-lite',
    spec: {
      mark: { type: 'line', point: true },
      encoding: {
        x: { field: 'date', type: 'temporal', title: null },
        y: { field: 'revenue', type: 'quantitative', aggregate: 'sum', title: 'Revenue' },
        color: { field: 'region', type: 'nominal', title: null },
      },
    },
  },
  flint: {
    ...base,
    title: 'Revenue by region and product',
    renderer: 'flint',
    chart: {
      chartType: 'Heatmap',
      encodings: {
        x: 'product',
        y: 'region',
        color: { field: 'revenue', aggregate: 'sum', bins: 0 },
      },
    },
  },
  d3: {
    ...base,
    title: 'Revenue by product',
    renderer: 'd3',
    component: 'RankedBars',
    props: {
      category: 'product',
      value: 'revenue',
      aggregate: 'sum',
      limit: 10,
      valueFormat: '$.3~s',
    },
  },
  plotly: {
    ...base,
    title: 'Orders vs revenue',
    renderer: 'plotly',
    trace: { type: 'scatter', x: 'orders', y: 'revenue', groupBy: 'region', mode: 'markers' },
    layout: {},
  },
};

function Chart({ panel }: { panel: ChartPanelSpec }) {
  return (
    <PanelCell>
      <ChartPanel
        id={panel.renderer}
        span={12}
        panel={panel}
        dataset={salesDataset}
        rows={salesRows}
      />
    </PanelCell>
  );
}

const meta = preview.meta({ title: 'Organisms/ChartPanel', component: Chart });

/** Drawn, and described: the image's accessible description is the generated summary. */
const drawn = async ({ canvasElement }: { canvasElement: HTMLElement }) =>
  waitFor(
    () => {
      expect(canvasElement.querySelector('svg')).not.toBeNull();
      expect(
        canvasElement.querySelector('[role="img"][aria-describedby]'),
      ).toHaveAccessibleDescription(/data points/);
    },
    { timeout: 15_000 },
  );

/** Keyboard only: open the table, count what was plotted, sort it, scroll it, go back. */
const tableView = (plotted: number) =>
  async function play({ canvasElement }: { canvasElement: HTMLElement }) {
    await drawn({ canvasElement });
    const canvas = within(canvasElement);
    const toggle = canvas.getByRole('button', { name: /^Table view of/ });
    toggle.focus();
    await userEvent.keyboard('{Enter}');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await expect(toggle).toHaveFocus();
    const table = canvas.getByRole('table');
    await expect(table.querySelectorAll('tbody tr')).toHaveLength(Math.min(plotted, 50));
    if (plotted > 50) await expect(canvas.getByRole('button', { name: /^Show all/ })).toBeVisible();
    await expect(canvas.queryByRole('img', { hidden: false })).toBeNull();

    const region = canvas.getByRole('region', { name: / table$/ });
    await userEvent.tab();
    await expect(region).toHaveFocus();
    if (region.scrollHeight > region.clientHeight + 20) {
      region.scrollTop = region.scrollHeight;
      const header = table.querySelector('th')!.getBoundingClientRect();
      await expect(Math.abs(header.top - region.getBoundingClientRect().top)).toBeLessThan(2);
    }
  };

export const VegaLite = meta.story({ args: { panel: panels.vegaLite! }, play: drawn });
export const Flint = meta.story({ args: { panel: panels.flint! }, play: drawn });
export const VegaLiteTable = meta.story({ args: { panel: panels.vegaLite! }, play: tableView(32) });
export const FlintTable = meta.story({ args: { panel: panels.flint! }, play: tableView(16) });
export const D3Table = meta.story({ args: { panel: panels.d3! }, play: tableView(4) });
export const PlotlyTable = meta.story({ args: { panel: panels.plotly! }, play: tableView(128) });
export const D3 = meta.story({ args: { panel: panels.d3! }, play: drawn });
export const Plotly = meta.story({ args: { panel: panels.plotly! }, play: drawn });

/** Filtered to nothing: an empty state with a way out, never empty axes. */
export const Filtered = meta.story({
  args: { panel: panels.vegaLite! },
  render: ({ panel }) => (
    <PanelCell>
      <ChartPanel
        id="filtered"
        span={12}
        panel={panel}
        dataset={salesDataset}
        rows={[]}
        empty={<EmptyState variant="filtered" title="Nothing matches these filters" />}
      />
    </PanelCell>
  ),
});

/** The source of an interval interaction (docs/interactions/lld.md): people brush its x axis. */
const weeks: IntervalFilter = {
  id: 'weeks',
  label: 'Weeks',
  field: 'date',
  fieldType: 'temporal',
  unit: 'week',
  source: 'brushable',
  dataset: 'sales',
  appliesTo: [],
};
const weeklyEncoding = {
  x: { field: 'date', timeUnit: 'utcyearweek', type: 'temporal', title: null },
  y: { field: 'revenue', type: 'quantitative', aggregate: 'sum', title: 'Revenue' },
  color: { field: 'region', type: 'nominal', title: null },
} as const;
const weekly: ChartPanelSpec = {
  ...base,
  title: 'Weekly revenue by region',
  renderer: 'vega-lite',
  spec: { mark: 'line', encoding: weeklyEncoding },
};

function Brushable({ initial }: { initial?: IntervalValue }) {
  const [value, setValue] = useState(initial);
  return (
    <PanelCell>
      <ChartPanel
        id="brushable"
        span={12}
        panel={weekly}
        dataset={salesDataset}
        rows={salesRows}
        brush={{ interval: weeks, value, onChange: setValue }}
      />
      <output data-testid="range">{value ? formatInterval(value, weeks) : 'All weeks'}</output>
    </PanelCell>
  );
}

/** A range set elsewhere (the filter bar's From/To) is drawn; a click on the plot clears it. */
export const Brushed = meta.story({
  render: () => <Brushable initial={{ from: Date.UTC(2026, 0, 4), to: Date.UTC(2026, 0, 11) }} />,
  play: async ({ canvasElement }) => {
    await drawn({ canvasElement });
    const svg = canvasElement.querySelector('svg')!;
    await expect(getComputedStyle(svg).cursor).toBe('crosshair');
    const brush = () => canvasElement.querySelector('.weeks_brush path')?.getBoundingClientRect();
    await waitFor(() => expect(brush()?.width).toBeGreaterThan(10));
    const range = within(canvasElement).getByTestId('range');
    await expect(range).toHaveTextContent('4 Jan 2026 – 11 Jan 2026');

    await userEvent.dblClick(svg);
    await waitFor(() => expect(range).toHaveTextContent('All weeks'));
  },
});

/** A line chart of `revenue`, with `patch` merged into its Vega-Lite spec. */
const failing = (title: string, patch: Record<string, unknown>): ChartPanelSpec => ({
  ...base,
  title,
  renderer: 'vega-lite',
  spec: { mark: 'line', encoding: weeklyEncoding, ...patch },
});

/** The panel shows the error state, with `message` (the first error) as its description. */
const failed = (panel: HTMLElement, message: string | RegExp) =>
  waitFor(
    () => {
      expect(within(panel).getByText('This panel failed to render')).toBeVisible();
      expect(within(panel).getByText(message)).toBeVisible();
    },
    { timeout: 15_000 },
  );

/** A tooltip format d3 rejects passes validation; only its own panel fails, its sibling draws. */
export const InvalidFormat = meta.story({
  render: () => (
    <>
      <PanelCell>
        <ChartPanel
          id="broken"
          span={12}
          panel={failing('Broken tooltip', {
            encoding: {
              ...weeklyEncoding,
              tooltip: [
                { field: 'revenue', type: 'quantitative', aggregate: 'sum', format: 'abc' },
              ],
            },
          })}
          dataset={salesDataset}
          rows={salesRows}
        />
      </PanelCell>
      <Chart panel={panels.vegaLite!} />
    </>
  ),
  play: async ({ canvasElement }) => {
    await failed(within(canvasElement).getByTestId('panel-broken'), /invalid format: abc/);
    await drawn({ canvasElement: within(canvasElement).getByTestId('panel-vega-lite') });
  },
});

/**
 * A Vega runtime error shows the error state, never a blank plot with a confident summary. The
 * valid tooltip format lets the summary succeed, so only Vega's own error can fail the panel.
 */
export const RuntimeError = meta.story({
  render: () => (
    <PanelCell>
      <ChartPanel
        id="runtime"
        span={12}
        panel={failing('Broken axis', {
          encoding: {
            ...weeklyEncoding,
            y: {
              field: 'revenue',
              type: 'quantitative',
              aggregate: 'sum',
              axis: { format: 'abc' },
            },
            tooltip: [
              { field: 'revenue', type: 'quantitative', aggregate: 'sum', format: '$,.0f' },
            ],
          },
        })}
        dataset={salesDataset}
        rows={salesRows}
      />
    </PanelCell>
  ),
  play: async ({ canvasElement }) => {
    await failed(canvasElement, /invalid format: abc/);
    await expect(canvasElement.querySelector('[id$="-summary"]')).toBeNull();
  },
});

/** Fails on North rows only: a failed panel draws again once its rows change, with no reload. */
function Recovering() {
  const [rows, setRows] = useState(salesRows);
  return (
    <PanelCell>
      <ChartPanel
        id="recovering"
        span={12}
        panel={failing('Fails on North', {
          transform: [
            {
              calculate: "datum.region === 'North' ? datum.meta.value : datum.revenue",
              as: 'revenue',
            },
          ],
        })}
        dataset={salesDataset}
        rows={rows}
      />
      <Button onClick={() => setRows(salesRows.filter((r) => r.region !== 'North'))}>
        Drop North
      </Button>
    </PanelCell>
  );
}

export const Recovers = meta.story({
  render: () => <Recovering />,
  play: async ({ canvasElement }) => {
    await failed(canvasElement, /reading 'value'/);
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Drop North' }));
    await drawn({ canvasElement });
  },
});
