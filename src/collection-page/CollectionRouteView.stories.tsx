import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, userEvent, waitFor, within } from 'storybook/test';

import { COLLECTION_REQUEST, COLLECTION_RESPONSE, decodeCollectionMessage, encodeCollectionMessage } from '../channel';
import { type CollectionFile, type CollectionView as View, createCollectionFile } from '../collection-file';
import { lightAndDark } from '../../.storybook/modes';
import { withThemedPane } from '../stories-support';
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

/** Requests that change the collection: everything but reads and the page's reports. */
const writes = () => requests.filter((op) => !['list', 'get'].includes(op) && !op.startsWith('report'));

const meta = {
  title: 'Addon/Collection page',
  component: CollectionRouteView,
  decorators: [withThemedPane],
  parameters: { layout: 'fullscreen', paneHeight: 360, chromatic: { modes: lightAndDark } },
  args: {
    state: { kind: 'ready', collection: emptyCollection },
    renderCollection: (collection) => <CollectionPage collection={collection} channel={offline} />,
  },
} satisfies Meta<typeof CollectionRouteView>;

export default meta;
type Story = StoryObj<typeof meta>;

/**
 * No two stories overlap, once every one has a place and the layout has caught up with their measured
 * sizes (a frame grows as its story loads, and the stories below move down a frame later).
 */
