import { expect } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { PanelFrame } from '../../components/panels/panel-frame';
import { Skeleton } from '../../components/ui/skeleton';
import { PanelCell } from '../fixtures';

const meta = preview.meta({
  title: 'Atoms/Skeleton',
  component: Skeleton,
  args: { variant: 'chart' },
  decorators: [
    (Story) => (
      <PanelCell>
        <PanelFrame id="loading" title="Revenue by product" kind="chart-panel" span={12} busy>
          <Story />
        </PanelFrame>
      </PanelCell>
    ),
  ],
});

/** Shapes are hidden from screen readers; the panel says it is busy. */
export const Chart = meta.story({
  args: { variant: 'chart' },
  play: async ({ canvas, canvasElement }) => {
    const panel = canvas.getByRole('region', { name: 'Revenue by product' });
    await expect(panel).toHaveAttribute('aria-busy', 'true');
    const skeleton = canvasElement.querySelector('[data-testid="skeleton"]');
    await expect(skeleton).toHaveAttribute('aria-hidden', 'true');
  },
});
export const Kpi = meta.story({ args: { variant: 'kpi' } });
export const Text = meta.story({ args: { variant: 'text', count: 3 } });
export const Table = meta.story({ args: { variant: 'table', count: 5 } });

/** Filter chips while their options load (filter-bar `loading`); as tall as a real chip. */
export const Chip = meta.story({ args: { variant: 'chip', count: 3 } });

/** The Motion toolbar does what the system setting does: no wait, no pulse. */
export const ReducedMotion = meta.story({
  args: { variant: 'text' },
  globals: { motion: 'reduce' },
  play: async ({ canvasElement }) => {
    const shape = canvasElement.querySelector('.skeleton-shape')!;
    await expect(getComputedStyle(shape).animationDuration).toBe('0s, 0s');
  },
});
