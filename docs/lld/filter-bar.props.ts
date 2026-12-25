/** Filter bar (docs/lld/filter-bar.md). src/dashboard/FilterBar.tsx imports and re-exports this. */
import type { FilterState, IntervalFilter, Row } from '../../src/data/transforms';
import type { FilterSpec } from '../../src/spec/types';

export interface FilterBarProps {
  /** The dashboard's filters, in display order (data contract: FilterSpec). */
  filters: FilterSpec[];
  /**
   * Interval interactions, resolved (resolveIntervals): each gets From/To inputs that share the
   * brush's state, the keyboard route to the same range (docs/interactions/lld.md §5).
   */
  intervals?: IntervalFilter[];
  /** Unfiltered rows per dataset id; options are the distinct values of each filter's field. */
  data: Record<string, Row[]>;
  /**
   * Selected values per filter id (an empty or missing list means "all"), and the range per
   * interval id (missing means no range).
   */
  state: FilterState;
  onChange: (next: FilterState) => void;
  /**
   * Data is still loading: every control is disabled, and the bar keeps its final height
   * (placeholder chips when `data` has no options yet) so the panels below don't move.
   */
  loading?: boolean;
}
