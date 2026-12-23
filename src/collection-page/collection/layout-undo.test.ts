import { describe, expect, it } from 'vitest';

import type { CollectionFile, StoryItem } from '../../collection-file';
import {
  applyLayoutChange,
  layoutChangeRequests,
  layoutRequests,
  mergeLayoutChange,
  snapshotLayout,
} from './layout-undo';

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

describe('heights', () => {
  it('undoes and redoes a height set with the height handle, and a height reset to fit', () => {
    const before = collection([item('a'), item('b', { height: 300 })]);
    const after = collection([item('a', { height: 480 }), item('b')]);
    const undone = applyLayoutChange(
      { collection: after, widths: none },
      snapshotLayout(after, none),
      snapshotLayout(before, none),
    );
    expect(undone.collection).toEqual(before);
    const redone = applyLayoutChange(undone, snapshotLayout(before, none), snapshotLayout(after, none));
    expect(redone.collection).toEqual(after);
    expect('height' in redone.collection.items[1]!).toBe(false);
  });

  it('saves each height that differs, removing one that the target has not', () => {
    const saved = collection([item('a', { height: 480 }), item('b')]);
    const target = collection([item('a'), item('b', { height: 300 })]);
    expect(layoutRequests(saved, target)).toEqual([
      { op: 'setItemHeight', args: { collectionId: 'c', itemId: 'a', height: null } },
      { op: 'setItemHeight', args: { collectionId: 'c', itemId: 'b', height: 300 } },
    ]);
  });
});

describe('layoutChangeRequests', () => {
  const fit = collection([item('a'), item('b')]);
  const tall = collection([item('a', { height: 301 }), item('b')]);
  const removeHeight = [{ op: 'setItemHeight', args: { collectionId: 'c', itemId: 'a', height: null } }];

  it('sends only what the change touches', () => {
    const now = collection([item('a', { height: 301 }), item('b', { height: 90 })]);
    const requests = layoutChangeRequests(
      { collection: now, widths: none },
      snapshotLayout(tall, none),
      snapshotLayout(fit, none),
    );
    expect(requests).toEqual(removeHeight);
  });

  it('sends an undo even when the page shows an older collection that looks undone already', () => {
    // Undo, redo, undo: the first undo's event arrived after the redo, so the page shows no height,
    // while the file has it.
    const requests = layoutChangeRequests(
      { collection: fit, widths: none },
      snapshotLayout(tall, none),
      snapshotLayout(fit, none),
    );
    expect(requests).toEqual(removeHeight);
  });
});

describe('mergeLayoutChange', () => {
  it('makes a corner drag (a temporary width, then a height) one change', () => {
    const start = collection([item('a'), item('b')]);
    const first = snapshotLayout(start, none);
    // The width is committed first; the page has not re-rendered when the height follows, so the
    // height's "before" still has the old width.
    const widthTo = snapshotLayout(start, new Map([['a', 700]]));
    const heightTo = snapshotLayout(collection([item('a', { height: 420 }), item('b')]), none);
    const to = mergeLayoutChange(widthTo, first, heightTo);
    expect(to.widths).toEqual(new Map([['a', 700]]));
    expect(to.items.get('a')?.height).toBe(420);

    const now = { collection: collection([item('a', { height: 420 }), item('b')]), widths: new Map([['a', 700]]) };
    const undone = applyLayoutChange(now, to, first);
    expect(undone.collection).toEqual(start);
    expect(undone.widths.size).toBe(0);
  });

  it('folds the reflow after Apply to all stories into it, so one undo puts back viewports and positions', () => {
    const start = collection(
      [item('a', { position: { x: 0, y: 0 } }), item('b', { position: { x: 400, y: 0 }, viewport: { width: 320 } })],
      { viewport: { name: 'mobile1' } },
    );
    const applied = collection([item('a', { position: { x: 0, y: 0 } }), item('b', { position: { x: 400, y: 0 } })], {
      viewport: { name: 'tablet' },
    });
    // The stories grow; the reflow pushes b right, then (heights settled) a little further.
    const reflowed1 = collection([item('a', { position: { x: 0, y: 0 } }), item('b', { position: { x: 850, y: 0 } })], {
      viewport: { name: 'tablet' },
    });
    const reflowed2 = collection([item('a', { position: { x: 0, y: 0 } }), item('b', { position: { x: 860, y: 0 } })], {
      viewport: { name: 'tablet' },
    });
    const widths = new Map([['a', 900]]);
    let to = snapshotLayout(applied, none);
    to = mergeLayoutChange(to, snapshotLayout(applied, none), snapshotLayout(reflowed1, none));
    to = mergeLayoutChange(to, snapshotLayout(reflowed1, none), snapshotLayout(reflowed2, none));
    expect(to.items.get('b')?.position).toEqual({ x: 860, y: 0 });
    expect(to.viewport).toEqual({ name: 'tablet' });

    const from = snapshotLayout(start, widths);
    const undone = applyLayoutChange({ collection: reflowed2, widths: none }, to, from);
    expect(undone.collection).toEqual(start);
    expect(undone.widths).toEqual(widths);
    const redone = applyLayoutChange(undone, from, to);
    expect(redone.collection).toEqual(reflowed2);
    expect(layoutRequests(reflowed2, undone.collection)).toEqual([
      { op: 'setItemPositions', args: { collectionId: 'c', positions: [{ itemId: 'b', position: { x: 400, y: 0 } }] } },
      { op: 'setViewport', args: { id: 'c', viewport: { name: 'mobile1' } } },
      { op: 'setItemViewport', args: { collectionId: 'c', itemId: 'b', viewport: { width: 320 } } },
    ]);
  });

  it('keeps what the later change left alone', () => {
    const a = collection([item('a', { position: { x: 1, y: 1 } })], { view: 'rows' });
    const base = snapshotLayout(a, new Map([['a', 500]]));
    const merged = mergeLayoutChange(base, snapshotLayout(a, none), snapshotLayout(a, none));
    expect(merged).toEqual(base);
  });
});

describe('sections', () => {
  const plain = collection([item('a'), item('b')]);
  const grouped = collection([item('a', { sectionId: 's' }), item('b')], {
    sections: [{ id: 's', name: 'Loading states' }],
  });
  const snap = (value: CollectionFile) => snapshotLayout(value, none);

  it('undoes and redoes a new section, with its name', () => {
    const undone = applyLayoutChange({ collection: grouped, widths: none }, snap(grouped), snap(plain));
    expect(undone.collection).toEqual(plain);
    const redone = applyLayoutChange(undone, snap(plain), snap(grouped));
    expect(redone.collection).toEqual(grouped);
    expect(layoutChangeRequests(undone, snap(plain), snap(grouped))).toEqual([
      {
        op: 'setSections',
        args: { collectionId: 'c', sections: grouped.sections, items: [{ itemId: 'a', sectionId: 's' }] },
      },
    ]);
  });

  it('keeps a story an agent added since when a section is undone', () => {
    const now = collection([item('a', { sectionId: 's' }), item('b', { sectionId: 's' })], {
      sections: grouped.sections,
    });
    const undone = applyLayoutChange({ collection: now, widths: none }, snap(grouped), snap(plain));
    expect(undone.collection.items).toEqual([item('a'), item('b', { sectionId: 's' })]);
    expect(undone.collection.sections).toEqual(grouped.sections);
  });

  it('folds the name typed for a new section into making it', () => {
    const named = collection(grouped.items, { sections: [{ id: 's', name: 'Errors' }] });
    const merged = mergeLayoutChange(snap(grouped), snap(grouped), snap(named));
    expect(merged).toEqual(snap(named));
  });
});
