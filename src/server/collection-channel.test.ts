import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Channel } from 'storybook/internal/channels';
import type { Options } from 'storybook/internal/types';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { serializeCollectionFile, storyInCollection } from '../collection-file';
import {
  COLLECTION_REQUEST,
  COLLECTION_RESPONSE,
  type CollectionChangeEvent,
  CollectionRequestError,
  type CollectionResponse,
  type CollectionResponseBody,
  decodeCollectionMessage,
  encodeCollectionMessage,
  onCollectionChanged,
  requestCollection,
} from '../channel';
import { collectionDirFor, experimental_serverChannel } from '../preset';
import { registerCollectionChannel } from './collection-channel';
import { type CollectionStore, createCollectionStore, getCollectionStore } from './collection-store';

let dir: string;
let store: CollectionStore;
let channel: Channel;
let unregister: () => void;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'colab-channel-'));
  store = createCollectionStore({ dir });
  // A Storybook channel without a transport delivers emits to its own listeners, so the
  // server handler and the browser-side helper can talk through one instance.
  channel = new Channel({});
  unregister = registerCollectionChannel(channel, store);
});

afterEach(async () => {
  unregister();
  await store.close();
  await rm(dir, { recursive: true, force: true });
});

function changes() {
  const events: CollectionChangeEvent[] = [];
  onCollectionChanged(channel, (event) => events.push(event));
  return events;
}

describe('requestCollection over the channel', () => {
  it('runs store operations and returns their results', async () => {
    const created = await requestCollection(channel, 'create', { name: 'Board' });
    expect(created).toMatchObject({ id: 'board', name: 'Board' });
    const { items } = await requestCollection(channel, 'addItems', {
      collectionId: 'board',
      items: [{ storyId: 'example-button--primary', note: 'Look' }],
    });
    expect(await requestCollection(channel, 'get', { id: 'board' })).toMatchObject({ items });
    expect(await requestCollection(channel, 'setView', { id: 'board', view: 'rows' })).toMatchObject({ view: 'rows' });
    expect((await requestCollection(channel, 'list')).collections.map((c) => c.id)).toEqual(['board']);
  });

  it('looks a story up, and a change event is enough to keep the answer current', async () => {
    const storyId = 'example-button--primary';
    await requestCollection(channel, 'create', { name: 'Board' });
    const { items } = await requestCollection(channel, 'addItems', { collectionId: 'board', items: [{ storyId }] });
    const events = changes();
    await requestCollection(channel, 'addThread', {
      collectionId: 'board',
      thread: { author: 'user', body: 'Hi', anchor: { type: 'story', itemId: items[0]!.id, storyId } },
    });
    const { collections } = await requestCollection(channel, 'findStory', { storyId });
    expect(collections).toMatchObject([{ id: 'board', itemIds: [items[0]!.id], threads: [{ body: 'Hi' }] }]);
    const event = events[0]!;
    expect(event.type === 'changed' && storyInCollection(event.collection, storyId)).toEqual(collections[0]);
  });

  it('rejects with the store error code and details', async () => {
    const notFound = await requestCollection(channel, 'get', { id: 'missing' }).catch((e: unknown) => e);
    expect(notFound).toBeInstanceOf(CollectionRequestError);
    expect(notFound).toMatchObject({ code: 'NOT_FOUND', message: 'No collection "missing"' });

    await writeFile(join(dir, 'broken.json'), '{');
    const invalid = await requestCollection(channel, 'rename', { id: 'broken', name: 'x' }).catch((e: unknown) => e);
    expect(invalid).toMatchObject({ code: 'INVALID_FILE' });
    expect((invalid as CollectionRequestError).errors[0]).toMatch(/^invalid JSON/);
  });

  it('answers unknown operations with UNKNOWN_OPERATION', async () => {
    const responses: [string, CollectionResponseBody][] = [];
    channel.on(COLLECTION_RESPONSE, (response: CollectionResponse) =>
      responses.push([response.id, decodeCollectionMessage<CollectionResponseBody>(response.payload)!]),
    );
    channel.emit(COLLECTION_REQUEST, { id: 'r1', payload: encodeCollectionMessage({ op: 'dropTables', args: {} }) });
    channel.emit(COLLECTION_REQUEST, { id: 'r2', payload: encodeCollectionMessage({ op: 'subscribe', args: {} }) });
    channel.emit(COLLECTION_REQUEST, { nonsense: true });
    await new Promise((r) => setTimeout(r, 10));
    expect(responses.map(([id, r]) => [id, r.success, !r.success && r.code])).toEqual([
      ['r1', false, 'UNKNOWN_OPERATION'],
      ['r2', false, 'UNKNOWN_OPERATION'],
    ]);
  });

  it('only resolves with the response to its own request', async () => {
    await requestCollection(channel, 'create', { name: 'One' });
    const [a, b] = await Promise.all([
      requestCollection(channel, 'get', { id: 'one' }),
      requestCollection(channel, 'list'),
    ]);
    expect(a.id).toBe('one');
    expect(b.collections).toHaveLength(1);
  });

  it('times out when nobody answers', async () => {
    const silent = new Channel({});
    const error = await requestCollection(silent, 'list', undefined, { timeout: 20 }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'TIMEOUT' });
  });
});

