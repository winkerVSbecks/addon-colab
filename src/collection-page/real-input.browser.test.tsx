/**
 * Trial for #4: checks from scripts/check-collection-*.mjs that need real input, run on the existing
 * stories in Vitest's browser mode instead of against a dev server. Playwright sends the input
 * (scripts/vitest/browser-commands.ts), so the browser treats it as a real pointer: setPointerCapture
 * works, and presses reach into a story's own iframe.
 *
 * - Drag: from check-collection-edit.mjs, "dragging a grip moves the story on the canvas and saves
 *   where it is".
 * - Nested story: from check-collection-paused.mjs, "presses, hover and moves never reach the paused
 *   story's handlers", with the Live story as the control (the same press does reach it).
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { composeStories } from '@storybook/react-vite';
import { afterEach, expect, test } from 'vitest';
import { commands } from 'vitest/browser';

import { COLLECTION_REQUEST, COLLECTION_RESPONSE, decodeCollectionMessage, encodeCollectionMessage } from '../channel';
import * as pageStories from './CollectionRouteView.stories';
import { CollectionPage } from './collection/CollectionPage';
import * as frameStories from './frame/StoryFrame.stories';

const { CanvasPlaced, Sections } = composeStories(pageStories);
const { Live, Paused } = composeStories(frameStories);

let root: Root | undefined;
let container: HTMLElement | undefined;
afterEach(() => {
  root?.unmount();
  container?.remove();
});

function render(element: React.ReactElement) {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  root.render(element);
  return container;
}

async function until<T>(read: () => T | null | undefined | false, timeout = 10_000): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const value = read();
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out after ${timeout} ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** A collection server that accepts every change, and records what the page asked to save. */
function savingChannel() {
  const sent: { op: string; args: Record<string, unknown> }[] = [];
  const listeners = new Set<(response: { id: string; payload: string }) => void>();
  return {
    sent,
    emit(event: string, request?: { id: string; payload?: string }) {
      if (event !== COLLECTION_REQUEST || !request?.payload) return;
      const body = decodeCollectionMessage<{ op: string; args: Record<string, unknown> }>(request.payload);
      if (body) sent.push(body);
      const payload = encodeCollectionMessage({ success: true, result: null });
      setTimeout(() => listeners.forEach((listener) => listener({ id: request.id, payload })));
    },
    on(event: string, listener: (response: { id: string; payload: string }) => void) {
      if (event === COLLECTION_RESPONSE) listeners.add(listener);
    },
    off(event: string, listener: (response: { id: string; payload: string }) => void) {
      if (event === COLLECTION_RESPONSE) listeners.delete(listener);
    },
  };
}

const center = (box: { x: number; y: number; width: number; height: number }) => ({
  x: box.x + box.width / 2,
  y: box.y + box.height / 2,
});

test('dragging a story by its title moves it on the canvas and saves where it is', async () => {
  const channel = savingChannel();
  const page = render(
    <CanvasPlaced renderCollection={(collection) => <CollectionPage collection={collection} channel={channel} />} />,
  );
  const pane = '[data-theme="light"]';
  const item = await until(() => page.querySelector<HTMLElement>(`${pane} [data-colab-item="item_2"]`));
  await until(() => item.dataset.colabPosition === '560,0');
  const scale = Number(
    await until(() => page.querySelector(`${pane} [data-colab-zoom-level]`)?.getAttribute('data-colab-zoom-level')),
  );

  const grip = await commands.boxInPage([`${pane} [data-colab-item="item_2"] [data-story-frame-title]`]);
  expect(grip).not.toBeNull();
  const from = center(grip!);
  const [dx, dy] = [100, 60];
  await commands.mouse([
    { type: 'move', ...from },
    { type: 'down' },
    { type: 'move', x: from.x + dx / 2, y: from.y + dy / 2, steps: 4 },
    { type: 'move', x: from.x + dx, y: from.y + dy, steps: 6 },
    { type: 'up' },
  ]);

  // Within a pixel of where it was dropped: the page keeps whole pixels.
  const expected = { x: 560 + dx / scale, y: 0 + dy / scale };
  const near = ({ x, y }: { x: number; y: number }) => Math.abs(x - expected.x) <= 1 && Math.abs(y - expected.y) <= 1;
  await until(() => {
    const [x = NaN, y = NaN] = item.dataset.colabPosition!.split(',').map(Number);
    return near({ x, y });
  }, 5000);
  const saved = await until(() => channel.sent.find((request) => request.op === 'setItemPositions'), 5000);
  const positions = saved.args.positions as { itemId: string; position: { x: number; y: number } }[];
  expect(positions.map(({ itemId }) => itemId)).toEqual(['item_2']);
  expect(near(positions[0]!.position)).toBe(true);
});

