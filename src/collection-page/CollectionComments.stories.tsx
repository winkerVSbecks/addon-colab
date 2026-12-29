/**
 * Comments on the collection page's canvas: where pins and highlights land, and where choosing a thread
 * takes the canvas. The stories frame the check-only stories in scripts/fixtures (Checks/Comment targets).
 * Boxes are measured from each story's own document, not with the addon's geometry.
 */
import React from 'react';

import type { Meta, StoryObj } from '@storybook/react-vite';
import { expect, spyOn, userEvent, waitFor, within } from 'storybook/test';

import { COLLECTION_REQUEST, COLLECTION_RESPONSE, decodeCollectionMessage, encodeCollectionMessage } from '../channel';
import { type Anchor, type StoryItem, type Thread, createCollectionFile } from '../collection-file';
import { OwnMobileRotated } from '../../scripts/fixtures/Viewports.stories';
import { ownViewportsFrom, withLightAndDark } from '../stories-support';
import { createTour } from '../guidance/tour';
import { viewportStorageKey } from './canvas/canvas-geometry';
import { CollectionRouteView } from './CollectionRouteView';
import { CollectionPage } from './collection/CollectionPage';
import { resetThreadListCache } from './comments/thread-list-setting';

const COLLECTION_ID = 'comment-review';
const NOW = '2026-12-01T10:00:00.000Z';

/** A collection server that accepts every change, and answers a new comment with its thread. */
const started: Thread[] = [];
const listeners = new Set<(response: { id: string; payload: string }) => void>();
const server = {
  emit(event: string, request?: { id: string; payload?: string }) {
    if (event !== COLLECTION_REQUEST || !request?.payload) return;
    const body = decodeCollectionMessage<{ op: string; args: { thread?: Pick<Thread, 'author' | 'body' | 'anchor'> } }>(
      request.payload,
    );
    let result: unknown = null;
    if (body?.op === 'addThread' && body.args.thread) {
      const thread: Thread = {
        ...body.args.thread,
        id: `new-${started.length}`,
        status: 'open',
        createdAt: NOW,
        replies: [],
      };
      started.push(thread);
      result = { thread };
    }
    const payload = encodeCollectionMessage({ success: true, result });
    setTimeout(() => listeners.forEach((listener) => listener({ id: request.id, payload })));
  },
  on(event: string, listener: (response: { id: string; payload: string }) => void) {
    if (event === COLLECTION_RESPONSE) listeners.add(listener);
  },
  off(event: string, listener: (response: { id: string; payload: string }) => void) {
    if (event === COLLECTION_RESPONSE) listeners.delete(listener);
  },
};

function collection(items: StoryItem[], threads: Thread[] = [], view: 'grid' | 'rows' | 'canvas' = 'canvas') {
  return {
    ...createCollectionFile({ id: COLLECTION_ID, name: 'Comment review', now: new Date(NOW) }),
    view,
    items,
    threads,
  };
}

const thread = (id: string, anchor: Anchor, minute = 0): Thread => ({
  id,
  author: 'user',
  body: `Thread ${id}`,
  status: 'open',
  anchor,
  createdAt: new Date(Date.parse(NOW) + minute * 60_000).toISOString(),
  replies: [],
});

const meta = {
  title: 'Addon/Collection page/Comments',
  component: CollectionRouteView,
  decorators: [withLightAndDark],
  parameters: { layout: 'fullscreen', paneHeight: 560, paneStacked: true },
  beforeEach: () => {
    started.length = 0;
    sessionStorage.removeItem(viewportStorageKey(COLLECTION_ID));
    return () => sessionStorage.removeItem(viewportStorageKey(COLLECTION_ID));
  },
  args: {
    state: { kind: 'ready', collection: collection([]) },
    renderCollection: (file) => <CollectionPage collection={file} channel={server} />,
  },
} satisfies Meta<typeof CollectionRouteView>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Frames load through a queue, so on a slow machine (Chromatic) they can take longer than waitFor's default 1s. */
const LOADS = { timeout: 10000 };

