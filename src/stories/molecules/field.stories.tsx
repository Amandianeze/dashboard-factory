import { useState } from 'react';
import { expect, userEvent, waitFor } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { Field } from '../../components/ui/field';
import { Input, inputClasses } from '../../components/ui/input';

const meta = preview.meta({
  title: 'Molecules/Field',
  component: Field,
  args: {
    id: 'email',
    label: 'Email',
    help: 'We send the weekly report here.',
    children: <Input type="email" placeholder="name@example.com" />,
  },
  decorators: [(Story) => <div className="w-(--layout-card-min-width)">{Story()}</div>],
});

/** The control is named by the label and described by the help text. */
export const Default = meta.story({
  play: async ({ canvas }) => {
    const input = canvas.getByRole('textbox', { name: 'Email' });
    await expect(input).toHaveAccessibleDescription('We send the weekly report here.');
  },
});

export const Required = meta.story({
  args: { required: true },
  play: async ({ canvas }) => {
    const input = canvas.getByRole('textbox', { name: 'Email (required)' });
    await expect(input).toHaveAttribute('aria-required', 'true');
  },
});

/** describedby lists the help, then the error; the control is aria-invalid. */
export const WithError = meta.story({
  args: {
    error: 'Enter an email address like name@example.com.',
    children: <Input type="email" defaultValue="ada@" />,
  },
  play: async ({ canvas }) => {
    const input = canvas.getByRole('textbox', { name: 'Email' });
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(input).toHaveAttribute('aria-describedby', 'email-help email-error');
    await expect(input).toHaveAccessibleDescription(
      'We send the weekly report here. Enter an email address like name@example.com.',
    );
  },
});

export const Disabled = meta.story({
  args: { children: <Input type="email" defaultValue="ada@example.com" disabled /> },
});

/** Field wires any control, here a native select styled with the Input box (`inputClasses`). */
export const WithSelect = meta.story({
  args: {
    id: 'region',
    label: 'Region',
    help: 'Reports cover this region only.',
    children: (
      <select defaultValue="North" className={inputClasses}>
        <option>North</option>
        <option>South</option>
      </select>
    ),
  },
  play: async ({ canvas }) => {
    const select = canvas.getByRole('combobox', { name: 'Region' });
    await expect(select).toHaveAccessibleDescription('Reports cover this region only.');
    // A select matches :read-only; it must still get the control border (3:1), not the faint one.
    const probe = document.createElement('div');
    probe.style.borderTopColor = 'var(--input-border-default)';
    select.after(probe);
    const want = getComputedStyle(probe).borderTopColor;
    probe.remove();
    await expect(getComputedStyle(select).borderTopColor).toBe(want);
  },
});

function ValidatedEmail() {
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();
  return (
    <Field id="email" label="Email" required help="We send the weekly report here." error={error}>
      <Input
        type="email"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        onBlur={() =>
          setError(
            /^\S+@\S+\.\S+$/.test(value)
              ? undefined
              : 'Enter an email address like name@example.com.',
          )
        }
      />
    </Field>
  );
}

/** The error appears on blur, in a polite live region that was already in the page. */
export const ErrorOnBlur = meta.story({
  render: () => <ValidatedEmail />,
  play: async ({ canvas, canvasElement }) => {
    const live = canvasElement.querySelector('[aria-live="polite"]');
    await expect(live).toBeEmptyDOMElement();
    const input = canvas.getByRole('textbox', { name: 'Email (required)' });
    await userEvent.type(input, 'ada@');
    await userEvent.tab();
    await waitFor(() => expect(live).toHaveTextContent('Enter an email address'));
    await expect(input).toHaveAttribute('aria-invalid', 'true');
  },
});
