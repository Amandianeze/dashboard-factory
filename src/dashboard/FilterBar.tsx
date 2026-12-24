import { useEffect, useState, type KeyboardEvent } from 'react';
import type { FilterBarProps } from '../../docs/lld/filter-bar.props';
import { FilterChip } from '../components/panels/filter-chip';
import { Button } from '../components/ui/button';
import { Select } from '../components/ui/select';
import { Skeleton } from '../components/ui/skeleton';
import {
  distinctValues,
  intervalExtent,
  isInterval,
  normalizeInterval,
  selectedValues,
  type IntervalFilter,
  type IntervalValue,
  type Row,
} from '../data/transforms';

export type { FilterBarProps };

/**
 * The dashboard filters, as chip groups, selects and From/To ranges.
 *
 * @import import { FilterBar } from '../../dashboard/FilterBar';
 */
export function FilterBar({
  filters,
  intervals = [],
  data,
  state,
  onChange,
  loading,
}: FilterBarProps) {
  if (!filters.length && !intervals.length) return null;
  const set = (id: string, values: string[]) => onChange({ ...state, [id]: values });

  return (
    <div className="filter-bar" role="group" aria-label="Filters" aria-busy={loading || undefined}>
      {filters.map((f) => {
        if (loading)
          // Same height as the loaded control, so nothing below moves when the options arrive.
          return f.type === 'select' ? (
            <Select
              key={f.id}
              label={f.label}
              options={[]}
              value={null}
              onChange={() => {}}
              disabled
            />
          ) : (
            <fieldset key={f.id} className="filter">
              <legend>{f.label}</legend>
              <Skeleton variant="chip" />
            </fieldset>
          );
        const options = distinctValues(data[f.dataset] ?? [], f.field);
        const selected = selectedValues(state, f.id);
        if (f.type === 'select')
          return (
            <Select
              key={f.id}
              label={f.label}
              options={options}
              value={selected[0] ?? null}
              onChange={(v) => set(f.id, v === null ? [] : [v])}
            />
          );
        return (
          <fieldset key={f.id} className="filter">
            <legend>{f.label}</legend>
            {options.map((o) => {
              const on = selected.includes(o);
              return (
                <FilterChip
                  key={o}
                  label={o}
                  pressed={on}
                  onPressedChange={(p) =>
                    set(f.id, p ? [...selected, o] : selected.filter((s) => s !== o))
                  }
                />
              );
            })}
            {selected.length > 0 && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`Clear ${f.label}`}
                onClick={() => set(f.id, [])}
              >
                Clear
              </Button>
            )}
          </fieldset>
        );
      })}
      {intervals.map((f) => {
        const value = state[f.id];
        return (
          <RangeFilter
            key={f.id}
            filter={f}
            rows={data[f.dataset] ?? []}
            value={isInterval(value) ? value : undefined}
            loading={loading}
            onChange={(next) => {
              const rest = { ...state };
              delete rest[f.id];
              onChange(next ? { ...rest, [f.id]: next } : rest);
            }}
          />
        );
      })}
    </div>
  );
}

/** A range bound as its input shows it: a UTC date for temporal fields, the number otherwise. */
const boundText = (n: number | undefined, temporal: boolean) =>
  n === undefined ? '' : temporal ? new Date(n).toISOString().slice(0, 10) : String(n);

/**
 * An interval interaction's keyboard control (docs/interactions/lld.md §5): From and To inputs that
 * read and write the same state as the brush. Edits commit on blur or Enter, never per keystroke,
 * so a half-typed date never filters the dashboard.
 */
function RangeFilter({
  filter: f,
  rows,
  value,
  loading,
  onChange,
}: {
  filter: IntervalFilter;
  rows: Row[];
  value: IntervalValue | undefined;
  loading?: boolean;
  onChange: (next: IntervalValue | undefined) => void;
}) {
  const temporal = f.fieldType === 'temporal';
  const toText = (n: number | undefined) => boundText(n, temporal);
  const parse = (s: string) => (s === '' ? NaN : temporal ? Date.parse(s) : Number(s));
  const extent = loading ? undefined : intervalExtent(rows, f);

  const [draft, setDraft] = useState({ from: toText(value?.from), to: toText(value?.to) });
  // The brush, Clear or another control changed the range: show it.
  useEffect(() => {
    setDraft({ from: boundText(value?.from, temporal), to: boundText(value?.to, temporal) });
  }, [value?.from, value?.to, temporal]);

  const commit = () => {
    const from = parse(draft.from);
    const to = parse(draft.to);
    if (Number.isNaN(from) && Number.isNaN(to)) return value && onChange(undefined);
    // One bound left empty means "from the first" or "to the last" value in the data.
    const lo = Number.isNaN(from) ? extent?.[0] : from;
    const hi = Number.isNaN(to) ? extent?.[1] : to;
    if (lo === undefined || hi === undefined) return;
    const next = normalizeInterval({ from: lo, to: hi }, f.unit);
    if (next.from === value?.from && next.to === value?.to)
      // Same range after flooring to the period: show the floored bounds again.
      return setDraft({ from: toText(next.from), to: toText(next.to) });
    onChange(next);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => e.key === 'Enter' && commit();

  const input = (bound: 'from' | 'to', label: string) => (
    <label className="filter-range">
      <span>{label}</span>
      <input
        type={temporal ? 'date' : 'number'}
        value={draft[bound]}
        min={toText(extent?.[0])}
        max={toText(extent?.[1])}
        disabled={loading}
        onChange={(e) => setDraft((d) => ({ ...d, [bound]: e.target.value }))}
        onBlur={commit}
        onKeyDown={onKeyDown}
      />
    </label>
  );

  return (
    <fieldset className="filter">
      <legend>{f.label}</legend>
      {input('from', 'From')}
      {input('to', 'To')}
      {value && (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Clear ${f.label}`}
          onClick={() => onChange(undefined)}
        >
          Clear
        </Button>
      )}
    </fieldset>
  );
}
