import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Channel } from 'storybook/internal/channels';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CollectionRequestError, requestCollection } from '../channel';
import { registerCollectionChannel } from '../server/collection-channel';
import { type CollectionStore, createCollectionStore } from '../server/collection-store';
import { collectionRouteStateFromError, initialCollectionRouteState } from './page-state';

describe('collection page state', () => {
  it('asks the server for a collection id', () => {
    expect(initialCollectionRouteState('design-review')).toBeNull();
  });

  it('shows a file whose name is not a collection id as invalid, not deleted', () => {
    expect(initialCollectionRouteState('My Board!')).toMatchObject({
      kind: 'invalid',
      fileId: 'My Board!',
      errors: [expect.stringContaining('is not a collection id')],
    });
  });

  it('maps errors for collection ids', () => {
    expect(collectionRouteStateFromError('board', new CollectionRequestError('gone', 'NOT_FOUND'))).toEqual({
      kind: 'missing',
      fileId: 'board',
    });
    expect(
      collectionRouteStateFromError('board', new CollectionRequestError('bad', 'INVALID_FILE', ['x: wrong'])),
    ).toEqual({
      kind: 'invalid',
      fileId: 'board',
      errors: ['x: wrong'],
    });
    expect(collectionRouteStateFromError('board', new CollectionRequestError('Timed out', 'TIMEOUT'))).toEqual({
      kind: 'error',
      message: 'Timed out',
    });
  });

  describe('with a real store', () => {
    let dir: string;
    let store: CollectionStore;
    let channel: Channel;
    let unregister: () => void;

    beforeEach(async () => {
      dir = await mkdtemp(join(tmpdir(), 'colab-page-state-'));
      store = createCollectionStore({ dir });
      channel = new Channel({});
      unregister = registerCollectionChannel(channel, store);
    });

    afterEach(async () => {
      unregister();
      await store.close();
      await rm(dir, { recursive: true, force: true });
    });

    it('shows an existing file named "My Board!.json" as invalid, although the server answers NOT_FOUND', async () => {
      await writeFile(join(dir, 'My Board!.json'), '{}', 'utf8');
      const error = await requestCollection(channel, 'get', { id: 'My Board!' }).catch((cause: unknown) => cause);
      expect(error).toMatchObject({ code: 'NOT_FOUND' });
      expect(collectionRouteStateFromError('My Board!', error)).toMatchObject({ kind: 'invalid', fileId: 'My Board!' });
    });
  });
});
