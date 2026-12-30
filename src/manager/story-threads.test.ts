import { CURRENT_STORY_WAS_SET, SET_CURRENT_STORY } from 'storybook/internal/core-events';
import { describe, expect, it, vi } from 'vitest';

import {
  COLLECTION_CHANGED,
  COLLECTION_REQUEST,
  COLLECTION_RESPONSE,
  type CollectionChangeEvent,
  type CollectionRequest,
  type CollectionRequestBody,
  encodeCollectionMessage,
} from '../channel';
import type { CollectionFile, StoryInCollection, Thread } from '../collection-file';
import { createStoryThreads, followStory, openThreadCount, threadsOf, viewedStory } from './story-threads';

const STORY = 'example-button--primary';
const thread = (id: string, status: Thread['status'] = 'open', storyId = STORY): Thread => ({
  id,
  author: 'user',
  body: id,
  anchor: { type: 'story', itemId: 'item-1', storyId },
  status,
  createdAt: '2026-12-01T10:00:00.000Z',
  replies: [],
});
const file = (id: string, name: string, threads: Thread[]): CollectionFile => ({
  schemaVersion: 3,
  id,
  name,
  view: 'canvas',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  items: [{ id: 'item-1', storyId: STORY }],
  threads,
});
const entry = (id: string, name: string, threads: Thread[]): StoryInCollection => ({
  id,
  name,
  itemIds: ['item-1'],
  threads,
});

function setup() {
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const requests: { id: string; body: CollectionRequestBody }[] = [];
  const channel = {
    on: (event: string, listener: (payload: unknown) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    off: (event: string, listener: (payload: unknown) => void) => listeners.get(event)?.delete(listener),
    emit: (event: string, payload: unknown) => {
      if (event === COLLECTION_REQUEST) {
        const { id, payload: body } = payload as CollectionRequest;
        requests.push({ id, body: JSON.parse(body) });
      }
      for (const listener of listeners.get(event) ?? []) listener(payload);
    },
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve));
  const respond = async (index: number, body: unknown) => {
    channel.emit(COLLECTION_RESPONSE, { id: requests[index]!.id, payload: encodeCollectionMessage(body) });
    await settle();
  };
  const answer = (index: number, collections: StoryInCollection[]) =>
    respond(index, { success: true, result: { collections } });
  const change = (event: CollectionChangeEvent) => channel.emit(COLLECTION_CHANGED, encodeCollectionMessage(event));
  const changed = (collection: CollectionFile) =>
    change({ type: 'changed', id: collection.id, collection, source: 'store' });
  return { store: createStoryThreads(channel as never), channel, requests, respond, answer, change, changed };
}

