/**
 * Icon (docs/lld/icon.md): the one wrapper around the icon set (Lucide, ADR-003). Size from the
 * type scale (`icon.size.*`), stroke from `icon.stroke-width`, colour from currentColor so it
 * follows the text around it. Decorative unless it has a label.
 */
import type { IconProps } from '../../../docs/lld/icon.props';
import { cn } from '../../lib/cn';

export type { IconProps };

// Full class names (not built from `size`) so Tailwind can find them.
const SIZE: Record<NonNullable<IconProps['size']>, string> = {
  sm: 'size-(--icon-size-sm)',
  md: 'size-(--icon-size-md)',
  lg: 'size-(--icon-size-lg)',
};

/**
 * One glyph from the icon set.
 *
 * @import import { Icon } from '../../components/ui/icon';
 */
export function Icon({ icon: Glyph, size = 'md', label }: IconProps) {
  return (
    <Glyph
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      className={cn(
        'inline-block shrink-0 align-middle [stroke-width:var(--icon-stroke-width)]',
        SIZE[size],
      )}
    />
  );
}
