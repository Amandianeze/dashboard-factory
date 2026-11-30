import { expect } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { Sparkline } from '../../components/panels/sparkline';

const rising = [12, 14, 13, 17, 16, 19, 22, 21, 24, 27];

const meta = preview.meta({
  title: 'Atoms/Sparkline',
  component: Sparkline,
  args: { values: rising, label: 'Revenue by week: up from 12 to 27 (+125.00%)' },
});

/** The label is the text alternative: direction and change, first to last. */
export const Rising = meta.story({
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: /up from 12 to 27/ })).toBeInTheDocument();
  },
});
export const Falling = meta.story({
  args: { values: [...rising].reverse(), label: 'Revenue by week: down from 27 to 12 (−55.56%)' },
});
/** null is a gap in the line, not a zero. */
export const WithGaps = meta.story({
  args: {
    values: [12, 14, null, null, 16, 19, 22, null, 24, 27],
    label: 'Revenue by week: up from 12 to 27, two weeks missing',
  },
});
/** All equal: a flat line at mid-height. */
export const Flat = meta.story({
  args: { values: [5, 5, 5, 5], label: 'Orders by week: flat at 5' },
});
/** No end marker. */
export const NoHighlight = meta.story({ args: { highlightLast: false } });
/** Fewer than two values: nothing is drawn, the number stands alone. */
export const TooFew = meta.story({
  args: { values: [42], label: 'Revenue by week: not enough values for a trend' },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('svg')).toBeNull();
  },
});
/** break-ui: 10,000 points are decimated to two per pixel, keeping each bucket's peaks. */
export const TenThousandPoints = meta.story({
  args: {
    values: Array.from({ length: 10_000 }, (_, i) => Math.sin(i / 300) * 50 + (i % 97) / 10),
    label: 'Signal by sample: 10,000 values',
  },
});
/** break-ui: every value missing draws nothing. */
export const AllMissing = meta.story({
  args: { values: [null, null, null], label: 'Revenue by week: no values' },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('svg')).toBeNull();
  },
});
