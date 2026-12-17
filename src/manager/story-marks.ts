/**
 * Marks on the story for the open threads about its elements, drawn with Storybook's highlight API. One
 * instance per manager, made in `manager.tsx` next to the thread store it reads.
 *
 * The API draws a box on whatever a CSS selector matches. Which element a thread is about is the addon's own
 * rule (`resolveTarget`), so this finds the elements, sends a selector for each, and keeps both true:
 * - the story's DOM is watched, and the threads are matched again when it changes (a React hot reload
 *   changes the DOM without announcing a render);
 * - the elements' boxes are compared a few times a second, since the API does not notice one that moves
 *   without changing size;
 * - the API drops every highlight when a story starts to render (also on an args change) and when any addon
 *   resets it, so the marks are sent again after both.
 *
 * A mark has a menu, and Storybook's box then takes the clicks meant for the element. So marks are only
 * there while the Comments panel is the one showing and its "Show marks" switch is on.
 *
 * Storybook draws its boxes above everything, also for an element scrolled out of a box inside the story. Such
 * an element has no mark until it is scrolled back, but it is still found, and can be scrolled to.
 *
 * The API shows one highlight per element, the one with the highest priority. Threads on the same element
 * therefore share a mark, with a menu item each.
 */
import {
  HIGHLIGHT,
  HIGHLIGHT_MENU_CLICK,
  type HighlightOptions,
  REMOVE_HIGHLIGHT,
  RESET_HIGHLIGHT,
  SCROLL_INTO_VIEW,
} from 'storybook/highlight';
import { STORY_RENDER_PHASE_CHANGED } from 'storybook/internal/core-events';

import type { ChannelLike } from '../channel';
import type { ElementTarget, Thread } from '../collection-file';
import { sortComments } from '../collection-page/comments/comment-pins';
import { resolveTarget, selectorFor } from '../collection-page/comments/element-target';
import { isClippedAway, storyRoot } from '../collection-page/comments/story-dom';
import { spokenExcerpt } from '../collection-page/comments/thread-list';
import { type AtEdge, isOnDark, markStyles, storyEdges } from './mark-style';
import { type StoryThreads, type ThreadRef, sameThread, threadKey } from './story-threads';

/**
 * Above the accessibility addon's highlights, so on an element both mark, the thread's mark is the one that
 * shows until the Comments panel is left. And above the 1000 of the flash `SCROLL_INTO_VIEW` draws, which
 * would otherwise replace the mark of the thread just chosen for 3.5 seconds.
 */
const PRIORITY = 1001;

/** Shortest time between two updates caused by the story changing. Longer when updates are slow. */
const THROTTLE = 100;
/** How often the marked elements' boxes are compared. */
const CHECK_EVERY = 200;

/** Render phases in which the story is on the page. `loading` comes before them, on every render. */
const ON_PAGE = new Set(['playing', 'played', 'completing', 'completed', 'afterEach', 'finished', 'errored']);

export interface StoryMarksState {
  /** The "Show marks" switch. */
  show: boolean;
  /**
   * By `threadKey`, the open threads about an element: the number on the mark, whether the element is on the
   * page, and whether the mark has the colours for a dark background. Empty until the story has rendered.
   */
  places: ReadonlyMap<string, { number: number; found: boolean; dark: boolean }>;
}

export interface StoryMarks {
  getState: () => StoryMarksState;
  subscribe: (listener: () => void) => () => void;
  /** Whether the Comments panel is the one showing. */
  setActive: (active: boolean) => void;
  setShow: (show: boolean) => void;
  dispose: () => void;
}

interface OpenElementThread {
  ref: ThreadRef;
  thread: Thread;
  target: ElementTarget;
  number: number;
}

interface Geometry {
  /** Where the highlight API would draw its box now, and on what; '' for an element that takes no space. */
  key: string;
  dark: boolean;
  /** Scrolled out of a box inside the story. */
  clipped: boolean;
  atEdge: AtEdge;
}

interface Mark {
  options: HighlightOptions;
  threads: OpenElementThread[];
  geometry: Geometry;
}

/** `selectorFor` as a selector for the whole document, which is where the highlight API looks. */
function documentSelector(element: Element, root: Element): string {
  return `#storybook-root ${selectorFor(element, root).replace(/^:scope /, '')}`;
}

const NOWHERE: Geometry = { key: '', dark: false, clipped: false, atEdge: { top: false, right: false } };

