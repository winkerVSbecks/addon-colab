import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { COLLECTION_REQUEST, COLLECTION_RESPONSE, decodeCollectionMessage, encodeCollectionMessage } from '../channel';
import { type CollectionFile, type CollectionView as View, createCollectionFile } from '../collection-file';
import { FRAME_SELECTED, type FrameSelection } from '../frame-selection';
import { withLightAndDark } from '../stories-support';
import { CANVAS_BACKGROUND_STORAGE_KEY, resetCanvasBackgroundCache } from './canvas/canvas-background';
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

/** Like `offline`, and records the operation of every request the page sends. */
const requests: string[] = [];
const recording = {
  emit(event: string, request?: { payload?: string }) {
    if (event !== COLLECTION_REQUEST || !request?.payload) return;
    const body = decodeCollectionMessage<{ op?: string }>(request.payload);
    requests.push(body?.op ?? '?');
  },
  on() {},
  off() {},
};
/**
 * Answers every request with success (and no result), like a collection server whose file change has
 * not come back yet: the page keeps showing its changes. Records each request's operation and args.
 */
const sent: { op: string; args: Record<string, unknown> }[] = [];
const answerListeners = new Set<(response: { id: string; payload: string }) => void>();
const answering = {
  emit(event: string, request?: { id: string; payload?: string }) {
    if (event !== COLLECTION_REQUEST || !request?.payload) return;
    const body = decodeCollectionMessage<{ op: string; args: Record<string, unknown> }>(request.payload);
    if (body) sent.push(body);
    const payload = encodeCollectionMessage({ success: true, result: null });
    setTimeout(() => answerListeners.forEach((listener) => listener({ id: request.id, payload })));
  },
  on(event: string, listener: (response: { id: string; payload: string }) => void) {
    if (event === COLLECTION_RESPONSE) answerListeners.add(listener);
  },
  off(event: string, listener: (response: { id: string; payload: string }) => void) {
    if (event === COLLECTION_RESPONSE) answerListeners.delete(listener);
  },
};

/** Like `offline`, and records the frame selections the page reports (`FRAME_SELECTED`). */
const selections: FrameSelection[] = [];
const selecting = {
  emit(event: string, payload?: FrameSelection) {
    if (event === FRAME_SELECTED && payload) selections.push(payload);
  },
  on() {},
  off() {},
};

/** Requests that change the collection: everything but reads and the page's reports. */
const writes = () => requests.filter((op) => !['list', 'get'].includes(op) && !op.startsWith('report'));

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

/** No two stories overlap, once every one has a place. */
async function expectPlacedApart(root: HTMLElement, count: number) {
  const items = [...root.querySelectorAll<HTMLElement>('[data-colab-item]')];
  await expect(items).toHaveLength(count);
  await waitFor(() => expect(items.every((item) => item.dataset.colabPosition)).toBe(true));
  const boxes = items.map((item) => item.getBoundingClientRect());
  const overlap = boxes.some((a, i) =>
    boxes.some((b, j) => i < j && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom),
  );
  await expect(overlap).toBe(false);
  return items;
}

const positionOf = (item: HTMLElement) => item.dataset.colabPosition!.split(',').map(Number) as [number, number];

/**
 * A new collection: the toolbar, and how to add stories. Arrange has nothing to arrange yet; the
 * canvas still pans and zooms, and a story dropped on it lands where it is dropped.
 */
export const Empty: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getAllByText('Checkout review has no stories yet')).toHaveLength(2);
    const button = page.getAllByRole('button', { name: 'Arrange stories' })[0]!;
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getAllByRole('region', { name: /on a canvas/ })).toHaveLength(2);
    // Left to right (and in Tab order): layout controls, a divider, then Comments.
    const bar = button.closest<HTMLElement>('[data-colab-collection-toolbar]')!;
    const order = [
      ...bar.querySelectorAll(
        '[data-colab-arrange-menu], [data-colab-viewport-menu], [data-colab-toolbar-divider], [data-colab-comments-toggle]',
      ),
    ].map((el) => [...el.attributes].find((attr) => attr.name.startsWith('data-colab-'))!.name);
    await expect(order).toEqual([
      'data-colab-arrange-menu',
      'data-colab-toolbar-divider',
      'data-colab-comments-toggle',
    ]);
  },
};

