/**
 * Temporary story widths on the Canvas view: what the width handle sets. A temporary width is a
 * preview for the person at this browser tab only. It is never written to the collection file or
 * sent over the channel, so other people, other tabs and the agent never see it.
 *
 * It is kept the same way as the canvas pan and zoom: per browser tab in sessionStorage
 * (`addon-colab/canvas-widths/<collection id>`, a JSON object of item id → width in px). So it lasts
 * across view switches and a reload of the tab, and is gone when the tab is closed. A new tab starts
 * without any. Widths of stories no longer in the collection are ignored (Undo of a removal brings a
 * story back with its id, and its temporary width with it).
 *
 * It applies in the Canvas view only, ahead of every saved viewport: temporary width > per-story
 * viewport > the story file's viewport > collection viewport > view default. The other views show
 * each story at its saved viewport.
 *
 * Only the frame's width changes. The story's `viewport` global stays the saved one (its frame URL is
 * unchanged, so a width step never reloads it; a story file's own viewport would beat a URL global
 * anyway), so a story that reads that global sees the saved viewport. The README says so.
 */
import { useCallback, useMemo, useState } from 'react';

import { type CollectionFile, MAX_VIEWPORT_WIDTH, MIN_VIEWPORT_WIDTH, sameViewport } from '../../collection-file';

/** Item id → temporary width in px. */
export type TemporaryWidths = ReadonlyMap<string, number>;

const EMPTY: TemporaryWidths = new Map();

export function temporaryWidthsKey(collectionId: string): string {
  return `addon-colab/canvas-widths/${collectionId}`;
}

function isWidth(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isInteger(value) && value >= MIN_VIEWPORT_WIDTH && value <= MAX_VIEWPORT_WIDTH
  );
}

/** Reads stored widths; anything that is not a whole width in range is dropped. */
export function parseTemporaryWidths(text: string | null | undefined): TemporaryWidths {
  if (!text) return EMPTY;
  try {
    const value: unknown = JSON.parse(text);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return EMPTY;
    const widths = Object.entries(value).filter((entry): entry is [string, number] => isWidth(entry[1]));
    return widths.length ? new Map(widths) : EMPTY;
  } catch {
    return EMPTY;
  }
}

/** The stored text, or null when there is nothing to keep. */
export function serializeTemporaryWidths(widths: TemporaryWidths): string | null {
  return widths.size ? JSON.stringify(Object.fromEntries(widths)) : null;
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

function read(collectionId: string): TemporaryWidths {
  try {
    return parseTemporaryWidths(sessionStorage.getItem(temporaryWidthsKey(collectionId)));
  } catch {
    return EMPTY;
  }
}

function write(collectionId: string, widths: TemporaryWidths) {
  try {
    const text = serializeTemporaryWidths(widths);
    if (text === null) sessionStorage.removeItem(temporaryWidthsKey(collectionId));
    else sessionStorage.setItem(temporaryWidthsKey(collectionId), text);
  } catch {
    // Storage unavailable: the widths last until the page is closed.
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

/** The collection's temporary widths in this tab. */
export function useTemporaryWidths(collectionId: string, itemIds: readonly string[]): TemporaryWidthsState {
  const [state, setState] = useState(() => ({ collectionId, widths: read(collectionId) }));
  // Another collection opened in the same page: start from what this tab has for it.
  const stored = state.collectionId === collectionId ? state.widths : read(collectionId);
  if (state.collectionId !== collectionId) setState({ collectionId, widths: stored });

  const update = useCallback(
    (change: (widths: TemporaryWidths) => TemporaryWidths) =>
      setState((current) => {
        const base = current.collectionId === collectionId ? current.widths : read(collectionId);
        const next = change(base);
        if (next === base && current.collectionId === collectionId) return current;
        write(collectionId, next);
        return { collectionId, widths: next };
      }),
    [collectionId],
  );
  const set = useCallback(
    (itemId: string, width: number | null) => update((widths) => withTemporaryWidth(widths, itemId, width)),
    [update],
  );
  const clear = useCallback(() => update((widths) => (widths.size ? EMPTY : widths)), [update]);
  const widths = useMemo(() => presentTemporaryWidths(stored, itemIds), [stored, itemIds]);
  return { widths, set, clear };
}
