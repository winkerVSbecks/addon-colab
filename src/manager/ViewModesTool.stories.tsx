import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, userEvent, within } from 'storybook/test';

import { lightAndDark } from '../../.storybook/modes';
import { withThemedPane } from '../stories-support';
import { ViewModesButton } from './ViewModesTool';

/**
 * The toolbar's View modes button. The manager shows it only while the open story has Chromatic modes
 * (`ViewModesTool`); pressed while the story's modes are showing.
 */
const meta = {
  title: 'Addon/View modes button',
  component: ViewModesButton,
  decorators: [withThemedPane],
  parameters: { layout: 'fullscreen', chromatic: { modes: lightAndDark } },
  args: { pressed: false, count: 4, onToggle: fn() },
} satisfies Meta<typeof ViewModesButton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Off: Story = {
  play: async ({ canvasElement, args }) => {
    const button = within(canvasElement).getByRole('switch', { name: 'View modes' });
    await expect(button).toHaveAttribute('aria-checked', 'false');
    await expect(button).toHaveTextContent('Modes');
    await userEvent.click(button);
    await expect(args.onToggle).toHaveBeenCalled();
  },
};

export const On: Story = {
  args: { pressed: true },
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('switch', { name: 'View modes' });
    await expect(button).toHaveAttribute('aria-checked', 'true');
  },
};
