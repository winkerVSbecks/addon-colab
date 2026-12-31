import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { COLLECTION_REQUEST, COLLECTION_RESPONSE, decodeCollectionMessage, encodeCollectionMessage } from '../channel';
import { type CollectionFile, type CollectionView as View, createCollectionFile } from '../collection-file';
import { FRAME_SELECTED, type FrameSelection } from '../frame-selection';
import { MediaQuery, OwnMobile } from '../../scripts/fixtures/Viewports.stories';
import { ownViewportsFrom, withLightAndDark } from '../stories-support';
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

/** Frames load through a queue, so on a slow machine (Chromatic) they can take longer than waitFor's default 1s. */
const LOADS = { timeout: 10000 };

/** Waits until a story has rendered in its frame. */
const expectRendered = (item: HTMLElement) =>
  waitFor(() => {
    expect(item.querySelector('[data-story-frame]')).toHaveAttribute('data-story-frame-status', 'ready');
    expect(item.querySelector('iframe')?.contentDocument?.querySelector('#storybook-root > *')).toBeTruthy();
  }, LOADS);

/** Presses a handle. `by` moves the pointer this far from the press, in screen px; `release` ends the drag. */
async function pressHandle(handle: HTMLElement) {
  const box = handle.getBoundingClientRect();
  const from = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
  const user = userEvent.setup();
  await user.pointer({ target: handle, coords: from, keys: '[MouseLeft>]' });
  return {
    user,
    by: (dx: number, dy: number) =>
      user.pointer({ target: handle, coords: { clientX: from.clientX + dx, clientY: from.clientY + dy } }),
    release: () => user.pointer({ target: handle, keys: '[/MouseLeft]' }),
  };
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
    // Left to right (and in Tab order): layout controls, a divider, then Comments and the thread sidebar.
    const bar = button.closest<HTMLElement>('[data-colab-collection-toolbar]')!;
    const order = [
      ...bar.querySelectorAll(
        '[data-colab-arrange-menu], [data-colab-viewport-menu], [data-colab-toolbar-divider], [data-colab-comments-toggle], [data-colab-thread-list-toggle]',
      ),
    ].map((el) => [...el.attributes].find((attr) => attr.name.startsWith('data-colab-'))!.name);
    await expect(order).toEqual([
      'data-colab-arrange-menu',
      'data-colab-toolbar-divider',
      'data-colab-comments-toggle',
      'data-colab-thread-list-toggle',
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
    // The zoom floats on the canvas (bottom centre), outside the part that pans and zooms.
    const zoom = within(root).getByRole('group', { name: 'Canvas zoom' });
    await expect(zoom).toBeVisible();
    await expect(zoom.closest('[data-view="canvas"]')).toBeNull();
    const items = await expectPlacedApart(root, STORIES.length);
    await expect(positionOf(items[0]!)[1]).toBe(positionOf(items[1]!)[1]);
    // 480px wide plus the frame's border, whatever the zoom: never scaled into cards.
    await expect(items.map((item) => item.offsetWidth)).toEqual(items.map(() => 482));
  },
};

/**
 * The zoom panel floats at the canvas's bottom edge, in the middle. It keeps its place and size as the canvas
 * zooms and pans, and the toolbar's buttons keep theirs. It fades out only while the label of a story
 * being resized is under it.
 */
export const ZoomPanel: Story = {
  name: 'Zoom panel',
  args: { state: { kind: 'ready', collection: collectionWith('grid') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const toolbar = root.closest('[data-colab-collection]')!.querySelector('[data-colab-collection-toolbar]')!;
    const panel = within(root).getByRole('group', { name: 'Canvas zoom' });
    const zoom = (name: string) => panel.querySelector<HTMLElement>(`[data-colab-zoom="${name}"]`)!;
    const places = () =>
      JSON.stringify([panel, ...toolbar.querySelectorAll('button')].map((el) => el.getBoundingClientRect()));

    // Loaded first: a story takes its own height once it has, which moves its handle and so the label below.
    for (const item of root.querySelectorAll<HTMLElement>('[data-colab-item]')) await expectRendered(item);

    const area = root.getBoundingClientRect();
    const corner = panel.getBoundingClientRect();
    await expect(Math.abs(corner.left - area.left - (area.right - corner.right))).toBeLessThanOrEqual(1);
    await expect(Math.abs(area.bottom - corner.bottom - 8)).toBeLessThanOrEqual(1);

    const before = places();
    for (const name of ['reset', 'in', 'out', 'out']) await userEvent.click(zoom(name));
    root.focus();
    await userEvent.keyboard('{ArrowDown}{ArrowRight}');
    await expect(places()).toBe(before);

    // A width label away from the panel leaves it shown. Held drags, not keys: the label then stays
    // until the release, where a key's label goes by itself after a moment.
    await userEvent.click(zoom('reset'));
    const handle = root.querySelector<HTMLElement>('[data-colab-item="item_0"] [data-colab-width-handle]')!;
    const label = () => root.querySelector('[data-colab-width-label]');
    const away = await pressHandle(handle);
    await away.by(10, 0);
    await waitFor(() => expect(label()).not.toBeNull());
    await expect(panel).not.toHaveAttribute('data-colab-covered');
    await away.release();
    await waitFor(() => expect(label()).toBeNull());

    // Panned so that the handle, and so its label, is at the panel, which makes way until the label goes.
    const from = handle.getBoundingClientRect();
    const detail = {
      dx: from.right + 4 - (corner.left + 20),
      dy: from.top + from.height / 2 - (corner.top + corner.height / 2),
    };
    root.dispatchEvent(new CustomEvent('colab-pan-by', { detail }));
    const under = await pressHandle(handle);
    await under.by(-10, 0);
    await waitFor(() => expect(label()).not.toBeNull());
    await waitFor(() => expect(panel).toHaveAttribute('data-colab-covered'));
    await under.release();
    await waitFor(() => expect(label()).toBeNull());
    await waitFor(() => expect(panel).not.toHaveAttribute('data-colab-covered'));
    handle.blur();
    await userEvent.click(zoom('fit'));
    await userEvent.unhover(zoom('fit'));
  },
};

/**
 * A click on a story's title selects it (here in both the light and the dark page): it is outlined, its header controls stay shown (other stories
 * show theirs only on hover or focus), and it reports the selection for the manager's URL. Delete
 * removes it, Escape deselects. A double click on the title or the Open story action opens the story.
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
    const viewportControl = (id: string) => item(id).querySelector<HTMLElement>('span[data-story-frame-hover-only]')!;
    await expect(getComputedStyle(viewportControl('item_1')).opacity).toBe('0');

    await userEvent.click(item('item_1').querySelector<HTMLElement>('[data-story-frame-title]')!);
    await waitFor(() => expect(item('item_1')).toHaveAttribute('data-selected'));
    await expect(item('item_1').querySelector('[data-story-frame]')).toHaveAttribute('data-story-frame-selected');
    await expect(selections.at(-1)).toEqual({ collectionId: 'checkout-review', itemId: 'item_1' });
    await userEvent.unhover(item('item_1'));
    await waitFor(() => expect(getComputedStyle(viewportControl('item_1')).opacity).toBe('1'));
    await expect(getComputedStyle(viewportControl('item_2')).opacity).toBe('0');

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
 * placed bottom-up (last added on top) in a file that says Columns: they open where they were placed.
 * The play function opens the menu from the keyboard, chooses Rows, and the stories keep that reading
 * order. Choosing Rows again asks for that same order.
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
        ...collectionWith('columns'),
        items: collectionWith('columns').items.map((item, index) => ({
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
    // Placed stories keep their positions, whatever the file's arrangement.
    const placed = [...root.querySelectorAll<HTMLElement>('[data-colab-item]')];
    await waitFor(() =>
      expect(placed.map((item) => item.dataset.colabPosition)).toEqual(['0,800', '700,600', '0,400', '700,200', '0,0']),
    );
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
    // Zoomed to fit: every story is in view, at most at 100%.
    await waitFor(() => {
      const area = root.getBoundingClientRect();
      for (const item of items) {
        const box = item.getBoundingClientRect();
        expect(box.left >= area.left - 1 && box.right <= area.right + 1).toBe(true);
        expect(box.top >= area.top - 1 && box.bottom <= area.bottom + 1).toBe(true);
      }
    }, LOADS);
    await expect(
      Number(root.querySelector<HTMLElement>('[data-colab-zoom-level]')!.dataset.colabZoomLevel),
    ).toBeLessThanOrEqual(1);

    // Arranging again asks for the same order, which the server saves without writing (collection-store.test.ts).
    await waitFor(() => expect(button).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    await userEvent.click(await body.findByRole('menuitem', { name: /Rows/ }));
    await waitFor(() => expect(sent.filter((request) => request.op === 'setView')).toHaveLength(2));
    const [first, again] = sent.filter((request) => request.op === 'setView');
    await expect(again).toEqual(first);
    await waitFor(() => expect(body.queryByRole('menu', { name: 'Arrange' })).toBeNull());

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
 * Which viewport wins: a story's own in the collection, then the one its story file sets, then the
 * collection's. A story that follows the collection sees its viewport too, and media queries follow the
 * width. Choosing a viewport for one story does not reload the others.
 */
export const ViewportPrecedence: Story = {
  name: 'Viewport precedence',
  beforeEach: () =>
    ownViewportsFrom({ 'checks-viewports--own-mobile': OwnMobile, 'checks-viewports--media-query': MediaQuery }),
  args: {
    renderCollection: (collection) => <CollectionPage collection={collection} channel={answering} />,
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('grid'),
        viewport: { name: 'tablet' },
        items: [
          { id: 'own', storyId: 'checks-viewports--own-mobile' },
          { id: 'own_overridden', storyId: 'checks-viewports--own-mobile', viewport: { name: 'mobile2' } },
          { id: 'follows', storyId: 'checks-viewports--media-query' },
        ],
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const item = (id: string) => canvasElement.querySelector<HTMLElement>(`[data-colab-item="${id}"]`)!;
    const menu = (id: string) => item(id).querySelector<HTMLElement>('[data-colab-viewport-menu="item"]')!;
    await waitFor(() => expect(menu('own')).not.toBeNull());

    /** The width a story is laid out at, and the viewport global and media query it sees. */
    const seen = (id: string) => {
      const frame = item(id).querySelector('iframe')?.contentWindow;
      const query = frame?.document.querySelector('[data-mq]');
      return {
        width: frame?.innerWidth,
        viewport: frame?.document.querySelector('[data-viewport-global]')?.textContent,
        query: query && frame!.getComputedStyle(query, '::after').content.replaceAll('"', ''),
      };
    };
    const own = { width: 320, viewport: 'mobile1', query: 'narrow' };
    await waitFor(() => expect(seen('own')).toEqual(own), LOADS);
    // Its story file's `globals` still decide the global it sees (Storybook's rule); the width is the collection's.
    await waitFor(() => expect(seen('own_overridden')).toMatchObject({ width: 414, query: 'narrow' }), LOADS);
    await waitFor(() => expect(seen('follows')).toEqual({ width: 834, viewport: 'tablet', query: 'wide' }), LOADS);

    // A custom width for one story: only that story reloads.
    const others = ['own', 'own_overridden'].map((id) => item(id).querySelector('iframe')!.contentDocument);
    const body = within(canvasElement.ownerDocument.body);
    await userEvent.click(menu('follows'));
    const width = await waitFor(() => {
      const field = canvasElement.ownerDocument.querySelector<HTMLInputElement>('[data-colab-viewport-width]');
      expect(field).not.toBeNull();
      return field!;
    });
    await userEvent.clear(width);
    await userEvent.type(width, '390{Enter}');
    await waitFor(
      () => expect(seen('follows')).toEqual({ width: 390, viewport: '390-100pct', query: 'narrow' }),
      LOADS,
    );
    await expect(menu('follows')).toHaveAttribute('data-colab-viewport-label', '390px');
    await expect(['own', 'own_overridden'].map((id) => item(id).querySelector('iframe')!.contentDocument)).toEqual(
      others,
    );

    // "Use story's viewport" goes back to the one the story file sets.
    await userEvent.click(menu('own_overridden'));
    await userEvent.click(await body.findByRole('menuitemradio', { name: /Use story.s viewport/ }));
    await waitFor(() => expect(seen('own_overridden')).toEqual(own), LOADS);
    await waitFor(() => expect(body.queryByRole('menu', { name: 'Viewports' })).toBeNull());
    (canvasElement.ownerDocument.activeElement as HTMLElement | null)?.blur();
    await waitFor(() => expect(body.queryByTestId('tooltip')).toBeNull());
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

    // Dragging the handle at 50% zoom changes the width by twice the drag, and shows it beside the handle.
    // Near a viewport's width it snaps to it and names it; Alt turns that off.
    const zoomLevel = () => Number(root.querySelector<HTMLElement>('[data-colab-zoom-level]')!.dataset.colabZoomLevel);
    await userEvent.click(root.querySelector<HTMLElement>('[data-colab-zoom="reset"]')!);
    for (let i = 0; i < 3; i += 1) await userEvent.click(root.querySelector<HTMLElement>('[data-colab-zoom="out"]')!);
    await expect(zoomLevel()).toBe(0.5);
    const label = () => item('item_1').querySelector('[data-colab-width-label]')?.textContent;
    const position = item('item_1').dataset.colabPosition;
    let drag = await pressHandle(handle);
    await drag.by(50, 10);
    await waitFor(() => expect(label()).toBe('514 px'));
    await drag.by(-45, 0);
    await waitFor(() => expect(label()).toBe('320 pxSmall mobile'));
    await drag.user.keyboard('{Alt>}');
    await waitFor(() => expect(label()).toBe('324 px'));
    await drag.user.keyboard('{/Alt}');
    await waitFor(() => expect(label()).toBe('320 pxSmall mobile'));
    await drag.release();
    await waitFor(() => expect(marker()).toHaveAttribute('data-colab-temporary-width', '320'));
    await expect(item('item_1').dataset.colabPosition).toBe(position);
    // At 320px the marker leaves the viewport's name out, and nothing sticks out of the title bar.
    await expect(marker()!.textContent).toBe('320 px');
    const titleBar = item('item_1').querySelector<HTMLElement>('[data-story-frame] > header')!;
    const right = Math.max(...[...titleBar.querySelectorAll('*')].map((el) => el.getBoundingClientRect().right));
    await expect(right).toBeLessThanOrEqual(titleBar.getBoundingClientRect().right + 1);

    // Escape puts back the width from before the drag.
    drag = await pressHandle(handle);
    await drag.by(100, 0);
    await waitFor(() => expect(handle).toHaveAttribute('aria-valuenow', '520'));
    await drag.user.keyboard('{Escape}');
    await drag.release();
    await waitFor(() => expect(handle).toHaveAttribute('aria-valuenow', '320'));
    await expect(writes().length).toBe(before);
    handle.blur();
    const fitButton = root.querySelector<HTMLElement>('[data-colab-zoom="fit"]')!;
    await userEvent.click(fitButton);
    await userEvent.unhover(fitButton);
    fitButton.blur();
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
    const actions = page.getAllByRole('button', { name: 'Story actions' })[0]!;
    await userEvent.click(actions);
    const menu = await within(canvasElement.ownerDocument.body).findByRole('menu', { name: 'Story actions' });
    await expect(within(menu).getAllByRole('menuitem')).toHaveLength(1);
    await expect(within(menu).getByRole('menuitem', { name: 'Open story' })).toBeVisible();
    await userEvent.keyboard('{Escape}');
    await expect(canvasElement.querySelector('[data-colab-item-grip]')).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-width-handle]')).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-height-handle]')).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-corner-handle]')).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-viewport-menu]')).toBeNull();
    await expect(canvasElement.querySelector('[data-colab-viewport-label]')).not.toBeNull();
    const [toggle] = page.getAllByRole('switch', { name: /^Comments: show pins, 0 open/ });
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

    // Dragging the bottom edge at 100% zoom. The drags start from the stories' own heights.
    await userEvent.click(root.querySelector<HTMLElement>('[data-colab-zoom="reset"]')!);
    await expectRendered(item('item_0'));
    await expectRendered(item('item_1'));
    const now = (id: string) => Number(handle(id).getAttribute('aria-valuenow'));
    const label = (id: string) => item(id).querySelector('[data-colab-height-label]')?.textContent;
    const guides = () =>
      [...root.querySelectorAll<HTMLElement>('[data-colab-snap-guide="y"]')].map((guide) =>
        Number(guide.dataset.colabSnapPosition),
      );
    const fit = now('item_1');
    let saves = heightWrites().length;
    let drag = await pressHandle(handle('item_1'));
    await drag.by(0, 60);
    await waitFor(() => expect(label('item_1')).toBe(`${fit + 60} px`));
    await expect(heightWrites()).toHaveLength(saves);
    await drag.release();
    await waitFor(() => expect(heightWrites()).toHaveLength(saves + 1));
    await expect(heightWrites().at(-1)).toMatchObject({ itemId: 'item_1', height: fit + 60 });
    await expect(item('item_1').dataset.colabPosition).toBe('560,0');

    // Near the other story's bottom edge it snaps to it, with a guide there; Alt turns that off. Escape
    // puts the height back and saves nothing.
    const bottom = item('item_0').offsetHeight;
    const aligned = bottom - (item('item_1').offsetHeight - now('item_1'));
    saves = heightWrites().length;
    drag = await pressHandle(handle('item_1'));
    await drag.by(0, aligned - now('item_1') + 4);
    await waitFor(() => expect(now('item_1')).toBe(aligned));
    await expect(guides()).toContain(bottom);
    await drag.user.keyboard('{Alt>}');
    await waitFor(() => expect(now('item_1')).toBe(aligned + 4));
    await expect(guides()).toEqual([]);
    await drag.user.keyboard('{/Alt}');
    await waitFor(() => expect(now('item_1')).toBe(aligned));
    await drag.user.keyboard('{Escape}');
    await drag.release();
    await waitFor(() => expect(now('item_1')).toBe(fit + 60));
    await expect(heightWrites()).toHaveLength(saves);

    // Near its own height it snaps to that, labelled Fit, and released there no height is saved.
    drag = await pressHandle(handle('item_1'));
    await drag.by(0, -57);
    await waitFor(() => expect(label('item_1')).toMatch(/Fit/));
    await drag.release();
    await waitFor(() => expect(heightWrites().at(-1)).toMatchObject({ itemId: 'item_1', height: null }));

    // The corner changes both: the height is saved, the width is temporary.
    const corner = item('item_1').querySelector<HTMLElement>('[data-colab-corner-handle]')!;
    drag = await pressHandle(corner);
    await drag.by(60, 50);
    await drag.release();
    await waitFor(() => expect(heightWrites().at(-1)).toMatchObject({ itemId: 'item_1', height: fit + 50 }));
    await expect(item('item_1').querySelector('[data-colab-temporary-width]')).toHaveAttribute(
      'data-colab-temporary-width',
      '540',
    );
    await expect(sent.some((request) => request.op === 'setItemViewport')).toBe(false);
    corner.blur();
    const fitButton = root.querySelector<HTMLElement>('[data-colab-zoom="fit"]')!;
    await userEvent.click(fitButton);
    await userEvent.unhover(fitButton);
    fitButton.blur();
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
 * Sections: named groups of stories ("Loading states"), each in a box with its name above it. Without
 * positions, each section is laid out as a block of its own and the stories in none come after them.
 */
