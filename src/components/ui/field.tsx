/**
 * Field (docs/lld/field.md): label, control, help and error wired together. Field gives the
 * control its id, aria-describedby (help, then error), aria-invalid and aria-required, so any
 * control works: Input, or a native <select> or <textarea>. The error sits in a polite live region
 * that is always rendered, so a message that appears is announced.
 */
import { CircleAlert } from 'lucide-react';
import { cloneElement, useId } from 'react';
import type { FieldProps } from '../../../docs/lld/field.props';
import { Icon } from './icon';
import { Label } from './label';

export type { FieldProps };

/** ids for the parts, and the control's aria-describedby (its own first, then help, then error). */
export function fieldIds(
  controlId: string,
  parts: { help?: string; error?: string; describedBy?: string },
) {
  const help = parts.help ? `${controlId}-help` : undefined;
  const error = `${controlId}-error`;
  const describedBy =
    [parts.describedBy, help, parts.error ? error : undefined].filter(Boolean).join(' ') ||
    undefined;
  return { help, error, describedBy };
}

/**
 * Label, control, help text and error message as one unit.
 *
 * @import import { Field } from '../../components/ui/field';
 */
export function Field({ id, label, children, help, error, required }: FieldProps) {
  const generated = useId();
  const controlId = id ?? children.props.id ?? generated;
  const ids = fieldIds(controlId, {
    help,
    error,
    describedBy: children.props['aria-describedby'],
  });
  const control = cloneElement(children, {
    id: controlId,
    'aria-describedby': ids.describedBy,
    'aria-invalid': error ? true : children.props['aria-invalid'],
    'aria-required': required || children.props['aria-required'],
  });

  return (
    <div className="flex flex-col gap-(--field-gap)">
      <Label htmlFor={controlId} required={required} disabled={children.props.disabled}>
        {label}
      </Label>
      {control}
      {help && (
        <p
          id={ids.help}
          className="m-[0] [font:var(--field-help-typography-font)] text-(color:--field-help-text)"
        >
          {help}
        </p>
      )}
      {/* Always rendered so it is a live region before the message arrives; empty, it takes no
          room (the negative margin cancels the column gap). */}
      <p
        id={ids.error}
        aria-live="polite"
        className="field-error m-[0] flex items-start gap-(--field-error-gap) [font:var(--field-error-typography-font)] text-(color:--field-error-text)"
      >
        {error && (
          <>
            <Icon icon={CircleAlert} size="sm" />
            {error}
          </>
        )}
      </p>
    </div>
  );
}
