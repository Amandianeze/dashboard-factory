import type { FilterBarProps } from '../../docs/lld/filter-bar.props';
import { FilterChip } from '../components/panels/filter-chip';
import { Button } from '../components/ui/button';
import { Select } from '../components/ui/select';
import { Skeleton } from '../components/ui/skeleton';
import { distinctValues } from '../data/transforms';

export type { FilterBarProps };

export function FilterBar({ filters, data, state, onChange, loading }: FilterBarProps) {
  if (!filters.length) return null;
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
        const selected = state[f.id] ?? [];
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
              <Button variant="ghost" size="sm" onClick={() => set(f.id, [])}>
                Clear
              </Button>
            )}
          </fieldset>
        );
      })}
    </div>
  );
}
