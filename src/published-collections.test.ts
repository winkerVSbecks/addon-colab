import { EventEmitter } from 'node:events';

import { describe, expect, it, vi } from 'vitest';

import { type ChannelLike, requestCollection } from './channel';
import { COLLECTION_PUBLISHED_PARAMETER, COLLECTION_TAG } from './collection-entry';
import type { CollectionFile } from './collection-file';
import { loadPublishedCollections, servePublishedCollections } from './published-collections';

const file = (id: string, name: string, storyId: string): CollectionFile => ({
  schemaVersion: 3,
  id,
  name,
  view: 'canvas',
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  items: [{ id: 'item-1', storyId }],
  threads: [],
});

describe('published collections', () => {
  it('reads each collection entry, by name, and skips ones that fail to load', async () => {
    const entries = {
      story: { id: 'story' },
      z: { id: 'z', tags: [COLLECTION_TAG] },
      broken: { id: 'broken', tags: [COLLECTION_TAG] },
      a: { id: 'a', tags: [COLLECTION_TAG] },
    };
    const loadStory = vi.fn(async (id: string) => {
      if (id === 'broken') throw new Error('gone');
      return { parameters: { [COLLECTION_PUBLISHED_PARAMETER]: file(id, id.toUpperCase(), 'x') } };
    });
    const collections = await loadPublishedCollections(async () => ({ entries }), loadStory);
    expect(collections.map(({ name }) => name)).toEqual(['A', 'Z']);
    expect(loadStory).not.toHaveBeenCalledWith('story');
  });

  it('answers findStory, loading once, and tries again after a failure', async () => {
    const channel = new EventEmitter() as unknown as ChannelLike;
    const load = vi
      .fn<() => Promise<CollectionFile[]>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue([file('a', 'A', 'x'), file('b', 'B', 'y')]);
    servePublishedCollections(channel, load);
    await expect(requestCollection(channel, 'findStory', { storyId: 'x' })).rejects.toThrow('offline');
    const { collections } = await requestCollection(channel, 'findStory', { storyId: 'x' });
    expect(collections.map(({ id }) => id)).toEqual(['a']);
    await requestCollection(channel, 'findStory', { storyId: 'y' });
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('leaves every other operation unanswered', async () => {
    const channel = new EventEmitter() as unknown as ChannelLike;
    servePublishedCollections(channel, async () => []);
    await expect(
      requestCollection(channel, 'resolveThread', { collectionId: 'a', threadId: 't' }, { timeout: 20 }),
    ).rejects.toThrow('Timed out');
  });
});
