/**
 * The number of open threads on each collection row in the sidebar, through Storybook's documented
 * `sidebar.renderLabel` and `sidebar.renderAriaLabel` options. Both wrap any function the project set.
 *
 * Install inside `addons.register`: the project's `.storybook/manager` loads after the addon's manager
 * entry, and its `setConfig({ sidebar })` replaces the whole `sidebar` object, so wrappers set at load
 * would be lost. Register callbacks run after every manager entry, so the project's functions are there.
 *
 * Storybook memoises a row's aria-label on its index item. When a count changes, a no-op sidebar filter
 * is set again, which re-applies the index and builds new items, so the aria-label is read again.
 */
import React, { useSyncExternalStore } from 'react';

import type { API_HashEntry, API_SidebarOptions } from 'storybook/internal/types';
import type { API } from 'storybook/manager-api';
import { styled } from 'storybook/theming/emotion';

import { type ChannelLike, type CollectionListing, onCollectionChanged, requestCollection } from '../channel';
import { INVALID_COLLECTION_TAG, collectionStoryId, isCollectionEntry } from '../collection-entry';
import { ADDON_ID } from '../constants';

/** The sidebar filter set again (it keeps every row) to rebuild items when a count changes. */
export const COUNT_REFRESH_FILTER = `${ADDON_ID}/thread-count-refresh`;

/** Open threads per collection, by sidebar story id. Collections with none are left out. */
export function openThreadCounts(listing: CollectionListing): Map<string, number> {
  return new Map(
    listing.collections
      .filter((collection) => collection.openThreadCount > 0)
      .map((collection) => [collectionStoryId(collection.id), collection.openThreadCount]),
  );
}

/** What the badge shows: nothing at zero, "99+" above 99. */
export function countText(count: number): string {
  if (count <= 0) return '';
  return count > 99 ? '99+' : String(count);
}

export function threadsPhrase(count: number): string {
  return `${count} open ${count === 1 ? 'thread' : 'threads'}`;
}

export interface ThreadCountStore {
  get: (storyId: string) => number;
  subscribe: (listener: () => void) => () => void;
  /** Replaces the counts. Returns whether any count changed. */
  set: (counts: Map<string, number>) => boolean;
}

export function createThreadCountStore(): ThreadCountStore {
  let counts = new Map<string, number>();
  const listeners = new Set<() => void>();
  return {
    get: (storyId) => counts.get(storyId) ?? 0,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next) => {
      const same = next.size === counts.size && [...next].every(([id, count]) => counts.get(id) === count);
      if (same) return false;
      counts = next;
      listeners.forEach((listener) => listener());
      return true;
    },
  };
}

/** A readable collection row: a broken collection file never has a count. */
export function isCountedRow(item: API_HashEntry | undefined): boolean {
  return (
    item?.type === 'story' &&
    isCollectionEntry(item as { tags?: string[] }) &&
    !(item as { tags?: string[] }).tags?.includes(INVALID_COLLECTION_TAG)
  );
}

const Label = styled.span({
  display: 'flex',
  alignItems: 'center',
  gap: 6,
  minWidth: 0,
  // Storybook's ⋯ button wrapper has a -2px margin, so the label box ends 2px past the row's clipped edge
  // (or 2px under the button when it shows). This keeps the badge clear of both, with a little room.
  paddingInlineEnd: 6,
});

const Name = styled.span({
  flex: '1 1 auto',
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
});

// currentColor keeps Storybook's row colours: at rest, hovered, focused, selected, light and dark.
const Badge = styled.span({
  flex: 'none',
  minWidth: 16,
  height: 16,
  padding: '0 5px',
  boxSizing: 'border-box',
  borderRadius: 8,
  fontSize: 11,
  fontWeight: 700,
  lineHeight: '16px',
  textAlign: 'center',
  fontVariantNumeric: 'tabular-nums',
  background: 'color-mix(in srgb, currentColor 14%, transparent)',
});

function CountBadge({ store, storyId }: { store: ThreadCountStore; storyId: string }) {
  const count = useSyncExternalStore(store.subscribe, () => store.get(storyId));
  const text = countText(count);
  // The row's aria-label carries the count; the badge itself is not read out.
  return text ? (
    <Badge aria-hidden="true" data-colab-thread-count={count}>
      {text}
    </Badge>
  ) : null;
}

type SidebarConfig = Pick<API_SidebarOptions<API>, 'renderLabel' | 'renderAriaLabel'>;

/** `renderLabel` and `renderAriaLabel` that add the count on collection rows and defer to `previous` elsewhere. */
export function withThreadCount(previous: SidebarConfig, store: ThreadCountStore): Required<SidebarConfig> {
  const { renderLabel: previousLabel, renderAriaLabel: previousAriaLabel } = previous;
  return {
    renderLabel: (item, api, context) => {
      const label = previousLabel?.(item, api, context);
      // The mobile bottom bar expects plain text.
      if (context?.location === 'bottom-bar' || !isCountedRow(item)) return label;
      return (
        <Label>
          <Name>{label || item.name}</Name>
          <CountBadge store={store} storyId={item.id} />
        </Label>
      );
    },
    renderAriaLabel: (item, api, context) => {
      const label = previousAriaLabel?.(item, api, context);
      const count = isCountedRow(item) ? store.get(item.id) : 0;
      if (count === 0) return label as string;
      return `${label || item.name}, ${threadsPhrase(count)}`;
    },
  };
}

/** Keeps the store in step with the collection server; `onChange` runs when a count changes. */
export function trackThreadCounts(channel: ChannelLike, store: ThreadCountStore, onChange: () => void): () => void {
  let latest = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const load = () => {
    const request = ++latest;
    requestCollection(channel, 'list').then(
      (listing) => {
        if (request === latest && store.set(openThreadCounts(listing))) onChange();
      },
      () => {
        // No collection server (it stopped): keep the last known counts.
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

interface ConfigApi {
  getConfig: () => { sidebar?: API_SidebarOptions };
  setConfig: (config: { sidebar: API_SidebarOptions }) => void;
}

/** Shows open-thread counts on collection rows. Call inside `addons.register`. */
export function installThreadCounts(
  addons: ConfigApi,
  api: Pick<API, 'setFilter'>,
  channel: ChannelLike,
  store: ThreadCountStore = createThreadCountStore(),
): () => void {
  const sidebar = addons.getConfig().sidebar ?? {};
  addons.setConfig({ sidebar: { ...sidebar, ...withThreadCount(sidebar, store) } });
  return trackThreadCounts(channel, store, () => void api.setFilter(COUNT_REFRESH_FILTER, () => true));
}
