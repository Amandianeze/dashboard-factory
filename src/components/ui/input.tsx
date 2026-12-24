/**
 * Input (docs/lld/input.md): single-line text entry. Base UI Input (a native <input>); every value
 * is an input.* token. Use it inside a Field, which names it and wires help and errors.
 */
import { Input as BaseInput } from '@base-ui/react/input';
import type { InputProps } from '../../../docs/lld/input.props';
import { cn } from '../../lib/cn';

export type { InputProps };

export const inputClasses = [
  'w-full min-w-[0] rounded-(--input-radius) px-(--input-padding-x) py-(--input-padding-y)',
  'border-(length:--input-border-width) border-solid border-(color:--input-border-default)',
  'bg-(--input-bg) text-(color:--input-text) placeholder:text-(color:--input-placeholder-text)',
  '[font:var(--input-typography-font)] tracking-(--input-typography-letter-spacing)',
  // 16px on touch screens, or iOS zooms into the field on focus.
  'pointer-coarse:[font:var(--input-typography-touch-font)]',
  'hover:border-(color:--input-border-hover)',
  'focus-visible:outline-(length:--input-focus-width) focus-visible:outline-solid',
  'focus-visible:outline-(color:--input-focus-ring) focus-visible:outline-offset-(--input-focus-offset)',
  'aria-invalid:border-(color:--input-border-invalid)',
  // The readonly attribute, not :read-only: a native <select> matches :read-only too. Read-only
  // stays focusable, so it keeps its 3:1 border and only takes the disabled background.
  '[&[readonly]]:bg-(--input-disabled-bg)',
  'disabled:cursor-not-allowed disabled:bg-(--input-disabled-bg)',
  'disabled:text-(color:--input-disabled-text) disabled:border-(color:--input-disabled-border)',
].join(' ');

/**
 * Single-line text entry.
 *
 * @import import { Input } from '../../components/ui/input';
 */
export function Input({ type = 'text', invalid, className, ...rest }: InputProps) {
  return (
    <BaseInput
      {...rest}
      type={type}
      aria-invalid={invalid || rest['aria-invalid'] || undefined}
      className={cn(inputClasses, className)}
    />
  );
}
