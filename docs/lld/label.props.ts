/** Label (docs/lld/label.md). src/components/ui/label.tsx imports and re-exports this. */
import type { LabelHTMLAttributes, ReactNode } from 'react';

export interface LabelProps extends LabelHTMLAttributes<HTMLLabelElement> {
  /** Id of the control it names. Required: a label always points at something. */
  htmlFor: string;
  /** Appends a visible "(required)" text, not a bare asterisk. */
  required?: boolean;
  /** The control is disabled: the label is muted to match. */
  disabled?: boolean;
  children: ReactNode;
}
