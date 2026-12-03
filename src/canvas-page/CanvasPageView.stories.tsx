import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, within } from 'storybook/test';

import { type CanvasFile, type CanvasView as View, createCanvasFile } from '../canvas-file';
import { withLightAndDark } from '../stories-support';
import { CanvasPageView } from './CanvasPageView';
import { CollectionPage } from './collection/CollectionPage';

const emptyCanvas = createCanvasFile({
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

function canvasWith(view: View): CanvasFile {
  return {
    ...emptyCanvas,
    view,
    items: STORIES.map((storyId, index) => ({
      id: `item_${index}`,
      storyId,
      ...(index === 1 ? { note: 'Avatar spacing looks off next to the new logo.' } : {}),
    })),
  };
}

/** No canvas server in a story: changes show at once, then report that they could not be saved. */
const offline = { emit() {}, on() {}, off() {} };

const meta = {
  title: 'Addon/Canvas page',
  component: CanvasPageView,
  decorators: [withLightAndDark],
  parameters: { layout: 'fullscreen', paneHeight: 360 },
  args: {
    state: { kind: 'ready', canvas: emptyCanvas },
    renderCanvas: (canvas) => <CollectionPage canvas={canvas} channel={offline} />,
  },
} satisfies Meta<typeof CanvasPageView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** A new canvas: the toolbar, and how to add stories. */
export const Empty: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getAllByText('Checkout review has no stories yet')).toHaveLength(2);
    await expect(page.getAllByRole('radio', { name: 'Grid' })[0]).toHaveAttribute('aria-checked', 'true');
  },
};

/** Grid: each story laid out at a desktop width and scaled down into equal cards. */
export const Grid: Story = {
  args: { state: { kind: 'ready', canvas: canvasWith('grid') } },
  parameters: { paneHeight: 560 },
};

/** Rows: one story per row at full width and full size. */
export const Rows: Story = {
  args: { state: { kind: 'ready', canvas: canvasWith('rows') } },
  parameters: { paneHeight: 560 },
};

/** Columns: stories side by side at full size, in one row that scrolls sideways. */
export const Columns: Story = {
  args: { state: { kind: 'ready', canvas: canvasWith('columns') } },
  parameters: { paneHeight: 560 },
};

/** The canvas view is not built yet; the stories stay in the file. */
export const CanvasView: Story = {
  args: { state: { kind: 'ready', canvas: canvasWith('canvas') } },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getAllByText('The canvas view is coming next')).toHaveLength(2);
  },
};

export const Loading: Story = { args: { state: { kind: 'loading' } } };

/** The canvas was deleted while open (another tab or an agent). */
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

/** A file whose name is not a canvas id, so it cannot be opened or deleted from Storybook. */
export const BadFileName: Story = {
  args: {
    state: {
      kind: 'invalid',
      fileId: 'My Board',
      errors: ['file name: "My Board" is not a canvas id (a lowercase slug such as "design-review")'],
    },
  },
};

/** The canvas server did not answer, e.g. in a static build. */
export const ServerUnavailable: Story = {
  args: { state: { kind: 'error', message: 'Timed out waiting for the canvas server (get)' } },
};
