import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { styled } from 'storybook/theming/emotion';
import { expect, fn, within } from 'storybook/test';

import type { CollectionListing } from '../channel';
import { withLightAndDark } from '../stories-support';
import { AddToCollectionMenu } from './AddToCollectionMenu';

const listing: CollectionListing = {
  collections: [
    {
      id: 'checkout-review',
      name: 'Checkout review',
      createdAt: '2026-11-20T10:00:00.000Z',
      updatedAt: '2026-11-25T09:30:00.000Z',
      view: 'grid',
      itemCount: 6,
      threadCount: 9,
      openThreadCount: 4,
    },
    {
      id: 'design-review',
      name: 'Design review',
      createdAt: '2026-11-21T10:00:00.000Z',
      updatedAt: '2026-11-24T15:00:00.000Z',
      view: 'grid',
      itemCount: 1,
      threadCount: 0,
      openThreadCount: 0,
    },
  ],
  invalid: [],
};

/** Looks like the popover the toolbar button opens. */
const Popover = styled.div(({ theme }) => ({
  display: 'inline-block',
  margin: 16,
  background: theme.base === 'dark' ? theme.background.content : theme.color.lightest,
  border: `1px solid ${theme.appBorderColor}`,
  borderRadius: theme.appBorderRadius + 2,
  boxShadow: '0 5px 15px 0 rgba(0, 0, 0, 0.1)',
  fontSize: theme.typography.size.s2,
}));

const meta = {
  title: 'Addon/Add to collection menu',
  component: AddToCollectionMenu,
  decorators: [
    (Story) => (
      <Popover>
        <Story />
      </Popover>
    ),
    withLightAndDark,
  ],
  args: {
    listing: { status: 'ready', listing },
    onAdd: fn(),
    onNew: fn(),
  },
} satisfies Meta<typeof AddToCollectionMenu>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Pick a collection to add the open story to, or start a new one with it. */
export const List: Story = {};

/** A new project: "New collection…" creates one with the story in it, in one step. */
export const NoCollections: Story = {
  args: { listing: { status: 'ready', listing: { collections: [], invalid: [] } } },
  play: async ({ canvasElement, args }) => {
    const [light] = within(canvasElement).getAllByRole('button', { name: 'New collection…' });
    await expect(light).toBeEnabled();
    light!.click();
    await expect(args.onNew).toHaveBeenCalledOnce();
  },
};

export const Loading: Story = { args: { listing: { status: 'loading' } } };

/** In a static build, or when the dev server has stopped: nothing can be created. */
export const ServerUnavailable: Story = {
  args: { listing: { status: 'error', message: 'Timed out waiting for the collection server (list)' } },
};
