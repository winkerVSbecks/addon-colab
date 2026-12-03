import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type ElementAnchor, parseCanvasFile, serializeCanvasFile, type StoryItem } from '../canvas-file';
import type { CanvasChangeEvent } from '../channel';
import { type CanvasStore, createCanvasStore, getCanvasStore, CanvasStoreError } from './canvas-store';

const T0 = new Date('2026-11-25T10:00:00.000Z');

let dir: string;
let clock: Date;
let store: CanvasStore;

const now = () => clock;
const tick = () => (clock = new Date(clock.getTime() + 1000));
const fileOf = (id: string) => join(dir, `${id}.json`);
const readCanvasText = (id: string) => readFile(fileOf(id), 'utf8');

const elementAnchor: ElementAnchor = {
  type: 'element',
  itemId: 'item-1',
  target: {
    storyId: 'example-header--logged-out',
    title: 'Example/Header',
    importPath: './src/stories/Header.stories.ts',
    selector: 'button:nth-of-type(1)',
    html: '<button>Log in</button>',
    text: 'Log in',
  },
};

async function expectStoreError(promise: Promise<unknown>, code: string) {
  const error = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(CanvasStoreError);
  expect((error as CanvasStoreError).code).toBe(code);
  return error as CanvasStoreError;
}

/** Collects change events; `next()` waits for the next one matching `filter`. */
function recorder(target: CanvasStore) {
  const events: CanvasChangeEvent[] = [];
  const waiters: { filter: (e: CanvasChangeEvent) => boolean; resolve: (e: CanvasChangeEvent) => void }[] = [];
  const unsubscribe = target.subscribe((event) => {
    events.push(event);
    for (const waiter of [...waiters]) {
      if (waiter.filter(event)) {
        waiters.splice(waiters.indexOf(waiter), 1);
        waiter.resolve(event);
      }
    }
  });
  return {
    events,
    unsubscribe,
    next(filter: (e: CanvasChangeEvent) => boolean = () => true, timeout = 2000) {
      return new Promise<CanvasChangeEvent>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('timed out waiting for a change event')), timeout);
        waiters.push({
          filter,
          resolve: (e) => {
            clearTimeout(timer);
            resolve(e);
          },
        });
      });
    },
  };
}

const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'colab-store-'));
  clock = T0;
  store = createCanvasStore({ dir, now });
});

