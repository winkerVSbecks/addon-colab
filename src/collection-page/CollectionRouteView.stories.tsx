import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { type CollectionFile, type CollectionView as View, createCollectionFile } from '../collection-file';
import { withLightAndDark } from '../stories-support';
import { CollectionRouteView } from './CollectionRouteView';
import { CollectionPage } from './collection/CollectionPage';

const emptyCollection = createCollectionFile({
  id: 'checkout-review',
  name: 'Checkout review',
  now: new Date('2026-11-25T09:00:00Z'),
});

const STORIES = [
  'example-button--primary',
  'example-header--logged-in',
  'example-page--logged-out',
  'example-button--secondary',
  'example-header--logged-out',
];

function collectionWith(view: View): CollectionFile {
  return {
    ...emptyCollection,
    view,
    items: STORIES.map((storyId, index) => ({
      id: `item_${index}`,
      storyId,
      ...(index === 1 ? { note: 'Avatar spacing looks off next to the new logo.' } : {}),
    })),
  };
}

/** No collection server in a story: changes show at once, then report that they could not be saved. */
const offline = { emit() {}, on() {}, off() {} };

const meta = {
  title: 'Addon/Collection page',
  component: CollectionRouteView,
  decorators: [withLightAndDark],
  parameters: { layout: 'fullscreen', paneHeight: 360 },
  args: {
    state: { kind: 'ready', collection: emptyCollection },
    renderCollection: (collection) => <CollectionPage collection={collection} channel={offline} />,
  },
} satisfies Meta<typeof CollectionRouteView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A new collection: the toolbar, and how to add stories. */
export const Empty: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getAllByText('Checkout review has no stories yet')).toHaveLength(2);
    await expect(page.getAllByRole('radio', { name: 'Grid' })[0]).toHaveAttribute('aria-checked', 'true');
  },
};

/** Grid: each story laid out at a desktop width and scaled down into equal cards. */
export const Grid: Story = {
  args: { state: { kind: 'ready', collection: collectionWith('grid') } },
  parameters: { paneHeight: 560 },
};

/** Rows: one story per row at full width and full size. */
export const Rows: Story = {
  args: { state: { kind: 'ready', collection: collectionWith('rows') } },
  parameters: { paneHeight: 560 },
};

/** Columns: stories side by side at full size, in one row that scrolls sideways. */
export const Columns: Story = {
  args: { state: { kind: 'ready', collection: collectionWith('columns') } },
  parameters: { paneHeight: 560 },
};

export const Loading: Story = { args: { state: { kind: 'loading' } } };

/** The collection was deleted while open (another tab or an agent). */
export const Deleted: Story = { args: { state: { kind: 'missing', fileId: 'checkout-review' } } };

/** The file exists but does not validate. */
export const InvalidFile: Story = {
  args: {
    state: {
      kind: 'invalid',
      fileId: 'broken',
      errors: [
        'frames[0].width: expected a positive number',
        'comments[2].resolvedAt: required when status is "resolved"',
      ],
    },
  },
};

/** A file whose name is not a collection id, so it cannot be opened or deleted from Storybook. */
export const BadFileName: Story = {
  args: {
    state: {
      kind: 'invalid',
      fileId: 'My Board',
      errors: ['file name: "My Board" is not a collection id (a lowercase slug such as "design-review")'],
    },
  },
};

/** The collection server did not answer, e.g. in a static build. */
export const ServerUnavailable: Story = {
  args: { state: { kind: 'error', message: 'Timed out waiting for the collection server (get)' } },
};