describe('story threads', () => {
  it('asks for the story being viewed, once, and counts its open threads', async () => {
    const { store, requests, answer } = setup();
    store.showStory(STORY);
    store.showStory(STORY);
    expect(requests.map(({ body }) => body)).toEqual([{ op: 'findStory', args: { storyId: STORY } }]);
    expect(store.getState().status).toBe('loading');
    await answer(0, [entry('a', 'A', [thread('t1'), thread('t2', 'resolved')]), entry('b', 'B', [thread('t3')])]);
    expect(store.getState().status).toBe('ready');
    expect(openThreadCount(store.getState().collections)).toBe(2);
  });

  it('follows changes: edits, a new collection in name order, deletes, and files that stop validating', async () => {
    const { store, answer, change, changed } = setup();
    store.showStory(STORY);
    await answer(0, [entry('b', 'B', [thread('t1')])]);
    changed(file('a', 'A', [thread('t2'), thread('other', 'open', 'example-header--logged-in')]));
    expect(store.getState().collections.map(({ id }) => id)).toEqual(['a', 'b']);
    expect(store.getState().collections[0]!.threads.map(({ id }) => id)).toEqual(['t2']);
    changed(file('b', 'B', [thread('t1', 'resolved')]));
    expect(openThreadCount(store.getState().collections)).toBe(1);
    change({ type: 'deleted', id: 'a', source: 'external' });
    change({ type: 'invalid', id: 'b', errors: [], source: 'external' });
    expect(store.getState().collections).toEqual([]);
  });

  it('keeps a change that arrives before the answer', async () => {
    const { store, answer, change, changed } = setup();
    store.showStory(STORY);
    changed(file('a', 'A', [thread('t1', 'resolved')]));
    change({ type: 'deleted', id: 'b', source: 'store' });
    await answer(0, [entry('a', 'A', [thread('t1')]), entry('b', 'B', [thread('t2')])]);
    expect(store.getState().collections).toEqual([entry('a', 'A', [thread('t1', 'resolved')])]);
  });

  it('ignores the answer for a story no longer viewed', async () => {
    const { store, answer } = setup();
    store.showStory(STORY);
    store.showStory('example-header--logged-in');
    await answer(0, [entry('a', 'A', [thread('t1')])]);
    expect(store.getState()).toMatchObject({ status: 'loading', collections: [] });
    store.showStory(undefined);
    await answer(1, [entry('a', 'A', [thread('t1')])]);
    expect(store.getState()).toMatchObject({ status: 'ready', collections: [] });
  });

  it('keeps the selection while its thread exists, and clears it with the thread or the story', async () => {
    const { store, answer, changed } = setup();
    const listener = vi.fn();
    const selected = { collectionId: 'a', threadId: 't1' };
    store.showStory(STORY);
    await answer(0, [entry('a', 'A', [thread('t1')])]);
    store.subscribe(listener);
    store.select(selected);
    store.select({ ...selected });
    expect(listener).toHaveBeenCalledTimes(1);
    changed(file('a', 'A', [thread('t1', 'resolved')]));
    expect(store.getState().selected).toEqual(selected);
    changed(file('a', 'A', []));
    expect(store.getState().selected).toBeNull();
    changed(file('a', 'A', [thread('t1')]));
    store.select(selected);
    store.showStory('example-header--logged-in');
    expect(store.getState().selected).toBeNull();
  });

  it('reports a failed load and loads again on request', async () => {
    const { store, respond, answer } = setup();
    store.showStory(STORY);
    await respond(0, { success: false, error: 'No server', code: 'INTERNAL' });
    expect(store.getState()).toMatchObject({ status: 'error', error: 'No server' });
    store.reload();
    await answer(1, []);
    expect(store.getState()).toMatchObject({ status: 'ready', error: undefined });
  });

  it('sends the reply id with a reply, and says what failed', async () => {
    const { store, requests, respond } = setup();
    const ref = { collectionId: 'a', threadId: 't1' };
    const reply = store.reply(ref, ' Done ', 'reply-1');
    expect(requests[0]!.body).toEqual({
      op: 'addReply',
      args: { ...ref, replyId: 'reply-1', reply: { author: 'user', body: 'Done' } },
    });
    await respond(0, { success: true, result: {} });
    await expect(reply).resolves.toBe(true);
    const resolve = store.setStatus(ref, 'resolveThread');
    resolve.catch(() => undefined);
    await respond(1, { success: false, error: 'Gone', code: 'NOT_FOUND' });
    await expect(resolve).rejects.toThrow("Couldn't resolve the thread: Gone");
  });

  it('changes and deletes the user’s messages; one that is already gone counts as deleted', async () => {
    const { store, requests, respond } = setup();
    const ref = { collectionId: 'a', threadId: 't1' };
    const edit = store.editMessage(ref, 't1', 'Better');
    expect(requests[0]!.body).toEqual({
      op: 'editMessage',
      args: { ...ref, messageId: 't1', author: 'user', body: 'Better' },
    });
    edit.catch(() => undefined);
    await respond(0, { success: false, error: 'Disk full', code: 'INTERNAL' });
    await expect(edit).rejects.toThrow("Couldn't save the change: Disk full");
    const remove = store.deleteMessage(ref, 'r1');
    expect(requests[1]!.body).toEqual({ op: 'deleteMessage', args: { ...ref, messageId: 'r1', author: 'user' } });
    await respond(1, { success: false, error: 'No message', code: 'NOT_FOUND' });
    await expect(remove).resolves.toBe(true);
  });

  it('starts a thread on the story’s first item, lists it and selects it', async () => {
    const { store, requests, respond, answer, changed } = setup();
    store.showStory(STORY);
    await answer(0, [{ ...entry('a', 'A', []), itemIds: ['item-1', 'item-2'] }]);
    const anchor = { type: 'story' as const, itemId: 'unplaced', storyId: STORY };
    const started = store.start('a', anchor, ' Hello ');
    expect(requests[1]!.body).toEqual({
      op: 'addThread',
      args: {
        collectionId: 'a',
        thread: { author: 'user', body: 'Hello', anchor: { ...anchor, itemId: 'item-1' } },
      },
    });
    // The change event comes before the answer, and a newer change may too: the answer must not undo it.
    changed(file('a', 'A', [thread('t1', 'resolved')]));
    await respond(1, { success: true, result: { collection: file('a', 'A', [thread('t1')]), thread: thread('t1') } });
    await expect(started).resolves.toEqual({ collectionId: 'a', threadId: 't1', collectionName: 'A' });
    expect(store.getState().selected).toEqual({ collectionId: 'a', threadId: 't1' });
    expect(store.getState().collections[0]!.threads[0]!.status).toBe('resolved');
  });

  it('starts a thread in the Inbox without an item, and lists it without waiting for the event', async () => {
    const { store, requests, respond, answer } = setup();
    store.showStory(STORY);
    await answer(0, []);
    const started = store.start(null, { type: 'story', itemId: 'unplaced', storyId: STORY, x: 1, y: 2 }, 'Hello');
    expect(requests[1]!.body).toEqual({
      op: 'addInboxThread',
      args: { thread: { author: 'user', body: 'Hello', anchor: { type: 'story', storyId: STORY, x: 1, y: 2 } } },
    });
    const inbox = file('inbox', 'Inbox', [thread('t1')]);
    await respond(1, { success: true, result: { collection: inbox, thread: inbox.threads[0] } });
    await started;
    expect(store.getState()).toMatchObject({
      collections: [{ id: 'inbox', threads: [{ id: 't1' }] }],
      selected: { collectionId: 'inbox', threadId: 't1' },
    });
  });

  it('selects nothing when the story was left while its thread was being saved', async () => {
    const { store, respond, answer } = setup();
    store.showStory(STORY);
    await answer(0, [entry('a', 'A', [])]);
    const started = store.start('a', { type: 'story', itemId: 'unplaced', storyId: STORY }, 'Hello');
    store.showStory('example-header--logged-in');
    await respond(1, { success: true, result: { collection: file('a', 'A', [thread('t1')]), thread: thread('t1') } });
    await started;
    expect(store.getState()).toMatchObject({ collections: [], selected: null });
  });
});

