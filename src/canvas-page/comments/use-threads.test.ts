// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createCanvasFile } from '../../canvas-file';
import type { ChannelLike } from '../../channel';
import { type ThreadState, useThreads } from './use-threads';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let state: ThreadState;
const canvas = createCanvasFile({ id: 'c', name: 'C' });

function Probe() {
  state = useThreads({ canvas, channel: {} as ChannelLike, onError: () => undefined });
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
