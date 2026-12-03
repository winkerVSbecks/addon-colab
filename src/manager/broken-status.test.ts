import { Channel } from 'storybook/internal/channels';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { collectionStoryId } from '../collection-entry';
import { createCollectionFile, serializeCollectionFile } from '../collection-file';
import { registerCollectionChannel } from '../server/collection-channel';
import { type CollectionStore, createCollectionStore } from '../server/collection-store';
import { BROKEN_COLLECTION_STATUS, brokenCollectionStatuses, trackBrokenCollections } from './broken-status';

vi.mock('storybook/manager-api', () => ({ experimental_getStatusStore: vi.fn() }));

describe('broken collection statuses', () => {
  it('gives each unreadable file a warning on its sidebar entry', () => {
    const statuses = brokenCollectionStatuses({
      collections: [],
      invalid: [
        { id: 'broken', file: 'broken.json', errors: ['schemaVersion: required'] },
        { id: 'My Board!', file: 'My Board!.json', errors: ['file name: bad'] },
      ],
    });
    expect(statuses).toEqual([
      expect.objectContaining({
        storyId: collectionStoryId('broken'),
        typeId: BROKEN_COLLECTION_STATUS,
        value: 'status-value:warning',
        description: 'broken.json: schemaVersion: required',
      }),
      expect.objectContaining({ storyId: collectionStoryId('My Board!') }),
    ]);
  });

  describe('with a real store', () => {
    let dir: string;
    let store: CollectionStore;
    let channel: Channel;

    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'colab-status-'));
      store = createCollectionStore({ dir });
      channel = new Channel({});
      registerCollectionChannel(channel, store);
    });

    afterEach(async () => {
      await store.close();
      await rm(dir, { recursive: true, force: true });
    });

    it('sets statuses from the collection list', async () => {
      await writeFile(join(dir, 'ok.json'), serializeCollectionFile(createCollectionFile({ id: 'ok', name: 'Ok' })));
      await writeFile(join(dir, 'broken.json'), '{');
      const statusStore = { set: vi.fn(), unset: vi.fn() };
      const stop = trackBrokenCollections(channel, statusStore);
      await vi.waitFor(() => expect(statusStore.set).toHaveBeenCalled());
      expect(statusStore.unset).toHaveBeenCalled();
      expect(statusStore.set.mock.calls[0]![0].map((status: { storyId: string }) => status.storyId)).toEqual([
        collectionStoryId('broken'),
      ]);
      stop();
    });
  });
});
