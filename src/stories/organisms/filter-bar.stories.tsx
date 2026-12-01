import { useState } from 'react';
import { expect, fireEvent, userEvent } from 'storybook/test';
import preview from '../../../.storybook/preview';
import type { FilterState, IntervalFilter } from '../../data/transforms';
import { FilterBar } from '../../dashboard/FilterBar';
import type { FilterSpec } from '../../spec/types';
import { salesRows } from '../fixtures';

const filters: FilterSpec[] = [
  {
    id: 'region',
    label: 'Region',
    type: 'multiselect',
    dataset: 'sales',
    field: 'region',
    appliesTo: ['p'],
  },
  {
    id: 'product',
    label: 'Product',
    type: 'select',
    dataset: 'sales',
    field: 'product',
    appliesTo: ['p'],
  },
];

/** A week brush's keyboard twin: From/To inputs sharing the brush's state. */
const weeks: IntervalFilter = {
  id: 'weeks',
  label: 'Weeks',
  field: 'date',
  fieldType: 'temporal',
  unit: 'week',
  source: 'trend',
  dataset: 'sales',
  appliesTo: ['p'],
};

function StatefulFilterBar({
  initial = {},
  intervals,
}: {
  initial?: FilterState;
  intervals?: IntervalFilter[];
}) {
  const [state, setState] = useState<FilterState>(initial);
  return (
    <FilterBar
      filters={filters}
      intervals={intervals}
      data={{ sales: salesRows }}
      state={state}
      onChange={setState}
    />
  );
}

const meta = preview.meta({ title: 'Organisms/FilterBar', component: StatefulFilterBar });

export const Default = meta.story({});

/** Selecting a chip shows Clear (a ghost Button); Clear empties the filter. */
export const SelectAndClear = meta.story({
  play: async ({ canvas }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'South' }));
    await expect(canvas.getByRole('button', { name: 'South' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(canvas.getByRole('button', { name: 'Clear Region' }));
    await expect(canvas.getByRole('button', { name: 'South' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await expect(canvas.queryByRole('button', { name: 'Clear Region' })).toBeNull();
  },
});

/**
 * An interval interaction: typing a From date and pressing Enter selects whole weeks from the week
 * holding it to the last week in the data; Clear removes the range.
 */
export const Range = meta.story({
  args: { intervals: [weeks] },
  play: async ({ canvas }) => {
    const from = canvas.getByLabelText('From');
    const to = canvas.getByLabelText('To');
    await expect(canvas.getByRole('group', { name: 'Weeks' })).toBeVisible();
    await userEvent.click(from);
    fireEvent.change(from, { target: { value: '2026-01-14' } });
    await userEvent.keyboard('{Enter}');
    // Floored to the Sunday starting that week; To fills with the last week in the data.
    await expect(from).toHaveValue('2026-01-11');
    await expect(to).toHaveValue('2026-02-22');
    await userEvent.click(canvas.getByRole('button', { name: 'Clear Weeks' }));
    await expect(from).toHaveValue('');
    await expect(to).toHaveValue('');
    await expect(canvas.queryByRole('button', { name: 'Clear Weeks' })).toBeNull();
  },
});

export const Preselected = meta.story({
  args: { initial: { region: ['North', 'East'], product: ['Cobalt'] } },
});

/** While data loads: a disabled select and placeholder chips, at the loaded bar's height. */
export const Loading = meta.story({
  render: () => (
    <FilterBar
      filters={filters}
      intervals={[weeks]}
      data={{}}
      state={{}}
      onChange={() => {}}
      loading
    />
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('group', { name: 'Filters' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(canvas.getByRole('combobox')).toBeDisabled();
    await expect(canvas.getByLabelText('From')).toBeDisabled();
  },
});