/** Waits until every story has loaded in both the light and the dark pane, so that snapshots show them all. */
const expectAllLoaded = (canvasElement: HTMLElement) =>
  waitFor(() => {
    for (const frame of canvasElement.querySelectorAll('[data-story-frame]')) {
      expect(frame).toHaveAttribute('data-story-frame-status', 'ready');
    }
  }, LOADS);

interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

const middle = (box: Box) => ({ x: box.left + box.width / 2, y: box.top + box.height / 2 });
const overlaps = (a: Box, b: Box) =>
  a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

/** The light page, and what a play function measures and does in it. */
function pageIn(canvasElement: HTMLElement) {
  const root = canvasElement.querySelector<HTMLElement>('[data-theme="light"] [data-colab-collection]')!;
  const find = <T extends HTMLElement = HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  const item = (id: string) => find(`[data-colab-item="${id}"]`);
  const pin = (id: string) => find(`[data-colab-pin="${id}"]`);
  const row = (id: string) => find(`[data-colab-thread-row="${id}"]`);
  const zoom = () => Number(find('[data-colab-zoom-level]').dataset.colabZoomLevel);
  const zoomButton = (name: 'in' | 'out' | 'reset' | 'fit') => find(`[data-colab-zoom="${name}"]`);

  /** Waits until a story has rendered in its frame. */
  const ready = (id: string) =>
    waitFor(() => {
      expect(item(id).querySelector('[data-story-frame]')).toHaveAttribute('data-story-frame-status', 'ready');
      expect(item(id).querySelector('iframe')?.contentDocument?.querySelector('#storybook-root > *')).toBeTruthy();
    }, LOADS);

  /** Where an element of a story is drawn on the page: the story's own box, scaled with its iframe. */
  const inStory = (id: string, selector: string): Box => {
    const iframe = item(id).querySelector('iframe')!;
    const frame = iframe.getBoundingClientRect();
    const scale = frame.width / iframe.offsetWidth;
    const box = iframe.contentDocument!.querySelector(selector)!.getBoundingClientRect();
    return new DOMRect(
      frame.left + box.left * scale,
      frame.top + box.top * scale,
      box.width * scale,
      box.height * scale,
    );
  };

  /** The point a pin's tip marks. */
  const tip = (id: string) => new DOMPoint(10, 24).matrixTransform(pin(id).querySelector('svg')!.getScreenCTM()!);
  /** A pin marks the point that is this fraction of the way across and down an element. */
  const expectOn = (id: string, itemId: string, selector: string, at = { u: 0.5, v: 0.5 }) =>
    waitFor(() => {
      expect(pin(id)).toHaveAttribute('data-state', 'attached');
      const box = inStory(itemId, selector);
      expect(Math.abs(tip(id).x - (box.left + box.width * at.u))).toBeLessThan(1);
      expect(Math.abs(tip(id).y - (box.top + box.height * at.v))).toBeLessThan(1);
    }, LOADS);

  /** Zooms with the zoom panel to one of its levels. */
  const zoomTo = async (level: number) => {
    await userEvent.click(zoomButton('reset'));
    await waitFor(() => expect(zoom()).toBe(1));
    for (let steps = 0; zoom() !== level && steps < 8; steps += 1) {
      const before = zoom();
      await userEvent.click(zoomButton(level > 1 ? 'in' : 'out'));
      await waitFor(() => expect(zoom()).not.toBe(before));
    }
    await expect(zoom()).toBe(level);
  };

  /** Focusing a story's grip pans the canvas to it. */
  const reveal = async (id: string) => {
    find(`[data-colab-item="${id}"] [data-colab-item-grip]`).focus();
    await ready(id);
  };

  const pointer = (id: string, { x, y }: { x: number; y: number }, keys?: string) => {
    const target = find(`[data-colab-comment-surface="${id}"]`);
    const to = { target, coords: { clientX: x, clientY: y } };
    return userEvent.pointer(keys ? [to, { ...to, keys }] : to);
  };
  /** Moves the pointer off a story, so that a snapshot does not depend on what is under it. */
  const leave = async (id: string) => {
    await userEvent.unhover(find(`[data-colab-comment-surface="${id}"]`));
    await waitFor(() => expect(hover()).toBeNull());
  };
  const hover = () => root.querySelector<HTMLElement>('[data-colab-hover]');

  /** Presses a story in comment mode and sends the comment; returns the thread the page saved. */
  const comment = async (id: string, at: { x: number; y: number }, text: string) => {
    const count = started.length;
    await pointer(id, at, '[MouseLeft]');
    const body = within(canvasElement.ownerDocument.body);
    const field = await body.findByPlaceholderText('Add a comment…');
    await userEvent.type(field, text);
    await userEvent.click(body.getByRole('button', { name: 'Comment' }));
    await waitFor(() => expect(started).toHaveLength(count + 1));
    await waitFor(() => expect(pin(started[count]!.id)).toBeTruthy());
    return started[count]!;
  };

  /** Comment mode, with the thread sidebar. */
  const openComments = async () => {
    await userEvent.click(find('[data-colab-comments-toggle]'));
    await waitFor(() => expect(find('[data-colab-thread-sidebar]')).toBeVisible());
  };

  return {
    root,
    find,
    item,
    pin,
    row,
    zoom,
    zoomButton,
    zoomTo,
    ready,
    reveal,
    inStory,
    tip,
    expectOn,
    pointer,
    leave,
    hover,
    comment,
    openComments,
  };
}

