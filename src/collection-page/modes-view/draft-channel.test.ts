import { describe, expect, it, vi } from 'vitest';

import {
  COLLECTION_REQUEST,
  COLLECTION_RESPONSE,
  type ChannelLike,
  type CollectionRequest,
  CollectionRequestError,
  decodeCollectionMessage,
  encodeCollectionMessage,
  onCollectionChanged,
  requestCollection,
} from '../../channel';
import type { CollectionFile } from '../../collection-file';
import { draftModesCollection } from '../../modes-view';
import { DRAFT_THREADS_MESSAGE, createDraftChannel, saveDraft } from './draft-channel';

const NOW = new Date('2026-12-04T10:00:00Z');
const draft = () => draftModesCollection('example-button--themed', { title: 'Example/Button', name: 'Themed' }, NOW);

/** A stand-in for the preview channel: records what is emitted and lets a test answer requests. */
function fakeReal(answer?: (op: string, args: unknown) => unknown) {
  const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  const emitted: { event: string; args: unknown[] }[] = [];
  const channel: ChannelLike = {
    emit(event: string, ...args: unknown[]) {
      emitted.push({ event, args });
      if (event !== COLLECTION_REQUEST || !answer) return;
      const request = args[0] as CollectionRequest;
      const body = decodeCollectionMessage<{ op: string; args: unknown }>(request.payload)!;
      const result = answer(body.op, body.args);
      queueMicrotask(() => {
        for (const listener of listeners.get(COLLECTION_RESPONSE) ?? []) {
          listener({ id: request.id, payload: encodeCollectionMessage({ success: true, result }) });
        }
      });
    },
    on(event: string, listener: (...args: unknown[]) => void) {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    off(event: string, listener: (...args: unknown[]) => void) {
      listeners.get(event)?.delete(listener);
    },
  } as ChannelLike;
  return { channel, emitted, listeners };
}

describe('draftModesCollection', () => {
  it('holds the one story in the columns view, with every mode', () => {
    const collection = draft();
    expect(collection.id).toBe('modes-example-button-themed');
    expect(collection.name).toBe('Button / Themed modes');
    expect(collection.view).toBe('columns');
    expect(collection.items).toEqual([{ id: 'item-modes-view', storyId: 'example-button--themed' }]);
  });
});

describe('createDraftChannel', () => {
  it('answers edits to the draft from memory, with a change event first, and never reaches the server', async () => {
    const real = fakeReal();
    const onChange = vi.fn();
    const channel = createDraftChannel(real.channel, draft(), onChange);
    const events: string[] = [];
    onCollectionChanged(channel, (event) => events.push(event.type));

    const result = await requestCollection(channel, 'setView', { id: draft().id, view: 'rows' });

    expect(result.view).toBe('rows');
    expect(channel.current().view).toBe('rows');
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ view: 'rows' }));
    expect(events).toEqual(['changed']);
    expect(real.emitted.filter((entry) => entry.event === COLLECTION_REQUEST)).toEqual([]);
  });

  it('arranges the draft as the store does: the given order, the arrangement saved, every position cleared', async () => {
    const channel = createDraftChannel(fakeReal().channel, draft());
    const collectionId = draft().id;
    await requestCollection(channel, 'addItems', {
      collectionId,
      items: [{ storyId: 'example-header--themed', position: { x: 0, y: 0 } }],
    });
    const added = channel.current().items[1]!.id;

    await requestCollection(channel, 'setView', {
      id: collectionId,
      view: 'rows',
      arrange: true,
      order: [added, 'item-modes-view'],
    });

    const arranged = channel.current();
    expect(arranged.view).toBe('rows');
    expect(arranged.items.map((item) => item.id)).toEqual([added, 'item-modes-view']);
    expect(arranged.items.every((item) => item.position === undefined)).toBe(true);
  });

  it('keeps item edits: modes, viewport, position and the collection viewport', async () => {
    const channel = createDraftChannel(fakeReal().channel, draft());
    const collectionId = draft().id;
    const itemId = 'item-modes-view';

    await requestCollection(channel, 'setItemModes', { collectionId, itemId, modes: ['dark'] });
    await requestCollection(channel, 'setItemViewport', { collectionId, itemId, viewport: { width: 600 } });
    await requestCollection(channel, 'setItemPositions', {
      collectionId,
      positions: [{ itemId, position: { x: 4, y: 8 } }],
    });
    const { item } = await requestCollection(channel, 'setItemNote', { collectionId, itemId, note: 'Check contrast' });

    expect(item).toEqual({
      id: itemId,
      storyId: 'example-button--themed',
      modes: ['dark'],
      viewport: { width: 600 },
      position: { x: 4, y: 8 },
      note: 'Check contrast',
    });

    const cleared = await requestCollection(channel, 'setViewport', {
      id: collectionId,
      viewport: { name: 'mobile1' },
      applyToAll: true,
    });
    expect(cleared.viewport).toEqual({ name: 'mobile1' });
    expect(cleared.items[0]!.viewport).toBeUndefined();
  });

  it('adds, removes and restores stories', async () => {
    const channel = createDraftChannel(fakeReal().channel, draft());
    const collectionId = draft().id;

    const { items } = await requestCollection(channel, 'addItems', {
      collectionId,
      items: [{ storyId: 'example-header--themed' }],
    });
    expect(channel.current().items.map((i) => i.storyId)).toEqual(['example-button--themed', 'example-header--themed']);

    const removed = await requestCollection(channel, 'removeItem', { collectionId, itemId: items[0]!.id });
    expect(channel.current().items).toHaveLength(1);
    await requestCollection(channel, 'restoreItem', { collectionId, item: removed.item, index: removed.index });
    expect(channel.current().items[1]!.id).toBe(items[0]!.id);
  });

  it('refuses threads, and edits that would make the collection invalid', async () => {
    const channel = createDraftChannel(fakeReal().channel, draft());
    const collectionId = draft().id;
    const thread = { author: 'user' as const, body: 'Hi', anchor: { type: 'collection' as const } };

    await expect(requestCollection(channel, 'addThread', { collectionId, thread })).rejects.toThrow(
      DRAFT_THREADS_MESSAGE,
    );
    await expect(
      requestCollection(channel, 'setItemModes', { collectionId, itemId: 'nope', modes: false }),
    ).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(
      requestCollection(channel, 'setItemViewport', {
        collectionId,
        itemId: 'item-modes-view',
        viewport: { width: 1 },
      }),
    ).rejects.toBeInstanceOf(CollectionRequestError);
    expect(channel.current()).toEqual(draft());
  });

  it('passes other requests and events to the real channel', async () => {
    const real = fakeReal((op) => (op === 'reportStoryModes' ? { count: 1 } : undefined));
    const channel = createDraftChannel(real.channel, draft());

    await expect(requestCollection(channel, 'reportStoryModes', { modes: { a: ['dark'] } })).resolves.toEqual({
      count: 1,
    });
    channel.emit('storybook/select-story', { storyId: 'a' });

    expect(real.emitted.map((entry) => entry.event)).toEqual([COLLECTION_REQUEST, 'storybook/select-story']);
    const listener = vi.fn();
    channel.on('x', listener);
    for (const fn of real.listeners.get('x') ?? []) fn('from server');
    expect(listener).toHaveBeenCalledWith('from server');
    channel.off('x', listener);
    expect(real.listeners.get('x')?.size).toBe(0);
  });
});

describe('saveDraft', () => {
  it('creates the collection and adds the stories with their settings, without the draft item ids', async () => {
    const calls: { op: string; args: unknown }[] = [];
    const created: CollectionFile = { ...draft(), id: 'button-themed-modes', items: [] };
    const real = fakeReal((op, args) => {
      calls.push({ op, args });
      return op === 'create' ? created : { collection: { ...created, items: [] }, items: [] };
    });
    const source: CollectionFile = {
      ...draft(),
      viewport: { name: 'mobile1' },
      items: [{ id: 'item-modes-view', storyId: 'example-button--themed', modes: ['dark'] }],
    };

    await saveDraft(real.channel, source, 'Button modes');

    expect(calls).toEqual([
      { op: 'create', args: { name: 'Button modes', view: 'columns', viewport: { name: 'mobile1' } } },
      {
        op: 'addItems',
        args: { collectionId: 'button-themed-modes', items: [{ storyId: 'example-button--themed', modes: ['dark'] }] },
      },
    ]);
  });
});
