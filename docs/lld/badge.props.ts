/** Badge (docs/lld/badge.md). Proposed (Gate 2 gap: order status). */
import type { ReactNode } from 'react';

// Literal unions, not `(typeof X)[number]`: Storybook's controls and MCP docs can't resolve those.
export type BadgeTone = 'neutral' | 'info' | 'success' | 'warning' | 'danger';
export const BADGE_TONES = [
  'neutral',
  'info',
  'success',
  'warning',
  'danger',
] as const satisfies readonly BadgeTone[];

export interface BadgeProps {
  /** Status colour. Never the only signal: the text must say the status. */
  tone?: BadgeTone;
  /** The status text, e.g. "Shipped". Required. */
  children: ReactNode;
  /** Optional leading Icon atom (decorative). */
  icon?: ReactNode;
}
