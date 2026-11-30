import { expect, userEvent } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { Input } from '../../components/ui/input';

const meta = preview.meta({
  title: 'Atoms/Input',
  component: Input,
  // Stories name the input directly; in product UI a Field supplies the label.
  args: { 'aria-label': 'Customer email', placeholder: 'name@example.com', type: 'email' },
});

export const Default = meta.story({
  play: async ({ canvas }) => {
    const input = canvas.getByRole('textbox', { name: 'Customer email' });
    await userEvent.type(input, 'ada@example.com');
    await expect(input).toHaveValue('ada@example.com');
  },
});
export const WithValue = meta.story({ args: { defaultValue: 'ada@example.com' } });
/** Error border and aria-invalid; the message lives in Field. */
export const Invalid = meta.story({
  args: { defaultValue: 'ada@', invalid: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('textbox')).toHaveAttribute('aria-invalid', 'true');
  },
});
export const Disabled = meta.story({
  args: { defaultValue: 'ada@example.com', disabled: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('textbox')).toBeDisabled();
  },
});
export const ReadOnly = meta.story({ args: { defaultValue: 'ada@example.com', readOnly: true } });
export const Search = meta.story({
  args: { type: 'search', 'aria-label': 'Search products', placeholder: 'Search products' },
});
