import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CollectionRequestError } from '../channel';
import type { StoryInCollection } from '../collection-file';
import { UNPLACED_ITEM, commentingOf, createStoryCommenting, destinationOf } from './story-commenting';
import type { SavedThread, StoryAnchor, StoryThreads, StoryThreadsState } from './story-threads';

const A = 'example-a--one';
const B = 'example-b--one';
const anchor = (storyId = A): StoryAnchor => ({ type: 'story', itemId: UNPLACED_ITEM, storyId, x: 1, y: 2 });
const entry = (id: string, itemIds = ['item-1']): StoryInCollection => ({ id, name: id, itemIds, threads: [] });

const stored = new Map<string, string>();
beforeEach(() => {
  stored.clear();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
});

function setup(collections: StoryInCollection[] = [entry('one')]) {
  let state: StoryThreadsState = { storyId: A, status: 'ready', collections, selected: null };
  const listeners = new Set<() => void>();
  const update = (next: Partial<StoryThreadsState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const saves: { args: unknown[]; resolve: (saved: SavedThread) => void; reject: (reason: Error) => void }[] = [];
  const openPanel = vi.fn();
  const select = vi.fn();
  const repin = vi.fn<StoryThreads['repin']>(() => Promise.resolve());
  const commenting = createStoryCommenting({
    threads: {
      getState: () => state,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      start: (...args) => new Promise((resolve, reject) => saves.push({ args, resolve, reject })),
      select,
      repin,
    },
    openPanel,
  });
  const write = (text: string, storyId = A) => {
    const actions = commenting.actionsFor(storyId).current;
    expect(actions.startDraft(anchor(storyId), 'the story')).toBe(true);
    actions.setDraftText(text);
    return actions;
  };
  return { commenting, openPanel, repin, saves, select, update, write };
}
const SAVED: SavedThread = { collectionId: 'one', threadId: 't1', collectionName: 'one' };

describe('where a comment is saved', () => {
  it('offers only collections the story is in, and the Inbox when there are none', () => {
    const removed = entry('removed', []);
    expect(destinationOf({ status: 'ready', collections: [removed] }, 'removed')).toEqual({
      status: 'ready',
      options: [],
      chosen: null,
    });
    const [one, two] = [entry('one'), entry('two')];
    const choose = (choice: string | null) =>
      destinationOf({ status: 'ready', collections: [one, removed, two] }, choice);
    expect(choose('two')).toEqual({ status: 'ready', options: [one, two], chosen: two });
    expect(choose(null)).toMatchObject({ chosen: one });
    expect(choose('removed')).toMatchObject({ chosen: one });
    expect(destinationOf({ status: 'loading', collections: [] }, null)).toEqual({ status: 'loading' });
  });

  it('remembers the choice for the tab', () => {
    const collections = [entry('one'), entry('two')];
    setup(collections).commenting.choose('two');
    expect(setup(collections).commenting.getState().destination).toMatchObject({ chosen: { id: 'two' } });
  });

  it('works when the browser refuses its storage', () => {
    vi.stubGlobal('sessionStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    });
    const { commenting } = setup([entry('one'), entry('two')]);
    commenting.choose('two');
    expect(commenting.getState().destination).toMatchObject({ chosen: { id: 'two' } });
  });
});

describe('picking', () => {
  it('shows the panel when it goes on, and only on a story page', () => {
    const { commenting, openPanel, update } = setup();
    commenting.toggle();
    expect(commenting.getState().picking).toBe(true);
    expect(openPanel).toHaveBeenCalledTimes(1);
    commenting.toggle();
    expect(commenting.getState().picking).toBe(false);
    update({ storyId: undefined });
    commenting.toggle();
    expect(commenting.getState().picking).toBe(false);
    expect(openPanel).toHaveBeenCalledTimes(1);
  });

  it('is left to Storybook’s shortcut when the layer asks to toggle it', () => {
    const { commenting } = setup();
    commenting.actionsFor(A).current.setMode((on) => !on);
    expect(commenting.getState().picking).toBe(false);
  });

  it('drops an empty draft when it goes off and keeps one with text', () => {
    const { commenting, write } = setup();
    commenting.setPicking(true);
    write('  ');
    commenting.setPicking(false);
    expect(commenting.getState().draft).toBeNull();
    commenting.setPicking(true);
    const actions = write('Text');
    commenting.setPicking(false);
    expect(commenting.getState().draft?.text).toBe('Text');
    // And another is not started over it.
    expect(actions.startDraft(anchor(), 'another')).toBe(false);
    expect(commenting.getState().draft).toMatchObject({ text: 'Text', nudges: 1 });
  });
});

describe('a whole-story comment', () => {
  it('keeps its point on the story’s content and drops one outside it', () => {
    const { commenting } = setup();
    const inContent = vi.fn(({ y }: { x: number; y: number }) => y <= 66);
    const actions = commenting.actionsFor(A, inContent).current;
    const on = { type: 'story', itemId: UNPLACED_ITEM, storyId: A, x: 300, y: 40 } as const;
    expect(actions.startDraft(on, 'the story')).toBe(true);
    expect(commenting.getState().draft?.anchor).toEqual(on);
    actions.cancelDraft();
    expect(actions.startDraft({ ...on, y: 316 }, 'the story', undefined, { x: 0.5, y: 0.6 })).toBe(true);
    expect(commenting.getState().draft).toMatchObject({
      anchor: { type: 'story', itemId: UNPLACED_ITEM, storyId: A },
      imagePoint: { x: 0.5, y: 0.6 },
    });
    expect(commenting.getState().draft?.anchor).not.toHaveProperty('x');
    expect(inContent).toHaveBeenCalledTimes(2);
  });
});

describe('another story', () => {
  it('ends picking, keeps the draft for its story, and offers it closed', () => {
    const { commenting, update, write } = setup();
    commenting.setPicking(true);
    const actions = write('About A');
    commenting.resumeDraft();
    update({ storyId: B });
    expect(commenting.getState()).toMatchObject({ storyId: B, picking: false, draft: null });
    // A late call from the layer of the story that was left.
    actions.setDraftText('');
    actions.cancelDraft();
    write('About B', B);
    actions.setDraftText('');
    expect(commenting.getState().draft?.text).toBe('About B');
    update({ storyId: A });
    expect(commenting.getState().draft).toMatchObject({ text: 'About A', tucked: true, nudges: undefined });
    update({ storyId: B });
    expect(commenting.getState().draft?.text).toBe('About B');
  });

  it('is never given the state of the one before', () => {
    const { commenting, write } = setup();
    commenting.setPicking(true);
    write('About A');
    expect(commentingOf(commenting.getState(), A)).toBe(commenting.getState());
    expect(commentingOf(commenting.getState(), B)).toMatchObject({ storyId: B, picking: false, draft: null });
  });
});

describe('saving', () => {
  it('sends once while a save is in flight, then turns picking off and says where it went', async () => {
    const { commenting, saves, write } = setup();
    commenting.setPicking(true);
    const actions = write('Text');
    const first = actions.submitDraft('Text');
    expect(commenting.getState().saving).toBe(true);
    expect(await actions.submitDraft('Text')).toBe(false);
    expect(saves.map(({ args }) => args)).toEqual([['one', anchor(), 'Text', undefined]]);
    saves[0]!.resolve(SAVED);
    expect(await first).toBe(true);
    expect(commenting.getState()).toMatchObject({ picking: false, draft: null, saving: false, saved: SAVED });
  });

  it('goes to the Inbox for a story in no collection, and waits until that is known', async () => {
    const { commenting, saves, update, write } = setup([entry('removed', [])]);
    update({ status: 'loading' });
    const actions = write('Text');
    expect(await actions.submitDraft('Text')).toBe(false);
    update({ status: 'ready' });
    void actions.submitDraft('Text');
    expect(saves[0]!.args[0]).toBeNull();
    expect(commenting.getState().saving).toBe(true);
  });

  it('keeps the text when it fails, and warns when it may have been saved', async () => {
    const { commenting, saves, write } = setup();
    const actions = write('Text');
    const failed = actions.submitDraft('Text');
    saves[0]!.reject(new Error('The disk is full'));
    expect(await failed).toBe(false);
    expect(commenting.getState()).toMatchObject({ saving: false, draft: { text: 'Text' } });
    expect(commenting.getState().error).toContain('The disk is full');
    const lost = actions.submitDraft('Text');
    expect(commenting.getState().error).toBeNull();
    saves[1]!.reject(new CollectionRequestError('Timed out', 'TIMEOUT'));
    await lost;
    expect(commenting.getState().error).toMatch(/may still be saved/);
  });

  it('after a timeout, cannot send again, and finishes the save when its thread shows up', async () => {
    const older = {
      id: 'old',
      author: 'user',
      body: 'Text',
      status: 'open',
      createdAt: '',
      anchor: anchor(),
      replies: [],
    };
    const { commenting, saves, select, update, write } = setup([{ ...entry('one'), threads: [older] as never }]);
    commenting.setPicking(true);
    const actions = write('Text');
    const lost = actions.submitDraft(' Text ');
    saves[0]!.reject(new CollectionRequestError('Timed out', 'TIMEOUT'));
    expect(await lost).toBe(false);
    expect(commenting.getState()).toMatchObject({ saving: true, draft: { text: 'Text' } });
    expect(commenting.getState().error).toMatch(/may still be saved/);
    expect(await actions.submitDraft('Text')).toBe(false);
    expect(saves).toHaveLength(1);
    // Another thread, and one with the same text from before the save, are not it.
    const other = { ...older, id: 'other', body: 'Something else' };
    update({ collections: [{ ...entry('one'), threads: [older, other] as never }] });
    expect(commenting.getState()).toMatchObject({ saving: true, saved: null });
    const mine = { ...older, id: 'mine' };
    update({ collections: [{ ...entry('one'), threads: [older, other, mine] as never }] });
    expect(commenting.getState()).toMatchObject({
      saving: false,
      draft: null,
      picking: false,
      error: null,
      saved: { collectionId: 'one', threadId: 'mine', collectionName: 'one' },
    });
    expect(select).toHaveBeenCalledWith({ collectionId: 'one', threadId: 'mine', collectionName: 'one' });
    // It is finished once.
    update({ collections: [{ ...entry('one'), threads: [older, other, mine, { ...mine, id: 'again' }] as never }] });
    expect(select).toHaveBeenCalledTimes(1);
  });

  it('keeps the text as sent while it is being saved, so a timed-out save that lands loses no edit', async () => {
    const { commenting, saves, update, write } = setup();
    const actions = write('Text');
    const lost = actions.submitDraft('Text');
    actions.setDraftText('Text PLUS MORE WORDS');
    expect(commenting.getState()).toMatchObject({ saving: true, draft: { text: 'Text' } });
    saves[0]!.reject(new CollectionRequestError('Timed out', 'TIMEOUT'));
    await lost;
    expect(commenting.getState().error).toMatch(/cannot be changed/);
    actions.setDraftText('Text PLUS MORE WORDS');
    expect(commenting.getState()).toMatchObject({ saving: true, draft: { text: 'Text' } });
    const mine = {
      id: 'mine',
      author: 'user',
      body: 'Text',
      status: 'open',
      createdAt: '',
      anchor: anchor(),
      replies: [],
    };
    update({ collections: [{ ...entry('one'), threads: [mine] as never }] });
    expect(commenting.getState()).toMatchObject({ saving: false, draft: null, saved: { threadId: 'mine' } });
  });

  it('lets the text be edited again after a save that failed for sure', async () => {
    const { commenting, saves, write } = setup();
    const actions = write('Text');
    const failed = actions.submitDraft('Text');
    saves[0]!.reject(new Error('The disk is full'));
    await failed;
    actions.setDraftText('Text, edited');
    expect(commenting.getState()).toMatchObject({ saving: false, draft: { text: 'Text, edited' } });
  });

  it('clears the draft of a story left while it was being saved, and nothing on the new one', async () => {
    const { commenting, saves, update, write } = setup();
    const save = write('About A').submitDraft('About A');
    update({ storyId: B });
    write('About B', B);
    saves[0]!.resolve(SAVED);
    await save;
    expect(commenting.getState()).toMatchObject({ draft: { text: 'About B' }, saved: null });
    update({ storyId: A });
    expect(commenting.getState().draft).toBeNull();
  });
});

describe('re-pinning', () => {
  const REF = { collectionId: 'one', threadId: 't1' };
  const target = {
    storyId: A,
    title: 'Example/A',
    importPath: './A.stories.tsx',
    selector: ':scope > button',
    html: '<button>Save draft</button>',
    text: 'Save draft',
  };
  const point = { u: 0.5, v: 0.5, x: 10, y: 10 };
  const element = { type: 'element' as const, itemId: UNPLACED_ITEM, target, point };

  it('picks an element for the thread instead of starting a comment', async () => {
    const { commenting, openPanel, repin, select } = setup();
    commenting.repin(REF);
    expect(commenting.getState()).toMatchObject({ picking: true, repinning: REF });
    expect(openPanel).toHaveBeenCalled();
    const actions = commenting.actionsFor(A).current;
    // Empty space is not an element: nothing happens, and picking goes on.
    expect(actions.startDraft(anchor(), 'the story')).toBe(false);
    expect(repin).not.toHaveBeenCalled();
    expect(commenting.getState()).toMatchObject({ picking: true, repinning: REF, draft: null });

    expect(actions.startDraft(element, 'Save draft')).toBe(false);
    expect(repin).toHaveBeenCalledWith(REF, { target, point });
    expect(commenting.getState()).toMatchObject({ picking: false, repinning: null, draft: null });
    await Promise.resolve();
    expect(select).toHaveBeenCalledWith(REF);
  });

  it('gives up when picking ends, and the next pick starts a comment again', () => {
    const { commenting, repin } = setup();
    commenting.repin(REF);
    commenting.setPicking(false);
    expect(commenting.getState().repinning).toBeNull();
    commenting.setPicking(true);
    expect(commenting.actionsFor(A).current.startDraft(element, 'Save draft')).toBe(true);
    expect(repin).not.toHaveBeenCalled();
  });

  it('says why a re-pin was not saved', async () => {
    const { commenting, repin } = setup();
    repin.mockRejectedValueOnce(new Error('Couldn’t re-pin the comment: Gone'));
    commenting.repin(REF);
    commenting.actionsFor(A).current.startDraft(element, 'Save draft');
    await vi.waitFor(() => expect(commenting.getState().repinError).toMatch(/Gone/));
    commenting.dismissRepinError();
    expect(commenting.getState().repinError).toBeNull();
  });

  it('forgets the re-pin when the story is left', () => {
    const { commenting, update } = setup();
    commenting.repin(REF);
    update({ storyId: B });
    expect(commenting.getState()).toMatchObject({ picking: false, repinning: null });
  });
});
