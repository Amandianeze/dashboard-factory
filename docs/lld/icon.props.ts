/** Icon (docs/lld/icon.md). src/components/ui/icon.tsx imports and re-exports this. */
import type { ComponentType, SVGProps } from 'react';

/** Any lucide-react icon component (typed structurally, so other sets fit if ADR-003 changes). */
export type IconComponent = ComponentType<SVGProps<SVGSVGElement> & { size?: number | string }>;

// Literal unions, not `(typeof X)[number]`: Storybook's controls and MCP docs can't resolve those.
export type IconSize = 'sm' | 'md' | 'lg';
export const ICON_SIZES = ['sm', 'md', 'lg'] as const satisfies readonly IconSize[];

export interface IconProps {
  icon: IconComponent;
  /** Matches the type scale: sm = caption, md = body, lg = heading. Default md. */
  size?: IconSize;
  /** When set, the icon is meaningful: role="img" + aria-label. Otherwise aria-hidden. */
  label?: string;
}
