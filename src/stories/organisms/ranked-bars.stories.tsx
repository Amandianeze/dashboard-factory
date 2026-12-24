import { expect } from 'storybook/test';
import preview from '../../../.storybook/preview';
import type { RankedBarsProps } from '../../../docs/lld/ranked-bars.props';
import { RankedBars } from '../../components/d3/RankedBars';
import { themes } from '../../theme/generated/themes';
import { salesRows } from '../fixtures';

const { card, panel } = themes.light.layout;

/**
 * The chart alone, at a fixed size. In a dashboard the D3 adapter measures the panel and passes
 * `width` and `height` (Organisms/ChartPanel, D3).
 */
const meta = preview.meta({
  title: 'Organisms/RankedBars',
  component: RankedBars,
  args: {
    data: salesRows,
    props: {
      category: 'product',
      value: 'revenue',
      aggregate: 'sum',
      limit: 10,
      valueFormat: '$.3~s',
    } satisfies RankedBarsProps,
    width: 2 * card['min-width'], // raw-ok: a panel two cards wide
    height: panel['stacked-min-height'],
  },
});

/** Largest first, each bar labelled with its category and value. */
export const ByProduct = meta.story({
  play: async ({ canvasElement }) => {
    const names = [...canvasElement.querySelectorAll('g > title')].map((t) => t.textContent);
    await expect(names).toHaveLength(4);
    await expect(names[0]).toMatch(/^Drift: \$/);
  },
});

export const ByRegionCount = meta.story({
  args: {
    props: {
      category: 'region',
      value: 'orders',
      aggregate: 'count',
      limit: 10,
      valueFormat: ',.0f',
    },
  },
});

export const NoValues = meta.story({ args: { data: [] } });

/** break-ui: long labels in a narrow cell clip at chart.ranked-bars.label-width (LLD open question). */
export const LongLabels = meta.story({
  args: {
    data: salesRows.map((r) => ({ ...r, product: `${String(r.product)} Industrial Supply Co.` })),
    width: card['min-width'],
  },
});
