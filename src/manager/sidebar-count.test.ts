import { isValidElement } from 'react';
import { Channel } from 'storybook/internal/channels';
import type { API_HashEntry } from 'storybook/internal/types';
import type { API } from 'storybook/manager-api';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COLLECTION_TAG, INVALID_COLLECTION_TAG, collectionStoryId } from '../collection-entry';
import { registerCollectionChannel } from '../server/collection-channel';
import { type CollectionStore, createCollectionStore } from '../server/collection-store';
import {
  COUNT_REFRESH_FILTER,
  countText,
  createThreadCountStore,
  installThreadCounts,
  openThreadCounts,
  threadsPhrase,
  withThreadCount,
} from './sidebar-count';

const summary = (id: string, openThreadCount: number) => ({
  id,
  name: id,
  createdAt: '',
  updatedAt: '',
  view: 'grid' as const,
  itemCount: 0,
  threadCount: openThreadCount,
  openThreadCount,
});

const row = (id: string, name: string, tags: string[] = []) =>
  ({ id, name, type: 'story', tags }) as unknown as API_HashEntry;
const api = {} as API;
const sidebar = { location: 'sidebar', isMobile: false } as const;

describe('open-thread counts', () => {
  it('maps each collection with open threads to its sidebar row', () => {
    const counts = openThreadCounts({
      collections: [summary('review', 3), summary('quiet', 0)],
      invalid: [{ id: 'broken', file: 'broken.json', errors: ['bad'] }],
    });
    expect([...counts]).toEqual([[collectionStoryId('review'), 3]]);
  });

  it('shows nothing at zero and caps the badge at 99+', () => {
    expect([0, 1, 99, 100, 2500].map(countText)).toEqual(['', '1', '99', '99+', '99+']);
  });

  it('reads one thread and several threads', () => {
    expect(threadsPhrase(1)).toBe('1 open thread');
    expect(threadsPhrase(4)).toBe('4 open threads');
  });

  it('reports a change only when a count differs', () => {
    const store = createThreadCountStore();
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.set(new Map([['a', 1]]))).toBe(true);
    expect(store.set(new Map([['a', 1]]))).toBe(false);
    expect(store.set(new Map([['a', 2]]))).toBe(true);
    expect(store.set(new Map())).toBe(true);
    expect(listener).toHaveBeenCalledTimes(3);
    expect(store.get('a')).toBe(0);
  });
});

describe('sidebar wrappers', () => {
  const reviewId = collectionStoryId('review');
  const collection = row(reviewId, 'Design review', [COLLECTION_TAG]);
  const broken = row(collectionStoryId('Bad File'), 'Bad File (invalid)', [COLLECTION_TAG, INVALID_COLLECTION_TAG]);
  const story = row('example-button--primary', 'Primary');
  const store = createThreadCountStore();
  store.set(new Map([[reviewId, 3]]));

  it('leaves every other row to the project', () => {
    const projectLabel = vi.fn(() => 'project');
    const projectAria = vi.fn(() => 'project aria');
    const { renderLabel, renderAriaLabel } = withThreadCount(
      { renderLabel: projectLabel, renderAriaLabel: projectAria },
      store,
    );
    expect(renderLabel(story, api, sidebar)).toBe('project');
    expect(renderAriaLabel(story, api, sidebar)).toBe('project aria');
    expect(renderLabel(broken, api, sidebar)).toBe('project');
    expect(renderAriaLabel(broken, api, sidebar)).toBe('project aria');
  });

  it('leaves Storybook its default label when the project sets none', () => {
    const { renderLabel, renderAriaLabel } = withThreadCount({}, store);
    expect(renderLabel(story, api, sidebar)).toBeUndefined();
    expect(renderAriaLabel(story, api, sidebar)).toBeUndefined();
  });

  it('keeps the mobile bottom bar plain text', () => {
    const { renderLabel } = withThreadCount({ renderLabel: () => 'project' }, store);
    expect(renderLabel(collection, api, { location: 'bottom-bar', isMobile: true })).toBe('project');
  });

  it('wraps a collection row and reads the count with its name', () => {
    const projectLabel = vi.fn(() => 'project');
    const { renderLabel, renderAriaLabel } = withThreadCount({ renderLabel: projectLabel }, store);
    expect(isValidElement(renderLabel(collection, api, sidebar))).toBe(true);
    expect(projectLabel).toHaveBeenCalledWith(collection, api, sidebar);
    expect(renderAriaLabel(collection, api, sidebar)).toBe('Design review, 3 open threads');
    expect(withThreadCount({ renderAriaLabel: () => 'Custom' }, store).renderAriaLabel(collection, api, sidebar)).toBe(
      'Custom, 3 open threads',
    );
  });

  it('reads the plain name at zero', () => {
    const quiet = row(collectionStoryId('quiet'), 'Quiet', [COLLECTION_TAG]);
    expect(withThreadCount({}, store).renderAriaLabel(quiet, api, sidebar)).toBeUndefined();
  });
});

describe('with a real store', () => {
  let dir: string;
  let store: CollectionStore;
  let channel: Channel;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'colab-count-'));
    store = createCollectionStore({ dir });
    channel = new Channel({});
    registerCollectionChannel(channel, store);
  });

  afterEach(async () => {
    await store.close();
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the project sidebar options and refreshes the sidebar only when a count changes', async () => {
    const review = await store.create({ name: 'Review' });
    await writeFile(join(dir, 'broken.json'), '{');
    const projectLabel = () => 'project';
    let config: { sidebar?: Record<string, unknown> } = { sidebar: { showRoots: true, renderLabel: projectLabel } };
    const addons = {
      getConfig: () => config,
      setConfig: (next: typeof config) => (config = { ...config, ...next }),
    };
    const setFilter = vi.fn();
    const counts = createThreadCountStore();
    const stop = installThreadCounts(addons as never, { setFilter }, channel, counts);

    expect(config.sidebar?.showRoots).toBe(true);
    expect(config.sidebar?.renderLabel).not.toBe(projectLabel);
    await new Promise((done) => setTimeout(done, 200));
    expect(setFilter).not.toHaveBeenCalled();

    const { thread } = await store.addThread({
      collectionId: review.id,
      thread: { author: 'user', body: 'one', anchor: { type: 'collection' } },
    });
    await vi.waitFor(() => expect(counts.get(collectionStoryId(review.id))).toBe(1));
    expect(setFilter).toHaveBeenCalledTimes(1);
    expect(setFilter.mock.calls[0]![0]).toBe(COUNT_REFRESH_FILTER);
    expect(setFilter.mock.calls[0]![1]()).toBe(true);

    await store.resolveThread({ collectionId: review.id, threadId: thread.id });
    await vi.waitFor(() => expect(counts.get(collectionStoryId(review.id))).toBe(0));
    expect(setFilter).toHaveBeenCalledTimes(2);
    stop();
  });
});
