import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test';

import { withLightAndDark } from '../../stories-support';
import { CollectionToolbar } from './CollectionToolbar';
import { toolbarGlobals } from './globals';

/** A project's toolbar globals, as in Storybook's docs: a theme and a locale. */
const globals = toolbarGlobals({
  theme: {
    description: 'Global theme for components',
    toolbar: {
      title: 'Theme',
      icon: 'paintbrush',
      items: [
        { value: 'light', title: 'Light', icon: 'sun' },
        { value: 'dark', title: 'Dark', icon: 'moon' },
      ],
      dynamicTitle: true,
    },
  },
  locale: {
    description: 'Internationalization locale',
    toolbar: {
      icon: 'globe',
      items: [
        { value: 'en', title: 'English', right: '🇺🇸' },
        { value: 'fr', title: 'Français', right: '🇫🇷' },
      ],
      dynamicTitle: true,
    },
  },
});

const meta = {
  title: 'Addon/Collection page/Toolbar',
  component: CollectionToolbar,
  decorators: [withLightAndDark],
  render: (args) => (
    <div style={{ width: 900 }}>
      <CollectionToolbar {...args} />
    </div>
  ),
  args: {
    name: 'Checkout review',
    count: 6,
    onArrange: fn(),
    onCommentingChange: fn(),
    onThreadListChange: fn(),
    globals,
    globalValues: { theme: 'light', locale: 'en' },
    onGlobalChange: fn(),
  },
} satisfies Meta<typeof CollectionToolbar>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * Storybook's toolbar is hidden on collection pages, so the project's toolbar globals (theme, locale, …)
 * are here, before Arrange: one menu each, showing the selected value, as in Storybook's toolbar.
 */
export const Globals: Story = {
  play: async ({ canvasElement }) => {
    const bar = within(canvasElement.querySelector<HTMLElement>('[data-colab-collection-toolbar]')!);
    const [theme] = bar.getAllByRole('button', { name: /^Global theme for components/ });
    await expect(theme).toHaveTextContent('Light');
    await expect(bar.getAllByRole('button', { name: /^Internationalization locale/ })[0]).toHaveTextContent('English');
  },
};

/** Choosing a value sets that global for the whole Storybook. */
export const ChooseAGlobal: Story = {
  play: async ({ canvasElement, args }) => {
    const bar = within(canvasElement.querySelector<HTMLElement>('[data-colab-collection-toolbar]')!);
    await userEvent.click(bar.getAllByRole('button', { name: /^Global theme for components/ })[0]!);
    await userEvent.click(await screen.findByRole('option', { name: /Dark/ }));
    await waitFor(() => expect(args.onGlobalChange).toHaveBeenCalledWith('theme', 'dark'));
  },
};

/** A project without toolbar globals: no menus and no extra divider. */
export const NoGlobals: Story = {
  args: { globals: [], globalValues: {} },
  play: async ({ canvasElement }) => {
    await expect(canvasElement.querySelectorAll('[data-colab-global]')).toHaveLength(0);
  },
};

/**
 * Comments and the thread sidebar have a button each: here pins show and the sidebar is closed. Pressing
 * one says nothing about the other.
 */
export const CommentsWithoutTheSidebar: Story = {
  name: 'Comments without the sidebar',
  // Narrow enough for the buttons to be inside each pane.
  render: (args) => (
    <div style={{ width: 540 }}>
      <CollectionToolbar {...args} />
    </div>
  ),
  args: { commenting: true, threadList: false, openThreads: 3, globals: [], globalValues: {} },
  play: async ({ canvasElement, args }) => {
    const bar = within(canvasElement.querySelector<HTMLElement>('[data-colab-collection-toolbar]')!);
    await expect(bar.getAllByRole('switch', { name: /^Comments/ })[0]).toHaveAttribute('aria-checked', 'true');
    const sidebar = bar.getAllByRole('switch', { name: 'Thread sidebar' })[0]!;
    await expect(sidebar).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(sidebar);
    await expect(args.onThreadListChange).toHaveBeenCalledWith(true);
    await expect(args.onCommentingChange).not.toHaveBeenCalled();
  },
};
