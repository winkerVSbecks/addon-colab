import { describe, expect, it } from 'vitest';

import type { CollectionFile, StoryItem } from '../../collection-file';
import { applyLayoutChange, layoutRequests, snapshotLayout } from './layout-undo';

const item = (id: string, extra: Partial<StoryItem> = {}): StoryItem =>
  ({ id, storyId: `story-${id}`, ...extra }) as StoryItem;
const collection = (items: StoryItem[], extra: Partial<CollectionFile> = {}): CollectionFile =>
  ({ id: 'c', name: 'C', view: 'grid', items, threads: [], ...extra }) as unknown as CollectionFile;
const none = new Map<string, number>();

describe('applyLayoutChange', () => {
  it('sets back a moved story only, keeping changes made since to other things', () => {
    const before = collection([item('a', { position: { x: 0, y: 0 } }), item('b')]);
    const after = collection([item('a', { position: { x: 50, y: 10 } }), item('b')]);
    // An agent set b's viewport after the move.
    const now = collection([item('a', { position: { x: 50, y: 10 } }), item('b', { viewport: { name: 'tablet' } })]);
    const undone = applyLayoutChange(
      { collection: now, widths: none },
      snapshotLayout(after, none),
      snapshotLayout(before, none),
    );
    expect(undone.collection.items).toEqual([
      item('a', { position: { x: 0, y: 0 } }),
      item('b', { viewport: { name: 'tablet' } }),
    ]);
  });

  it('removes positions that the change saved for the first time', () => {
    const before = collection([item('a'), item('b')]);
    const after = collection([item('a', { position: { x: 1, y: 2 } }), item('b', { position: { x: 3, y: 4 } })]);
    const undone = applyLayoutChange(
      { collection: after, widths: none },
      snapshotLayout(after, none),
      snapshotLayout(before, none),
    );
    expect(undone.collection.items).toEqual([item('a'), item('b')]);
    expect('position' in undone.collection.items[0]!).toBe(false);
  });

  it('undoes an Arrange: view, order and positions', () => {
    const before = collection([item('a', { position: { x: 500, y: 0 } }), item('b', { position: { x: 0, y: 0 } })], {
      view: 'grid',
    });
    const after = collection([item('b'), item('a')], { view: 'rows' });
    const undone = applyLayoutChange(
      { collection: after, widths: none },
      snapshotLayout(after, none),
      snapshotLayout(before, none),
    );
    expect(undone.collection).toEqual(before);
  });

  it('puts back viewports and temporary widths cleared by Apply to all stories', () => {
    const widths = new Map([['a', 900]]);
    const before = collection([item('a'), item('b', { viewport: { width: 400 } })], { viewport: { name: 'mobile1' } });
    const after = collection([item('a'), item('b')], { viewport: { name: 'tablet' } });
    const undone = applyLayoutChange(
      { collection: after, widths: none },
      snapshotLayout(after, none),
      snapshotLayout(before, widths),
    );
    expect(undone.collection).toEqual(before);
    expect(undone.widths).toEqual(widths);
    const redone = applyLayoutChange(undone, snapshotLayout(before, widths), snapshotLayout(after, none));
    expect(redone.collection).toEqual(after);
    expect(redone.widths.size).toBe(0);
  });

  it('skips stories that are gone and keeps stories added since', () => {
    const before = collection([item('a', { position: { x: 0, y: 0 } }), item('b')]);
    const after = collection([item('b'), item('a')], { view: 'rows' });
    const now = collection([item('c'), item('a')], { view: 'rows' });
    const undone = applyLayoutChange(
      { collection: now, widths: new Map([['b', 700]]) },
      snapshotLayout(after, none),
      snapshotLayout(before, new Map([['b', 600]])),
    );
    expect(undone.collection.items.map((entry) => entry.id)).toEqual(['a', 'c']);
    expect(undone.collection.items[0]).toEqual(item('a', { position: { x: 0, y: 0 } }));
    expect(undone.widths).toEqual(new Map([['b', 700]]));
  });
});

describe('layoutRequests', () => {
  it('saves moved positions in one write, removing those that were made up', () => {
    const saved = collection([item('a', { position: { x: 1, y: 1 } }), item('b', { position: { x: 2, y: 2 } })]);
    const target = collection([item('a', { position: { x: 5, y: 5 } }), item('b')]);
    expect(layoutRequests(saved, target)).toEqual([
      {
        op: 'setItemPositions',
        args: {
          collectionId: 'c',
          positions: [
            { itemId: 'a', position: { x: 5, y: 5 } },
            { itemId: 'b', position: null },
          ],
        },
      },
    ]);
  });

  it('reorders by arranging, then sets every position again', () => {
    const saved = collection([item('b'), item('a')], { view: 'rows' });
    const target = collection([item('a', { position: { x: 9, y: 0 } }), item('b', { position: { x: 0, y: 0 } })]);
    expect(layoutRequests(saved, target)).toEqual([
      { op: 'setView', args: { id: 'c', view: 'grid', arrange: true, order: ['a', 'b'] } },
      {
        op: 'setItemPositions',
        args: {
          collectionId: 'c',
          positions: [
            { itemId: 'a', position: { x: 9, y: 0 } },
            { itemId: 'b', position: { x: 0, y: 0 } },
          ],
        },
      },
    ]);
  });

  it('sets the collection viewport and each story viewport that differs', () => {
    const saved = collection([item('a'), item('b')], { viewport: { name: 'tablet' } });
    const target = collection([item('a'), item('b', { viewport: { width: 400 } })]);
    expect(layoutRequests(saved, target)).toEqual([
      { op: 'setViewport', args: { id: 'c', viewport: null } },
      { op: 'setItemViewport', args: { collectionId: 'c', itemId: 'b', viewport: { width: 400 } } },
    ]);
  });

  it('writes nothing when the layout is already there', () => {
    const saved = collection([item('a', { position: { x: 1, y: 1 } })]);
    expect(layoutRequests(saved, saved)).toEqual([]);
  });
});
