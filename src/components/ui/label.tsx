/**
 * Label (docs/lld/label.md): names a form control with a native <label for>. "Required" is
 * written out, not a bare asterisk.
 */
import type { LabelProps } from '../../../docs/lld/label.props';
import { cn } from '../../lib/cn';

export type { LabelProps };

/**
 * Text that names a control.
 *
 * @import import { Label } from '../../components/ui/label';
 */
export function Label({ htmlFor, required, disabled, children, className, ...rest }: LabelProps) {
  return (
    <label
      {...rest}
      htmlFor={htmlFor}
      data-disabled={disabled || undefined}
      className={cn(
        'inline-flex flex-wrap items-baseline gap-x-(--label-gap)',
        '[font:var(--label-typography-font)] tracking-(--label-typography-letter-spacing)',
        'text-(color:--label-text) data-disabled:text-(color:--label-disabled-text)',
        className,
      )}
    >
      {children}
      {required && (
        <span className="[font:var(--label-required-typography-font)] text-(color:--label-required-text)">
          (required)
        </span>
      )}
    </label>
  );
}
