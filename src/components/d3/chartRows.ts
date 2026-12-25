/**
 * What each D3 chart draws, as rows: the browser half of the chart contract. The browser loads this
 * file and not charts.ts, so no Zod here (types only).
 */
import { exactFormat, fieldLabel, type ChartData } from '../../data/chartData';
import { groupAggregate, type Row } from '../../data/transforms';
import type { RankedBarsProps } from './charts';

/** The bars, in drawing order: aggregated, non-finite dropped, largest first, top `limit`. */
export function rankRows(rows: Row[], props: RankedBarsProps): { key: string; value: number }[] {
  const { category, value, aggregate, limit } = props;
  return groupAggregate(rows, [category], value, aggregate)
    .map((r) => ({ key: String(r[category]), value: Number(r[value]) }))
    .filter((r) => Number.isFinite(r.value))
    .sort((a, b) => b.value - a.value)
    .slice(0, limit);
}

/** Each chart's text alternative: exactly the rows it draws, computed by the same function. */
export const d3ChartData = {
  RankedBars: (rows: Row[], props: RankedBarsProps): ChartData => ({
    from: 'plotted',
    columns: [
      { field: 'key', label: fieldLabel(props.category), measure: false },
      {
        field: 'value',
        label:
          props.aggregate === 'count'
            ? 'Count'
            : fieldLabel(`${props.aggregate} of ${props.value}`),
        measure: true,
        format: exactFormat(props.valueFormat),
      },
    ],
    rows: rankRows(rows, props),
  }),
};

export type D3ChartName = keyof typeof d3ChartData;
export const isD3ChartName = (name: string): name is D3ChartName =>
  Object.hasOwn(d3ChartData, name);
