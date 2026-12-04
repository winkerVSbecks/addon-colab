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
 * A new collection: the toolbar, and how to add stories. The play function opens the view menu from
 * the keyboard: the current view is checked and focused, the arrow keys move, and Escape closes the
 * menu with focus back on its button.
 */
export const Empty: Story = {
  play: async ({ canvasElement }) => {
    const page = within(canvasElement);
    await expect(page.getAllByText('Checkout review has no stories yet')).toHaveLength(1);
    const button = page.getByRole('button', { name: 'View: Grid' });
    // Left to right (and in Tab order): view controls, a divider, then Comment and Threads.
    const bar = button.closest<HTMLElement>('[data-colab-collection-toolbar]')!;
    const order = [
      ...bar.querySelectorAll(
        '[data-colab-view-menu], [data-colab-viewport-menu], [data-colab-toolbar-divider], [data-colab-comment-mode-toggle], [data-colab-threads-toggle]',
      ),
    ].map((el) => [...el.attributes].find((attr) => attr.name.startsWith('data-colab-'))!.name);
    await expect(order).toEqual([
      'data-colab-view-menu',
      'data-colab-viewport-menu',
      'data-colab-toolbar-divider',
      'data-colab-comment-mode-toggle',
      'data-colab-threads-toggle',
    ]);
    button.focus();
    await userEvent.keyboard('{ArrowDown}');
    const body = within(canvasElement.ownerDocument.body);
    const menu = await body.findByRole('menu', { name: 'Views' });
    const items = within(menu).getAllByRole('menuitemradio');
    await expect(items.map((item) => item.textContent)).toEqual([
      expect.stringContaining('Grid'),
      expect.stringContaining('Rows'),
      expect.stringContaining('Columns'),
      expect.stringContaining('Canvas'),
    ]);
    await expect(items[0]).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(items[0]).toHaveFocus());
    await userEvent.keyboard('{ArrowDown}');
    await expect(items[1]).toHaveFocus();
    await userEvent.keyboard('{End}');
    await expect(items[3]).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(body.queryByRole('menu', { name: 'Views' })).toBeNull());
    await waitFor(() => expect(button).toHaveFocus());
  },
};

/** Grid: each story laid out at a desktop width and scaled down into equal cards. */
export const Grid: Story = {
  args: { state: { kind: 'ready', collection: collectionWith('grid') } },
  parameters: { paneHeight: 560 },
};

/**
 * Grid with viewports: the collection at Tablet, one story at Small mobile. Each card is scaled down,
 * but the viewport menu goes by the story's own width: the Tablet stories name their viewport, and
 * only the 320px story shows just the icon.
 */
export const GridViewports: Story = {
  name: 'Grid, viewports',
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
      // The card is drawn smaller than the 834px story it holds; the name still shows.
      await expect(item(id).querySelector('[data-story-frame]')!.getBoundingClientRect().width).toBeLessThan(834);
      await expect(name(id)).toHaveTextContent('Tablet');
      await expect(name(id)).toBeVisible();
    }
    await expect(name('item_0')).not.toBeVisible();
    await expect(item('item_0').querySelector('[data-colab-viewport-menu="item"]')).toHaveAccessibleName(
      /Small mobile/,
    );
  },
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

/**
 * Canvas: stories at full size on a surface that pans and zooms. Stories without a position are laid
 * out in rows from the top-left; nothing is written until a story is moved.
 */
