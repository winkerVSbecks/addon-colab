// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { type Root, createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type CollectionFile, type Thread, createCollectionFile } from '../../collection-file';
import {
  COLLECTION_REQUEST,
  COLLECTION_RESPONSE,
  type ChannelLike,
  type CollectionRequest,
  type CollectionRequestBody,
  decodeCollectionMessage,
  encodeCollectionMessage,
} from '../../channel';
import { type ThreadState, isPinsKey, useThreads } from './use-threads';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let state: ThreadState;
let collection: CollectionFile = createCollectionFile({ id: 'c', name: 'C' });

/** Requests sent, and what the fake server answers each one with (success by default). */
let requests: CollectionRequestBody[] = [];
let answer: (body: CollectionRequestBody) => { success: boolean; error?: string } = () => ({ success: true });
let errors: string[] = [];
const listeners = new Map<string, Set<(payload: never) => void>>();
const channel: ChannelLike = {
  on: (event: string, listener: (payload: never) => void) =>
    void listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)),
  off: (event: string, listener: (payload: never) => void) => void listeners.get(event)?.delete(listener),
  emit: (event: string, request: CollectionRequest) => {
    if (event !== COLLECTION_REQUEST) return;
    const body = decodeCollectionMessage<CollectionRequestBody>(request.payload)!;
    requests.push(body);
    const result = answer(body);
    const payload = encodeCollectionMessage(
      result.success ? { success: true, result: {} } : { success: false, error: result.error, code: 'INVALID_INPUT' },
    );
    queueMicrotask(() => {
      for (const listener of listeners.get(COLLECTION_RESPONSE) ?? []) listener({ id: request.id, payload } as never);
    });
  },
} as ChannelLike;

let listShown = true;
function Probe() {
  state = useThreads({ collection, channel, listShown, onError: (message) => void errors.push(message) });
  return null;
}