/**
 * A collection saved as Grid, with no positions: its stories open in wrapping rows on the canvas,
 * full size. Nothing is written until a story is moved.
 */
export const Grid: Story = {
  args: { state: { kind: 'ready', collection: collectionWith('grid') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    // The zoom floats on the canvas (bottom-right), outside the part that pans and zooms.
    const zoom = within(root).getByRole('group', { name: 'Canvas zoom' });
    await expect(zoom).toBeVisible();
    await expect(zoom.closest('[data-view="canvas"]')).toBeNull();
    const items = await expectPlacedApart(root, STORIES.length);
    await expect(positionOf(items[0]!)[1]).toBe(positionOf(items[1]!)[1]);
  },
};

/**
 * A click on a story's title selects it (here in both the light and the dark page): it is outlined, its header controls stay shown (other stories
 * show theirs only on hover or focus), and it reports the selection for the manager's URL. Delete
 * removes it, Escape deselects. A double click on the title or the Open button opens the story.
 */
export const SelectedStory: Story = {
  name: 'Selected story',
  beforeEach: () => {
    selections.length = 0;
  },
  args: {
    state: { kind: 'ready', collection: collectionWith('grid') },
    renderCollection: (collection) => <CollectionPage collection={collection} channel={selecting} />,
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const page = canvasElement.querySelector<HTMLElement>('[data-colab-collection]')!;
    const item = (id: string) => page.querySelector<HTMLElement>(`[data-colab-item="${id}"]`)!;
    const remove = (id: string) => item(id).querySelector<HTMLElement>('button[aria-label="Remove"]')!;
    await expect(getComputedStyle(remove('item_1')).opacity).toBe('0');

    await userEvent.click(item('item_1').querySelector<HTMLElement>('[data-story-frame-title]')!);
    await waitFor(() => expect(item('item_1')).toHaveAttribute('data-selected'));
    await expect(item('item_1').querySelector('[data-story-frame]')).toHaveAttribute('data-story-frame-selected');
    await expect(selections.at(-1)).toEqual({ collectionId: 'checkout-review', itemId: 'item_1' });
    await userEvent.unhover(item('item_1'));
    await waitFor(() => expect(getComputedStyle(remove('item_1')).opacity).toBe('1'));
    await expect(getComputedStyle(remove('item_2')).opacity).toBe('0');

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(item('item_1')).not.toHaveAttribute('data-selected'));
    await expect(selections.at(-1)).toEqual({ collectionId: 'checkout-review', itemId: null });

    // Selected again for the snapshot, in both the light and the dark page: each page (one per theme,
    // `withLightAndDark`) keeps its own selection.
    const pages = [...canvasElement.querySelectorAll<HTMLElement>('[data-colab-collection]')];
    await expect(pages).toHaveLength(2);
    for (const each of pages) {
      const story = each.querySelector<HTMLElement>('[data-colab-item="item_1"]')!;
      await userEvent.click(story.querySelector<HTMLElement>('[data-story-frame-title]')!);
      await userEvent.unhover(story);
      await waitFor(() => expect(story).toHaveAttribute('data-selected'));
    }
    for (const each of pages) {
      await expect(each.querySelector('[data-colab-item="item_1"]')).toHaveAttribute('data-selected');
    }
  },
};

