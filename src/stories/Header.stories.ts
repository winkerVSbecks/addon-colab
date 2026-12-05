import type { Meta, StoryObj } from '@storybook/react-vite';
import { allModes } from '../../.storybook/modes';
import { Header } from './Header';

const meta: Meta<typeof Header> = {
  title: 'Example/Header',
  component: Header,
  parameters: {
    // More on Story layout: https://storybook.js.org/docs/react/configure/story-layout
    layout: 'fullscreen',
  },
};

export default meta;
type Story = StoryObj<typeof Header>;

export const LoggedIn: Story = {
  args: {
    user: {
      name: 'Jane Doe',
    },
  },
};

export const LoggedOut: Story = {};

/** In one Chromatic mode, dark (`.storybook/modes.ts`): a collection shows it as a single, labelled mode frame. */
export const Themed: Story = {
  args: {
    user: {
      name: 'Jane Doe',
    },
  },
  parameters: {
    chromatic: {
      modes: { dark: allModes.dark },
    },
  },
};
