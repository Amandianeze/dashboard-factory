/** Skeleton (docs/lld/skeleton.md). src/components/ui/skeleton.tsx imports and re-exports this. */
export interface SkeletonProps {
  /**
   * Shape preset sized from tokens, so callers never pass raw lengths:
   * text = lines of body text · kpi = one KPI value · chart = the panel body · table = rows ·
   * chip = filter chips, exactly as tall as a real one.
   */
  variant: 'text' | 'kpi' | 'chart' | 'table' | 'chip';
  /** Lines (text), rows (table) or chips (chip). Default 3. */
  count?: number;
}