/** A collection saved as Rows: one story under the other, left edges aligned. */
export const Rows: Story = {
  args: { state: { kind: 'ready', collection: collectionWith('rows') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const items = await expectPlacedApart(root, STORIES.length);
    await expect(new Set(items.map((item) => positionOf(item)[0])).size).toBe(1);
  },
};

/** A collection saved as Columns: side by side, tops aligned. */
export const Columns: Story = {
  args: { state: { kind: 'ready', collection: collectionWith('columns') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const items = await expectPlacedApart(root, STORIES.length);
    await expect(new Set(items.map((item) => positionOf(item)[1])).size).toBe(1);
  },
};

/**
 * Arrange: the toolbar's menu moves every story into Grid, Rows or Columns once, in their current
 * reading order, in one write that reorders the list, saves the arrangement and removes every
 * position, and zooms to fit. It is an action, not a mode: nothing in it is checked. The stories are
 * placed bottom-up (last added on top); the play function opens the menu from the keyboard, chooses
 * Rows, and the stories keep that reading order.
 */
export const Arrange: Story = {
  beforeEach: () => {
    sent.length = 0;
  },
  args: {
    renderCollection: (collection) => <CollectionPage collection={collection} channel={answering} />,
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('canvas'),
        items: collectionWith('canvas').items.map((item, index) => ({
          ...item,
          position: { x: (index % 2) * 700, y: (STORIES.length - 1 - index) * 200 },
        })),
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const page = within(root.closest('[data-colab-collection]') as HTMLElement);
    const button = page.getByRole('button', { name: 'Arrange stories' });
    button.focus();
    await userEvent.keyboard('{ArrowDown}');
    const body = within(canvasElement.ownerDocument.body);
    const menu = await body.findByRole('menu', { name: 'Arrange' });
    const options = within(menu).getAllByRole('menuitem');
    await expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining('Grid'),
      expect.stringContaining('Rows'),
      expect.stringContaining('Columns'),
    ]);
    await expect(menu.querySelector('[aria-checked]')).toBeNull();
    await waitFor(() => expect(options[0]).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    await expect(options[1]).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(body.queryByRole('menu', { name: 'Arrange' })).toBeNull());
    const readingOrder = STORIES.map((_, index) => `item_${STORIES.length - 1 - index}`);
    await expect(sent.filter((request) => request.op === 'setView')).toEqual([
      { op: 'setView', args: { id: 'checkout-review', view: 'rows', arrange: true, order: readingOrder } },
    ]);
    const items = await expectPlacedApart(root, STORIES.length);
    await waitFor(() => expect(new Set(items.map((item) => positionOf(item)[0])).size).toBe(1));
    await waitFor(() =>
      expect(
        [...items]
          .sort((a, b) => positionOf(a)[1] - positionOf(b)[1])
          .map((item) => item.getAttribute('data-colab-item')),
      ).toEqual(readingOrder),
    );
    // Enter returns focus to the button from the keyboard, which opens its tooltip. Leave the story at rest.
    await waitFor(() => expect(button).toHaveFocus());
    button.blur();
    await waitFor(() => expect(body.queryByTestId('tooltip')).toBeNull());
  },
};

/**
 * Viewports on the canvas: the collection at Tablet, one story at Small mobile. The Tablet stories
 * name their viewport in their title bar; the 320px story shows only the icon (its name stays in the
 * accessible name).
 */
export const Viewports: Story = {
  args: {
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('grid'),
        viewport: { name: 'tablet' },
        items: [
          { id: 'item_0', storyId: 'example-button--primary', viewport: { name: 'mobile1' } },
          { id: 'item_1', storyId: 'example-header--logged-in' },
          { id: 'item_2', storyId: 'example-button--secondary' },
        ],
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const item = (id: string) => canvasElement.querySelector<HTMLElement>(`[data-colab-item="${id}"]`)!;
    const name = (id: string) => item(id).querySelector<HTMLElement>('[data-colab-viewport-menu="item"] > span')!;
    await waitFor(() => expect(item('item_1').querySelector('[data-colab-viewport-menu="item"]')).not.toBeNull());
    for (const id of ['item_1', 'item_2']) {
      await expect(name(id)).toHaveTextContent('Tablet');
    }
    await expect(name('item_0')).not.toBeVisible();
    await expect(item('item_0').querySelector('[data-colab-viewport-menu="item"]')).toHaveAccessibleName(
      /Small mobile/,
    );
  },
};

