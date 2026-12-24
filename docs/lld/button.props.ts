/** Button (docs/lld/button.md). Proposed: the interface the component is built to. */
import type { ButtonHTMLAttributes, ReactNode } from 'react';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  /** primary: the one main action per view · secondary: default · ghost: low-emphasis (Clear). */
  variant?: 'primary' | 'secondary' | 'ghost';
  /** md: default · sm: inside panels and other tight rows. */
  size?: 'sm' | 'md';
  /** Default "button", so a button inside a form never submits by accident. */
  type?: 'button' | 'submit' | 'reset';
  /** Keeps focus and its label, sets aria-busy and aria-disabled, and ignores clicks (no spinner yet; Phase 6). */
  loading?: boolean;
  /** Leading Icon atom; decorative (the text is the name). */
  icon?: ReactNode;
  /** Visible text is required: icon-only buttons use `aria-label` and a Tooltip. */
  children: ReactNode;
}