test('a section moves with its name, and a story dragged out of it or into another changes section', async () => {
  const channel = savingChannel();
  const page = render(
    <Sections renderCollection={(collection) => <CollectionPage collection={collection} channel={channel} />} />,
  );
  const pane = '[data-theme="light"]';
  const find = (selector: string) => page.querySelector<HTMLElement>(`${pane} ${selector}`);
  await until(() => page.querySelectorAll(`${pane} [data-story-frame-status="ready"]`).length === 5);
  const drag = async (from: string, to: (start: { x: number; y: number }) => { x: number; y: number }) => {
    const start = center((await commands.boxInPage([`${pane} ${from}`]))!);
    const end = to(start);
    await commands.mouse([
      { type: 'move', ...start },
      { type: 'down' },
      { type: 'move', x: (start.x + end.x) / 2, y: (start.y + end.y) / 2, steps: 4 },
      { type: 'move', ...end, steps: 6 },
      { type: 'up' },
    ]);
  };
  const place = (id: string) => find(`[data-colab-item="${id}"]`)!.dataset.colabPosition!.split(',').map(Number);
  const count = (id: string) =>
    find(`[data-colab-section-bar="${id}"]`)
      ?.getAttribute('aria-label')
      ?.match(/(\d+) stor/)?.[1];

  // Both buttons move by the same amount; the headers stay.
  const before = ['item_0', 'item_3', 'item_1'].map(place) as [number, number][];
  await drag('[data-colab-section-bar="section_buttons"] [data-colab-section-name]', ({ x, y }) => ({ x: x + 90, y }));
  await until(() => channel.sent.some((request) => request.op === 'setItemPositions'));
  const after = ['item_0', 'item_3', 'item_1'].map(place) as [number, number][];
  expect(after[0]![0]).toBeGreaterThan(before[0]![0] + 50);
  expect(after[1]![0] - before[1]![0]).toBe(after[0]![0] - before[0]![0]);
  expect(after[2]).toEqual(before[2]);
  expect(channel.sent.some((request) => request.op === 'setSections')).toBe(false);

  // A button dropped in the middle of the headers' box joins them.
  const headers = center((await commands.boxInPage([`${pane} [data-colab-section="section_headers"]`]))!);
  await drag('[data-colab-item="item_3"] [data-story-frame-title]', () => headers);
  await until(() => count('section_headers') === '3');
  expect(count('section_buttons')).toBe('1');
  expect(channel.sent.filter((request) => request.op === 'setSections').at(-1)!.args.items).toEqual([
    { itemId: 'item_3', sectionId: 'section_headers' },
  ]);

  // Dragged well clear of every box, it is in no section.
  const area = (await commands.boxInPage([`${pane} [data-colab-canvas]`]))!;
  await drag('[data-colab-item="item_3"] [data-story-frame-title]', () => ({
    x: area.x + area.width - 40,
    y: area.y + area.height - 60,
  }));
  await until(() => count('section_headers') === '2');
});

/** Presses the button in the light pane's story frame, and reports what the story's button saw. */
async function pressStoryButton(page: HTMLElement) {
  const iframe = await until(() =>
    page.querySelector<HTMLIFrameElement>('[data-theme="light"] [data-story-frame-iframe]'),
  );
  const frame = await until(() => page.querySelector('[data-theme="light"] [data-story-frame]'));
  await until(() => frame.getAttribute('data-story-frame-status') === 'ready');
  const button = await until(() => iframe.contentDocument?.querySelector('#storybook-root button'));
  const seen: string[] = [];
  for (const type of ['pointerover', 'pointerdown', 'click']) button.addEventListener(type, () => seen.push(type));

  const box = await commands.boxInPage(['[data-theme="light"] [data-story-frame-iframe]', '#storybook-root button']);
  expect(box).not.toBeNull();
  await commands.mouse([
    { type: 'move', ...center(box!), steps: 3 },
    { type: 'down' },
    { type: 'up' },
    { type: 'wait', ms: 200 },
  ]);
  return { seen, focused: iframe.contentDocument!.activeElement?.nodeName };
}

test('a press inside a Live story reaches its button', async () => {
  const result = await pressStoryButton(render(<Live />));
  expect(result.seen).toEqual(['pointerover', 'pointerdown', 'click']);
});

test("presses, hover and moves never reach a paused story's handlers", async () => {
  const result = await pressStoryButton(render(<Paused />));
  expect(result.seen).toEqual([]);
  expect(result.focused).toBe('BODY');
});