/**
 * Canvas with stories placed by hand, one of them at a phone width. The title bar's grip moves a
 * story with the arrow keys (Shift for larger steps); the handle on its right edge tries it at another
 * width, in this tab only: nothing is saved, the title bar marks the temporary width, and its button
 * (or "Reset temporary widths" in the toolbar's viewport menu) puts the story back.
 */
export const CanvasPlaced: Story = {
  name: 'Canvas, placed',
  beforeEach: () => {
    requests.length = 0;
  },
  args: {
    renderCollection: (collection) => <CollectionPage collection={collection} channel={recording} />,
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('canvas'),
        items: [
          { id: 'item_0', storyId: 'example-button--primary', position: { x: 0, y: 0 } },
          {
            id: 'item_1',
            storyId: 'example-header--logged-in',
            position: { x: 0, y: 200 },
            viewport: { name: 'mobile2' },
          },
          { id: 'item_2', storyId: 'example-button--secondary', position: { x: 560, y: 0 } },
        ],
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const item = (id: string) => root.querySelector<HTMLElement>(`[data-colab-item="${id}"]`)!;
    await expect(item('item_0').dataset.colabPosition).toBe('0,0');
    await expect(item('item_2').dataset.colabPosition).toBe('560,0');

    // Arrow keys on the grip move the story, and say where it is.
    const grip = item('item_0').querySelector<HTMLElement>('[data-colab-item-grip]')!;
    grip.focus();
    await userEvent.keyboard('{ArrowRight}');
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await waitFor(() => expect(item('item_0').dataset.colabPosition).toBe('10,50'));
    await expect(grip.ownerDocument.activeElement).toBe(grip);

    // The width handle shows the story's viewport, and Page Up goes to the next larger one: a
    // temporary width, marked in the title bar, and nothing saved.
    const handle = item('item_1').querySelector<HTMLElement>('[data-colab-width-handle]')!;
    await expect(handle).toHaveAttribute('role', 'slider');
    await expect(handle.getAttribute('aria-valuetext')).toContain('414 pixels');
    await expect(item('item_1').querySelector('[data-colab-temporary-width]')).toBeNull();
    const before = writes().length;
    handle.focus();
    await userEvent.keyboard('{PageUp}');
    await waitFor(() => expect(handle.getAttribute('aria-valuetext')).toContain('834 pixels'));
    const marker = () => item('item_1').querySelector<HTMLElement>('[data-colab-temporary-width]');
    await waitFor(() => expect(marker()).toHaveAttribute('data-colab-temporary-width', '834'));
    // 834 is a viewport's width, and the story is wide enough to name it.
    await expect(marker()!.textContent).toBe('834 px · Tablet');
    await expect(writes().length).toBe(before);

    // The marker's button resets it to the saved viewport.
    await userEvent.click(within(marker()!).getByRole('button', { name: /Reset .* to its saved viewport/ }));
    await waitFor(() => expect(marker()).toBeNull());
    await expect(handle.getAttribute('aria-valuetext')).toContain('414 pixels');

    // "Reset temporary widths" in any story's viewport menu resets every story.
    handle.focus();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() => expect(marker()).toHaveAttribute('data-colab-temporary-width', '424'));
    // 424 is no viewport's width, so the marker shows only the width.
    await expect(marker()!.textContent).toBe('424 px');
    await userEvent.click(item('item_0').querySelector<HTMLElement>('[data-colab-viewport-menu="item"]')!);
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByText(/1 story has a temporary width on the canvas/)).toBeVisible();
    await userEvent.click(body.getByRole('menuitem', { name: /Reset temporary widths/ }));
    await waitFor(() => expect(marker()).toBeNull());
    await expect(handle.getAttribute('aria-valuetext')).toContain('414 pixels');
    await expect(writes().length).toBe(before);
  },
};

/**
 * A collection in a static build (`storybook build`), bundled at build time: it pans, zooms and opens
 * stories, and its threads can be read, but nothing in it can be changed, so the page offers no way to
 * (no Arrange menu, collection menu, grips, resize handles, viewport menus or Remove) and sends nothing.
 */
