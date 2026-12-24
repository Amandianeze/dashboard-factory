import { useState } from 'react';
import { expect, fireEvent, fn, userEvent } from 'storybook/test';
import preview from '../../../.storybook/preview';
import type { IntervalFilter } from '../../data/transforms';
import { FilterBar } from '../../dashboard/FilterBar';
import type { FilterSpec } from '../../spec/types';
import { salesRows } from '../fixtures';

/** Controlled: the parent keeps the state, as DashboardView does. */
const meta = preview.meta({
  title: 'Organisms/FilterBar',
  component: FilterBar,
  args: {
    filters: [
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
    ] satisfies FilterSpec[],
    data: { sales: salesRows },
    state: {},
    onChange: fn(),
  },
  render: function Render(args) {
    const [state, setState] = useState(args.state);
    return <FilterBar {...args} state={state} onChange={setState} />;
  },
});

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
  args: {
    intervals: [
      {
        id: 'weeks',
        label: 'Weeks',
        field: 'date',
        fieldType: 'temporal',
        unit: 'week',
        source: 'trend',
        dataset: 'sales',
        appliesTo: ['p'],
      },
    ] satisfies IntervalFilter[],
  },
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
  args: { state: { region: ['North', 'East'], product: ['Cobalt'] } },
});

/** While data loads: a disabled select and placeholder chips, at the loaded bar's height. */
export const Loading = Range.extend({
  args: { data: {}, loading: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('group', { name: 'Filters' })).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(canvas.getByRole('combobox')).toBeDisabled();
    await expect(canvas.getByLabelText('From')).toBeDisabled();
  },
});