describe('following the manager’s selection', () => {
  const OTHER = 'example-header--logged-in';
  const manager = (storyId: string) => {
    const current: { storyId?: string; viewMode?: string; refId?: string } = { storyId, viewMode: 'story' };
    return {
      current,
      api: {
        getUrlState: () => ({ storyId: current.storyId, viewMode: current.viewMode }),
        getCurrentStoryData: () => ({ refId: current.refId }),
      },
    };
  };

  it('switches when the manager selects a story, before the preview has shown it', async () => {
    const { store, channel, requests, answer } = setup();
    const { api, current } = manager(STORY);
    followStory(store, api as never, channel as never);
    channel.emit(CURRENT_STORY_WAS_SET, { storyId: STORY, viewMode: 'story' });
    await answer(0, [entry('a', 'A', [thread('t1')])]);

    current.storyId = OTHER;
    channel.emit(SET_CURRENT_STORY, { storyId: OTHER, viewMode: 'story' });
    expect(store.getState()).toMatchObject({ storyId: OTHER, status: 'loading', collections: [] });
    expect(requests[1]!.body).toEqual({ op: 'findStory', args: { storyId: OTHER } });
  });

  it('does not go back to a story the preview reports late', () => {
    const { store, channel, requests } = setup();
    const { api } = manager(OTHER);
    followStory(store, api as never, channel as never);
    channel.emit(SET_CURRENT_STORY, { storyId: OTHER, viewMode: 'story' });
    channel.emit(CURRENT_STORY_WAS_SET, { storyId: STORY, viewMode: 'story' });
    expect(store.getState().storyId).toBe(OTHER);
    expect(requests).toHaveLength(1);
  });

  it('has no story on docs pages, collection pages and stories of a composed Storybook', () => {
    expect(viewedStory({ storyId: STORY, viewMode: 'story' })).toBe(STORY);
    expect(viewedStory({ storyId: STORY, viewMode: 'docs' })).toBeUndefined();
    expect(viewedStory({ storyId: STORY, viewMode: 'story', refId: 'design' })).toBeUndefined();
    expect(viewedStory({ storyId: 'colab-collection-a--collection', viewMode: 'story' })).toBeUndefined();
    expect(viewedStory({})).toBeUndefined();
  });

  it('never gives one story’s threads for another', async () => {
    const { store, answer } = setup();
    store.showStory(STORY);
    await answer(0, [entry('a', 'A', [thread('t1')])]);
    store.select({ collectionId: 'a', threadId: 't1' });
    expect(threadsOf(store.getState(), STORY)).toBe(store.getState());
    expect(threadsOf(store.getState(), OTHER)).toEqual({
      storyId: OTHER,
      status: 'loading',
      collections: [],
      selected: null,
    });
    expect(threadsOf(store.getState(), undefined)).toMatchObject({ status: 'ready', collections: [], selected: null });
  });
});
