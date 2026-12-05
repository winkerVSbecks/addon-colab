// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type CollectionFile, type Thread, createCollectionFile } from '../../collection-file';
import type { ChannelLike } from '../../channel';
import { type ThreadState, useThreads } from './use-threads';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let state: ThreadState;
let collection: CollectionFile = createCollectionFile({ id: 'c', name: 'C' });

function Probe() {
  state = useThreads({ collection, channel: {} as ChannelLike, onError: () => undefined });
  return null;
}

beforeEach(() => {
  root = createRoot(document.createElement('div'));
  act(() => root.render(createElement(Probe)));
});
afterEach(() => act(() => root.unmount()));

const storyA = { type: 'story' as const, itemId: 'a', storyId: 's-a' };
const storyB = { type: 'story' as const, itemId: 'b', storyId: 's-b' };

describe('useThreads: a press elsewhere while a draft has text', () => {
  it('replaces an empty draft', () => {
    act(() => void state.startDraft(storyA, 'A'));
    let started = false;
    act(() => void (started = state.startDraft(storyB, 'B')));
    expect(started).toBe(true);
    expect(state.draft).toMatchObject({ anchor: storyB, label: 'B', text: '' });
  });

  it('keeps a draft with text and nudges it, once per press', () => {
    act(() => void state.startDraft(storyA, 'A'));
    act(() => state.setDraftText('Half a thought'));
    let started = true;
    act(() => void (started = state.startDraft(storyB, 'B')));
    expect(started).toBe(false);
    expect(state.draft).toMatchObject({ anchor: storyA, text: 'Half a thought', nudges: 1 });
    act(() => void state.startDraft(storyB, 'B'));
    expect(state.draft?.nudges).toBe(2);
  });
});

describe('useThreads: byItem', () => {
  const thread = (id: string, anchor: Thread['anchor']): Thread => ({
    id,
    author: 'user',
    body: id,
    status: 'open',
    anchor,
    createdAt: '2026-12-03T00:00:00.000Z',
    replies: [],
  });

  it("keeps an item's array while its threads are the same, also when the store echoes the file", () => {
    collection = {
      ...createCollectionFile({ id: 'c', name: 'C' }),
      threads: [thread('t-a', storyA), thread('t-b', storyB)],
    };
    act(() => root.render(createElement(Probe)));
    const [a, b] = [state.byItem.get('a'), state.byItem.get('b')];
    expect(a?.map((t) => t.id)).toEqual(['t-a']);

    // The same file read again (new objects), with a reply on t-a only.
    const echo = JSON.parse(JSON.stringify(collection)) as CollectionFile;
    echo.threads[0]!.replies.push({ id: 'r', author: 'agent', body: 'Done', createdAt: '2026-12-03T00:01:00.000Z' });
    collection = echo;
    act(() => root.render(createElement(Probe)));
    expect(state.byItem.get('b')).toBe(b);
    expect(state.byItem.get('a')).not.toBe(a);
    expect(state.byItem.get('a')?.[0]?.replies).toHaveLength(1);
    collection = createCollectionFile({ id: 'c', name: 'C' });
  });
});

describe('useThreads: commenting (the sidebar and comment mode together)', () => {
  beforeEach(() => {
    collection = {
      ...createCollectionFile({ id: 'c', name: 'C' }),
      threads: [
        {
          id: 't-a',
          author: 'user',
          body: 'A',
          status: 'open',
          anchor: storyA,
          createdAt: '2026-12-03T00:00:00.000Z',
          replies: [],
        },
      ],
    };
    act(() => root.render(createElement(Probe)));
  });
  afterEach(() => void (collection = createCollectionFile({ id: 'c', name: 'C' })));

  it('turns on when a thread is opened from its pin, and when one is jumped to', () => {
    act(() => state.open('t-a'));
    expect(state.mode).toBe(true);
    expect(state.openId).toBe('t-a');
    act(() => state.setMode(false));
    act(() => state.jump('t-a'));
    expect(state.mode).toBe(true);
  });

  it('Escape closes the open conversation first, then leaves commenting', () => {
    act(() => state.open('t-a'));
    act(() => state.escape());
    expect(state.openId).toBe(null);
    expect(state.mode).toBe(true);
    act(() => state.escape());
    expect(state.mode).toBe(false);
  });

  it('turning off closes the open conversation and drops an empty draft, but keeps one with text', () => {
    act(() => state.open('t-a'));
    act(() => state.setMode(false));
    expect(state.openId).toBe(null);
    act(() => state.setMode(true));
    act(() => void state.startDraft(storyB, 'B'));
    act(() => state.setMode(false));
    expect(state.draft).toBe(null);
    act(() => state.setMode(true));
    act(() => void state.startDraft(storyB, 'B'));
    act(() => state.setDraftText('Keep me'));
    act(() => state.setMode(false));
    expect(state.draft?.text).toBe('Keep me');
  });
});
