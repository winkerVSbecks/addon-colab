/**
 * Moving between collection pages from the manager. Collection entries come from Storybook's index, which
 * updates a moment after the store writes a file, so opening a new collection waits for its entry, and
 * deleting the open collection leaves its page first (Storybook shows an error screen for an open entry
 * that disappears from the index).
 */
import type { API } from 'storybook/manager-api';

import { collectionStoryId, isCollectionEntry, isCollectionStoryId } from '../collection-entry';

type NavigationApi = Pick<API, 'getData' | 'getIndex' | 'getUrlState' | 'selectStory'>;

const POLL_MS = 100;

function waitFor(check: () => boolean, timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    const started = Date.now();
    const tick = () => {
      if (check()) resolve(true);
      else if (Date.now() - started >= timeoutMs) resolve(false);
      else setTimeout(tick, POLL_MS);
    };
    tick();
  });
}

function hasEntry(api: NavigationApi, storyId: string): boolean {
  try {
    return !!api.getData(storyId);
  } catch {
    return false;
  }
}

/**
 * Opens a collection once its entry is in the index. Resolves `false` if it did not appear in time.
 *
 * `ready`, when given, is awaited between the two: for a new collection the manager's index can have the
 * entry before the preview can load it (see `src/entry-ready.ts`). Whatever it resolves to, or if it
 * throws, the collection is opened anyway.
 */
export async function openCollection(
  api: NavigationApi,
  fileId: string,
  { timeoutMs = 10_000, ready }: { timeoutMs?: number; ready?: (storyId: string) => Promise<unknown> } = {},
): Promise<boolean> {
  const storyId = collectionStoryId(fileId);
  const found = await waitFor(() => hasEntry(api, storyId), timeoutMs);
  if (!found) return false;
  await ready?.(storyId).catch(() => undefined);
  api.selectStory(storyId);
  return true;
}

/** Whether the collection with this file id is the page being shown. */
function isCollectionOpen(api: Pick<API, 'getUrlState'>, fileId: string): boolean {
  return api.getUrlState().storyId === collectionStoryId(fileId);
}

/** Where to land after leaving a collection: the first entry that is not a collection, else another collection. */
function fallbackEntryId(api: NavigationApi, leaving: string): string | undefined {
  const entries = Object.values(api.getIndex()?.entries ?? {});
  return (
    entries.find((entry) => !isCollectionEntry(entry))?.id ??
    entries.find((entry) => entry.type === 'story' && entry.id !== leaving)?.id
  );
}

/**
 * If the collection is open, navigates to the first entry that is not a collection (or another collection) and
 * waits until the URL has changed. With nothing else in the index it stays, and Storybook shows its
 * own "not found" screen once the entry is gone.
 */
export async function leaveCollection(api: NavigationApi, fileId: string): Promise<void> {
  if (!isCollectionOpen(api, fileId)) return;
  await leaveStory(api, collectionStoryId(fileId));
}

async function leaveStory(api: NavigationApi, storyId: string): Promise<void> {
  const fallback = fallbackEntryId(api, storyId);
  if (!fallback) return;
  api.selectStory(fallback);
  await waitFor(() => api.getUrlState().storyId !== storyId, 3_000);
}

/**
 * Call when Storybook's index changes. If the open page is a collection whose entry has left the index
 * (its file was deleted by hand, by git, or anywhere else), leaves it. This does not rely on the
 * collection store noticing the delete.
 */
export async function leaveRemovedCollection(api: NavigationApi, waitMs = 2_000): Promise<void> {
  const { storyId } = api.getUrlState();
  if (!storyId || !isCollectionStoryId(storyId)) return;
  const removed = await waitFor(() => !hasEntry(api, storyId), waitMs);
  if (removed && api.getUrlState().storyId === storyId) await leaveStory(api, storyId);
}