export const Sections: Story = {
  args: {
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('grid'),
        sections: [
          { id: 'section_buttons', name: 'All the buttons' },
          { id: 'section_headers', name: 'Header, logged in and out' },
        ],
        items: collectionWith('grid').items.map((item) => ({
          ...item,
          ...(item.storyId.includes('button') ? { sectionId: 'section_buttons' } : {}),
          ...(item.storyId.includes('header') ? { sectionId: 'section_headers' } : {}),
        })),
      },
    },
  },
  parameters: { paneHeight: 700 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const items = await expectPlacedApart(root, STORIES.length);
    for (const item of items) await expectRendered(item);
    const boxes = [...root.querySelectorAll<HTMLElement>('[data-colab-section]')];
    await expect(boxes).toHaveLength(2);
    // Each box is around its own two stories and touches no other.
    for (const box of boxes) {
      const area = box.getBoundingClientRect();
      const inside = items.filter((item) => {
        const rect = item.getBoundingClientRect();
        return rect.left < area.right && area.left < rect.right && rect.top < area.bottom && area.top < rect.bottom;
      });
      await expect(inside).toHaveLength(2);
    }
    await expect(within(root).getByRole('group', { name: 'Section All the buttons, 2 stories' })).toBeVisible();
  },
};

/**
 * Several sections at once: Arrange puts whole sections side by side and leaves the stories in them as
 * they are, and Shift-clicked names select sections, which then move together.
 */
