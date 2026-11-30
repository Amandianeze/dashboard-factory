/** Field (docs/lld/field.md). src/components/ui/field.tsx imports and re-exports this. */
import type { ReactElement } from 'react';

export interface FieldProps {
  /** Id given to the control; generated (useId) when omitted. */
  id?: string;
  label: string;
  /**
   * The control: Input, or a native <select> / <textarea>. Field injects id, aria-describedby,
   * aria-invalid and aria-required.
   */
  children: ReactElement<FieldControlProps>;
  /** Persistent hint below the control. */
  help?: string;
  /** Validation message; when set the control is invalid and the message is announced. */
  error?: string;
  required?: boolean;
}

/** The props Field reads from and injects into its control. */
export interface FieldControlProps {
  id?: string;
  disabled?: boolean;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  'aria-required'?: boolean;
}