export const ReadOnly: Story = {
  name: 'Read-only (static build)',
  beforeEach: () => {
    requests.length = 0;
  },
  args: {
    renderCollection: (collection) => <CollectionPage collection={collection} channel={recording} readOnly />,
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('grid'),
        items: collectionWith('grid').items.map((item, index) =>
          index === 0 ? { ...item, viewport: { name: 'mobile2' } } : item,
        ),
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getAllByText('Read-only')[0]).toHaveAttribute(
      'title',
      expect.stringMatching(/deployed Storybook/),
    );
    await expect(page.queryByRole('button', { name: 'Arrange stories' })).toBeNull();
    await expect(page.queryByRole('button', { name: 'Remove' })).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-item-grip]')).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-width-handle]')).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-height-handle]')).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-corner-handle]')).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-viewport-menu]')).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-viewport-label]')).not.toBeNull();
    const [toggle] = page.getAllByRole('switch', { name: /^Comments: show threads, 0 open/ });
    await userEvent.click(toggle!);
    await waitFor(() => expect(page.getAllByText('This collection has no threads.').length).toBeGreaterThan(0));
    await expect(requests).toEqual([]);
  },
};

/**
 * The canvas background menu, after the zoom in the floating panel: "Show dots" and the colour behind
 * the stories (Theme, White, Light grey, Dark grey or Black). It is the person's own setting, kept in
 * this browser for every collection, and every canvas on the page follows it. On a fixed colour, the
 * story titles and the zoom panel use the light or dark theme that reads on it. The play function hides
 * the dots and picks Black from the keyboard and the pointer; the story starts and ends on the default.
 */
export const CanvasBackground: Story = {
  name: 'Canvas background',
  beforeEach: () => {
    localStorage.removeItem(CANVAS_BACKGROUND_STORAGE_KEY);
    resetCanvasBackgroundCache();
    return () => {
      localStorage.removeItem(CANVAS_BACKGROUND_STORAGE_KEY);
      resetCanvasBackgroundCache();
    };
  },
  args: { state: { kind: 'ready', collection: collectionWith('grid') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const canvases = [...canvasElement.querySelectorAll<HTMLElement>('[data-colab-canvas]')];
    await expect(canvases.every((canvas) => canvas.hasAttribute('data-dots'))).toBe(true);
    await expect(canvases.map((canvas) => canvas.dataset.colabCanvasFill)).toEqual(canvases.map(() => 'theme'));

    const button = within(canvases[0]!).getByRole('button', { name: 'Canvas background' });
    await expect(button).toHaveAttribute('aria-haspopup', 'menu');
    await userEvent.click(button);
    const body = within(canvasElement.ownerDocument.body);
    const dots = await body.findByRole('menuitemcheckbox', { name: 'Show dots' });
    await waitFor(() => expect(dots).toHaveFocus());
    await expect(dots).toHaveAttribute('aria-checked', 'true');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(canvases.some((canvas) => canvas.hasAttribute('data-dots'))).toBe(false));
    await expect(getComputedStyle(canvases[0]!).backgroundImage).toBe('none');

    await userEvent.click(body.getByRole('menuitemradio', { name: 'Black' }));
    await waitFor(() => expect(canvases.map((canvas) => canvas.dataset.colabCanvasFill)).toEqual(['black', 'black']));
    await expect(getComputedStyle(canvases[1]!).backgroundColor).toBe('rgb(0, 0, 0)');
    // On black, what is drawn on the canvas uses the dark theme in both pages, so it reads.
    const panels = canvases.map((canvas) => within(canvas).getByRole('group', { name: 'Canvas zoom' }));
    await expect(getComputedStyle(panels[0]!).backgroundColor).toBe(getComputedStyle(panels[1]!).backgroundColor);
    await expect(JSON.parse(localStorage.getItem(CANVAS_BACKGROUND_STORAGE_KEY)!)).toEqual({
      dots: false,
      fill: 'black',
    });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(button).toHaveAttribute('aria-expanded', 'false'));
  },
};