export const ArrangeSections: Story = {
  name: 'Arrange sections',
  args: {
    renderCollection: (collection) => <CollectionPage collection={collection} channel={answering} />,
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('canvas'),
        id: 'arrange-sections',
        sections: [
          { id: 'section_a', name: 'Buttons' },
          { id: 'section_b', name: 'Headers' },
          { id: 'section_c', name: 'Pages' },
        ],
        items: [
          { id: 'item_0', storyId: 'example-button--primary', position: { x: 0, y: 0 }, sectionId: 'section_a' },
          { id: 'item_1', storyId: 'example-button--secondary', position: { x: 60, y: 260 }, sectionId: 'section_a' },
          { id: 'item_2', storyId: 'example-header--logged-in', position: { x: 0, y: 700 }, sectionId: 'section_b' },
          { id: 'item_3', storyId: 'example-page--logged-out', position: { x: 0, y: 1100 }, sectionId: 'section_c' },
        ],
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const page = within(root.closest('[data-colab-collection]') as HTMLElement);
    const body = within(canvasElement.ownerDocument.body);
    const ids = ['item_0', 'item_1', 'item_2', 'item_3'];
    const item = (id: string) => root.querySelector<HTMLElement>(`[data-colab-item="${id}"]`)!;
    const places = () => ids.map((id) => item(id).dataset.colabPosition);
    const name = (section: string) => within(root).getByRole('button', { name: new RegExp(`^${section}\\.`) });
    const selected = () =>
      [...root.querySelectorAll<HTMLElement>('[data-colab-section][data-selected]')].map(
        (section) => section.dataset.colabSection,
      );
    for (const id of ids) await expectRendered(item(id));
    const stacked = places();

    await userEvent.click(page.getByRole('button', { name: 'Arrange stories' }));
    const sections = within(await body.findByRole('group', { name: 'Sections' }));
    await userEvent.click(sections.getByRole('menuitem', { name: /Columns/ }));
    await waitFor(() => expect(places()).not.toEqual(stacked));
    const boxes = [...root.querySelectorAll('[data-colab-section]')].map((box) => box.getBoundingClientRect());
    await expect(new Set(boxes.map((box) => Math.round(box.top))).size).toBe(1);
    await expect(boxes[1]!.left).toBeGreaterThan(boxes[0]!.right);
    await expect(boxes[2]!.left).toBeGreaterThan(boxes[1]!.right);
    // The stories in a section keep their places in it.
    const [x0, y0] = positionOf(item('item_0'));
    await expect(positionOf(item('item_1'))).toEqual([x0! + 60, y0! + 260]);

    await userEvent.keyboard('{Meta>}z{/Meta}');
    await waitFor(() => expect(places()).toEqual(stacked));
    await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}');
    await waitFor(() => expect(places()).not.toEqual(stacked));

    // Two sections selected: the arrow keys on either name move both, and not the third.
    await userEvent.click(name('Buttons'));
    const user = userEvent.setup();
    await user.keyboard('{Shift>}');
    await user.click(name('Pages'));
    await user.keyboard('{/Shift}');
    await waitFor(() => expect(selected()).toEqual(['section_a', 'section_c']));
    const before = ids.map((id) => positionOf(item(id)));
    name('Pages').focus();
    await userEvent.keyboard('{ArrowDown}');
    await waitFor(() =>
      expect(ids.map((id) => positionOf(item(id)))).toEqual(
        before.map(([x, y], index) => (index === 2 ? [x, y] : [x, y! + 10])),
      ),
    );
    // Shift again takes one out; without Shift only the clicked one is left.
    await user.keyboard('{Shift>}');
    await user.click(name('Buttons'));
    await user.keyboard('{/Shift}');
    await waitFor(() => expect(selected()).toEqual(['section_c']));
    await user.keyboard('{Shift>}');
    await user.click(name('Buttons'));
    await user.keyboard('{/Shift}');
    await waitFor(() => expect(selected()).toEqual(['section_a', 'section_c']));
    await waitFor(() => expect(body.queryByTestId('tooltip')).toBeNull());
  },
};