async function expectPlacedApart(root: HTMLElement, count: number) {
  const items = [...root.querySelectorAll<HTMLElement>('[data-colab-item]')];
  await expect(items).toHaveLength(count);
  await waitFor(() => expect(items.every((item) => item.dataset.colabPosition)).toBe(true));
  await waitFor(
    () => {
      const boxes = items.map((item) => item.getBoundingClientRect());
      const overlap = boxes.some((a, i) =>
        boxes.some((b, j) => i < j && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom),
      );
      return expect(overlap).toBe(false);
    },
    { timeout: 5000 },
  );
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
    await expect(page.getAllByText('Checkout review has no stories yet')).toHaveLength(1);
    const button = page.getAllByRole('button', { name: 'Arrange stories' })[0]!;
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(page.getAllByRole('region', { name: /on a canvas/ })).toHaveLength(1);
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

/**
 * Stories with Chromatic modes (`parameters.chromatic.modes`; see `.storybook/modes.ts`): Button ›
 * Themed has four (light and dark, mobile and desktop), Header › Themed one (dark), Button › Secondary
 * none.
 */
const MODE_STORIES = ['example-button--themed', 'example-header--themed', 'example-button--secondary'];

function modesCollection(view: View, id = 'modes-review'): CollectionFile {
  return {
    ...emptyCollection,
    id,
    name: 'Modes review',
    view,
    items: MODE_STORIES.map((storyId, index) => ({
      id: `item_${index}`,
      storyId,
      ...(index === 0 ? { note: 'Check the label contrast in dark.' } : {}),
    })),
  };
}

/** The mode frames each item shows, by item id, in one pane. */
function modeFramesOf(pane: HTMLElement) {
  const frames = (id: string) =>
    [...pane.querySelectorAll<HTMLElement>(`[data-colab-item="${id}"] [data-story-frame-mode]`)].map(
      (frame) => frame.dataset.storyFrameMode,
    );
  return { button: frames('item_0'), header: frames('item_1'), plain: frames('item_2') };
}

/**
 * In a pane: each story with modes is a group with its title once and a frame per mode, labelled with
 * the mode's name, in the story's order; a story without modes is one frame. Each mode frame loads
 * with its mode's globals and viewport.
 */
async function expectModeFrames(canvasElement: HTMLElement) {
  const pane = canvasElement.querySelector<HTMLElement>('[data-theme]')!;
  // Each story's modes load on their own: wait for all of them.
  await waitFor(
    () =>
      expect(modeFramesOf(pane)).toEqual({
        button: ['light mobile', 'dark mobile', 'light desktop', 'dark desktop'],
        header: ['dark'],
        plain: [],
      }),
    { timeout: 5000 },
  );
  const group = pane.querySelector<HTMLElement>('[data-colab-item="item_0"]')!;
  await expect(group.querySelectorAll('[data-colab-group-header] [data-story-frame-title]')).toHaveLength(1);
  await expect(group.querySelector('[data-colab-mode-count]')).toHaveTextContent('4 modes');
  await expect(pane.querySelector('[data-colab-item="item_2"] [data-story-frame]')).not.toBeNull();
  const toggle = within(pane).getByRole('switch', { name: 'Modes' });
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  // The dark mobile frame loads at Small mobile, with its theme and background globals.
  await waitFor(() =>
    expect(group.querySelector('[data-colab-mode="dark mobile"] iframe')?.getAttribute('src')).toMatch(
      /globals=theme%3Adark%3Bbackgrounds\.value%3Adark%3Bviewport\.value%3Amobile1/,
    ),
  );
}

/** No two stories overlap, and each story's mode frames sit inside its own group, side by side. */
async function expectGroupsApart(canvasElement: HTMLElement) {
  const pane = canvasElement.querySelector<HTMLElement>('[data-theme]')!;
  const root = pane.querySelector<HTMLElement>('[data-colab-canvas]')!;
  const items = await expectPlacedApart(root, MODE_STORIES.length);
  const group = items[0]!.getBoundingClientRect();
  const modes = [...items[0]!.querySelectorAll('[data-colab-mode]')].map((mode) => mode.getBoundingClientRect());
  await expect(modes.every((mode) => mode.left >= group.left && mode.right <= group.right + 0.5)).toBe(true);
  await expect(new Set(modes.map((mode) => Math.round(mode.top))).size).toBe(1);
  return items;
}

/**
 * Laid out as a grid (no positions), with modes: each story with modes is one unit on the canvas, its
 * title once and its mode frames side by side; the grid makes room for the whole group.
 */
export const ModesGrid: Story = {
  name: 'Modes, grid',
  args: { state: { kind: 'ready', collection: modesCollection('grid') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    await expectModeFrames(canvasElement);
    await expectGroupsApart(canvasElement);
  },
};

/** Laid out as rows, with modes: one unit under the other, left edges aligned. */
export const ModesRows: Story = {
  name: 'Modes, rows',
  args: { state: { kind: 'ready', collection: modesCollection('rows', 'modes-review-rows') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    await expectModeFrames(canvasElement);
    const items = await expectGroupsApart(canvasElement);
    await waitFor(() => expect(new Set(items.map((item) => positionOf(item)[0])).size).toBe(1));
  },
};

/** Laid out as columns, with modes: units side by side, tops aligned. */
export const ModesColumns: Story = {
  name: 'Modes, columns',
  args: { state: { kind: 'ready', collection: modesCollection('columns', 'modes-review-columns') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    await expectModeFrames(canvasElement);
    const items = await expectGroupsApart(canvasElement);
    await waitFor(() => expect(new Set(items.map((item) => positionOf(item)[1])).size).toBe(1));
  },
};

/** Placed, with modes: a group sits at its item's position, its frames side by side. */
export const ModesPlaced: Story = {
  name: 'Modes, placed',
  args: {
    state: {
      kind: 'ready',
      collection: {
        ...modesCollection('grid', 'modes-review-placed'),
        items: modesCollection('grid').items.map((item, index) => ({
          ...item,
          position: [
            { x: 0, y: 0 },
            { x: 0, y: 1200 },
            { x: 900, y: 1200 },
          ][index],
        })),
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    await expectModeFrames(canvasElement);
    const items = await expectGroupsApart(canvasElement);
    await expect(items.map(positionOf)).toEqual([
      [0, 0],
      [0, 1200],
      [900, 1200],
    ]);
  },
};

/**
 * Modes turned off with the toolbar's Modes toggle (remembered for the collection in this browser):
 * every story shows once. Pressing it again shows the modes.
 */
export const ModesHidden: Story = {
  name: 'Modes, hidden',
  beforeEach: () => {
    localStorage.setItem('addon-colab/modes-hidden/modes-review-hidden', 'hidden');
    return () => localStorage.removeItem('addon-colab/modes-hidden/modes-review-hidden');
  },
  args: { state: { kind: 'ready', collection: modesCollection('grid', 'modes-review-hidden') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const pane = canvasElement.querySelector<HTMLElement>('[data-theme]')!;
    const toggle = await within(pane).findByRole('switch', { name: 'Modes' }, { timeout: 5000 });
    await expect(toggle).toHaveAttribute('aria-checked', 'false');
    await expect(modeFramesOf(pane)).toEqual({ button: [], header: [], plain: [] });
    await expect(pane.querySelectorAll('[data-story-frame]')).toHaveLength(MODE_STORIES.length);
  },
};

/** An item can narrow a story's modes (`modes: [...]`) or turn them off (`modes: false`). */
export const ModesNarrowed: Story = {
  name: 'Modes, narrowed per story',
  args: {
    state: {
      kind: 'ready',
      collection: {
        ...modesCollection('columns', 'modes-review-narrowed'),
        items: [
          { id: 'item_0', storyId: 'example-button--themed', modes: ['dark desktop', 'dark mobile'] },
          { id: 'item_1', storyId: 'example-header--themed', modes: false },
          { id: 'item_2', storyId: 'example-button--secondary' },
        ],
      },
    },
  },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const pane = canvasElement.querySelector<HTMLElement>('[data-theme]')!;
    await waitFor(() => expect(modeFramesOf(pane).button).toHaveLength(2), { timeout: 5000 });
    await expect(modeFramesOf(pane)).toEqual({ button: ['dark mobile', 'dark desktop'], header: [], plain: [] });
  },
};
