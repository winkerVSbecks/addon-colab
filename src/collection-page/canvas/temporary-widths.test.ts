// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { CollectionFile, StoryItem } from '../../collection-file';
import {
  type TemporaryWidthsState,
  clearedByViewportChange,
  forgetStoredTemporaryWidths,
  presentTemporaryWidths,
  useTemporaryWidths,
  withTemporaryWidth,
} from './temporary-widths';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('forgetStoredTemporaryWidths', () => {
  it('deletes what 0.2.0 kept in sessionStorage, and nothing else', () => {
    sessionStorage.clear();
    sessionStorage.setItem('addon-colab/canvas-widths/one', '{"item-a":414}');
    sessionStorage.setItem('addon-colab/canvas-widths/two', '{"item-b":600}');
    sessionStorage.setItem('addon-colab/canvas-view/one', '{"x":0,"y":0,"zoom":1}');
    forgetStoredTemporaryWidths();
    expect(sessionStorage.getItem('addon-colab/canvas-widths/one')).toBeNull();
    expect(sessionStorage.getItem('addon-colab/canvas-widths/two')).toBeNull();
    expect(sessionStorage.getItem('addon-colab/canvas-view/one')).toBe('{"x":0,"y":0,"zoom":1}');
  });

  it('does nothing without storage', () => {
    expect(() => forgetStoredTemporaryWidths(undefined)).not.toThrow();
  });
});

describe('withTemporaryWidth', () => {
  const widths = new Map([['item-a', 414]]);

  it('sets, replaces and removes one width', () => {
    expect([...withTemporaryWidth(widths, 'item-b', 600)]).toEqual([
      ['item-a', 414],
      ['item-b', 600],
    ]);
    expect([...withTemporaryWidth(widths, 'item-a', 600)]).toEqual([['item-a', 600]]);
    expect([...withTemporaryWidth(widths, 'item-a', null)]).toEqual([]);
    expect(widths.get('item-a')).toBe(414);
  });

  it('returns the same map when nothing changes', () => {
    expect(withTemporaryWidth(widths, 'item-a', 414)).toBe(widths);
    expect(withTemporaryWidth(widths, 'item-b', null)).toBe(widths);
    expect(withTemporaryWidth(widths, 'item-b', 0)).toBe(widths);
  });
});

describe('presentTemporaryWidths', () => {
  it('ignores stories no longer in the collection, without forgetting them', () => {
    const widths = new Map([
      ['item-a', 414],
      ['gone', 600],
    ]);
    expect([...presentTemporaryWidths(widths, ['item-a', 'item-b'])]).toEqual([['item-a', 414]]);
    expect(presentTemporaryWidths(widths, ['item-a', 'gone'])).toBe(widths);
    expect(widths.size).toBe(2);
  });
});

describe('useTemporaryWidths', () => {
  let host: HTMLElement;
  let root: Root;
  let state: TemporaryWidthsState;
  const Probe = ({ id, ids }: { id: string; ids: string[] }) => {
    state = useTemporaryWidths(id, ids);
    return null;
  };
  const render = (id: string, ids: string[]) => act(() => root.render(createElement(Probe, { id, ids })));

  beforeEach(() => {
    sessionStorage.clear();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(() => {
    act(() => root.unmount());
    host.remove();
  });

  it('keeps widths in memory only: a new page starts without any, and nothing is stored', () => {
    const ids = ['item-a', 'item-b'];
    render('one', ids);
    expect(state.widths.size).toBe(0);
    act(() => state.set('item-a', 414));
    expect([...state.widths]).toEqual([['item-a', 414]]);
    // Re-rendering the same page (a view switch) keeps them.
    render('one', ids);
    expect([...state.widths]).toEqual([['item-a', 414]]);
    expect(sessionStorage.length).toBe(0);

    // A new page (a reload or a new tab) starts without any.
    act(() => root.unmount());
    root = createRoot(host);
    render('one', ids);
    expect(state.widths.size).toBe(0);
  });

  it('starts another collection without any', () => {
    render('one', ['item-a']);
    act(() => state.set('item-a', 414));
    render('two', ['item-a']);
    expect(state.widths.size).toBe(0);
    act(() => state.set('item-a', 600));
    expect([...state.widths]).toEqual([['item-a', 600]]);
  });

  it('ignores and deletes widths an earlier version left in sessionStorage', () => {
    sessionStorage.setItem('addon-colab/canvas-widths/one', '{"item-a":414}');
    render('one', ['item-a']);
    expect(state.widths.size).toBe(0);
    expect(sessionStorage.getItem('addon-colab/canvas-widths/one')).toBeNull();
  });

  it('resets one story, or all of them', () => {
    render('one', ['item-a', 'item-b']);
    act(() => state.set('item-a', 414));
    act(() => state.set('item-b', 600));
    act(() => state.set('item-a', null));
    expect([...state.widths]).toEqual([['item-b', 600]]);
    act(() => state.clear());
    expect(state.widths.size).toBe(0);
  });
});

describe('clearedByViewportChange', () => {
  const file = (items: StoryItem[], viewport?: CollectionFile['viewport']): CollectionFile =>
    ({
      schemaVersion: 3,
      id: 'c',
      name: 'C',
      view: 'canvas',
      createdAt: '2026-12-01T10:00:00.000Z',
      updatedAt: '2026-12-01T10:00:00.000Z',
      items,
      threads: [],
      ...(viewport ? { viewport } : {}),
    }) as CollectionFile;
  const a: StoryItem = { id: 'a', storyId: 's--a' };
  const b: StoryItem = { id: 'b', storyId: 's--b', viewport: { name: 'mobile1' } };

  it('clears every story when the collection-wide viewport changes (set, changed or removed)', () => {
    expect(clearedByViewportChange(file([a, b]), file([a, b], { name: 'tablet' }))).toBe('all');
    expect(clearedByViewportChange(file([a, b], { name: 'tablet' }), file([a, b], { width: 700 }))).toBe('all');
    expect(clearedByViewportChange(file([a, b], { width: 700 }), file([a, b]))).toBe('all');
  });

  it('clears the stories whose own viewport changed (set, changed or removed), and only those', () => {
    expect(clearedByViewportChange(file([a, b]), file([{ ...a, viewport: { width: 500 } }, b]))).toEqual(['a']);
    expect(clearedByViewportChange(file([a, b]), file([a, { ...b, viewport: { name: 'mobile2' } }]))).toEqual(['b']);
    expect(clearedByViewportChange(file([a, b]), file([a, { ...b, viewport: undefined }]))).toEqual(['b']);
  });

  it('clears nothing for other changes, new stories, or the same choice', () => {
    expect(clearedByViewportChange(file([a, b]), file([b, { ...a, note: 'n' }]))).toEqual([]);
    expect(clearedByViewportChange(file([a]), file([a, b]))).toEqual([]);
    expect(
      clearedByViewportChange(
        file([a, b], { name: 'tablet' }),
        file([a, { ...b, viewport: { name: 'mobile1' } }], { name: 'tablet' }),
      ),
    ).toEqual([]);
    expect(clearedByViewportChange(file([a, b]), { ...file([a, { ...b, viewport: undefined }]), id: 'other' })).toEqual(
      [],
    );
  });
});
