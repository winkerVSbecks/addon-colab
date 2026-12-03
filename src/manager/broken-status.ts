/**
 * Marks broken collection files in the sidebar with a warning status, through Storybook's status store
 * (`experimental_getStatusStore`, the API test addons use for their sidebar icons). That leaves the
 * project's own `renderLabel` alone. The "(invalid)" label text stays as the plain-text marker.
 */
import { experimental_getStatusStore } from 'storybook/manager-api';
import type { Status } from 'storybook/internal/types';

import { collectionStoryId } from '../collection-entry';
import { type CollectionListing, type ChannelLike, onCollectionChanged, requestCollection } from '../channel';
import { ADDON_ID } from '../constants';

export const BROKEN_COLLECTION_STATUS = `${ADDON_ID}/broken-collection`;

/** One warning status per collection file that cannot be read. */
export function brokenCollectionStatuses(listing: CollectionListing): Status[] {
  return listing.invalid.map((file) => ({
    storyId: collectionStoryId(file.id),
    typeId: BROKEN_COLLECTION_STATUS,
    value: 'status-value:warning',
    title: "Collection file can't be read",
    description: `${file.file}: ${file.errors.join('; ')}`,
  }));
}

type StatusStoreLike = Pick<ReturnType<typeof experimental_getStatusStore>, 'set' | 'unset'>;

/** Keeps the statuses in step with the collection server. Returns a function that stops it. */
export function trackBrokenCollections(
  channel: ChannelLike,
  store: StatusStoreLike = experimental_getStatusStore(BROKEN_COLLECTION_STATUS),
): () => void {
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const load = () => {
    const request = ++latest;
    requestCollection(channel, 'list').then(
      (listing) => {
        if (request !== latest) return;
        store.unset();
        store.set(brokenCollectionStatuses(listing));
      },
      () => {
        // No collection server (it stopped): leave the last known statuses.
      },
    );
  };
  load();
  const unsubscribe = onCollectionChanged(channel, () => {
    clearTimeout(timer);
    timer = setTimeout(load, 100);
  });
  return () => {
    clearTimeout(timer);
    unsubscribe();
  };
}