/**
 * Making a section: select stories, press Shift+S (or use the toolbar's Section menu) and type a name.
 * The two chosen here have another story between them, so they move together below the rest. One undo
 * takes the section, its name and the move back.
 */
export const NewSection: Story = {
  name: 'New section',
  beforeEach: () => {
    sent.length = 0;
  },
  args: {
    renderCollection: (collection) => <CollectionPage collection={collection} channel={answering} />,
    state: {
      kind: 'ready',
      collection: {
        ...collectionWith('canvas'),
        // Its own id: the camera, which follows the new section, is kept per collection for later stories.
        id: 'new-section',
        items: [
          { id: 'item_0', storyId: 'example-button--primary', position: { x: 0, y: 0 } },
          { id: 'item_1', storyId: 'example-header--logged-in', position: { x: 560, y: 0 } },
          { id: 'item_2', storyId: 'example-button--secondary', position: { x: 1120, y: 0 } },
        ],
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const page = within(root.closest('[data-colab-collection]') as HTMLElement);
    const body = within(canvasElement.ownerDocument.body);
    const item = (id: string) => root.querySelector<HTMLElement>(`[data-colab-item="${id}"]`)!;
    const title = (id: string) => item(id).querySelector<HTMLElement>('[data-story-frame-title]')!;
    const section = () => root.querySelector<HTMLElement>('[data-colab-section]');
    const input = () => root.querySelector<HTMLInputElement>('[data-colab-section-input]');
    const lastSections = () => sent.filter((request) => request.op === 'setSections').at(-1)?.args;
    for (const id of ['item_0', 'item_1', 'item_2']) await expectRendered(item(id));

    // Nothing selected: the menu says how to select stories.
    await userEvent.click(page.getByRole('button', { name: 'Group stories in a section' }));
    await expect(await body.findByText(/Select the stories to put in a section first/)).toBeVisible();
    await userEvent.keyboard('{Escape}');

    await userEvent.click(title('item_0'));
    const user = userEvent.setup();
    await user.keyboard('{Shift>}');
    await user.click(title('item_2'));
    await user.keyboard('{/Shift}');
    await waitFor(() => expect(item('item_2')).toHaveAttribute('data-selected'));
    await userEvent.keyboard('{Shift>}S{/Shift}');
    await waitFor(() => expect(input()).toHaveFocus());
    await userEvent.keyboard('Loading states{Enter}');
    await waitFor(() => expect(section()).toHaveTextContent('Loading states'));
    await expect(lastSections()?.sections).toEqual([{ id: section()!.dataset.colabSection, name: 'Loading states' }]);
    await expect(item('item_1').dataset.colabPosition).toBe('560,0');
    await expect(positionOf(item('item_0'))[1]).toBeGreaterThan(item('item_1').offsetHeight);

    const made = [item('item_0').dataset.colabPosition, item('item_2').dataset.colabPosition];
    await userEvent.keyboard('{Meta>}z{/Meta}');
    await waitFor(() => expect(section()).toBeNull());
    await expect(item('item_0').dataset.colabPosition).toBe('0,0');
    await expect(item('item_2').dataset.colabPosition).toBe('1120,0');
    await userEvent.keyboard('{Meta>}{Shift>}z{/Shift}{/Meta}');
    await waitFor(() => expect(section()).toHaveTextContent('Loading states'));
    await expect([item('item_0').dataset.colabPosition, item('item_2').dataset.colabPosition]).toEqual(made);

    // From the menu: the third story into the section, next to the others.
    await userEvent.click(title('item_1'));
    await userEvent.click(page.getByRole('button', { name: 'Group stories in a section' }));
    await userEvent.click(await body.findByRole('menuitem', { name: 'Move to Loading states' }));
    await waitFor(() => expect(within(root).getByRole('group', { name: /Loading states, 3 stories/ })).toBeVisible());

    // A new section from the menu keeps the keyboard in its name once the menu has closed.
    await userEvent.click(page.getByRole('button', { name: 'Group stories in a section' }));
    await userEvent.click(await body.findByRole('menuitem', { name: /New section from 1 story/ }));
    await waitFor(() => expect(body.queryByRole('menu')).toBeNull());
    await new Promise((resolve) => setTimeout(resolve, 300));
    await expect(input()).toHaveFocus();
    await userEvent.keyboard('Errors{Enter}');
    await waitFor(() => expect(root.querySelectorAll('[data-colab-section]')).toHaveLength(2));

    // The name's own keys and button: arrows move the stories, the button removes only the section.
    const name = within(root).getByRole('button', { name: /^Errors\./ });
    await expect(name).toHaveFocus();
    const [x, y] = positionOf(item('item_1'));
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() => expect(positionOf(item('item_1'))).toEqual([x + 10, y]));
    await userEvent.click(within(root).getByRole('button', { name: 'Remove section Errors, keep its stories' }));
    await waitFor(() => expect(root.querySelectorAll('[data-colab-section]')).toHaveLength(1));
    await expect(positionOf(item('item_1'))).toEqual([x + 10, y]);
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
