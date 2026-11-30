import { CircleAlert, Info, Search } from 'lucide-react';
import { expect } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { ICON_SIZES } from '../../../docs/lld/icon.props';
import { Icon } from '../../components/ui/icon';

const meta = preview.meta({
  title: 'Atoms/Icon',
  component: Icon,
  args: { icon: Info, size: 'md' },
});

/** Decorative by default: hidden from screen readers. */
export const Decorative = meta.story({
  args: { icon: Info },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  },
});

/** With a label it is an image with a name. */
export const Labelled = meta.story({
  args: { icon: CircleAlert, label: 'Warning' },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('img', { name: 'Warning' })).toBeInTheDocument();
  },
});

/** Each size beside the text style it matches: caption, body, heading. */
export const SizesWithText = meta.story({
  render: () => (
    <div className="flex flex-col gap-(--space-stack-sm) text-(color:--color-text-primary)">
      {ICON_SIZES.map((size) => (
        <span
          key={size}
          className={
            size === 'sm'
              ? 'inline-flex items-center gap-(--space-inline-xs) [font:var(--typography-caption-font)]'
              : size === 'md'
                ? 'inline-flex items-center gap-(--space-inline-xs) [font:var(--typography-body-font)]'
                : 'inline-flex items-center gap-(--space-inline-xs) [font:var(--typography-heading-font)]'
          }
        >
          <Icon icon={Search} size={size} />
          Search orders ({size})
        </span>
      ))}
    </div>
  ),
});