function geometryOf(element: Element): Geometry {
  const win = element.ownerDocument.defaultView;
  const { left, top, width, height } = element.getBoundingClientRect();
  if (!win || !element.isConnected || width === 0 || height === 0) return NOWHERE;
  const fixed = win.getComputedStyle(element).position === 'fixed';
  const box = [left + (fixed ? 0 : win.scrollX), top + (fixed ? 0 : win.scrollY), width, height];
  const dark = isOnDark(element);
  const clipped = isClippedAway(element);
  const atEdge = storyEdges(element, fixed);
  const key = [...box.map((value) => value.toFixed(1)), dark, clipped, atEdge.top, atEdge.right].join();
  return { key, dark, clipped, atEdge };
}

export function createStoryMarks({
  threads,
  channel,
  getDocument,
  openPanel,
}: {
  threads: Pick<StoryThreads, 'getState' | 'subscribe' | 'select'>;
  channel: ChannelLike;
  /** The preview's document; null when there is none to read. */
  getDocument: () => Document | null;
  /** Shows the Comments panel. */
  openPanel: () => void;
}): StoryMarks {
  let state: StoryMarksState = { show: true, places: new Map() };
  let active = false;
  /** The story the marks and `places` are about. */
  let owner: string | undefined;
  /** The story the preview last started to render, in which document, and whether it is on the page yet. */
  let rendered: { storyId: string; doc: Document | null; onPage: boolean } | undefined;
  /** What was last sent, by highlight id. '' when the API has dropped it since. */
  const sent = new Map<string, string>();
  /** With those of clipped elements, which are not drawn. */
  let marks: Mark[] = [];
  /** The threads' elements and their geometry at the last update. */
  let elements = new Map<Element, Geometry>();
  let selected = threads.getState().selected;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cost = 0;
  const listeners = new Set<() => void>();

  const set = (next: Partial<StoryMarksState>) => {
    state = { ...state, ...next };
    for (const listener of [...listeners]) listener();
  };

  // --- Watching the story ---------------------------------------------------------------------------------
  const schedule = (delay = THROTTLE) => {
    timer ??= setTimeout(sync, Math.max(delay, cost * 10));
  };
  let watched: Document | null = null;
  let stopWatching = () => {};
  const watch = (doc: Document | null) => {
    if (doc === watched) return;
    stopWatching();
    watched = doc;
    stopWatching = () => {};
    const root = doc && storyRoot(doc);
    if (!doc || !root) return;
    const onChange = () => schedule();
    const observer = new MutationObserver(onChange);
    // Not all of <body>: Storybook draws the highlights there.
    const changes = { subtree: true, childList: true, characterData: true };
    observer.observe(root, { ...changes, attributes: true });
    observer.observe(doc.head, changes);
    observer.observe(doc.body, { attributes: true });
    observer.observe(doc.documentElement, { attributes: true });
    doc.addEventListener('scroll', onChange, { capture: true, passive: true });
    const checks = setInterval(() => {
      for (const [element, geometry] of elements) if (geometryOf(element).key !== geometry.key) return schedule(0);
    }, CHECK_EVERY);
    stopWatching = () => {
      observer.disconnect();
      doc.removeEventListener('scroll', onChange, { capture: true });
      clearInterval(checks);
    };
  };

  // --- Finding the elements -------------------------------------------------------------------------------
  const place = (root: Element): Mark[] => {
    // Numbered in the panel's order. A thread keeps its number when its element is not found.
    const open = threads
      .getState()
      .collections.flatMap(({ id, threads: list }) => sortComments(list).map((thread) => ({ id, thread })))
      .flatMap(({ id, thread }) =>
        thread.status === 'open' && thread.anchor.type === 'element'
          ? [{ ref: { collectionId: id, threadId: thread.id }, thread, target: thread.anchor.target }]
          : [],
      )
      .map((entry, index): OpenElementThread => ({ ...entry, number: index + 1 }));

    elements = new Map();
    const places = new Map<string, { number: number; found: boolean; dark: boolean }>();
    const byElement = new Map<Element, OpenElementThread[]>();
    for (const entry of open) {
      const target = resolveTarget(root, entry.target);
      let found = false;
      let dark = false;
      if (target.kind === 'found') {
        const { element } = target;
        const geometry = elements.get(element) ?? geometryOf(element);
        elements.set(element, geometry);
        found = geometry.key !== '';
        dark = geometry.dark;
        if (found) byElement.set(element, [...(byElement.get(element) ?? []), entry]);
      }
      places.set(threadKey(entry.ref), { number: entry.number, found, dark });
    }
    if (JSON.stringify([...places]) !== JSON.stringify([...state.places])) set({ places });

    const ids = new Set<string>();
    return [...byElement].map(([element, entries]) => {
      const first = entries[0]!;
      const geometry = elements.get(element)!;
      const chosen = entries.find(({ ref }) => sameThread(ref, selected));
      let id = `colab-thread-${first.ref.threadId}`;
      // A copied collection repeats its thread ids.
      if (ids.has(id)) id += `-${first.ref.collectionId}`;
      ids.add(id);
      return {
        threads: entries,
        geometry,
        options: {
          id,
          selectors: [documentSelector(element, root)],
          priority: PRIORITY,
          ...markStyles({
            number: (chosen ?? first).number,
            more: entries.length > 1,
            dark: geometry.dark,
            focused: !!chosen,
            atEdge: geometry.atEdge,
          }),
          menu: [
            entries.map(({ ref, number, thread }) => ({
              id: threadKey(ref),
              title: `Open thread ${number}`,
              description: spokenExcerpt(thread.body),
              clickable: true,
            })),
          ],
        },
      };
    });
  };

  // --- Drawing the marks ----------------------------------------------------------------------------------
  const draw = (next: Mark[]) => {
    marks = next;
    const visible = marks.filter(({ geometry }) => !geometry.clipped);
    const wanted = new Set(visible.map(({ options }) => options.id));
    for (const id of [...sent.keys()]) {
      if (wanted.has(id)) continue;
      sent.delete(id);
      channel.emit(REMOVE_HIGHLIGHT, id);
    }
    for (const { options, geometry } of visible) {
      const key = JSON.stringify([options, geometry.key]);
      if (sent.get(options.id) === key) continue;
      sent.set(options.id, key);
      // Sending an id again replaces its highlight and measures the element anew.
      channel.emit(HIGHLIGHT, options);
    }
  };
  /** The API no longer has our highlights. The ids are kept: one may still be on its way there. */
  const dropped = () => {
    for (const id of sent.keys()) sent.set(id, '');
  };

  function sync() {
    clearTimeout(timer);
    timer = undefined;
    const started = performance.now();
    const viewed = active ? threads.getState().storyId : undefined;
    if (viewed !== owner) {
      owner = viewed;
      elements = new Map();
      draw([]);
      if (state.places.size) set({ places: new Map() });
    }
    // The preview shows the previous story until the new one has rendered.
    const doc =
      viewed && rendered?.onPage && rendered.storyId === viewed && rendered.doc === getDocument() ? rendered.doc : null;
    watch(doc);
    const root = doc && storyRoot(doc);
    if (!root) return;
    // Otherwise Storybook shows an error in the story's place.
    if (doc.body.classList.contains('sb-show-main')) {
      const next = place(root);
      draw(state.show ? next : []);
    } else draw([]);
    cost = performance.now() - started;
  }

  // --- What changes them ----------------------------------------------------------------------------------
  let choosingMark = false;
  const onThreads = () => {
    const before = selected;
    selected = threads.getState().selected;
    sync();
    if (!selected || sameThread(before, selected) || choosingMark) return;
    const mark = marks.find(({ threads: list }) => list.some(({ ref }) => sameThread(ref, selected)));
    if (!mark) return;
    const still = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    channel.emit(SCROLL_INTO_VIEW, mark.options.selectors[0], still ? { behavior: 'auto' } : undefined);
  };
  const onPhase = ({ newPhase, storyId }: { newPhase: string; storyId: string }) => {
    if (newPhase === 'loading') {
      dropped();
      rendered = { storyId, doc: getDocument(), onPage: false };
    } else if (ON_PAGE.has(newPhase) && rendered?.storyId === storyId) {
      const first = !rendered.onPage;
      rendered.onPage = true;
      if (first) sync();
      else schedule();
    }
  };
  const onReset = () => {
    dropped();
    schedule(0);
  };
  const onMenuClick = (highlightId: string, itemId: string) => {
    const mark = marks.find(({ options }) => options.id === highlightId);
    const entry = mark?.threads.find(({ ref }) => threadKey(ref) === itemId);
    if (!entry) return;
    // Storybook leaves the menu open after a choice; it closes when the highlight goes.
    channel.emit(REMOVE_HIGHLIGHT, highlightId);
    sent.set(highlightId, '');
    choosingMark = true;
    threads.select(entry.ref);
    choosingMark = false;
    sync();
    openPanel();
  };
  const unsubscribe = threads.subscribe(onThreads);
  channel.on(STORY_RENDER_PHASE_CHANGED, onPhase);
  channel.on(RESET_HIGHLIGHT, onReset);
  channel.on(HIGHLIGHT_MENU_CLICK, onMenuClick);

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setActive: (next) => {
      if (next === active) return;
      active = next;
      sync();
    },
    setShow: (show) => {
      if (show === state.show) return;
      set({ show });
      sync();
    },
    dispose: () => {
      active = false;
      sync();
      unsubscribe();
      listeners.clear();
      channel.off(STORY_RENDER_PHASE_CHANGED, onPhase);
      channel.off(RESET_HIGHLIGHT, onReset);
      channel.off(HIGHLIGHT_MENU_CLICK, onMenuClick);
    },
  };
}