/**
 * Commenting at 50, 100 and 200% zoom: a press starts a thread on the element under the pointer, its pin
 * marks the picked point, and every pin stays on its element as the canvas zooms and pans. A press on an
 * empty part of a story is about the whole story. Each title bar counts its story's open threads.
 */
export const OnTheCanvas: Story = {
  name: 'Comments on the canvas',
  args: {
    state: {
      kind: 'ready',
      collection: collection([
        { id: 'draft', storyId: 'checks-comment-targets--hot-label', position: { x: 0, y: 0 } },
        { id: 'button', storyId: 'example-button--secondary', position: { x: 0, y: 260 } },
      ]),
    },
  },
  play: async ({ canvasElement }) => {
    const page = pageIn(canvasElement);
    await page.openComments();
    const threads: { id: string; at: { u: number; v: number } }[] = [];
    for (const [level, u] of [
      [0.5, 0.2],
      [1, 0.5],
      [2, 0.8],
    ] as const) {
      await page.zoomTo(level);
      await page.reveal('draft');
      const box = page.inStory('draft', '#storybook-root button');
      const point = { x: box.left + box.width * u, y: middle(box).y };
      const { id, anchor } = await page.comment('draft', point, `At ${level * 100}%`);
      await expect(anchor).toMatchObject({ type: 'element', itemId: 'draft', target: { text: 'Save draft' } });
      threads.push({ id, at: { u, v: 0.5 } });
      for (const each of threads) await page.expectOn(each.id, 'draft', '#storybook-root button', each.at);
    }

    await page.zoomTo(0.75);
    page.find('[data-colab-canvas]').focus();
    await userEvent.keyboard('{ArrowLeft}{ArrowUp}');
    for (const each of threads) await page.expectOn(each.id, 'draft', '#storybook-root button', each.at);

    // The padding above the button belongs to no element.
    await page.reveal('button');
    const button = page.inStory('button', '#storybook-root button');
    const frame = page.item('button').querySelector('iframe')!.getBoundingClientRect();
    const empty = { x: button.right + 40, y: (frame.top + button.top) / 2 };
    const whole = await page.comment('button', empty, 'The whole story');
    await expect(whole.anchor).toMatchObject({ type: 'story', itemId: 'button' });
    await expect(Math.abs(page.tip(whole.id).x - empty.x)).toBeLessThan(1.5);
    await expect(Math.abs(page.tip(whole.id).y - empty.y)).toBeLessThan(1.5);

    const count = (id: string) => page.item(id).querySelector('[data-colab-thread-count]');
    await expect(count('draft')).toHaveAttribute('data-colab-thread-count', '3');
    await expect(count('button')).toHaveAttribute('data-colab-thread-count', '1');
    await userEvent.click(page.zoomButton('fit'));
    await userEvent.unhover(page.zoomButton('fit'));
    await expectAllLoaded(canvasElement);
  },
};