beforeEach(() => {
  requests = [];
  errors = [];
  answer = () => ({ success: true });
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

describe('useThreads: pins on their own (Shift+C)', () => {
  beforeEach(() => {
    const at = { status: 'open' as const, createdAt: '2026-12-03T00:00:00.000Z', replies: [], author: 'user' as const };
    collection = {
      ...createCollectionFile({ id: 'c', name: 'C' }),
      threads: [{ id: 't-a', body: 'A', anchor: storyA, ...at }],
    };
    act(() => root.render(createElement(Probe)));
  });
  afterEach(() => {
    collection = createCollectionFile({ id: 'c', name: 'C' });
    listShown = true;
  });
  const now = () => ({ mode: state.mode, pins: state.pinsVisible, showing: state.showing, open: state.openId });

  it('shows pins with the story still clickable, and nothing else', () => {
    expect(now()).toEqual({ mode: false, pins: false, showing: false, open: null });
    act(() => state.togglePins());
    expect(now()).toEqual({ mode: false, pins: true, showing: false, open: null });
    act(() => state.togglePins());
    expect(now()).toEqual({ mode: false, pins: false, showing: false, open: null });
  });

  it('follows comment mode until then', () => {
    act(() => state.setMode(true));
    expect(now()).toMatchObject({ mode: true, pins: true });
    act(() => state.setMode(false));
    expect(now()).toMatchObject({ mode: false, pins: false });
  });

  it('keeps pins once comment mode is over, and a thread opened from one leaves the story clickable', () => {
    act(() => state.togglePins());
    act(() => state.setMode(true));
    act(() => state.setMode(false));
    expect(now()).toMatchObject({ mode: false, pins: true });
    act(() => state.jump('t-a'));
    expect(now()).toEqual({ mode: false, pins: true, showing: true, open: 't-a' });
    act(() => state.escape());
    act(() => state.escape());
    expect(now()).toEqual({ mode: false, pins: true, showing: false, open: null });
  });

  it('hides pins without closing the thread or the sidebar, and brings them back', () => {
    act(() => state.open('t-a'));
    act(() => state.togglePins());
    expect(now()).toEqual({ mode: false, pins: false, showing: true, open: 't-a' });
    act(() => state.togglePins());
    expect(now()).toEqual({ mode: false, pins: true, showing: true, open: 't-a' });
  });

  it('keeps an unsent comment while its pin is hidden', () => {
    act(() => state.setMode(true));
    act(() => void state.startDraft(storyB, 'B'));
    act(() => state.setDraftText('Keep me'));
    act(() => state.togglePins());
    expect(state.draft?.text).toBe('Keep me');
  });

  it('brings hidden pins back for what needs them', () => {
    act(() => state.setPinsVisible(false));
    act(() => state.setMode(true));
    expect(now()).toMatchObject({ mode: true, pins: true });
    // And from then on they follow comment mode again.
    act(() => state.setMode(false));
    expect(now()).toMatchObject({ pins: false });
  });

  it('opens a thread in the sidebar while pins are hidden, and at its pin when that is closed too', () => {
    act(() => state.setPinsVisible(false));
    act(() => state.jump('t-a'));
    expect(now()).toEqual({ mode: false, pins: false, showing: true, open: 't-a' });
    act(() => state.setMode(false));
    act(() => state.setPinsVisible(false));
    listShown = false;
    act(() => root.render(createElement(Probe)));
    act(() => state.jump('t-a'));
    expect(now()).toMatchObject({ mode: true, pins: true, open: 't-a' });
  });

  it('refuses a comment from the agent, which would be out of sight', () => {
    act(() => state.setPinsVisible(false));
    let started = true;
    act(() => void (started = state.startDraft(storyA, 'A', 'From the agent')));
    expect(started).toBe(false);
    expect(state.draft).toBeNull();
  });

  it('never turns comment mode on for the agent', () => {
    act(() => state.jump('t-a', () => true));
    expect(now()).toEqual({ mode: false, pins: true, showing: true, open: 't-a' });
    act(() => state.open(null));
    expect(now()).toMatchObject({ mode: false, pins: false });
  });

  it('is Shift+C, once per press', () => {
    const key = (init: KeyboardEventInit) => isPinsKey(new KeyboardEvent('keydown', init));
    expect(key({ key: 'C', shiftKey: true })).toBe(true);
    expect(key({ key: 'c', shiftKey: true })).toBe(true);
    expect(key({ key: 'C' })).toBe(false);
    expect(key({ key: 'C', shiftKey: true, repeat: true })).toBe(false);
  });
});

describe('useThreads: re-pinning a detached thread', () => {
  const target = (storyId: string, text: string) => ({
    storyId,
    title: 'Example',
    importPath: './example.stories.ts',
    selector: 'button',
    html: `<button>${text}</button>`,
    text,
  });
  const detached: Thread = {
    id: 't1',
    author: 'user',
    body: 'Rename this',
    status: 'open',
    createdAt: '2026-12-01T10:00:00.000Z',
    replies: [],
    anchor: { type: 'element', itemId: 'a', target: target('s-a', 'Publish') },
  };
  const picked = (storyId = 's-a') => ({
    type: 'element' as const,
    itemId: 'a',
    target: target(storyId, 'Save draft'),
    point: { u: 0.5, v: 0.5, x: 4, y: 4 },
  });
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  const repins = () => requests.filter(({ op }) => op === 'repinThread');

  beforeEach(() => {
    collection = { ...createCollectionFile({ id: 'c', name: 'C' }), threads: [detached] };
    act(() => root.render(createElement(Probe)));
  });

  it('keeps what each pin last matched, for the sidebar', () => {
    act(() => state.reportMatch('t1', { state: 'missing' }));
    expect(state.matches.get('t1')).toEqual({ state: 'missing' });
  });

  it('turns comment mode on, and the element picked next becomes the target', async () => {
    act(() => state.reportMatch('t1', { state: 'missing' }));
    act(() => state.repin('t1'));
    expect(state).toMatchObject({ mode: true, repinning: 't1' });

    // A whole story is not an element: nothing is sent, and re-pinning goes on.
    let started = true;
    act(() => void (started = state.startDraft(storyA, 'A')));
    expect(started).toBe(false);
    expect(state.draft).toBeNull();
    expect(state.repinning).toBe('t1');

    act(() => void (started = state.startDraft(picked(), 'Save draft')));
    expect(started).toBe(false);
    expect(state.draft).toBeNull();
    await settle();
    expect(repins()).toEqual([
      {
        op: 'repinThread',
        args: { collectionId: 'c', threadId: 't1', pin: { target: picked().target, point: picked().point } },
      },
    ]);
    // Opened and brought into view; the old match is forgotten until its pin reports again.
    expect(state).toMatchObject({ repinning: null, openId: 't1', reveal: { id: 't1' } });
    expect(state.matches.has('t1')).toBe(false);
  });

  it('refuses an element of another story, and goes on', async () => {
    act(() => state.repin('t1'));
    act(() => void state.startDraft(picked('s-b'), 'Save draft'));
    await settle();
    expect(repins()).toEqual([]);
    expect(errors).toEqual(['Pick an element in the story the comment is about to re-pin it.']);
    expect(state.repinning).toBe('t1');
  });

  it('says why a re-pin was not saved', async () => {
    answer = ({ op }) => (op === 'repinThread' ? { success: false, error: 'Gone' } : { success: true });
    act(() => state.repin('t1'));
    act(() => void state.startDraft(picked(), 'Save draft'));
    await settle();
    expect(errors).toEqual(["Couldn't re-pin the comment: Gone"]);
  });

  it('stops with Escape, or when comment mode ends, and the next pick starts a thread', () => {
    act(() => state.open('t1'));
    act(() => state.repin('t1'));
    act(() => state.escape());
    // Escape stops re-pinning first; the thread stays open.
    expect(state).toMatchObject({ repinning: null, openId: 't1', mode: true });
    act(() => state.repin('t1'));
    act(() => state.setMode(false));
    expect(state.repinning).toBeNull();
    act(() => state.setMode(true));
    let started = false;
    act(() => void (started = state.startDraft(picked(), 'Save draft')));
    expect(started).toBe(true);
    expect(repins()).toEqual([]);
  });
});
