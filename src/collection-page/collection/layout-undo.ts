/**
 * Undo and redo of canvas layout changes (`undo-history`): a layout change is recorded as the layout
 * before it and after it (`LayoutSnapshot`). Undoing it sets back only what that change changed, so a
 * change made meanwhile by an agent or another tab to anything else is kept: undoing a move doesn't
 * undo a viewport the agent set since.
 *
 * The layout is everything about where and how big the stories are drawn: the arrangement (`view`),
 * the list order (the arrangement follows it), the collection viewport, each story's position, own
 * viewport and saved height, and the temporary widths of this tab (`../canvas/temporary-widths`).
 *
 * One gesture is one entry. A change that belongs to an earlier one (the second half of a corner
 * drag, or the stories a viewport change moves out of each other's way as they take their new sizes)
 * is folded into that entry's "after" layout (`mergeLayoutChange`), so one undo sets back both.
 */
import {
  type CollectionFile,
  type CollectionView,
  type Position,
  type ViewportChoice,
  arrangeCollection,
  samePosition,
  sameViewport,
} from '../../collection-file';
import type { CollectionOperationArgs } from '../../channel';
import type { TemporaryWidths } from '../canvas/temporary-widths';

/** What a snapshot keeps of each story. */
export interface ItemLayout {
  position: Position | undefined;
  viewport: ViewportChoice | undefined;
  height: number | undefined;
}

export interface LayoutSnapshot {
  view: CollectionView;
  viewport: ViewportChoice | undefined;
  /** Item ids in list order. */
  order: readonly string[];
  items: ReadonlyMap<string, ItemLayout>;
  widths: TemporaryWidths;
}

export function snapshotLayout(collection: CollectionFile, widths: TemporaryWidths): LayoutSnapshot {
  return {
    view: collection.view,
    viewport: collection.viewport,
    order: collection.items.map((item) => item.id),
    items: new Map(
      collection.items.map(
        (item) => [item.id, { position: item.position, viewport: item.viewport, height: item.height }] as const,
      ),
    ),
    widths,
  };
}

const sameOrder = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

const withValue = <T extends object, K extends keyof T>(value: T, key: K, next: T[K] | undefined): T => {
  const copy = { ...value };
  if (next === undefined) delete copy[key];
  else copy[key] = next;
  return copy;
};

/**
 * `current` with each part of the layout that differs between `from` and `to` set as it is in `to`;
 * everything else stays as it is in `current`. Stories no longer in the collection are skipped, and
 * stories added since keep their place after the others.
 */
export function applyLayoutChange(
  current: { collection: CollectionFile; widths: TemporaryWidths },
  from: LayoutSnapshot,
  to: LayoutSnapshot,
): { collection: CollectionFile; widths: TemporaryWidths } {
  let collection = current.collection;
  if (from.view !== to.view) collection = { ...collection, view: to.view };
  if (!sameViewport(from.viewport, to.viewport)) collection = withValue(collection, 'viewport', to.viewport);
  if (!sameOrder(from.order, to.order)) {
    const rank = new Map(to.order.map((id, index) => [id, index]));
    const items = collection.items
      .map((item, index) => ({ item, key: rank.get(item.id) ?? to.order.length + index }))
      .sort((a, b) => a.key - b.key)
      .map(({ item }) => item);
    collection = { ...collection, items };
  }
  collection = {
    ...collection,
    items: collection.items.map((item) => {
      const was = from.items.get(item.id);
      const next = to.items.get(item.id);
      if (!was || !next) return item;
      let changed = item;
      if (!samePosition(was.position, next.position)) changed = withValue(changed, 'position', next.position);
      if (!sameViewport(was.viewport, next.viewport)) changed = withValue(changed, 'viewport', next.viewport);
      if (was.height !== next.height) changed = withValue(changed, 'height', next.height);
      return changed;
    }),
  };

  const present = new Set(collection.items.map((item) => item.id));
  let widths = current.widths;
  for (const id of new Set([...from.widths.keys(), ...to.widths.keys()])) {
    const next = to.widths.get(id);
    if (from.widths.get(id) === next || !present.has(id)) continue;
    const copy = new Map(widths);
    if (next === undefined) copy.delete(id);
    else copy.set(id, next);
    widths = copy;
  }
  return { collection, widths };
}

/**
 * The writes that take a change from `from` to `to`, on top of `current`. Every part the change
 * touches is sent, even one `current` already has as it is in `to`: the page can briefly show an older
 * collection (the event of an earlier write arrives after a later one was made), and comparing with
 * that would drop the write and lose the undo. The store ignores a write that changes nothing.
 */