/**
 * Pins stay on their elements when the stories are arranged as Rows, Columns and Grid, one of them at a
 * custom width. In comment mode the element under the pointer is highlighted and named.
 */
export const InEachArrangement: Story = {
  name: 'Comments in each arrangement',
  args: {
    state: {
      kind: 'ready',
      collection: collection(
        [
          { id: 'draft', storyId: 'checks-comment-targets--hot-label', viewport: { name: 'mobile1' } },
          { id: 'edge', storyId: 'checks-comment-targets--right-edge', viewport: { width: 700 } },
        ],
        [
          thread('draft', {
            type: 'element',
            itemId: 'draft',
            target: {
              storyId: 'checks-comment-targets--hot-label',
              title: 'Checks/Comment targets',
              importPath: './scripts/fixtures/CommentTargets.stories.tsx',
              selector: 'button',
              html: '<button type="button">Save draft</button>',
              text: 'Save draft',
              role: 'button',
              name: 'Save draft',
            },
            point: { u: 0.25, v: 0.5, x: 40, y: 60 },
          }),
          thread('edge', {
            type: 'element',
            itemId: 'edge',
            target: {
              storyId: 'checks-comment-targets--right-edge',
              title: 'Checks/Comment targets',
              importPath: './scripts/fixtures/CommentTargets.stories.tsx',
              selector: 'button',
              html: '<button type="button">Right edge</button>',
              text: 'Right edge',
              role: 'button',
              name: 'Right edge',
            },
            point: { u: 0.75, v: 0.5, x: 660, y: 24 },
          }),
        ],
        'grid',
      ),
    },
  },
  play: async ({ canvasElement }) => {
    const page = pageIn(canvasElement);
    const body = within(canvasElement.ownerDocument.body);
    await page.openComments();
    const inPlace = async () => {
      await page.expectOn('draft', 'draft', '#storybook-root button', { u: 0.25, v: 0.5 });
      await page.expectOn('edge', 'edge', '#storybook-root button', { u: 0.75, v: 0.5 });
    };
    await inPlace();
    for (const name of ['Rows', 'Columns', 'Grid']) {
      await userEvent.click(within(page.root).getByRole('button', { name: 'Arrange stories' }));
      await userEvent.click(await body.findByRole('menuitem', { name: new RegExp(name) }));
      await waitFor(() => expect(page.root).toHaveAttribute('data-colab-collection-arrangement', name.toLowerCase()));
      await inPlace();
    }
    await expect(page.find('[data-colab-comments-toggle]')).toHaveAttribute('aria-checked', 'true');

    const button = page.inStory('edge', '#storybook-root button');
    await page.pointer('edge', { x: button.left + 6, y: middle(button).y });
    await waitFor(() => expect(page.hover()?.textContent).toBe('button “Right edge”'));
    const highlight = page.hover()!.getBoundingClientRect();
    for (const side of ['left', 'top', 'right', 'bottom'] as const) {
      await expect(Math.abs(highlight[side] - button[side])).toBeLessThan(1.5);
    }
    await page.leave('edge');
    await expectAllLoaded(canvasElement);
  },
};

const BUTTON_ANCHOR: Anchor = {
  type: 'element',
  itemId: 'far',
  target: {
    storyId: 'example-button--primary',
    title: 'Example/Button',
    importPath: './src/stories/Button.stories.ts',
    selector: 'button.storybook-button--primary',
    html: '<button type="button" class="storybook-button storybook-button--medium storybook-button--primary">Button</button>',
    text: 'Button',
    role: 'button',
    name: 'Button',
  },
};