describe('change broadcasts', () => {
  it('broadcasts the store’s own changes, whoever made them', async () => {
    const events = changes();
    await requestCollection(channel, 'create', { name: 'Board' }); // the browser
    await store.addThread({
      collectionId: 'board',
      thread: { author: 'agent', body: 'From MCP', anchor: { type: 'collection' } },
    }); // the agent, in process
    expect(events.map((e) => [e.type, e.source])).toEqual([
      ['changed', 'store'],
      ['changed', 'store'],
    ]);
    expect(events[1]).toMatchObject({ collection: { threads: [{ body: 'From MCP' }] } });
  });

  it('broadcasts external file edits while the store watches', async () => {
    await store.watch();
    const collection = await store.create({ name: 'Board' });
    const events = changes();
    const received = new Promise<void>((resolve) => onCollectionChanged(channel, () => resolve()));
    await writeFile(join(dir, 'board.json'), serializeCollectionFile({ ...collection, name: 'By hand' }));
    await received;
    expect(events).toEqual([
      { type: 'changed', id: 'board', collection: { ...collection, name: 'By hand' }, source: 'external' },
    ]);
  });

  it('stops after unregistering', async () => {
    const events = changes();
    unregister();
    await store.create({ name: 'Quiet' });
    expect(events).toEqual([]);
    const error = await requestCollection(channel, 'list', undefined, { timeout: 20 }).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: 'TIMEOUT' });
  });
});

describe('preset', () => {
  const presetOptions = (extra: Record<string, unknown> = {}) =>
    ({ configDir: join(dir, '.storybook'), ...extra }) as unknown as Options;

  it('defaults the collection directory to <configDir>/collections and accepts collectionDir', () => {
    expect(collectionDirFor(presetOptions())).toBe(join(dir, '.storybook', 'collections'));
    expect(collectionDirFor(presetOptions({ collectionDir: join(dir, 'custom') }))).toBe(join(dir, 'custom'));
    expect(collectionDirFor(presetOptions({ collectionDir: 'rel/collections' }))).toBe(
      join(process.cwd(), 'rel/collections'),
    );
  });

  it('wires the shared store to the server channel and returns the channel', async () => {
    const serverChannel = new Channel({});
    const returned = await experimental_serverChannel(serverChannel, presetOptions());
    expect(returned).toBe(serverChannel);
    const shared = getCollectionStore({ dir: join(dir, '.storybook', 'collections') });
    try {
      await shared.create({ name: 'Via MCP' });
      expect((await requestCollection(serverChannel, 'list')).collections.map((c) => c.id)).toEqual(['via-mcp']);
    } finally {
      await shared.close();
    }
  });
});