export function layoutChangeRequests(
  current: { collection: CollectionFile; widths: TemporaryWidths },
  from: LayoutSnapshot,
  to: LayoutSnapshot,
): LayoutRequest[] {
  return layoutRequests(
    applyLayoutChange(current, to, from).collection,
    applyLayoutChange(current, from, to).collection,
  );
}

/**
 * `base` (an entry's "after" layout) with a later change folded in: each part that differs between
 * `from` and `to` is set as it is in `to`; everything else stays as it is in `base`.
 */
export function mergeLayoutChange(base: LayoutSnapshot, from: LayoutSnapshot, to: LayoutSnapshot): LayoutSnapshot {
  const items = new Map(base.items);
  for (const [id, next] of to.items) {
    const was = from.items.get(id);
    const kept = items.get(id);
    if (!was || !kept) continue;
    items.set(id, {
      position: samePosition(was.position, next.position) ? kept.position : next.position,
      viewport: sameViewport(was.viewport, next.viewport) ? kept.viewport : next.viewport,
      height: was.height === next.height ? kept.height : next.height,
    });
  }
  let widths = base.widths;
  for (const id of new Set([...from.widths.keys(), ...to.widths.keys()])) {
    const next = to.widths.get(id);
    if (from.widths.get(id) === next) continue;
    const copy = new Map(widths);
    if (next === undefined) copy.delete(id);
    else copy.set(id, next);
    widths = copy;
  }
  return {
    view: from.view === to.view ? base.view : to.view,
    viewport: sameViewport(from.viewport, to.viewport) ? base.viewport : to.viewport,
    order: sameOrder(from.order, to.order) ? base.order : to.order,
    items,
    widths,
  };
}

/** A store write that takes the saved collection toward a layout. */
export type LayoutRequest =
  | { op: 'setView'; args: CollectionOperationArgs<'setView'> }
  | { op: 'setViewport'; args: CollectionOperationArgs<'setViewport'> }
  | { op: 'setItemViewport'; args: CollectionOperationArgs<'setItemViewport'> }
  | { op: 'setItemHeight'; args: CollectionOperationArgs<'setItemHeight'> }
  | { op: 'setItemPositions'; args: CollectionOperationArgs<'setItemPositions'> };

/**
 * The writes that make `saved` have the layout of `target` (the same collection, after
 * `applyLayoutChange`), to send in order. A new list order can only be saved by arranging, which
 * also removes every position, so the positions are then all set again in the next write.
 */
export function layoutRequests(saved: CollectionFile, target: CollectionFile): LayoutRequest[] {
  const id = saved.id;
  const requests: LayoutRequest[] = [];
  let base = saved;
  const targetOrder = target.items.map((item) => item.id).filter((itemId) => saved.items.some((i) => i.id === itemId));
  if (
    !sameOrder(
      targetOrder,
      base.items.map((item) => item.id).filter((itemId) => targetOrder.includes(itemId)),
    )
  ) {
    requests.push({ op: 'setView', args: { id, view: target.view, arrange: true, order: targetOrder } });
    base = arrangeCollection(base, target.view, targetOrder);
  } else if (base.view !== target.view) {
    requests.push({ op: 'setView', args: { id, view: target.view } });
  }
  const wanted = new Map(target.items.map((item) => [item.id, item]));
  const positions: { itemId: string; position: Position | null }[] = [];
  const sizes: LayoutRequest[] = [];
  for (const item of base.items) {
    const next = wanted.get(item.id);
    if (!next) continue;
    if (!samePosition(item.position, next.position))
      positions.push({ itemId: item.id, position: next.position ?? null });
    if (!sameViewport(item.viewport, next.viewport)) {
      sizes.push({
        op: 'setItemViewport',
        args: { collectionId: id, itemId: item.id, viewport: next.viewport ?? null },
      });
    }
    if (item.height !== next.height) {
      sizes.push({ op: 'setItemHeight', args: { collectionId: id, itemId: item.id, height: next.height ?? null } });
    }
  }
  // Positions first: they are what a move or an Arrange changed, and show at once. Then the sizes.
  if (positions.length) requests.push({ op: 'setItemPositions', args: { collectionId: id, positions } });
  if (!sameViewport(base.viewport, target.viewport)) {
    requests.push({ op: 'setViewport', args: { id, viewport: target.viewport ?? null } });
  }
  requests.push(...sizes);
  return requests;
}