const jump = {
  args: {
    state: {
      kind: 'ready' as const,
      collection: collection(
        [
          { id: 'near', storyId: 'example-button--secondary', position: { x: 0, y: 0 } },
          { id: 'far', storyId: 'example-button--primary', position: { x: 9000, y: 6000 } },
          { id: 'wide', storyId: 'example-page--logged-out', viewport: { width: 2400 }, position: { x: 0, y: 600 } },
        ],
        [
          thread('far', BUTTON_ANCHOR, 1),
          thread('wide', { type: 'story', itemId: 'wide', storyId: 'example-page--logged-out' }, 2),
          thread('note', { type: 'collection' }, 3),
          thread('gone', { type: 'story', itemId: 'removed', storyId: 'example-button--large' }, 4),
        ],
      ),
    },
  },
  // Opens zoomed out, with the far story out of view (and so not loaded).
  beforeEach: () =>
    sessionStorage.setItem(viewportStorageKey(COLLECTION_ID), JSON.stringify({ x: 40, y: 40, zoom: 0.1 })),
};

/** A box (read again on every try) is wholly inside the canvas, which ends where the thread sidebar starts. */
const expectInCanvas = (page: ReturnType<typeof pageIn>, read: () => Box) =>
  waitFor(() => {
    const canvas = page.find('[data-colab-canvas]').getBoundingClientRect();
    const box = read();
    expect(box.left).toBeGreaterThanOrEqual(canvas.left - 1);
    expect(box.top).toBeGreaterThanOrEqual(canvas.top - 1);
    expect(box.right).toBeLessThanOrEqual(canvas.right + 1);
    expect(box.bottom).toBeLessThanOrEqual(canvas.bottom + 1);
    expect(canvas.right).toBeLessThanOrEqual(page.find('[data-colab-thread-sidebar]').getBoundingClientRect().left + 1);
  }, LOADS);

/** Waits until the canvas has stopped moving (its view is the same 300ms later) and returns its transform. */
async function expectStill(page: ReturnType<typeof pageIn>) {
  const surface = page.find('[data-view="canvas"]');
  for (let tries = 0; tries < 20; tries += 1) {
    const before = surface.style.transform;
    // Not `waitFor`: it also looks again on every DOM change, so it would not wait between two looks.
    await new Promise((resolve) => setTimeout(resolve, 300));
    if (surface.style.transform === before) return before;
  }
  throw new Error('The canvas kept moving');
}

/** The canvas went to the thread on the far story's button: at 100%, its button in view with the pin on it, focused. */
async function expectAtFarThread(page: ReturnType<typeof pageIn>) {
  await waitFor(() => expect(focusedPins(page)).toEqual(['far']), LOADS);
  await expectStill(page);
  await expect(page.zoom()).toBe(1);
  await expectInCanvas(page, () => page.inStory('far', '#storybook-root button'));
  await expectInCanvas(page, () => page.pin('far').getBoundingClientRect());
}

const focusedPins = (page: ReturnType<typeof pageIn>) =>
  [...page.root.querySelectorAll<HTMLElement>('[data-colab-pin-focused]')].map((pin) => pin.dataset.colabPin);

/**
 * Choosing a thread in the sidebar takes the canvas to it and loads its story. A thread on an element
 * brings the element and its focused pin into view, at 100%. Short, for its snapshot: `MoveBetweenThreads`
 * has the rest.
 */
export const JumpToAThread: Story = {
  ...jump,
  name: 'Jump to a thread',
  play: async ({ canvasElement }) => {
    const page = pageIn(canvasElement);
    await page.openComments();
    await expect(page.zoom()).toBe(0.1);
    await expect(page.item('far').querySelector('iframe')).toBeNull();

    await userEvent.click(page.row('far'));
    await expectAtFarThread(page);
    // The dark pane stays zoomed out, with the far story out of view: the snapshot shows its other two.
    await waitFor(() => {
      for (const id of ['near', 'wide']) {
        const frame = canvasElement.querySelector(`[data-theme="dark"] [data-colab-item="${id}"] [data-story-frame]`);
        expect(frame).toHaveAttribute('data-story-frame-status', 'ready');
      }
    }, LOADS);
  },
};

