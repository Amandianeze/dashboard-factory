/** Sparkline (docs/lld/sparkline.md). React renders the SVG; d3-shape computes the path. */
import { z } from 'zod';

export interface SparklineProps {
  /** Ordered values; null makes a gap, not a zero. */
  values: (number | null)[];
  /** Required text alternative, e.g. "Close, 5-minute bars, up 0.4% since open". */
  label: string;
  /** Marks the last value (the latest point). Default true. */
  highlightLast?: boolean;
}

/**
 * `trend` on a KPI panel (data contract): the panel's aggregate per value of `x`, in `x` order,
 * drawn as a sparkline next to the value. `x` must be temporal or quantitative so the order means
 * something.
 */
export const KpiTrend = z
  .object({
    x: z.string().min(1),
    /**
     * Bin a temporal `x` into whole UTC periods before aggregating: `week` (Sunday-start, split at
     * 1 January, like Vega-Lite's utcyearweek) or `month`. A partial first or last period is left
     * out, so the line never ends on a misleading dip.
     */
    timeUnit: z.enum(['week', 'month']).optional(),
    /** What the line shows, for screen readers: "Daily revenue". Default "<title> by <x>". */
    label: z.string().min(1).optional(),
  })
  .strict();
export type KpiTrend = z.infer<typeof KpiTrend>;