/**
 * Story heights on the canvas. The first story has a saved height (120px), so it scrolls inside it;
 * the second is as tall as it renders. The height handle on a story's bottom edge sets its height and
 * saves it once the keys stop (`setItemHeight`); double-click goes back to fit (null). The corner
 * handle (bottom right) does width and height in one drag.
 */
export const CanvasHeights: Story = {
  name: 'Canvas, story heights',
  beforeEach: () => {
    sent.length = 0;
  },
  args: {
    renderCollection: (collection) => <CollectionPage collection={collection} channel={answering} />,
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('canvas'),
        items: [
          { id: 'item_0', storyId: 'example-page--logged-out', position: { x: 0, y: 0 }, height: 120 },
          { id: 'item_1', storyId: 'example-button--primary', position: { x: 560, y: 0 } },
        ],
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const item = (id: string) => root.querySelector<HTMLElement>(`[data-colab-item="${id}"]`)!;
    const handle = (id: string) => item(id).querySelector<HTMLElement>('[data-colab-height-handle]')!;
    const heightWrites = () => sent.filter((request) => request.op === 'setItemHeight').map(({ args }) => args);

    await expect(handle('item_0')).toHaveAttribute('role', 'slider');
    await expect(handle('item_0')).toHaveAttribute('aria-valuenow', '120');
    await expect(item('item_0').querySelector('[data-colab-corner-handle]')).not.toBeNull();

    // Keys change the height at once and save it once they stop, in one write.
    handle('item_0').focus();
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}{ArrowDown}');
    await expect(handle('item_0')).toHaveAttribute('aria-valuenow', '180');
    await expect(item('item_0').querySelector('[data-colab-height-label]')!.textContent).toBe('180 px');
    await waitFor(() =>
      expect(heightWrites()).toEqual([{ collectionId: 'checkout-review', itemId: 'item_0', height: 180 }]),
    );

    // Double-click goes back to fit: the saved height is removed.
    await userEvent.dblClick(handle('item_0'));
    await waitFor(() =>
      expect(heightWrites().at(-1)).toEqual({ collectionId: 'checkout-review', itemId: 'item_0', height: null }),
    );
    await waitFor(() => expect(handle('item_0').getAttribute('aria-valuetext')).toContain('fits the story'));
  },
};

/**
 * Undo and redo: Cmd/Ctrl+Z undoes and Shift+Cmd/Ctrl+Z redoes moves, Arrange layouts, widths tried
 * with the width handle, heights and viewport choices. Quick arrow-key steps of one story are undone
 * together. (Corner drags and the reflow after "Apply to all stories": `pnpm check:browser undo`.)
 */
