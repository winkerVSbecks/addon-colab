// @vitest-environment happy-dom
import {
  HIGHLIGHT,
  HIGHLIGHT_MENU_CLICK,
  type HighlightOptions,
  REMOVE_HIGHLIGHT,
  RESET_HIGHLIGHT,
  SCROLL_INTO_VIEW,
} from 'storybook/highlight';
import { STORY_RENDER_PHASE_CHANGED } from 'storybook/internal/core-events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { COLLECTION_REQUEST, type CollectionRequestBody, decodeCollectionMessage } from '../channel';
import type { ElementTarget, StoryInCollection, Thread } from '../collection-file';
import { MARK_COLORS } from './mark-style';
import { createRenderedStory } from './rendered-story';
import { createStoryMarks } from './story-marks';
import { type StoryThreadsState, type ThreadRef, threadKey } from './story-threads';

// happy-dom has no canvas to read a colour with.
const story = vi.hoisted(() => ({ dark: false }));
vi.mock('./mark-style', async (original) => ({
  ...(await original<typeof import('./mark-style')>()),
  isOnDark: () => story.dark,
}));

const A = 'example-a--one';
const B = 'example-b--one';

const target = (storyId: string, name: string): ElementTarget => ({
  storyId,
  title: 'Example',
  importPath: './example.stories.ts',
  selector: 'button',
  html: `<button>${name}</button>`,
  text: name,
  role: 'button',
  name,
});
let minute = 10;
const thread = (id: string, name: string | null, more: Partial<Thread> = {}, storyId = A): Thread => ({
  id,
  author: 'user',
  body: `About ${name}`,
  anchor: name
    ? { type: 'element', itemId: 'item', target: target(storyId, name) }
    : { type: 'story', itemId: 'item', storyId },
  status: 'open',
  createdAt: `2026-12-01T10:${minute++}:00.000Z`,
  replies: [],
  ...more,
});
const entry = (id: string, threads: Thread[]): StoryInCollection => ({ id, name: id, itemIds: ['item'], threads });
const ref = (threadId: string, collectionId = 'one'): ThreadRef => ({ collectionId, threadId });

let dispose = () => {};
let box = { left: 10, top: 20, width: 80, height: 30 };

