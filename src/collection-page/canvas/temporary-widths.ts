/**
 * Temporary story widths on the Canvas view: what the width handle sets. A temporary width is a
 * preview for the person at this browser tab only. It is never written to the collection file or
 * sent over the channel, so other people, other tabs and the agent never see it.
 *
 * It is kept only in memory, in the collection page's state, for as long as the page stays loaded:
 * it lasts across view switches, and a reload, a new tab or opening another collection starts without
 * any. It is never stored, so an old one can't hide a viewport saved meanwhile by an agent or another
 * tab. (0.2.0 kept it in sessionStorage under `addon-colab/canvas-widths/<collection id>`; such a
 * leftover key is ignored and deleted.) The canvas pan and zoom are still kept per tab
 * (`CanvasSurface`). Widths of stories no longer in the collection are ignored (Undo of a removal
 * brings a story back with its id, and its temporary width with it).
 *
 * It applies in the Canvas view only, ahead of every saved viewport: temporary width > per-story
 * viewport > the story file's viewport > collection viewport > view default. The other views show
 * each story at its saved viewport.
 *
 * Only the frame's width changes. The story's `viewport` global stays the saved one (its frame URL is
 * unchanged, so a width step never reloads it; a story file's own viewport would beat a URL global
 * anyway), so a story that reads that global sees the saved viewport. The README says so.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';

import { type CollectionFile, MAX_VIEWPORT_WIDTH, MIN_VIEWPORT_WIDTH, sameViewport } from '../../collection-file';

/** Item id → temporary width in px. */
export type TemporaryWidths = ReadonlyMap<string, number>;

const EMPTY: TemporaryWidths = new Map();

function isWidth(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= MIN_VIEWPORT_WIDTH && value <= MAX_VIEWPORT_WIDTH
  );
}

/** Sets (or with null, removes) one item's width. Returns `widths` itself when nothing changes. */
export function withTemporaryWidth(widths: TemporaryWidths, itemId: string, width: number | null): TemporaryWidths {
  if (width === null) {
    if (!widths.has(itemId)) return widths;
    const next = new Map(widths);
    next.delete(itemId);
    return next;
  }
  if (!isWidth(width) || widths.get(itemId) === width) return widths;
  return new Map(widths).set(itemId, width);
}

/** Only the widths of stories that are in the collection now. */
export function presentTemporaryWidths(widths: TemporaryWidths, itemIds: readonly string[]): TemporaryWidths {
  if (!widths.size) return widths;
  const ids = new Set(itemIds);
  const present = [...widths].filter(([id]) => ids.has(id));
  return present.length === widths.size ? widths : new Map(present);
}

/**
 * The temporary widths a change to the saved collection clears, so a saved viewport always visibly
 * takes effect, whoever saved it (a menu in this tab, another tab, or an agent's `update_collection`
 * or `set_story_viewport`): `'all'` when the collection-wide viewport changed, else the ids of the
 * stories whose own viewport changed. Stories added or put back by the change are left alone.
 */
export function clearedByViewportChange(before: CollectionFile, after: CollectionFile): 'all' | string[] {
  if (before.id !== after.id) return [];
  if (!sameViewport(before.viewport, after.viewport)) return 'all';
  const previous = new Map(before.items.map((item) => [item.id, item]));
  return after.items
    .filter((item) => {
      const was = previous.get(item.id);
      return !!was && !sameViewport(was.viewport, item.viewport);
    })
    .map((item) => item.id);
}

/** Where 0.2.0 kept temporary widths for the tab (one key per collection). */
export const LEGACY_STORAGE_PREFIX = 'addon-colab/canvas-widths/';

/** Deletes any temporary widths an earlier version left in this tab's sessionStorage. */
export function forgetStoredTemporaryWidths(storage: Storage | undefined = globalThis.sessionStorage) {
  try {
    if (!storage) return;
    const keys: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key?.startsWith(LEGACY_STORAGE_PREFIX)) keys.push(key);
    }
    for (const key of keys) storage.removeItem(key);
  } catch {
    // Storage unavailable: there is nothing left over to delete.
  }
}

export interface TemporaryWidthsState {
  /** The temporary widths of stories in the collection. */
  widths: TemporaryWidths;
  /** Sets one story's width; null resets it to its saved viewport. */
  set: (itemId: string, width: number | null) => void;
  /** Resets every story. */
  clear: () => void;
}

/** The collection's temporary widths, while this page stays loaded. */
export function useTemporaryWidths(collectionId: string, itemIds: readonly string[]): TemporaryWidthsState {
  const [state, setState] = useState(() => ({ collectionId, widths: EMPTY }));
  useEffect(() => forgetStoredTemporaryWidths(), []);
  // Another collection opened in the same page: it starts without any.
  const current = state.collectionId === collectionId ? state.widths : EMPTY;
  if (state.collectionId !== collectionId) setState({ collectionId, widths: EMPTY });

  const update = useCallback(
    (change: (widths: TemporaryWidths) => TemporaryWidths) =>
      setState((previous) => {
        const base = previous.collectionId === collectionId ? previous.widths : EMPTY;
        const next = change(base);
        if (next === base && previous.collectionId === collectionId) return previous;
        return { collectionId, widths: next };
      }),
    [collectionId],
  );
  const set = useCallback(
    (itemId: string, width: number | null) => update((widths) => withTemporaryWidth(widths, itemId, width)),
    [update],
  );
  const clear = useCallback(() => update((widths) => (widths.size ? EMPTY : widths)), [update]);
  const widths = useMemo(() => presentTemporaryWidths(current, itemIds), [current, itemIds]);
  return { widths, set, clear };
}