export const UndoLayout: Story = {
  name: 'Undo layout changes',
  beforeEach: () => {
    sent.length = 0;
  },
  args: {
    renderCollection: (collection) => <CollectionPage collection={collection} channel={answering} />,
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('canvas'),
        items: [
          { id: 'item_0', storyId: 'example-button--primary', position: { x: 0, y: 0 } },
          { id: 'item_1', storyId: 'example-header--logged-in', position: { x: 0, y: 200 } },
          { id: 'item_2', storyId: 'example-button--secondary', position: { x: 560, y: 0 } },
        ],
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const item = (id: string) => root.querySelector<HTMLElement>(`[data-colab-item="${id}"]`)!;
    const undo = () => userEvent.keyboard('{Meta>}z{/Meta}');
    const redo = () => userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}');

    // A move with the arrow keys, undone and redone.
    const grip = item('item_0').querySelector<HTMLElement>('[data-colab-item-grip]')!;
    grip.focus();
    await userEvent.keyboard('{ArrowRight}');
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await waitFor(() => expect(item('item_0').dataset.colabPosition).toBe('10,50'));
    await undo();
    await waitFor(() => expect(item('item_0').dataset.colabPosition).toBe('0,0'));
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByText(/Undid: Move/)).toBeVisible();
    await redo();
    await waitFor(() => expect(item('item_0').dataset.colabPosition).toBe('10,50'));
    await waitFor(() =>
      expect(sent.filter((request) => request.op === 'setItemPositions').at(-1)?.args.positions).toEqual([
        { itemId: 'item_0', position: { x: 10, y: 50 } },
      ]),
    );

    // An Arrange layout, undone: every story back where it was.
    const page = within(root.closest('[data-colab-collection]') as HTMLElement);
    await userEvent.click(page.getByRole('button', { name: 'Arrange stories' }));
    await userEvent.click(await body.findByRole('menuitem', { name: /Rows/ }));
    await waitFor(() => expect(item('item_2').dataset.colabPosition).not.toBe('560,0'));
    (canvasElement.ownerDocument.activeElement as HTMLElement | null)?.blur();
    await undo();
    await waitFor(() => expect(item('item_2').dataset.colabPosition).toBe('560,0'));
    await expect(item('item_0').dataset.colabPosition).toBe('10,50');
    await expect(item('item_1').dataset.colabPosition).toBe('0,200');

    // A width tried with the width handle, undone and redone.
    const handle = item('item_1').querySelector<HTMLElement>('[data-colab-width-handle]')!;
    const marker = () => item('item_1').querySelector<HTMLElement>('[data-colab-temporary-width]');
    handle.focus();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() => expect(marker()).not.toBeNull());
    await undo();
    await waitFor(() => expect(marker()).toBeNull());
    await redo();
    await waitFor(() => expect(marker()).not.toBeNull());
    await undo();
    await waitFor(() => expect(marker()).toBeNull());
    handle.blur();

    // A height set with the keys (saved once they stop), undone and redone. Wait for the story to
    // be measured first: until then the handle starts from an estimated height, so the height the
    // keys set (and the snapshot) would depend on how fast the story loaded.
    await waitFor(() => expect(item('item_2').querySelector('[data-colab-paint="ready"]')).not.toBeNull(), {
      timeout: 5000,
    });
    const heightHandle = item('item_2').querySelector<HTMLElement>('[data-colab-height-handle]')!;
    heightHandle.focus();
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}');
    await waitFor(() =>
      expect(sent.filter((request) => request.op === 'setItemHeight').at(-1)?.args.itemId).toBe('item_2'),
    );
    const taller = heightHandle.getAttribute('aria-valuenow');
    await expect(heightHandle.getAttribute('aria-valuetext')).not.toContain('fits the story');
    // Undo removes the saved height: the story fits its content again.
    await undo();
    await waitFor(() => expect(heightHandle.getAttribute('aria-valuetext')).toContain('fits the story'));
    await expect(sent.filter((request) => request.op === 'setItemHeight').at(-1)?.args.height).toBeNull();
    await redo();
    await waitFor(() => expect(heightHandle.getAttribute('aria-valuenow')).toBe(taller));
    heightHandle.blur();
    await waitFor(() => expect(body.queryByTestId('tooltip')).toBeNull());
  },
};

/**
 * Every story has its own viewport in the collection. "Apply to all stories" in one story's menu sets
 * the collection's viewport to that story's and clears each story's own, in one write, so every story
 * follows it. It is disabled while every story already renders at that viewport. A story's own menu
 * marks a viewport of its own and offers "Use collection viewport".
 */