/**
 * From one thread to the next. A thread on a whole story fits the story, zoomed out when it is wider than the
 * canvas. K and J go to the previous and next thread. A thread on the collection, or on a removed story,
 * leaves the canvas where it is.
 *
 * No snapshot: it ends as `JumpToAThread` does, and takes most of the 15 seconds Chromatic gives a play function.
 */
export const MoveBetweenThreads: Story = {
  ...jump,
  name: 'Move between threads',
  parameters: { chromatic: { disableSnapshot: true } },
  play: async ({ canvasElement }) => {
    const page = pageIn(canvasElement);
    await page.openComments();

    const expectWide = async () => {
      await page.ready('wide');
      await expectStill(page);
      await expectInCanvas(page, () => page.item('wide').getBoundingClientRect());
      await expect(page.zoom()).toBeLessThan(1);
      await expect(focusedPins(page)).toEqual([]);
    };
    await userEvent.click(page.row('far'));
    await expectAtFarThread(page);
    await userEvent.click(page.row('wide'));
    await expectWide();

    await userEvent.keyboard('k');
    await expectAtFarThread(page);
    await userEvent.keyboard('j');
    await expectWide();

    for (const id of ['note', 'gone']) {
      const before = await expectStill(page);
      await userEvent.click(page.row(id));
      await waitFor(() => expect(page.row(id)).toHaveAttribute('aria-expanded', 'true'));
      // Longer than the canvas takes to move to a thread.
      await new Promise((resolve) => setTimeout(resolve, 500));
      await expect(await expectStill(page)).toBe(before);
    }
    await userEvent.click(page.row('far'));
    await expectAtFarThread(page);
  },
};

/**
 * A coding agent takes the person to a comment (local guidance's tour): the canvas moves to its pin, which is
 * outlined, and its thread opens there, with Comments turned on. The card says where the tour is and leaves the
 * thread, the pin and what it is on clear.
 */
export const AgentOpensAThread: Story = {
  ...jump,
  name: 'An agent opens a thread',
  beforeEach: () => {
    jump.beforeEach();
    // Local guidance is on in development only; its preview says so with this tag (`src/preset.ts`).
    const guided = document.createElement('meta');
    guided.name = 'colab-guidance';
    document.head.append(guided);
    return () => guided.remove();
  },
  play: async ({ canvasElement }) => {
    const page = pageIn(canvasElement);
    await expect(page.item('far').querySelector('iframe')).toBeNull();
    await expect(page.pin('far')).toBeNull();
    // Selecting the story goes through the manager, which a story does not have.
    const tour = createTour(
      (element) => element.checkVisibility(),
      async () => {},
    );
    const show = () =>
      tour.show(
        page.find('[data-colab-canvas]'),
        {
          action: 'show',
          pinId: 'far',
          stops: [{ pinId: 'far', itemId: 'far', storyId: 'example-button--primary' }],
        },
        Date.now() + LOADS.timeout,
        () => {},
      );
    await expect(await show()).toMatchObject({ pinId: 'far' });

    await expect(page.pin('far')).toHaveAttribute('data-open');
    await expect(page.row('far')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.find('[data-colab-comments-toggle]')).toHaveAttribute('aria-checked', 'true');
    const thread = canvasElement.ownerDocument.querySelector<HTMLElement>('[data-colab-discussion="far"]')!;
    await expect(thread).toBeVisible();
    await expect(thread).toHaveTextContent('Thread far');
    await expect(thread.contains(document.activeElement)).toBe(false);
    // The canvas leaves room for the thread beside what it is about.
    const button = () => page.inStory('far', '#storybook-root button');
    await expect(overlaps(thread.getBoundingClientRect(), button())).toBe(false);
    const card = page.find('[data-colab-tour]').getBoundingClientRect();
    for (const clear of [thread, page.pin('far')]) {
      await expect(overlaps(card, clear.getBoundingClientRect())).toBe(false);
    }
    await expect(overlaps(card, button())).toBe(false);
    await expectInCanvas(page, button);
  },
};

