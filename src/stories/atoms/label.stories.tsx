import { expect } from 'storybook/test';
import preview from '../../../.storybook/preview';
import { Label } from '../../components/ui/label';

const meta = preview.meta({
  title: 'Atoms/Label',
  component: Label,
  args: { htmlFor: 'email', children: 'Email' },
  decorators: [
    (Story) => (
      <div className="flex flex-col gap-(--field-gap)">
        <Story />
        <input id="email" />
      </div>
    ),
  ],
});

/** The label names its control. */
export const Default = meta.story({
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('textbox', { name: 'Email' })).toBeInTheDocument();
  },
});

/** "(required)" is text, so it is read out and doesn't rely on an asterisk. */
export const Required = meta.story({
  args: { required: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('textbox', { name: 'Email (required)' })).toBeInTheDocument();
  },
});

export const Disabled = meta.story({ args: { disabled: true } });