export const ViewportForEveryStory: Story = {
  name: 'Viewport for every story',
  beforeEach: () => {
    sent.length = 0;
  },
  args: {
    renderCollection: (collection) => <CollectionPage collection={collection} channel={answering} />,
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('rows'),
        items: [
          { id: 'item_0', storyId: 'example-button--primary', viewport: { name: 'mobile1' } },
          { id: 'item_1', storyId: 'example-header--logged-in', viewport: { name: 'mobile2' } },
          { id: 'item_2', storyId: 'example-button--secondary', viewport: { width: 600 } },
        ],
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body);
    const item = (id: string) => canvasElement.querySelector<HTMLElement>(`[data-colab-item="${id}"]`)!;
    // A frame's iframe mounts only once the load queue gives it a slot, and again whenever its viewport
    // changes, so on a slow machine (Chromatic) it can be missing for longer than waitFor's default 1s.
    const width = (id: string) => item(id).querySelector('iframe')?.offsetWidth ?? null;
    const loads = { timeout: 10000 };
    const ids = ['item_0', 'item_1', 'item_2'];
    const itemMenu = (id: string) => item(id).querySelector<HTMLElement>('[data-colab-viewport-menu="item"]')!;
    const setViewports = () => sent.filter((request) => request.op === 'setViewport');
    const applyAll = () => body.findByRole('menuitem', { name: /Apply to all stories/ });

    await waitFor(() => expect(ids.map(width)).toEqual([320, 414, 600]), loads);
    for (const id of ids) await expect(itemMenu(id)).toHaveAttribute('data-colab-viewport-own');
    await expect(canvasElement.querySelector('[data-colab-collection-toolbar] [data-colab-viewport-menu]')).toBeNull();

    // A story chooses Tablet, then applies it to every story, in one write that clears their own viewports.
    await userEvent.click(itemMenu('item_1'));
    await userEvent.click(await body.findByRole('menuitemradio', { name: /Tablet/ }));
    await waitFor(() => expect(width('item_1')).toBe(834), loads);
    await userEvent.click(itemMenu('item_1'));
    const apply = await applyAll();
    await expect(apply).toHaveAccessibleDescription(/Every story renders at Tablet/);
    await userEvent.click(apply);
    await waitFor(() => expect(ids.map(width)).toEqual([834, 834, 834]), loads);
    for (const id of ids) await expect(itemMenu(id)).not.toHaveAttribute('data-colab-viewport-own');
    await expect(setViewports()).toEqual([
      { op: 'setViewport', args: { id: 'checkout-review', viewport: { name: 'tablet' }, applyToAll: true } },
    ]);

    // Now every story renders at Tablet: applying it again would change nothing.
    await userEvent.click(itemMenu('item_2'));
    await expect(await applyAll()).toHaveAttribute('aria-disabled', 'true');
    await expect(await applyAll()).toHaveAccessibleDescription('Every story already renders at Tablet.');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(body.queryByRole('menu', { name: 'Viewports' })).toBeNull());

    // A story's own menu still sets that story apart, and says so.
    await userEvent.click(itemMenu('item_0'));
    await userEvent.click(await body.findByRole('menuitemradio', { name: /Small mobile/ }));
    await waitFor(() => expect(width('item_0')).toBe(320), loads);
    await expect(itemMenu('item_0')).toHaveAttribute('data-colab-viewport-own');
    await expect(itemMenu('item_0')).toHaveAccessibleName(/Small mobile, its own/);
    await userEvent.click(itemMenu('item_0'));
    await expect(await body.findByText(/Its own viewport in this collection: Small mobile/)).toBeVisible();
    // "Use collection viewport" puts it back on the collection's.
    await userEvent.click(body.getByRole('menuitemradio', { name: /Use collection viewport/ }));
    await waitFor(() => expect(width('item_0')).toBe(834), loads);
    await expect(itemMenu('item_0')).not.toHaveAttribute('data-colab-viewport-own');

    // "Apply Auto to all stories" clears the collection's viewport.
    await userEvent.click(itemMenu('item_1'));
    await userEvent.click(await body.findByRole('menuitem', { name: /Apply Auto to all stories/ }));
    await waitFor(() => expect(ids.map(width)).toEqual([480, 480, 480]), loads);
    await expect(setViewports().at(-1)!.args).toMatchObject({ viewport: null, applyToAll: true });
    await userEvent.click(itemMenu('item_1'));
    await expect(await applyAll()).toHaveAttribute('aria-disabled', 'true');
    await expect(body.queryByRole('menuitem', { name: /Apply Auto/ })).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(body.queryByRole('menu', { name: 'Viewports' })).toBeNull());
    // Escape returns focus to the trigger from the keyboard, which opens its tooltip, and the frames are
    // still reloading at Auto, so it lands above or below the button. Leave the story at rest.
    await waitFor(() => expect(itemMenu('item_1')).toHaveFocus());
    itemMenu('item_1').blur();
    await waitFor(() => expect(body.queryByTestId('tooltip')).toBeNull());
  },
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