/**
 * Comments with the thread sidebar closed: its button leaves pins and comment mode on, and the canvas gets
 * the room. J goes to the next thread that has a pin and opens it there, with the whole discussion.
 */
export const WithoutTheSidebar: Story = {
  ...jump,
  name: 'Comments without the sidebar',
  beforeEach: () => {
    jump.beforeEach();
    // Not stored: stories run side by side in one browser, and storage would close the sidebar in all of them.
    const save = spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
    return () => {
      save.mockRestore();
      resetThreadListCache();
    };
  },
  play: async ({ canvasElement }) => {
    const page = pageIn(canvasElement);
    await page.openComments();
    await userEvent.click(page.find('[data-colab-thread-list-toggle]'));
    await waitFor(() => expect(page.find('[data-colab-thread-sidebar]')).toBeNull());
    await expect(page.root).toHaveAttribute('data-colab-comment-mode');
    await expect(page.find('[data-colab-comments-toggle]')).toHaveAttribute('aria-checked', 'true');

    await userEvent.keyboard('j');
    await waitFor(() => expect(focusedPins(page)).toEqual(['far']), LOADS);
    await expectStill(page);
    const body = within(canvasElement.ownerDocument.body);
    const discussion = await body.findByRole('dialog', { name: /^Discussion on/ });
    await expect(discussion).toBeVisible();
    await expect(discussion).toHaveTextContent('Thread far');
    await expect(page.find('[data-colab-thread-sidebar]')).toBeNull();
  },
};

/**
 * Shift+C shows pins on their own: no sidebar and no comment mode, so a press reaches the story. A pin
 * still opens its thread, and Shift+C hides pins and brings them back.
 */
export const PinsWhileUsingAStory: Story = {
  name: 'Pins while using a story',
  args: {
    state: {
      kind: 'ready',
      collection: collection(
        [{ id: 'draft', storyId: 'checks-comment-targets--hot-label', position: { x: 0, y: 0 } }],
        [
          thread('corner', {
            type: 'story',
            itemId: 'draft',
            storyId: 'checks-comment-targets--hot-label',
            x: 220,
            y: 60,
          }),
        ],
      ),
    },
  },
  play: async ({ canvasElement }) => {
    const page = pageIn(canvasElement);
    await page.ready('draft');
    const pins = () => page.root.querySelectorAll('[data-colab-pin]').length;
    const press = async () => {
      page.find('[data-colab-canvas]').focus();
      await userEvent.keyboard('{Shift>}C{/Shift}');
    };
    await expect(pins()).toBe(0);
    await press();
    await waitFor(() => expect(pins()).toBe(1));
    await expect(page.root).not.toHaveAttribute('data-colab-comment-mode');
    await expect(page.find('[data-colab-thread-sidebar]')).toBeNull();

    // What is under the pointer beside the pin is the story, and at the pin it is the pin.
    const doc = canvasElement.ownerDocument;
    const button = middle(page.inStory('draft', '#storybook-root button'));
    await expect(doc.elementFromPoint(button.x, button.y)).toBe(page.item('draft').querySelector('iframe'));
    const pin = middle(page.pin('corner').getBoundingClientRect());
    await expect(page.pin('corner').contains(doc.elementFromPoint(pin.x, pin.y))).toBe(true);

    await press();
    await waitFor(() => expect(pins()).toBe(0));
    await press();
    await waitFor(() => expect(pins()).toBe(1));
    await expectAllLoaded(canvasElement);
  },
};

