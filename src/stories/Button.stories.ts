import type { Meta, StoryObj } from '@storybook/react-vite';

import { allModes } from '../../.storybook/modes';
import { Button } from './Button';
import { fn } from 'storybook/test';

// More on how to set up stories at: https://storybook.js.org/docs/react/writing-stories/introduction#default-export
const meta: Meta<typeof Button> = {
  title: 'Example/Button',
  component: Button,
  // More on argTypes: https://storybook.js.org/docs/react/api/argtypes
  argTypes: {
    backgroundColor: { control: 'color' },
  },
  args: {
    onClick: fn(),
  },
  tags: ['autodocs'],
};

export default meta;
type Story = StoryObj<typeof Button>;

// More on component templates: https://storybook.js.org/docs/react/writing-stories/introduction#using-args
export const Primary: Story = {
  // More on args: https://storybook.js.org/docs/react/writing-stories/args
  args: {
    primary: true,
    label: 'Button',
  },
};

export const Secondary: Story = {
  args: {
    label: 'Button',
  },
};

export const Large: Story = {
  args: {
    size: 'large',
    label: 'Button',
  },
};

export const Small: Story = {
  args: {
    size: 'small',
    label: 'Button',
  },
};

/**
 * In four Chromatic modes (light and dark, at mobile and desktop widths; see `.storybook/modes.ts`).
 * A collection shows it as one frame per mode.
 */
export const Themed: Story = {
  args: {
    primary: true,
    label: 'Button',
  },
  parameters: {
    chromatic: {
      modes: {
        'light mobile': allModes['light mobile'],
        'dark mobile': allModes['dark mobile'],
        'light desktop': allModes['light desktop'],
        'dark desktop': allModes['dark desktop'],
      },
    },
  },
};