afterEach(async () => {
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

describe('canvases', () => {
  it('lists nothing when the directory does not exist yet', async () => {
    const missing = createCanvasStore({ dir: join(dir, 'nope') });
    expect(await missing.list()).toEqual({ canvases: [], invalid: [] });
  });

  it('creates a canvas file named after a slug of the name, formatted by serializeCanvasFile', async () => {
    const canvas = await store.create({ name: 'Sprint 12 review!' });
    expect(canvas).toMatchObject({ id: 'sprint-12-review', name: 'Sprint 12 review!', createdAt: T0.toISOString() });
    const text = await readCanvasText('sprint-12-review');
    expect(text).toBe(serializeCanvasFile(canvas));
    expect(text).toContain('\n  "schemaVersion": 2,\n');
    expect(canvas.view).toBe('grid');
  });

  it('creates a canvas with a description and a view', async () => {
    const canvas = await store.create({ name: 'Rows', description: '  Why  ', view: 'rows' });
    expect(canvas).toMatchObject({ description: 'Why', view: 'rows' });
    await expectStoreError(store.create({ name: 'Bad', view: 'board' as never }), 'INVALID_INPUT');
    await expectStoreError(store.create({ name: 'Bad', description: ' ' }), 'INVALID_INPUT');
  });

  it('creates the canvas directory on demand', async () => {
    const nested = createCanvasStore({ dir: join(dir, 'a', 'b'), now });
    await nested.create({ name: 'Deep' });
    expect(await readdir(join(dir, 'a', 'b'))).toEqual(['deep.json']);
  });

  it('appends a number when the slug is taken, and rejects a taken explicit id', async () => {
    await store.create({ name: 'Review' });
    expect((await store.create({ name: 'Review' })).id).toBe('review-2');
    expect((await store.create({ name: 'review' })).id).toBe('review-3');
    await expectStoreError(store.create({ name: 'Other', id: 'review' }), 'ALREADY_EXISTS');
    expect((await store.create({ name: 'Other', id: 'other-id' })).id).toBe('other-id');
  });

  it('gives concurrent creates of the same name distinct ids', async () => {
    const created = await Promise.all(Array.from({ length: 5 }, () => store.create({ name: 'Same' })));
    expect(new Set(created.map((c) => c.id)).size).toBe(5);
    expect((await store.list()).canvases).toHaveLength(5);
  });

  it('falls back to "canvas" when the name has no usable characters', async () => {
    expect((await store.create({ name: '!!!' })).id).toBe('canvas');
  });

  it('rejects an empty name and a malformed id', async () => {
    await expectStoreError(store.create({ name: '   ' }), 'INVALID_INPUT');
    await expectStoreError(store.create({ name: 'Ok', id: '../escape' }), 'INVALID_INPUT');
  });

  it('lists canvases sorted by name with counts', async () => {
    await store.create({ name: 'Zeta' });
    const alpha = await store.create({ name: 'Alpha' });
    await store.addItems({ canvasId: alpha.id, items: [{ storyId: 'a--b' }] });
    const { thread } = await store.addThread({
      canvasId: alpha.id,
      thread: { author: 'user', body: 'one', anchor: { type: 'position', x: 0, y: 0 } },
    });
    await store.addThread({ canvasId: alpha.id, thread: { author: 'user', body: 'two', anchor: elementAnchor } });
    await store.resolveThread({ canvasId: alpha.id, threadId: thread.id });

    const { canvases, invalid } = await store.list();
    expect(invalid).toEqual([]);
    expect(canvases.map((c) => c.name)).toEqual(['Alpha', 'Zeta']);
    expect(canvases[0]).toMatchObject({
      id: 'alpha',
      view: 'grid',
      itemCount: 1,
      threadCount: 2,
      openThreadCount: 1,
    });
  });

  it('gets a canvas, or NOT_FOUND', async () => {
    const created = await store.create({ name: 'Board' });
    expect(await store.get({ id: 'board' })).toEqual(created);
    await expectStoreError(store.get({ id: 'missing' }), 'NOT_FOUND');
    await expectStoreError(store.get({ id: '../etc/passwd' }), 'NOT_FOUND');
  });

  it('renames without changing the id and bumps updatedAt', async () => {
    await store.create({ name: 'Old' });
    tick();
    const renamed = await store.rename({ id: 'old', name: 'New name' });
    expect(renamed).toMatchObject({
      id: 'old',
      name: 'New name',
      createdAt: T0.toISOString(),
      updatedAt: clock.toISOString(),
    });
    expect(parseCanvasFile(await readCanvasText('old'))).toEqual({ ok: true, canvas: renamed });
    await expectStoreError(store.rename({ id: 'old', name: '' }), 'INVALID_INPUT');
  });

  it('sets and removes the description, and sets the view, writing nothing when unchanged', async () => {
    await store.create({ name: 'Board' });
    tick();
    const described = await store.setDescription({ id: 'board', description: '  For the 0.2 review ' });
    expect(described).toMatchObject({ description: 'For the 0.2 review', updatedAt: clock.toISOString() });
    tick();
    expect((await store.setDescription({ id: 'board', description: 'For the 0.2 review' })).updatedAt).toBe(
      described.updatedAt,
    );
    expect(await store.setDescription({ id: 'board', description: null })).not.toHaveProperty('description');
    expect(await store.setDescription({ id: 'board', description: '' })).not.toHaveProperty('description');
    await expectStoreError(store.setDescription({ id: 'board', description: 'x'.repeat(2001) }), 'INVALID_INPUT');

    tick();
    const rows = await store.setView({ id: 'board', view: 'rows' });
    expect(rows).toMatchObject({ view: 'rows', updatedAt: clock.toISOString() });
    tick();
    const before = await readCanvasText('board');
    expect((await store.setView({ id: 'board', view: 'rows' })).updatedAt).toBe(rows.updatedAt);
    expect(await readCanvasText('board')).toBe(before);
    expect(parseCanvasFile(before)).toEqual({ ok: true, canvas: rows });
    tick();
    expect(await store.setView({ id: 'board', view: 'columns' })).toMatchObject({ view: 'columns' });
    await expectStoreError(store.setView({ id: 'board', view: 'board' as never }), 'INVALID_INPUT');
    await expectStoreError(store.setView({ id: 'nope', view: 'grid' }), 'NOT_FOUND');
  });

  it('sets and removes the canvas-wide viewport, writing nothing when unchanged', async () => {
    const created = await store.create({ name: 'Phones', viewport: { name: 'mobile1' } });
    expect(created.viewport).toEqual({ name: 'mobile1' });
    tick();
    const same = await store.setViewport({ id: created.id, viewport: { name: 'mobile1' } });
    expect(same.updatedAt).toBe(created.updatedAt);
    const wide = await store.setViewport({ id: created.id, viewport: { width: 1024 } });
    expect(wide.viewport).toEqual({ width: 1024 });
    expect(JSON.parse(await readCanvasText(created.id)).viewport).toEqual({ width: 1024 });
    const auto = await store.setViewport({ id: created.id, viewport: null });
    expect(auto).not.toHaveProperty('viewport');
    expect(await readCanvasText(created.id)).not.toContain('viewport');
    await expectStoreError(store.setViewport({ id: created.id, viewport: { name: '' } }), 'INVALID_INPUT');
    await expectStoreError(store.create({ name: 'Bad', viewport: { width: 0 } }), 'INVALID_INPUT');
    await expectStoreError(store.setViewport({ id: 'nope', viewport: null }), 'NOT_FOUND');
  });

  it("keeps the project's viewport list a page reported, in memory, falling back to Storybook's", async () => {
    expect(store.viewportOptions()).toMatchObject({ known: false });
    expect(store.viewportOptions().options.map((option) => option.key)).toEqual([
      'mobile1',
      'mobile2',
      'tablet',
      'desktop',
    ]);
    const phone = { key: 'phone', name: 'Phone', width: 375, height: 667, type: 'mobile' };
    expect(await store.reportViewportOptions({ options: [phone] })).toEqual({ count: 1 });
    expect(store.viewportOptions()).toEqual({ options: [phone], known: true });
    await expectStoreError(store.reportViewportOptions({ options: [{ ...phone, width: -1 }] }), 'INVALID_INPUT');
    expect(store.viewportOptions().known).toBe(true);
    await store.reportViewportOptions({ options: [] });
    expect(store.viewportOptions().known).toBe(false);
  });

  it('deletes a canvas file', async () => {
    await store.create({ name: 'Gone' });
    expect(await store.delete({ id: 'gone' })).toEqual({ id: 'gone' });
    expect(await readdir(dir)).toEqual([]);
    await expectStoreError(store.delete({ id: 'gone' }), 'NOT_FOUND');
  });

  it('leaves no temp files behind', async () => {
    await store.create({ name: 'Clean' });
    await store.rename({ id: 'clean', name: 'Still clean' });
    expect(await readdir(dir)).toEqual(['clean.json']);
  });
});

describe('story items', () => {
  beforeEach(async () => {
    await store.create({ name: 'Board' });
  });

  const ids = (canvas: { items: { id: string }[] }) => canvas.items.map((item) => item.id);
  const addOne = async (storyId: string, extra: object = {}) =>
    (await store.addItems({ canvasId: 'board', items: [{ storyId, ...extra }] })).items[0]!;

  it('adds stories in order in one write, at the end or at an index', async () => {
    const writes: CanvasChangeEvent[] = [];
    const unsubscribe = store.subscribe((event) => writes.push(event));
    const { items, canvas } = await store.addItems({
      canvasId: 'board',
      items: [
        { storyId: 'example-button--primary', note: '  Check the focus ring ' },
        { storyId: 'example-header--logged-in', placement: { x: 10, y: 20, width: 300 } },
        { storyId: 'example-button--primary' },
      ],
    });
    unsubscribe();
    expect(writes).toHaveLength(1);
    expect(items).toEqual([
      { id: expect.stringMatching(/^item-/), storyId: 'example-button--primary', note: 'Check the focus ring' },
      {
        id: expect.stringMatching(/^item-/),
        storyId: 'example-header--logged-in',
        placement: { x: 10, y: 20, width: 300 },
      },
      { id: expect.stringMatching(/^item-/), storyId: 'example-button--primary' },
    ]);
    expect(canvas.items).toEqual(items);
    expect((await store.get({ id: 'board' })).items).toEqual(items);

    const first = (await store.addItems({ canvasId: 'board', items: [{ storyId: 's--first' }], index: 0 })).items[0]!;
    expect(ids(await store.get({ id: 'board' }))).toEqual([first.id, ...items.map((item) => item.id)]);
  });

  it('removes an item, keeping threads anchored to it, and restores it in place', async () => {
    const a = await addOne('s--a');
    const b = await addOne('s--b', { note: 'b', placement: { x: 1, y: 2, width: 3, height: 4 } });
    const c = await addOne('s--c');
    await store.addThread({
      canvasId: 'board',
      thread: { author: 'user', body: 'hi', anchor: { type: 'story', itemId: b.id, storyId: 's--b' } },
    });

    const removed = await store.removeItem({ canvasId: 'board', itemId: b.id });
    expect(removed).toMatchObject({ item: b, index: 1 });
    expect(ids(removed.canvas)).toEqual([a.id, c.id]);
    expect(removed.canvas.threads).toHaveLength(1);

    const restored = await store.restoreItem({ canvasId: 'board', item: removed.item, index: removed.index });
    expect(restored.item).toEqual(b);
    expect(restored.canvas.items).toEqual([a, b, c]);
    await expectStoreError(store.restoreItem({ canvasId: 'board', item: b }), 'ALREADY_EXISTS');
    await expectStoreError(
      store.restoreItem({ canvasId: 'board', item: { ...b, id: 'item-new', storyId: '' } }),
      'INVALID_INPUT',
    );
    await expectStoreError(
      store.restoreItem({ canvasId: 'board', item: { ...b, id: 'item-new' }, index: -1 }),
      'INVALID_INPUT',
    );

    // Without an index (or with one past the end) the item goes last.
    await store.removeItem({ canvasId: 'board', itemId: a.id });
    expect(ids((await store.restoreItem({ canvasId: 'board', item: a, index: 99 })).canvas)).toEqual([
      b.id,
      c.id,
      a.id,
    ]);
  });

  it('moves an item, and writes nothing when it is already there', async () => {
    const a = await addOne('s--a');
    const b = await addOne('s--b');
    const c = await addOne('s--c');
    const moved = await store.moveItem({ canvasId: 'board', itemId: c.id, index: 0 });
    expect(moved.item).toEqual(c);
    expect(ids(moved.canvas)).toEqual([c.id, a.id, b.id]);

    tick();
    const before = await readCanvasText('board');
    const again = await store.moveItem({ canvasId: 'board', itemId: c.id, index: 0 });
    expect(again.canvas.updatedAt).toBe(moved.canvas.updatedAt);
    expect(await readCanvasText('board')).toBe(before);

    expect(ids((await store.moveItem({ canvasId: 'board', itemId: c.id, index: 99 })).canvas)).toEqual([
      a.id,
      b.id,
      c.id,
    ]);
    await expectStoreError(store.moveItem({ canvasId: 'board', itemId: 'item-x', index: 0 }), 'NOT_FOUND');
    await expectStoreError(store.moveItem({ canvasId: 'board', itemId: a.id, index: -1 }), 'INVALID_INPUT');
    await expectStoreError(store.moveItem({ canvasId: 'board', itemId: '', index: 0 }), 'INVALID_INPUT');
  });

  it('reorders several items in one write, and writes nothing when the order is already right', async () => {
    const a = await addOne('s--a');
    const b = await addOne('s--b');
    const c = await addOne('s--c');
    const d = await addOne('s--d');
    const writes: CanvasChangeEvent[] = [];
    const unsubscribe = store.subscribe((event) => writes.push(event));
    tick();
    const reordered = await store.reorderItems({ canvasId: 'board', itemIds: [d.id, b.id, d.id] });
    // Listed first (duplicates ignored), the rest after in their order.
    expect(ids(reordered.canvas)).toEqual([d.id, b.id, a.id, c.id]);
    expect(reordered.canvas.updatedAt).toBe(clock.toISOString());
    expect(writes).toHaveLength(1);

    tick();
    const before = await readCanvasText('board');
    const again = await store.reorderItems({ canvasId: 'board', itemIds: [d.id, b.id, a.id] });
    expect(again.canvas.updatedAt).toBe(reordered.canvas.updatedAt);
    expect(await readCanvasText('board')).toBe(before);
    expect(writes).toHaveLength(1);
    unsubscribe();

    await expectStoreError(store.reorderItems({ canvasId: 'board', itemIds: [a.id, 'item-x'] }), 'NOT_FOUND');
    await expectStoreError(store.reorderItems({ canvasId: 'board', itemIds: [] }), 'INVALID_INPUT');
    await expectStoreError(store.reorderItems({ canvasId: 'board', itemIds: [''] }), 'INVALID_INPUT');
    expect(await readCanvasText('board')).toBe(before);
  });

  it('keeps one order when the same item is moved many times at once', async () => {
    const a = await addOne('s--a');
    const b = await addOne('s--b');
    const writes: CanvasChangeEvent[] = [];
    const unsubscribe = store.subscribe((event) => writes.push(event));
    const results = await Promise.all(
      Array.from({ length: 5 }, () => store.moveItem({ canvasId: 'board', itemId: a.id, index: 1 })),
    );
    unsubscribe();
    expect(writes).toHaveLength(1);
    expect(results.every((result) => ids(result.canvas).join() === [b.id, a.id].join())).toBe(true);
  });

  it('sets and removes a note', async () => {
    const a = await addOne('s--a');
    tick();
    const noted = await store.setItemNote({ canvasId: 'board', itemId: a.id, note: '  Look at the hover state ' });
    expect(noted.item).toEqual({ ...a, note: 'Look at the hover state' });
    expect(noted.canvas.updatedAt).toBe(clock.toISOString());
    tick();
    const same = await store.setItemNote({ canvasId: 'board', itemId: a.id, note: 'Look at the hover state' });
    expect(same.canvas.updatedAt).toBe(noted.canvas.updatedAt);
    expect((await store.setItemNote({ canvasId: 'board', itemId: a.id, note: null })).item).toEqual(a);
    expect((await store.setItemNote({ canvasId: 'board', itemId: a.id, note: '   ' })).item).toEqual(a);
    await expectStoreError(
      store.setItemNote({ canvasId: 'board', itemId: a.id, note: 'x'.repeat(501) }),
      'INVALID_INPUT',
    );
    await expectStoreError(store.setItemNote({ canvasId: 'board', itemId: 'item-x', note: 'x' }), 'NOT_FOUND');
  });

  it('sets and removes a viewport, writing nothing when unchanged', async () => {
    const a = await addOne('s--a', { viewport: { name: 'mobile1' } });
    expect(a.viewport).toEqual({ name: 'mobile1' });
    tick();
    const set = await store.setItemViewport({ canvasId: 'board', itemId: a.id, viewport: { width: 390 } });
    expect(set.item).toEqual({ ...a, viewport: { width: 390 } });
    expect(set.canvas.updatedAt).toBe(clock.toISOString());
    tick();
    const same = await store.setItemViewport({ canvasId: 'board', itemId: a.id, viewport: { width: 390 } });
    expect(same.canvas.updatedAt).toBe(set.canvas.updatedAt);
    const reset = await store.setItemViewport({ canvasId: 'board', itemId: a.id, viewport: null });
    expect(reset.item).toEqual({ id: a.id, storyId: 's--a' });
    expect(await readCanvasText('board')).not.toContain('viewport');
    await expectStoreError(
      store.setItemViewport({ canvasId: 'board', itemId: a.id, viewport: { width: 10 } }),
      'INVALID_INPUT',
    );
    await expectStoreError(
      store.setItemViewport({ canvasId: 'board', itemId: a.id, viewport: 'mobile1' as never }),
      'INVALID_INPUT',
    );
    await expectStoreError(store.setItemViewport({ canvasId: 'board', itemId: 'item-x', viewport: null }), 'NOT_FOUND');
  });

  it('sets and removes a placement', async () => {
    const a = await addOne('s--a');
    const placed = await store.setItemPlacement({
      canvasId: 'board',
      itemId: a.id,
      placement: { x: -5, y: 7, width: 300, height: 120 },
    });
    expect(placed.item).toEqual({ ...a, placement: { x: -5, y: 7, width: 300, height: 120 } });
    const auto = await store.setItemPlacement({
      canvasId: 'board',
      itemId: a.id,
      placement: { x: -5, y: 7, width: 300 },
    });
    expect(auto.item.placement).not.toHaveProperty('height');
    // The same placement again (keys in another order) writes nothing.
    const writes: unknown[] = [];
    const unsubscribe = store.subscribe((event) => writes.push(event));
    tick();
    const same = await store.setItemPlacement({
      canvasId: 'board',
      itemId: a.id,
      placement: { width: 300, y: 7, x: -5 },
    });
    expect(same.canvas.updatedAt).toBe(auto.canvas.updatedAt);
    expect(writes).toEqual([]);
    unsubscribe();
    expect((await store.setItemPlacement({ canvasId: 'board', itemId: a.id, placement: null })).item).toEqual(a);
    tick();
    const stillNone = await store.setItemPlacement({ canvasId: 'board', itemId: a.id, placement: null });
    expect(stillNone.canvas.updatedAt).not.toBe(clock.toISOString());
    await expectStoreError(
      store.setItemPlacement({ canvasId: 'board', itemId: a.id, placement: { x: 0, y: 0, width: 0 } }),
      'INVALID_INPUT',
    );
    await expectStoreError(
      store.setItemPlacement({ canvasId: 'board', itemId: 'item-x', placement: null }),
      'NOT_FOUND',
    );
  });

  it('rejects invalid items and unknown ids', async () => {
    await expectStoreError(store.addItems({ canvasId: 'board', items: [{ storyId: '' }] }), 'INVALID_INPUT');
    await expectStoreError(store.addItems({ canvasId: 'board', items: [] }), 'INVALID_INPUT');
    await expectStoreError(
      store.addItems({ canvasId: 'board', items: [{ storyId: 's', id: 'item-mine' } as never] }),
      'INVALID_INPUT',
    );
    await expectStoreError(
      store.addItems({ canvasId: 'board', items: [{ storyId: 's', placement: { x: 0, y: 0, width: -1 } }] }),
      'INVALID_INPUT',
    );
    await expectStoreError(
      store.addItems({ canvasId: 'board', items: [{ storyId: 's' }], index: -1 }),
      'INVALID_INPUT',
    );
    await expectStoreError(store.removeItem({ canvasId: 'board', itemId: 'item-x' }), 'NOT_FOUND');
    await expectStoreError(store.addItems({ canvasId: 'nope', items: [{ storyId: 's' }] }), 'NOT_FOUND');
    expect((await store.get({ id: 'board' })).items).toEqual([]);
  });
});

describe('threads', () => {
  beforeEach(async () => {
    await store.create({ name: 'Board' });
  });

  it('adds a thread, replies, resolves, reopens and deletes', async () => {
    tick();
    const { thread } = await store.addThread({
      canvasId: 'board',
      thread: { author: 'user', body: '  Make this bigger  ', anchor: elementAnchor },
    });
    expect(thread).toMatchObject({
      id: expect.stringMatching(/^thread-/),
      author: 'user',
      body: 'Make this bigger',
      status: 'open',
      anchor: elementAnchor,
      createdAt: clock.toISOString(),
      replies: [],
    });

    tick();
    const replied = await store.addReply({
      canvasId: 'board',
      threadId: thread.id,
      reply: { author: 'agent', body: 'Done' },
    });
    expect(replied.reply).toMatchObject({ author: 'agent', body: 'Done', createdAt: clock.toISOString() });
    expect(replied.thread.replies).toEqual([replied.reply]);

    tick();
    const resolved = await store.resolveThread({ canvasId: 'board', threadId: thread.id });
    expect(resolved.thread).toMatchObject({ status: 'resolved', resolvedAt: clock.toISOString() });
    tick();
    const resolvedAgain = await store.resolveThread({ canvasId: 'board', threadId: thread.id });
    expect(resolvedAgain.thread.resolvedAt).toBe(resolved.thread.resolvedAt);
    expect(resolvedAgain.canvas.updatedAt).toBe(resolved.canvas.updatedAt);

    const reopened = await store.reopenThread({ canvasId: 'board', threadId: thread.id });
    expect(reopened.thread.status).toBe('open');
    expect(reopened.thread).not.toHaveProperty('resolvedAt');

    const deleted = await store.deleteThread({ canvasId: 'board', threadId: thread.id });
    expect(deleted.canvas.threads).toEqual([]);
  });

  it('accepts story and position anchors', async () => {
    const story = await store.addThread({
      canvasId: 'board',
      thread: {
        author: 'agent',
        body: 'Story',
        anchor: { type: 'story', itemId: 'item-1', storyId: 's--a', x: 4, y: 5 },
      },
    });
    expect(story.thread.anchor).toEqual({ type: 'story', itemId: 'item-1', storyId: 's--a', x: 4, y: 5 });
    const spot = await store.addThread({
      canvasId: 'board',
      thread: { author: 'user', body: 'Spot', anchor: { type: 'position', x: -4, y: 5 } },
    });
    expect(spot.thread.anchor).toEqual({ type: 'position', x: -4, y: 5 });
  });

  it('rejects bad thread input and unknown threads', async () => {
    await expectStoreError(
      store.addThread({ canvasId: 'board', thread: { author: 'user', body: ' ', anchor: elementAnchor } }),
      'INVALID_INPUT',
    );
    await expectStoreError(
      store.addThread({
        canvasId: 'board',
        // @ts-expect-error: invalid author on purpose
        thread: { author: 'robot', body: 'x', anchor: elementAnchor },
      }),
      'INVALID_INPUT',
    );
    await expectStoreError(
      store.addThread({
        canvasId: 'board',
        thread: { author: 'user', body: 'x', anchor: { type: 'frame', frameId: 'f', storyId: 's' } as never },
      }),
      'INVALID_INPUT',
    );
    await expectStoreError(
      store.addReply({ canvasId: 'board', threadId: 'thread-x', reply: { author: 'agent', body: 'x' } }),
      'NOT_FOUND',
    );
    await expectStoreError(store.resolveThread({ canvasId: 'board', threadId: 'thread-x' }), 'NOT_FOUND');
    await expectStoreError(store.reopenThread({ canvasId: 'board', threadId: 'thread-x' }), 'NOT_FOUND');
    await expectStoreError(store.deleteThread({ canvasId: 'board', threadId: 'thread-x' }), 'NOT_FOUND');
  });

  it('restores a deleted thread with its id, replies, status and place (undo of delete)', async () => {
    const first = (
      await store.addThread({ canvasId: 'board', thread: { author: 'user', body: 'a', anchor: elementAnchor } })
    ).thread;
    const second = (
      await store.addThread({ canvasId: 'board', thread: { author: 'agent', body: 'b', anchor: elementAnchor } })
    ).thread;
    await store.addReply({ canvasId: 'board', threadId: first.id, reply: { author: 'agent', body: 'r' } });
    const full = (await store.resolveThread({ canvasId: 'board', threadId: first.id })).thread;
    await store.deleteThread({ canvasId: 'board', threadId: first.id });

    const restored = await store.restoreThread({ canvasId: 'board', thread: full, index: 0 });
    expect(restored.thread).toEqual(full);
    expect(restored.canvas.threads).toEqual([full, second]);
    await expectStoreError(store.restoreThread({ canvasId: 'board', thread: full }), 'ALREADY_EXISTS');
    await expectStoreError(
      store.restoreThread({ canvasId: 'board', thread: { ...full, id: 'thread-new', body: '' } }),
      'INVALID_INPUT',
    );
    await expectStoreError(store.restoreThread({ canvasId: 'board', thread: full, index: -1 }), 'INVALID_INPUT');
    await store.deleteThread({ canvasId: 'board', threadId: full.id });
    expect((await store.restoreThread({ canvasId: 'board', thread: full, index: 99 })).canvas.threads).toEqual([
      second,
      full,
    ]);
  });
});

describe('strokes', () => {
  it('adds and removes strokes, keeping points on one line in the file', async () => {
    await store.create({ name: 'Board' });
    const { stroke } = await store.addStroke({
      canvasId: 'board',
      stroke: {
        color: '#f00',
        width: 2,
        points: [
          [0, 0],
          [10, 5],
        ],
      },
    });
    expect(stroke.id).toMatch(/^stroke-/);
    expect(await readCanvasText('board')).toContain('"points": [[0,0],[10,5]]');
    await expectStoreError(
      store.addStroke({ canvasId: 'board', stroke: { color: '#f00', width: 2, points: [] } }),
      'INVALID_INPUT',
    );
    const { canvas } = await store.removeStroke({ canvasId: 'board', strokeId: stroke.id });
    expect(canvas.strokes).toEqual([]);
    await expectStoreError(store.removeStroke({ canvasId: 'board', strokeId: stroke.id }), 'NOT_FOUND');
  });

  it('restores strokes with their ids at an index, skipping ones already there', async () => {
    await store.create({ name: 'Board' });
    const add = async (x: number) =>
      (await store.addStroke({ canvasId: 'board', stroke: { color: '#f00', width: 2, points: [[x, 0]] } })).stroke;
    const a = await add(1);
    const b = await add(2);
    const c = await add(3);
    await store.removeStroke({ canvasId: 'board', strokeId: b.id });

    const restored = await store.restoreStrokes({ canvasId: 'board', strokes: [b], index: 1 });
    expect(restored.strokes).toEqual([b]);
    expect(restored.canvas.strokes).toEqual([a, b, c]);
    expect((await store.get({ id: 'board' })).strokes).toEqual([a, b, c]);

    // Already there: nothing is written.
    const again = await store.restoreStrokes({ canvasId: 'board', strokes: [b, b] });
    expect(again.strokes).toEqual([]);
    expect(again.canvas.updatedAt).toBe(restored.canvas.updatedAt);

    // Without an index (or past the end) they go last; duplicates in the input count once.
    await store.removeStroke({ canvasId: 'board', strokeId: a.id });
    const last = await store.restoreStrokes({ canvasId: 'board', strokes: [a, a, c], index: 99 });
    expect(last.strokes).toEqual([a]);
    expect(last.canvas.strokes).toEqual([b, c, a]);

    await expectStoreError(
      store.restoreStrokes({ canvasId: 'board', strokes: [{ ...a, id: 'stroke-new', points: [] }] }),
      'INVALID_INPUT',
    );
    await expectStoreError(store.restoreStrokes({ canvasId: 'board', strokes: [a], index: -1 }), 'INVALID_INPUT');
    await expectStoreError(store.restoreStrokes({ canvasId: 'nope', strokes: [a] }), 'NOT_FOUND');
  });

  it('clears all strokes and returns them, so a clear can be undone', async () => {
    await store.create({ name: 'Board' });
    const a = (await store.addStroke({ canvasId: 'board', stroke: { color: '#f00', width: 2, points: [[0, 0]] } }))
      .stroke;
    const b = (await store.addStroke({ canvasId: 'board', stroke: { color: '#00f', width: 4, points: [[1, 1]] } }))
      .stroke;
    const cleared = await store.clearStrokes({ canvasId: 'board' });
    expect(cleared.strokes).toEqual([a, b]);
    expect(cleared.canvas.strokes).toEqual([]);

    const empty = await store.clearStrokes({ canvasId: 'board' });
    expect(empty.strokes).toEqual([]);
    expect(empty.canvas.updatedAt).toBe(cleared.canvas.updatedAt);

    const back = await store.restoreStrokes({ canvasId: 'board', strokes: cleared.strokes, index: 0 });
    expect(back.canvas.strokes).toEqual([a, b]);
  });

  it('removes several strokes in one write and returns the removed ones', async () => {
    await store.create({ name: 'Board' });
    const add = async (x: number) =>
      (await store.addStroke({ canvasId: 'board', stroke: { color: '#f00', width: 2, points: [[x, x]] } })).stroke;
    const [a, b, c] = [await add(0), await add(1), await add(2)];
    const writes: string[] = [];
    const unsubscribe = store.subscribe((event) => writes.push(event.type));
    const removed = await store.removeStrokes({ canvasId: 'board', strokeIds: [c.id, a.id, 'stroke-gone', a.id] });
    unsubscribe();
    expect(writes).toEqual(['changed']);
    expect(removed.strokes).toEqual([a, c]);
    expect(removed.canvas.strokes).toEqual([b]);

    const none = await store.removeStrokes({ canvasId: 'board', strokeIds: [a.id] });
    expect(none.strokes).toEqual([]);
    expect(none.canvas.updatedAt).toBe(removed.canvas.updatedAt);

    await expectStoreError(store.removeStrokes({ canvasId: 'board', strokeIds: [1] as never }), 'INVALID_INPUT');
    await expectStoreError(store.removeStrokes({ canvasId: 'nope', strokeIds: [a.id] }), 'NOT_FOUND');
  });
});

describe('invalid files', () => {
  it('reports corrupt and mismatched files in the list and never overwrites them', async () => {
    await store.create({ name: 'Good' });
    await writeFile(fileOf('broken'), '{ "schemaVersion": 1, ');
    await writeFile(fileOf('other'), serializeCanvasFile({ ...(await store.get({ id: 'good' })), id: 'good' }));
    await writeFile(join(dir, 'Not A Slug.json'), '{}');
    await writeFile(join(dir, 'notes.txt'), 'ignored');

    const { canvases, invalid } = await store.list();
    expect(canvases.map((c) => c.id)).toEqual(['good']);
    expect(invalid.map((i) => i.file)).toEqual(['Not A Slug.json', 'broken.json', 'other.json']);
    expect(invalid[1]!.errors[0]).toMatch(/^invalid JSON/);
    expect(invalid[2]!.errors[0]).toMatch(/does not match the file name/);

    const error = await expectStoreError(store.get({ id: 'broken' }), 'INVALID_FILE');
    expect(error.errors[0]).toMatch(/^invalid JSON/);
    await expectStoreError(store.rename({ id: 'broken', name: 'Fixed' }), 'INVALID_FILE');
    await expectStoreError(store.addItems({ canvasId: 'broken', items: [{ storyId: 's' }] }), 'INVALID_FILE');
    expect(await readCanvasText('broken')).toBe('{ "schemaVersion": 1, ');
  });

  it('reports a file with another schemaVersion', async () => {
    const canvas = await store.create({ name: 'Old' });
    await writeFile(fileOf('old'), JSON.stringify({ ...canvas, schemaVersion: 3 }));
    const error = await expectStoreError(store.get({ id: 'old' }), 'INVALID_FILE');
    expect(error.errors[0]).toMatch(/unsupported version 3/);
    expect((await store.list()).invalid.map((i) => i.id)).toEqual(['old']);
  });
});

describe('version 1 files', () => {
  const v1Text = readFileSync(new URL('../__fixtures__/v1/example-canvas.json', import.meta.url), 'utf8');
  const exampleV1 = (name: string) => readFileSync(new URL(`../__fixtures__/v1/${name}.json`, import.meta.url), 'utf8');

  it('lists and reads a version 1 file as version 2 without rewriting it', async () => {
    await writeFile(fileOf('design-review'), v1Text);
    const { canvases, invalid } = await store.list();
    expect(invalid).toEqual([]);
    expect(canvases).toEqual([
      expect.objectContaining({
        id: 'design-review',
        view: 'canvas',
        itemCount: 2,
        threadCount: 3,
        openThreadCount: 2,
      }),
    ]);
    const canvas = await store.get({ id: 'design-review' });
    expect(canvas.schemaVersion).toBe(2);
    expect(canvas.items.map((item) => item.id)).toEqual(['frame-header01', 'frame-button01']);
    expect(await readCanvasText('design-review')).toBe(v1Text);
  });

  it('writes a version 1 file back as version 2 on the next change, keeping everything', async () => {
    await writeFile(fileOf('design-review'), v1Text);
    const before = await store.get({ id: 'design-review' });
    tick();
    const { canvas } = await store.addReply({
      canvasId: 'design-review',
      threadId: 'comment-login01',
      reply: { author: 'agent', body: 'Following up' },
    });
    const text = await readCanvasText('design-review');
    expect(JSON.parse(text).schemaVersion).toBe(2);
    expect(text).toBe(serializeCanvasFile(canvas));
    expect(canvas.items).toEqual(before.items);
    expect(canvas.strokes).toEqual(before.strokes);
    expect(canvas.threads[0]!.replies.map((r) => r.body)).toEqual([
      'Done: Header now passes primary={false} to the Log in button.',
      'Following up',
    ]);
    expect(canvas.threads.slice(1)).toEqual(before.threads.slice(1));
  });

  it.each(['component-review', 'testing'])(
    'upgrades the 0.1.0 example canvas "%s" on its next change',
    async (name) => {
      const text = exampleV1(name);
      await writeFile(fileOf(name), text);
      const before = await store.get({ id: name });
      await store.setView({ id: name, view: 'grid' });
      const after = await store.get({ id: name });
      expect({ ...after, view: before.view, updatedAt: before.updatedAt }).toEqual(before);
      expect(JSON.parse(await readCanvasText(name))).toMatchObject({ schemaVersion: 2, view: 'grid' });
    },
  );
});

describe('concurrent writers', () => {
  it('keeps every change when many operations run at once', async () => {
    await store.create({ name: 'Board' });
    await Promise.all([
      ...Array.from({ length: 10 }, (_, i) =>
        store.addThread({
          canvasId: 'board',
          thread: { author: i % 2 ? 'agent' : 'user', body: `c${i}`, anchor: elementAnchor },
        }),
      ),
      ...Array.from({ length: 10 }, (_, i) => store.addItems({ canvasId: 'board', items: [{ storyId: `s--${i}` }] })),
      store.rename({ id: 'board', name: 'Renamed' }),
    ]);
    const canvas = await store.get({ id: 'board' });
    expect(canvas.name).toBe('Renamed');
    expect(canvas.threads.map((c) => c.body).sort()).toEqual(Array.from({ length: 10 }, (_, i) => `c${i}`).sort());
    expect(canvas.items).toHaveLength(10);
  });

  it('shares one store per directory through getCanvasStore', () => {
    expect(getCanvasStore({ dir })).toBe(getCanvasStore({ dir: `${dir}/.` }));
  });

  it('re-applies its change when the file is edited by hand mid-operation', async () => {
    let edited = false;
    const racing = createCanvasStore({
      dir,
      now,
      beforeCommit: async (id) => {
        if (edited) return;
        edited = true;
        // A person renames the canvas in their editor while the store is adding an item.
        const canvas = parseCanvasFile(await readCanvasText(id));
        if (!canvas.ok) throw new Error('fixture');
        await writeFile(fileOf(id), serializeCanvasFile({ ...canvas.canvas, name: 'Hand edit' }));
      },
    });
    await racing.create({ name: 'Board' });
    const { canvas } = await racing.addItems({ canvasId: 'board', items: [{ storyId: 's--a' }] });
    expect(canvas.name).toBe('Hand edit');
    expect(canvas.items).toHaveLength(1);
    expect(await racing.get({ id: 'board' })).toEqual(canvas);
  });

  it('gives up with CONFLICT, writing nothing, if the file never stops changing', async () => {
    let n = 0;
    const racing = createCanvasStore({
      dir,
      now,
      beforeCommit: async (id) => {
        const canvas = parseCanvasFile(await readCanvasText(id));
        if (!canvas.ok) throw new Error('fixture');
        await writeFile(fileOf(id), serializeCanvasFile({ ...canvas.canvas, name: `Edit ${++n}` }));
      },
    });
    await racing.create({ name: 'Board' });
    await expectStoreError(racing.rename({ id: 'board', name: 'Mine' }), 'CONFLICT');
    expect((await racing.get({ id: 'board' })).name).toBe(`Edit ${n}`);
  });
});

describe('change events', () => {
  it('notifies subscribers of the store’s own writes', async () => {
    const rec = recorder(store);
    const canvas = await store.create({ name: 'Board' });
    const { canvas: renamed } = { canvas: await store.rename({ id: 'board', name: 'B' }) };
    await store.delete({ id: 'board' });
    expect(rec.events).toEqual([
      { type: 'changed', id: 'board', canvas, source: 'store' },
      { type: 'changed', id: 'board', canvas: renamed, source: 'store' },
      { type: 'deleted', id: 'board', source: 'store' },
    ]);
    rec.unsubscribe();
    await store.create({ name: 'Quiet' });
    expect(rec.events).toHaveLength(3);
  });

  describe('while watching', () => {
    beforeEach(async () => {
      await store.watch();
    });

    it('broadcasts an external edit once', async () => {
      const canvas = await store.create({ name: 'Board' });
      const rec = recorder(store);
      const edited = { ...canvas, name: 'Edited by hand' };
      await writeFile(fileOf('board'), serializeCanvasFile(edited));
      expect(await rec.next()).toEqual({ type: 'changed', id: 'board', canvas: edited, source: 'external' });
      await delay(150);
      expect(rec.events).toHaveLength(1);
    });

    it('broadcasts a canvas file added by hand', async () => {
      const rec = recorder(store);
      const other = createCanvasStore({ dir, now }); // e.g. another process
      const canvas = await other.create({ name: 'From elsewhere' });
      expect(await rec.next()).toEqual({ type: 'changed', id: canvas.id, canvas, source: 'external' });
    });

    it('does not re-broadcast its own writes as external edits', async () => {
      const rec = recorder(store);
      await store.create({ name: 'Board' });
      for (let i = 0; i < 5; i++) {
        await store.addItems({ canvasId: 'board', items: [{ storyId: `s--${i}` }] });
      }
      await store.delete({ id: 'board' });
      await delay(200);
      expect(rec.events.map((e) => e.source)).toEqual(Array(7).fill('store'));
    });

    it('broadcasts an external delete', async () => {
      await store.create({ name: 'Board' });
      const rec = recorder(store);
      await unlink(fileOf('board'));
      expect(await rec.next()).toEqual({ type: 'deleted', id: 'board', source: 'external' });
    });

    it('broadcasts an external delete of a canvas created a while ago', async () => {
      // On macOS, fs.watch never reported deleting a file the store had created as a hard link;
      // the immediate delete above only passed because the create's own events were still arriving.
      await store.create({ name: 'Board' });
      await delay(300);
      const rec = recorder(store);
      await unlink(fileOf('board'));
      expect(await rec.next()).toEqual({ type: 'deleted', id: 'board', source: 'external' });
    });

    it('broadcasts a corrupt external edit as invalid, then the fix', async () => {
      const canvas = await store.create({ name: 'Board' });
      const rec = recorder(store);
      await writeFile(fileOf('board'), '{ oops');
      const invalid = await rec.next();
      expect(invalid).toMatchObject({ type: 'invalid', id: 'board', source: 'external' });
      expect((invalid as { errors: string[] }).errors[0]).toMatch(/^invalid JSON/);

      await writeFile(fileOf('board'), serializeCanvasFile(canvas));
      expect(await rec.next()).toEqual({ type: 'changed', id: 'board', canvas, source: 'external' });
    });

    it('ignores temp and non-canvas files', async () => {
      const rec = recorder(store);
      await writeFile(join(dir, '.board.json.1.abc.tmp'), 'x');
      await writeFile(join(dir, 'readme.txt'), 'x');
      await delay(200);
      expect(rec.events).toEqual([]);
    });

    it('stops watching after close', async () => {
      const canvas = await store.create({ name: 'Board' });
      await store.close();
      const rec = recorder(store);
      await writeFile(fileOf('board'), serializeCanvasFile({ ...canvas, name: 'Unseen' }));
      await delay(200);
      expect(rec.events).toEqual([]);
    });
  });
});

describe('rendered heights', () => {
  it('keeps reported heights in memory without touching the file or emitting a change', async () => {
    await store.create({ name: 'Board' });
    const [frame] = (await store.addItems({ canvasId: 'board', items: [{ storyId: 'example-button--primary' }] }))
      .items as [StoryItem];
    const before = await readCanvasText('board');
    const rec = recorder(store);
    tick();
    expect(await store.reportRenderedHeights({ canvasId: 'board', heights: { [frame.id]: 67.6 } })).toEqual({
      canvasId: 'board',
    });
    expect(store.renderedHeights('board')).toEqual(new Map([[frame.id, 68]]));
    expect(await readCanvasText('board')).toBe(before);
    expect(rec.events).toEqual([]);
    rec.unsubscribe();
  });

  /** A canvas called "board" with items `a`, `b` and `c` (their real ids). */
  async function boardWithItems() {
    await store.create({ name: 'Board' });
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const [frame] = (await store.addItems({ canvasId: 'board', items: [{ storyId: 'example-button--primary' }] }))
        .items as [StoryItem];
      ids.push(frame.id);
    }
    const [a, b, c] = ids as [string, string, string];
    return { a, b, c };
  }

  it('merges reports, forgets an item on null and clears on delete', async () => {
    const { a, b, c } = await boardWithItems();
    await store.reportRenderedHeights({ canvasId: 'board', heights: { [a]: 68, [b]: 63 } });
    await store.reportRenderedHeights({ canvasId: 'board', heights: { [a]: null, [c]: 400 } });
    expect(store.renderedHeights('board')).toEqual(
      new Map([
        [b, 63],
        [c, 400],
      ]),
    );
    await store.delete({ id: 'board' });
    expect(store.renderedHeights('board').size).toBe(0);
  });

  it('forgets earlier heights on a replacing report', async () => {
    const { a, b, c } = await boardWithItems();
    await store.reportRenderedHeights({ canvasId: 'board', heights: { [a]: 68, [b]: 63 } });
    await store.reportRenderedHeights({ canvasId: 'board', heights: { [c]: 10 }, replace: true });
    expect(store.renderedHeights('board')).toEqual(new Map([[c, 10]]));
    await store.reportRenderedHeights({ canvasId: 'board', heights: {}, replace: true });
    expect(store.renderedHeights('board').size).toBe(0);
  });

  it('returns a copy, and an empty map for an unknown canvas', async () => {
    const { a } = await boardWithItems();
    await store.reportRenderedHeights({ canvasId: 'board', heights: { [a]: 68 } });
    (store.renderedHeights('board') as Map<string, number>).set(a, 1);
    expect(store.renderedHeights('board').get(a)).toBe(68);
    expect(store.renderedHeights('other').size).toBe(0);
  });

  it('stores nothing for a canvas that has no file, or an invalid one', async () => {
    await expectStoreError(store.reportRenderedHeights({ canvasId: 'made-up', heights: { a: 68 } }), 'NOT_FOUND');
    expect(store.renderedHeights('made-up').size).toBe(0);
    await writeFile(fileOf('broken'), '{ not json');
    await expectStoreError(store.reportRenderedHeights({ canvasId: 'broken', heights: { a: 68 } }), 'INVALID_FILE');
    expect(store.renderedHeights('broken').size).toBe(0);
  });

  it('ignores item ids that are not on the canvas', async () => {
    const { a } = await boardWithItems();
    await store.reportRenderedHeights({ canvasId: 'board', heights: { [a]: 68, 'frame-made-up': 90, x: 1 } });
    expect(store.renderedHeights('board')).toEqual(new Map([[a, 68]]));
  });

  it('forgets a removed item, and every height when the file is deleted by hand', async () => {
    const { a, b } = await boardWithItems();
    await store.watch();
    await store.reportRenderedHeights({ canvasId: 'board', heights: { [a]: 68, [b]: 63 } });
    await store.removeItem({ canvasId: 'board', itemId: a });
    expect(store.renderedHeights('board')).toEqual(new Map([[b, 63]]));
    const rec = recorder(store);
    const deleted = rec.next((event) => event.type === 'deleted');
    await unlink(fileOf('board'));
    await deleted;
    expect(store.renderedHeights('board').size).toBe(0);
    rec.unsubscribe();
  });

  it('forgets items removed by a hand edit', async () => {
    const { a, b } = await boardWithItems();
    await store.watch();
    await store.reportRenderedHeights({ canvasId: 'board', heights: { [a]: 68, [b]: 63 } });
    const canvas = await store.get({ id: 'board' });
    const rec = recorder(store);
    const changed = rec.next((event) => event.type === 'changed');
    await writeFile(
      fileOf('board'),
      serializeCanvasFile({ ...canvas, items: canvas.items.filter((item) => item.id !== a) }),
    );
    await changed;
    expect(store.renderedHeights('board')).toEqual(new Map([[b, 63]]));
    rec.unsubscribe();
  });

  it('stays bounded under a flood of made-up canvases and items', async () => {
    const { a } = await boardWithItems();
    const madeUp = (n: number) => Object.fromEntries(Array.from({ length: 999 }, (_, i) => [`frame-${n}-${i}`, 50]));
    const results = await Promise.allSettled(
      Array.from({ length: 300 }, (_, n) =>
        store.reportRenderedHeights({ canvasId: `made-up-${n}`, heights: madeUp(n) }),
      ),
    );
    expect(results.every((result) => result.status === 'rejected')).toBe(true);
    for (let n = 0; n < 50; n++) {
      await store.reportRenderedHeights({ canvasId: 'board', heights: { ...madeUp(n), [a]: 68 } });
    }
    for (let n = 0; n < 300; n++) expect(store.renderedHeights(`made-up-${n}`).size).toBe(0);
    expect(store.renderedHeights('board')).toEqual(new Map([[a, 68]]));
  });

  it('rejects malformed reports', async () => {
    await expectStoreError(store.reportRenderedHeights({ canvasId: 'board', heights: { a: -1 } }), 'INVALID_INPUT');
    await expectStoreError(
      store.reportRenderedHeights({ canvasId: 'board', heights: { a: Infinity } }),
      'INVALID_INPUT',
    );
    await expectStoreError(
      store.reportRenderedHeights({ canvasId: 'board', heights: 'tall' as unknown as Record<string, number> }),
      'INVALID_INPUT',
    );
    await expectStoreError(store.reportRenderedHeights({ canvasId: 'Not A Slug', heights: {} }), 'NOT_FOUND');
    expect(store.renderedHeights('board').size).toBe(0);
  });
});