/** With reduced motion the canvas goes to the thread's story at once, with no frames in between. */
export const JumpWithReducedMotion: Story = {
  ...jump,
  name: 'Jump to a thread, reduced motion',
  parameters: { chromatic: { disableSnapshot: true } },
  beforeEach: () => {
    jump.beforeEach();
    const original = window.matchMedia;
    window.matchMedia = (query) =>
      query.includes('prefers-reduced-motion') ? original.call(window, 'all') : original.call(window, query);
    return () => {
      window.matchMedia = original;
    };
  },
  play: async ({ canvasElement }) => {
    const page = pageIn(canvasElement);
    await page.openComments();
    const surface = page.find('[data-view="canvas"]');
    const zooms = new Set<string>();
    const watch = new MutationObserver(() => zooms.add(/scale\([^)]+\)/.exec(surface.style.transform)![0]));
    watch.observe(surface, { attributes: true, attributeFilter: ['style'] });
    await userEvent.click(page.row('far'));
    await expectAtFarThread(page);
    watch.disconnect();
    await expect([...zooms].filter((zoom) => zoom !== 'scale(0.1)')).toEqual(['scale(1)']);
  },
};

/**
 * Pins, highlights and labels at the edges: a pin with no room above its element sits below it, not on it;
 * the highlight of an element that a box clips stops at that box; a label keeps a space between separate
 * boxes; and a story whose own viewport is rotated says so, and renders sideways.
 */
export const PinAndLabelPlacement: Story = {
  name: 'Pin and label placement',
  beforeEach: () => ownViewportsFrom({ 'checks-viewports--own-mobile-rotated': OwnMobileRotated }),
  args: {
    state: {
      kind: 'ready',
      collection: collection(
        [
          { id: 'labels', storyId: 'checks-comment-targets--labels' },
          { id: 'rotated', storyId: 'checks-viewports--own-mobile-rotated' },
        ],
        [
          thread('plans', {
            type: 'element',
            itemId: 'labels',
            target: {
              storyId: 'checks-comment-targets--labels',
              title: 'Checks/Comment targets',
              importPath: './scripts/fixtures/CommentTargets.stories.tsx',
              selector: '[data-testid="plans"]',
              html: '',
              text: '',
            },
          }),
        ],
        'rows',
      ),
    },
  },
  play: async ({ canvasElement }) => {
    const page = pageIn(canvasElement);
    await page.openComments();
    await page.ready('labels');

    await waitFor(() => expect(page.pin('plans')).toHaveAttribute('data-state', 'attached'), LOADS);
    const pin = page.pin('plans').getBoundingClientRect();
    const link = page.inStory('labels', '[data-testid="plans"]');
    await expect(overlaps(pin, link)).toBe(false);
    await expect(Math.abs(pin.top - link.bottom)).toBeLessThan(1.5);
    await expect(Math.abs(pin.right - link.right)).toBeLessThan(1.5);

    // Alt picks the exact element: the block taller than the box that clips it.
    const clip = page.inStory('labels', '[data-testid="clip"]');
    await expect(page.inStory('labels', '[data-testid="clipped"]').height).toBeGreaterThan(clip.height * 2);
    await userEvent.keyboard('{Alt>}');
    await page.pointer('labels', { x: middle(clip).x, y: clip.top + clip.height * 0.4 });
    await waitFor(() => expect(page.hover()).toHaveAttribute('data-kind', 'element'));
    await userEvent.keyboard('{/Alt}');
    const highlight = page.hover()!.getBoundingClientRect();
    await expect(highlight.top).toBeGreaterThanOrEqual(clip.top - 1.5);
    await expect(highlight.bottom).toBeLessThanOrEqual(clip.bottom + 1.5);

    await page.ready('rotated');
    const rotated = page.item('rotated');
    await expect(rotated.querySelector('[data-colab-viewport-menu="item"]')).toHaveAttribute(
      'data-colab-viewport-label',
      'Small mobile (rotated)',
    );
    await expect(rotated.querySelector('iframe')!.contentWindow!.innerWidth).toBe(568);

    await page.pointer('labels', { x: link.left + 20, y: middle(link).y });
    await waitFor(() => expect(page.hover()?.textContent).toContain('Plans Pricing'));
    await page.leave('labels');
    await expectAllLoaded(canvasElement);
  },
};
