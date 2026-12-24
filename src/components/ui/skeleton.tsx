/**
 * Skeleton (docs/lld/skeleton.md): the shape of a panel's content while its data loads. Presets
 * only, sized from tokens. Hidden from screen readers: the container sets aria-busy and a status
 * says what is loading. The pulse and its delay live in styles.css (`.skeleton-shape`): nothing
 * shows for short waits, three slow pulses then stop (WCAG 2.2.2), and reduced motion is static.
 */
import type { SkeletonProps } from '../../../docs/lld/skeleton.props';
import { cn } from '../../lib/cn';

export type { SkeletonProps };

const shape = 'skeleton-shape h-(--skeleton-line-height)';

// Column widths of a table placeholder row: a label, a wide value and a short one.
const CELLS = ['w-1/4', 'w-1/2', 'w-1/6'];

/**
 * Placeholder shape shown while data loads.
 *
 * @import import { Skeleton } from '../../components/ui/skeleton';
 */
export function Skeleton({ variant, count = 3 }: SkeletonProps) {
  const n = Math.max(1, Math.floor(count));
  return (
    <div aria-hidden data-variant={variant} data-testid="skeleton" className={cn(LAYOUT[variant])}>
      {variant === 'kpi' && (
        // raw-ok: one line of the KPI value's own font (a relative unit, not a fixed length)
        <div className="skeleton-shape h-[1lh] w-(--skeleton-kpi-width) max-w-full [font:var(--kpi-value-typography-font)]" />
      )}
      {variant === 'chart' && <div className="skeleton-shape size-full" />}
      {variant === 'text' &&
        Array.from({ length: n }, (_, i) => (
          // The last line stops short, like the end of a paragraph.
          <div key={i} className={cn(shape, i === n - 1 && n > 1 ? 'w-2/3' : 'w-full')} />
        ))}
      {variant === 'chip' &&
        Array.from({ length: n }, (_, i) => (
          <div key={i} className="skeleton-shape skeleton-chip" />
        ))}
      {variant === 'table' &&
        Array.from({ length: n }, (_, i) => (
          <div
            key={i}
            className="flex gap-(--table-cell-padding-x) py-(--table-cell-padding-y) border-b-(length:--border-width-hairline) border-solid border-(color:--table-row-border)"
          >
            {CELLS.map((w) => (
              <div key={w} className={cn(shape, w)} />
            ))}
          </div>
        ))}
    </div>
  );
}

const LAYOUT: Record<SkeletonProps['variant'], string> = {
  text: 'flex flex-col gap-(--space-stack-xs)',
  kpi: 'flex h-full items-end',
  chart: 'absolute inset-[0]',
  table: 'flex flex-col overflow-hidden',
  chip: 'flex gap-(--filter-gap)',
};
