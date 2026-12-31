import { expect, userEvent, waitFor } from 'storybook/test';
import preview from '../../../.storybook/preview';
import type { TableColumn } from '../../../docs/lld/data-table.props';
import { DataTable } from '../../components/panels/data-table';
import { PanelFrame } from '../../components/panels/panel-frame';
import { manyOrderRows, NarrowCell, orderRows, PanelCell } from '../fixtures';

const meta = preview.meta({
  title: 'Organisms/DataTable',
  component: DataTable,
  args: {
    columns: [
      { field: 'order', label: 'Order' },
      { field: 'customer', label: 'Customer' },
      {
        field: 'status',
        label: 'Status',
        badges: { Shipped: 'success', Pending: 'info', Delayed: 'warning', Cancelled: 'danger' },
      },
      { field: 'revenue', label: 'Revenue', format: '$,.2f' },
      { field: 'change', label: 'Change', format: '+,.0f', conditional: 'sign' },
    ] satisfies TableColumn[],
    rows: orderRows,
    caption: 'Orders',
    limit: 10,
  },
  decorators: [
    (Story) => (
      <PanelCell>
        <PanelFrame id="orders" title="Orders" kind="data-table" span={12}>
          <Story />
        </PanelFrame>
      </PanelCell>
    ),
  ],
});

export const Orders = meta.story({});

/** Sortable headers per the APG example: a button in the th, aria-sort on the sorted column. */
export const SortsByKeyboard = meta.story({
  play: async ({ canvas }) => {
    const revenue = canvas.getByRole('button', { name: /Revenue/ });
    revenue.focus();
    await userEvent.keyboard('{Enter}');
    await expect(canvas.getByRole('columnheader', { name: /Revenue/ })).toHaveAttribute(
      'aria-sort',
      'descending',
    );
    await userEvent.keyboard('{Enter}');
    await expect(canvas.getByRole('columnheader', { name: /Revenue/ })).toHaveAttribute(
      'aria-sort',
      'ascending',
    );
  },
});

export const SortedOnLoad = meta.story({ args: { sort: { field: 'revenue', order: 'desc' } } });

/** break-ui: 10,000 rows, shown 10 at a time until "Show all". */
export const TenThousandRows = meta.story({
  args: { rows: manyOrderRows },
  play: async ({ canvas }) => {
    await expect(canvas.getAllByRole('row')).toHaveLength(11);
    await expect(canvas.getByRole('button', { name: 'Show all 10,000 rows' })).toBeVisible();
  },
});

/**
 * "Show all" draws the rows in steps, so the click paints at once; every row still ends up in the
 * table, where find-in-page and screen readers reach it. Sorting covers all rows, not the drawn ones.
 */
export const ShowsAllRowsInSteps = meta.story({
  args: { rows: manyOrderRows.slice(0, 600) },
  play: async ({ canvas, args }) => {
    const first = args.rows[0]!.order;
    const last = args.rows.at(-1)!.order;
    const table = canvas.getByRole<HTMLTableElement>('table');
    const cells = () => [...table.tBodies[0]!.rows].map((r) => r.cells[0]!.textContent);
    // Drawing takes about 0.2 s, but 2 s and more on a busy machine; waitFor gives up after 1 s.
    const allDrawn = () => waitFor(() => expect(cells()).toHaveLength(600), { timeout: 10_000 });
    const drawn: number[] = [];
    const observer = new MutationObserver(() => drawn.push(cells().length));
    observer.observe(table, { childList: true, subtree: true });

    // A native click: userEvent runs in act(), which draws every step before anything can look.
    canvas.getByRole('button', { name: 'Show all 600 rows' }).click();
    await allDrawn();
    await expect(drawn[0]).toBeLessThan(600);
    await expect(cells().at(-1)).toBe(last);

    // Scrolled halfway, a sort keeps the scroll position and orders all 600 rows.
    const region = canvas.getByRole('region', { name: 'Orders table' });
    region.scrollTop = region.scrollHeight / 2;
    const scrolledTo = region.scrollTop;
    await userEvent.click(canvas.getByRole('button', { name: 'Order' }));
    await userEvent.click(canvas.getByRole('button', { name: 'Order' }));
    await expect(cells()[0]).toBe(last);
    await allDrawn();
    await expect(cells().at(-1)).toBe(first);
    await expect(region.scrollTop).toBe(scrolledTo);

    observer.disconnect();
    await userEvent.click(canvas.getByRole('button', { name: 'Show first 10' }));
    await expect(cells()).toHaveLength(10);
  },
});

export const NoRows = meta.story({ args: { rows: [] } });

/** break-ui: a narrow cell scrolls inside a focusable region. */
export const Narrow = meta.story({
  decorators: [(Story) => <NarrowCell>{Story()}</NarrowCell>],
});

/** break-ui: right-to-left. */
export const RightToLeft = meta.story({
  decorators: [
    (Story) => (
      <div dir="rtl">
        <Story />
      </div>
    ),
  ],
});

/** break-ui: missing values. */
export const MissingValues = meta.story({
  args: { rows: orderRows.map((r, i) => (i % 3 ? r : { ...r, revenue: null, status: '' })) },
});