/** The marks, with the highlight API's own state: what it would be showing. */
function setup(collections: StoryInCollection[], storyId = A, { reportMatches = false } = {}) {
  const handlers = new Map<string, Set<(...args: never[]) => void>>();
  const highlights = new Map<string, HighlightOptions>();
  const log: [string, unknown][] = [];
  const channel = {
    on: (event: string, handler: (...args: never[]) => void) => {
      handlers.set(event, (handlers.get(event) ?? new Set()).add(handler));
    },
    off: (event: string, handler: (...args: never[]) => void) => handlers.get(event)?.delete(handler),
    emit: (event: string, ...args: unknown[]) => {
      log.push([event, args[0]]);
      if (event === HIGHLIGHT) highlights.set((args[0] as HighlightOptions).id, args[0] as HighlightOptions);
      if (event === REMOVE_HIGHLIGHT) highlights.delete(args[0] as string);
      const loading = event === STORY_RENDER_PHASE_CHANGED && (args[0] as { newPhase: string }).newPhase === 'loading';
      if (event === RESET_HIGHLIGHT || loading) highlights.clear();
      for (const handler of handlers.get(event) ?? []) handler(...(args as never[]));
    },
  };
  let state: StoryThreadsState = { storyId, status: 'ready', collections, selected: null };
  const listeners = new Set<() => void>();
  const update = (next: Partial<StoryThreadsState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener();
  };
  const openPanel = vi.fn();
  const marks = createStoryMarks({
    threads: {
      getState: () => state,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      select: (selected) => update({ selected }),
    },
    channel: channel as never,
    rendered: createRenderedStory(channel as never, () => document),
    openPanel,
    reportMatches,
  });
  dispose = marks.dispose;
  const phase = (newPhase: string, id = storyId) => channel.emit(STORY_RENDER_PHASE_CHANGED, { newPhase, storyId: id });
  const render = (html: string, id = storyId) => {
    phase('loading', id);
    document.getElementById('storybook-root')!.innerHTML = html;
    phase('completed', id);
  };
  const count = (event: string) => log.filter(([name]) => name === event).length;
  /** The `reportThreadMatch` requests sent, in order. */
  const reports = () =>
    log.flatMap(([name, request]) => {
      if (name !== COLLECTION_REQUEST) return [];
      const body = decodeCollectionMessage<CollectionRequestBody>((request as { payload: string }).payload)!;
      return body.op === 'reportThreadMatch' ? [body.args] : [];
    });
  return {
    marks,
    channel,
    reports,
    highlights,
    log,
    update,
    openPanel,
    phase,
    render,
    count,
    selected: () => state.selected,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  story.dark = false;
  box = { left: 10, top: 20, width: 80, height: 30 };
  document.body.className = 'sb-show-main';
  document.body.innerHTML = '<div id="storybook-root"></div>';
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => box as DOMRect);
});
afterEach(() => {
  dispose();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
/** Lets the mutation observer report, and the throttled update after it run. */
const settle = () => vi.advanceTimersByTimeAsync(500);

const SAVE = '<p>Hello</p><button>Save</button>';

describe('story marks', () => {
  it('marks the elements of open threads, numbered in the panel’s order', () => {
    const { marks, highlights, render } = setup([
      entry('one', [thread('done', 'Save', { status: 'resolved' }), thread('whole', null), thread('gone', 'Cancel')]),
      entry('two', [thread('save', 'Save')]),
    ]);
    marks.setActive(true);
    render(SAVE);
    expect([...highlights.keys()]).toEqual(['colab-thread-save']);
    const mark = highlights.get('colab-thread-save')!;
    expect(document.querySelectorAll(mark.selectors[0]!)).toHaveLength(1);
    expect(document.querySelector(mark.selectors[0]!)!.textContent).toBe('Save');
    expect(mark.menu).toEqual([
      [{ id: threadKey(ref('save', 'two')), title: 'Open thread 2', description: 'About Save', clickable: true }],
    ]);
    expect(Object.fromEntries(marks.getState().places)).toEqual({
      [threadKey(ref('gone'))]: { number: 1, found: false, dark: false },
      [threadKey(ref('save', 'two'))]: { number: 2, found: true, dark: false },
    });
  });

  it('draws nothing until the panel is showing, and removes only its own marks when it is left', () => {
    const { marks, channel, highlights, render, count } = setup([entry('one', [thread('save', 'Save')])]);
    render(SAVE);
    expect(highlights.size).toBe(0);
    marks.setActive(true);
    channel.emit(HIGHLIGHT, { id: 'a11y', selectors: ['p'] });
    expect([...highlights.keys()]).toEqual(['colab-thread-save', 'a11y']);
    marks.setActive(false);
    expect([...highlights.keys()]).toEqual(['a11y']);
    expect(count(RESET_HIGHLIGHT)).toBe(0);
  });

  it('hides the marks with the switch, and still says what is not found', async () => {
    const { marks, highlights, render } = setup([entry('one', [thread('save', 'Save')])]);
    marks.setActive(true);
    render(SAVE);
    marks.setShow(false);
    expect(highlights.size).toBe(0);
    document.querySelector('button')!.textContent = 'Store';
    await settle();
    expect(highlights.size).toBe(0);
    expect(marks.getState().places.get(threadKey(ref('save')))).toEqual({ number: 1, found: false, dark: false });
    document.querySelector('button')!.textContent = 'Save';
    marks.setShow(true);
    expect(highlights.size).toBe(1);
  });

  it('never marks a new story with the old story’s threads, nor the old story with the new one’s', () => {
    const { marks, highlights, log, update, render, phase } = setup([entry('one', [thread('a', 'Save')])]);
    marks.setActive(true);
    render(SAVE);
    expect([...highlights.keys()]).toEqual(['colab-thread-a']);
    update({ storyId: B, status: 'loading', collections: [], selected: null });
    expect(highlights.size).toBe(0);
    expect(marks.getState().places.size).toBe(0);
    // The threads arrive before the preview has rendered the story; the old one is still on the page.
    log.length = 0;
    update({ status: 'ready', collections: [entry('one', [thread('b', 'Save', {}, B)])] });
    phase('finished', A);
    phase('preparing', B);
    expect(log.filter(([event]) => event === HIGHLIGHT)).toEqual([]);
    render(SAVE, B);
    expect([...highlights.keys()]).toEqual(['colab-thread-b']);
  });

  it('marks the story again when a switch is undone before the other story rendered', () => {
    const one = [entry('one', [thread('a', 'Save')])];
    const { marks, highlights, update, render, phase } = setup(one);
    marks.setActive(true);
    render(SAVE);
    update({ storyId: B, collections: [] });
    phase('preparing', B);
    update({ storyId: A, collections: one });
    expect([...highlights.keys()]).toEqual(['colab-thread-a']);
  });

  it('drops the mark of a thread that detaches without a render, resolves or is deleted', async () => {
    const list = [thread('a', 'Save'), thread('b', 'Save as'), thread('c', 'Close')];
    const { marks, highlights, update, render } = setup([entry('one', list)]);
    marks.setActive(true);
    render('<button>Save</button><button>Save as</button><button>Close</button>');
    expect(highlights.size).toBe(3);
    // As React's hot reload does: the text changes, and no render is announced.
    document.querySelector('button')!.firstChild!.nodeValue = 'Store';
    await settle();
    expect([...highlights.keys()]).toEqual(['colab-thread-b', 'colab-thread-c']);
    update({ collections: [entry('one', [list[0]!, { ...list[1]!, status: 'resolved' }, list[2]!])] });
    expect([...highlights.keys()]).toEqual(['colab-thread-c']);
    update({ collections: [entry('one', [])] });
    expect(highlights.size).toBe(0);
  });

  it('sends a mark again when its element moved, and not when nothing changed', async () => {
    const { marks, render, count } = setup([entry('one', [thread('a', 'Save')])]);
    marks.setActive(true);
    render(SAVE);
    const before = count(HIGHLIGHT);
    document.querySelector('p')!.setAttribute('data-state', 'open');
    await settle();
    expect(count(HIGHLIGHT)).toBe(before);
    box = { ...box, left: 98 };
    await settle();
    expect(count(HIGHLIGHT)).toBe(before + 1);
  });

  it('has no mark for an element that takes no space, until it does', async () => {
    const { marks, highlights, render } = setup([entry('one', [thread('a', 'Save')])]);
    box = { left: 0, top: 0, width: 0, height: 0 };
    marks.setActive(true);
    render(SAVE);
    expect(highlights.size).toBe(0);
    expect(marks.getState().places.get(threadKey(ref('a')))?.found).toBe(false);
    box = { left: 10, top: 20, width: 80, height: 30 };
    await settle();
    expect(highlights.size).toBe(1);
  });

  it('has no mark while its element is scrolled out of a box in the story, and still finds and scrolls to it', async () => {
    const { marks, highlights, log, update, render } = setup([entry('one', [thread('a', 'Save')])]);
    const place = () => marks.getState().places.get(threadKey(ref('a')));
    marks.setActive(true);
    render('<div id="list" style="overflow-x: hidden; overflow-y: auto"><button>Save</button></div>');
    const list = document.getElementById('list')!;
    Object.defineProperty(list, 'clientWidth', { value: 200 });
    Object.defineProperty(list, 'clientHeight', { value: 100 });
    list.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    const scrolledTo = async (top: number) => {
      box = { ...box, top };
      list.dispatchEvent(new Event('scroll'));
      await settle();
    };
    await scrolledTo(20);
    expect(highlights.size).toBe(1);
    await scrolledTo(100);
    expect(highlights.size).toBe(0);
    expect(place()).toEqual({ number: 1, found: true, dark: false });
    await scrolledTo(90);
    expect(highlights.size).toBe(1);
    await scrolledTo(-30);
    expect(highlights.size).toBe(0);
    update({ selected: ref('a') });
    expect(log.filter(([event]) => event === SCROLL_INTO_VIEW)).toHaveLength(1);
    expect(highlights.size).toBe(0);
    await scrolledTo(40);
    expect(highlights.get('colab-thread-a')!.styles).toEqual(highlights.get('colab-thread-a')!.focusStyles);
    // The box closes over an element that stays where it is.
    list.getBoundingClientRect = () => ({ left: 0, top: -100, width: 200, height: 100 }) as DOMRect;
    await settle();
    expect(highlights.size).toBe(0);
  });

  it('says which colours a mark has, and again when the story’s background changes', async () => {
    const { marks, highlights, render } = setup([entry('one', [thread('a', 'Save')])]);
    const place = () => marks.getState().places.get(threadKey(ref('a')));
    const drawn = () => decodeURIComponent(highlights.get('colab-thread-a')!.styles!.borderImageSource as string);
    marks.setActive(true);
    render(SAVE);
    expect(place()?.dark).toBe(false);
    expect(drawn()).toContain(MARK_COLORS.light.accent);
    story.dark = true;
    await settle();
    expect(place()?.dark).toBe(true);
    expect(drawn()).toContain(MARK_COLORS.dark.accent);
  });

  it('puts the marks back after a render of the same story and after another addon’s reset', async () => {
    const { marks, channel, highlights, phase } = setup([entry('one', [thread('a', 'Save')])]);
    document.getElementById('storybook-root')!.innerHTML = SAVE;
    marks.setActive(true);
    phase('loading');
    expect(highlights.size).toBe(0);
    phase('completing');
    expect(highlights.size).toBe(1);
    channel.emit(RESET_HIGHLIGHT);
    expect(highlights.size).toBe(0);
    await settle();
    expect(highlights.size).toBe(1);
  });

  it('shares one mark between threads on the same element', () => {
    const { marks, channel, highlights, render, selected } = setup([
      entry('one', [thread('a', 'Save')]),
      entry('two', [thread('a', 'Save')]),
    ]);
    marks.setActive(true);
    render(SAVE);
    expect([...highlights.keys()]).toEqual(['colab-thread-a']);
    expect(highlights.get('colab-thread-a')!.menu![0]!.map(({ title }) => title)).toEqual([
      'Open thread 1',
      'Open thread 2',
    ]);
    channel.emit(HIGHLIGHT_MENU_CLICK, 'colab-thread-a', threadKey(ref('a', 'two')));
    expect(selected()).toEqual(ref('a', 'two'));
  });

  it('opens the thread chosen in a mark’s menu, closes the menu and does not scroll', () => {
    const { marks, channel, highlights, log, openPanel, render, selected, count } = setup([
      entry('one', [thread('a', 'Save')]),
    ]);
    marks.setActive(true);
    render(SAVE);
    const plain = highlights.get('colab-thread-a')!.styles;
    channel.emit(HIGHLIGHT_MENU_CLICK, 'a11y', threadKey(ref('a')));
    expect(selected()).toBeNull();
    log.length = 0;
    channel.emit(HIGHLIGHT_MENU_CLICK, 'colab-thread-a', threadKey(ref('a')));
    expect(selected()).toEqual(ref('a'));
    expect(openPanel).toHaveBeenCalledOnce();
    expect(log.map(([event]) => event)).toEqual([HIGHLIGHT_MENU_CLICK, REMOVE_HIGHLIGHT, HIGHLIGHT]);
    expect(highlights.get('colab-thread-a')!.styles).not.toEqual(plain);
    expect(count(SCROLL_INTO_VIEW)).toBe(0);
  });

  it('scrolls to the element of a thread chosen in the panel, once, and emphasises its mark', () => {
    const { marks, highlights, log, update, render } = setup([entry('one', [thread('a', 'Save'), thread('b', null)])]);
    marks.setActive(true);
    render(SAVE);
    const { styles, focusStyles, selectors } = highlights.get('colab-thread-a')!;
    update({ selected: ref('a') });
    expect(highlights.get('colab-thread-a')!.styles).toEqual(focusStyles);
    update({ selected: ref('a') });
    expect(log.filter(([event]) => event === SCROLL_INTO_VIEW)).toEqual([[SCROLL_INTO_VIEW, selectors[0]]]);
    update({ selected: ref('b') });
    expect(highlights.get('colab-thread-a')!.styles).toEqual(styles);
    expect(log.filter(([event]) => event === SCROLL_INTO_VIEW)).toHaveLength(1);
  });

  it('has no marks over Storybook’s error page', async () => {
    const { marks, highlights, render } = setup([entry('one', [thread('a', 'Save')])]);
    marks.setActive(true);
    render(SAVE);
    document.body.className = 'sb-show-errordisplay';
    await settle();
    expect(highlights.size).toBe(0);
  });
});

describe('telling the agent tools whether a pin found its element', () => {
  it('reports each open element thread’s match, with the panel hidden, and only when it changes', async () => {
    const { reports, render, highlights } = setup(
      [
        entry('one', [
          thread('save', 'Save'),
          thread('gone', 'Cancel'),
          thread('done', 'Save', { status: 'resolved' }),
        ]),
        entry('two', [thread('whole', null)]),
      ],
      A,
      { reportMatches: true },
    );
    render(SAVE);
    expect(highlights.size).toBe(0);
    expect(reports()).toEqual([
      { collectionId: 'one', threadId: 'save', match: { state: 'matched' } },
      { collectionId: 'one', threadId: 'gone', match: { state: 'missing' } },
    ]);
    document.querySelector('p')!.textContent = 'Hi';
    await settle();
    expect(reports()).toHaveLength(2);
    // The agent renamed the button: its pin is detached.
    document.querySelector('button')!.textContent = 'Store';
    await settle();
    expect(reports().at(-1)).toEqual({ collectionId: 'one', threadId: 'save', match: { state: 'missing' } });
  });

  it('reports an element that takes no space as detached, as the panel lists it', async () => {
    const { marks, reports, render } = setup([entry('one', [thread('save', 'Save')])], A, { reportMatches: true });
    render(SAVE);
    expect(reports()).toEqual([{ collectionId: 'one', threadId: 'save', match: { state: 'matched' } }]);
    // display: none: found by its identity, with nowhere to be.
    box = { ...box, width: 0, height: 0 };
    document.querySelector('p')!.textContent = 'Hi';
    await settle();
    expect(reports().at(-1)).toEqual({ collectionId: 'one', threadId: 'save', match: { state: 'missing' } });
    expect(marks.getState().places.get(threadKey(ref('save')))).toMatchObject({ found: false });
    box = { ...box, width: 80, height: 30 };
    document.querySelector('p')!.textContent = 'Hello';
    await settle();
    expect(reports().at(-1)).toEqual({ collectionId: 'one', threadId: 'save', match: { state: 'matched' } });
  });

  it('reports nothing without a dev server', () => {
    const { reports, render } = setup([entry('one', [thread('save', 'Save')])]);
    render(SAVE);
    expect(reports()).toEqual([]);
  });
});