export const Canvas: Story = {
  args: { state: { kind: 'ready', collection: collectionWith('canvas') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector<HTMLElement>('[data-colab-canvas]')!;
    const page = within(root.closest('[data-colab-collection-view]') as HTMLElement);
    await expect(page.getByRole('button', { name: 'View: Canvas' })).toBeVisible();
    // The zoom floats on the canvas (bottom-right), outside the part that pans and zooms; the
    // toolbar has the same controls as in every other view.
    const zoom = page.getByRole('group', { name: 'Canvas zoom' });
    await expect(zoom).toBeVisible();
    await expect(root.contains(zoom)).toBe(true);
    await expect(zoom.closest('[data-view="canvas"]')).toBeNull();
    await expect(zoom.closest('[data-colab-collection-toolbar]')).toBeNull();
    const items = [...root.querySelectorAll<HTMLElement>('[data-colab-item]')];
    await expect(items).toHaveLength(STORIES.length);
    // Every story has a place, and no two overlap.
    await waitFor(() => expect(items.every((item) => item.dataset.colabPosition)).toBe(true));
    const boxes = items.map((item) => item.getBoundingClientRect());
    const overlap = boxes.some((a, i) =>
      boxes.some((b, j) => i < j && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom),
    );
    await expect(overlap).toBe(false);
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

    // "Reset temporary widths" in the toolbar's viewport menu resets every story.
    handle.focus();
    await userEvent.keyboard('{ArrowRight}');
    await waitFor(() => expect(marker()).toHaveAttribute('data-colab-temporary-width', '424'));
    // 424 is no viewport's width, so the marker shows only the width.
    await expect(marker()!.textContent).toBe('424 px');
    await userEvent.click(canvasElement.querySelector<HTMLElement>('[data-colab-viewport-menu="collection"]')!);
    const body = within(canvasElement.ownerDocument.body);
    await expect(await body.findByText(/1 story has a temporary width on the canvas/)).toBeVisible();
    await userEvent.click(body.getByRole('button', { name: 'Reset temporary widths' }));
    await waitFor(() => expect(marker()).toBeNull());
    await expect(handle.getAttribute('aria-valuetext')).toContain('414 pixels');
    await expect(writes().length).toBe(before);
  },
};

/**
 * Every story has its own viewport in the collection. Choosing in the toolbar's viewport menu sets
 * the collection's viewport and clears each story's own, in one write, so every story follows it. A
 * story's own menu marks a viewport of its own and offers "Use collection viewport"; the next
 * toolbar choice (even the checked one) clears it again.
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
    const width = (id: string) => item(id).querySelector('iframe')!.offsetWidth;
    const ids = ['item_0', 'item_1', 'item_2'];
    const itemMenu = (id: string) => item(id).querySelector<HTMLElement>('[data-colab-viewport-menu="item"]')!;
    const toolbarMenu = () => canvasElement.querySelector<HTMLElement>('[data-colab-viewport-menu="collection"]')!;
    const setViewports = () => sent.filter((request) => request.op === 'setViewport');

    await waitFor(() => expect(ids.map(width)).toEqual([320, 414, 600]));
    for (const id of ids) await expect(itemMenu(id)).toHaveAttribute('data-colab-viewport-own');

    // The toolbar names no skipped stories and offers no "Apply to all stories".
    await userEvent.click(toolbarMenu());
    await body.findByRole('menu', { name: 'Viewports' });
    await expect(body.queryByText(/so this setting skips/)).toBeNull();
    await expect(body.queryByRole('button', { name: 'Apply to all stories' })).toBeNull();

    // Tablet reaches every story, in one write that clears their own viewports.
    await userEvent.click(body.getByRole('menuitemradio', { name: /Tablet/ }));
    await waitFor(() => expect(ids.map(width)).toEqual([834, 834, 834]));
    for (const id of ids) await expect(itemMenu(id)).not.toHaveAttribute('data-colab-viewport-own');
    await expect(setViewports()).toEqual([
      { op: 'setViewport', args: { id: 'checkout-review', viewport: { name: 'tablet' }, applyToAll: true } },
    ]);

    // A story's own menu still sets that story apart, and says so.
    await userEvent.click(itemMenu('item_0'));
    await userEvent.click(await body.findByRole('menuitemradio', { name: /Small mobile/ }));
    await waitFor(() => expect(width('item_0')).toBe(320));
    await expect(itemMenu('item_0')).toHaveAttribute('data-colab-viewport-own');
    await expect(itemMenu('item_0')).toHaveAccessibleName(/Small mobile, its own/);
    await userEvent.click(itemMenu('item_0'));
    await expect(await body.findByText(/Its own viewport in this collection: Small mobile/)).toBeVisible();
    // "Use collection viewport" puts it back on the toolbar's choice.
    await userEvent.click(body.getByRole('menuitemradio', { name: /Use collection viewport/ }));
    await waitFor(() => expect(width('item_0')).toBe(834));
    await expect(itemMenu('item_0')).not.toHaveAttribute('data-colab-viewport-own');

    // Choosing the checked toolbar entry again clears a story's own viewport too.
    await userEvent.click(itemMenu('item_1'));
    await userEvent.click(await body.findByRole('menuitemradio', { name: /Large mobile/ }));
    await waitFor(() => expect(width('item_1')).toBe(414));
    await userEvent.click(toolbarMenu());
    const tablet = await body.findByRole('menuitemradio', { name: /Tablet/ });
    await expect(tablet).toHaveAttribute('aria-checked', 'true');
    await userEvent.click(tablet);
    await waitFor(() => expect(ids.map(width)).toEqual([834, 834, 834]));
    await expect(setViewports().at(-1)!.args).toMatchObject({ viewport: { name: 'tablet' }, applyToAll: true });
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

/** Grid, with modes: a story's mode frames are cards side by side, under its title. */
export const ModesGrid: Story = {
  name: 'Modes, grid',
  args: { state: { kind: 'ready', collection: modesCollection('grid') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => expectModeFrames(canvasElement),
};

/** Rows, with modes: narrow mode frames side by side, a full-width one on its own line. */
export const ModesRows: Story = {
  name: 'Modes, rows',
  args: { state: { kind: 'ready', collection: modesCollection('rows') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    await expectModeFrames(canvasElement);
    // Mode frames narrower than the page sit in its middle.
    const pane = canvasElement.querySelector<HTMLElement>('[data-theme]')!;
    const frames = pane.querySelector<HTMLElement>('[data-colab-item="item_0"] [data-colab-mode-frames]')!;
    const box = frames.getBoundingClientRect();
    const mobile = [...frames.querySelectorAll('[data-colab-mode$="mobile"]')].map((m) => m.getBoundingClientRect());
    await waitFor(() => expect(mobile[0]!.left - box.left).toBeGreaterThan(20));
    const line = frames.querySelectorAll('[data-colab-mode]');
    const lastOnLine = [...line].filter((m) => m.getBoundingClientRect().top === mobile[0]!.top).at(-1)!;
    const right = box.right - lastOnLine.getBoundingClientRect().right;
    await expect(Math.abs(mobile[0]!.left - box.left - right)).toBeLessThan(2);
  },
};

/**
 * Rows, with modes, on a page narrower than a desktop mode (as in the manager beside its sidebar):
 * the wide mode frames start at the page's left edge, with their label and Live switch in view, and
 * the page scrolls sideways to their right edge.
 */
export const ModesRowsNarrowPage: Story = {
  name: 'Modes, rows, narrow page',
  args: { state: { kind: 'ready', collection: modesCollection('rows', 'modes-review-narrow') } },
  // The page is position: fixed; the transform keeps it in this narrower box.
  decorators: [
    (Story) => (
      <div style={{ width: 960, maxWidth: '100%', height: '100%', transform: 'translateZ(0)' }}>{Story()}</div>
    ),
  ],
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    await expectModeFrames(canvasElement);
    const pane = canvasElement.querySelector<HTMLElement>('[data-theme]')!;
    const scroller = pane.querySelector<HTMLElement>('[data-colab-mode-frames]')!.closest<HTMLElement>('[tabindex]')!;
    const desktop = pane.querySelector<HTMLElement>('[data-colab-item="item_0"] [data-colab-mode="light desktop"]')!;
    // Wider than the page, so it can only be reached by scrolling.
    await waitFor(() => expect(desktop.offsetWidth).toBeGreaterThan(scroller.clientWidth));
    for (const mode of ['light desktop', 'dark desktop']) {
      const frame = pane.querySelector<HTMLElement>(`[data-colab-item="item_0"] [data-colab-mode="${mode}"]`)!;
      const label = frame.querySelector<HTMLElement>('[data-story-frame-mode-label]')!;
      await expect(label.getBoundingClientRect().left).toBeGreaterThanOrEqual(scroller.getBoundingClientRect().left);
      scroller.scrollLeft = scroller.scrollWidth;
      await waitFor(() =>
        expect(frame.getBoundingClientRect().right).toBeLessThanOrEqual(scroller.getBoundingClientRect().right),
      );
      scroller.scrollLeft = 0;
    }
  },
};

/** Columns, with modes: a story's mode frames side by side, in the one row. */
export const ModesColumns: Story = {
  name: 'Modes, columns',
  args: { state: { kind: 'ready', collection: modesCollection('columns') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => expectModeFrames(canvasElement),
};

/** Canvas, with modes: a story's mode frames are placed as one unit, side by side. */
export const ModesCanvas: Story = {
  name: 'Modes, canvas',
  args: { state: { kind: 'ready', collection: modesCollection('canvas') } },
  parameters: { paneHeight: 560 },
  play: async ({ canvasElement }) => {
    await expectModeFrames(canvasElement);
    const pane = canvasElement.querySelector<HTMLElement>('[data-theme]')!;
    const items = [...pane.querySelectorAll<HTMLElement>('[data-colab-item]')];
    await waitFor(() => expect(items.every((item) => item.dataset.colabPosition)).toBe(true));
    const boxes = items.map((item) => item.getBoundingClientRect());
    const overlap = boxes.some((a, i) =>
      boxes.some((b, j) => i < j && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom),
    );
    await expect(overlap).toBe(false);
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
