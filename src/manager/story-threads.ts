/**
 * The threads about the story being viewed, from every collection that has any, and which one is selected.
 * One instance per manager, made in `manager.tsx`: the Comments panel and its tab title show it, and
 * anything else on the story page can read the selection (`getState().selected`), follow it (`subscribe`)
 * and set it (`select`).
 *
 * It asks once per story (`findStory`) and then follows the collections' change events, so it shows
 * changes made on a canvas or by an agent as they are saved.
 */
import { type ChannelLike, onCollectionChanged, requestCollection } from '../channel';
import { type StoryInCollection, storyInCollection } from '../collection-file';
import { saveReply, saveThreadStatus } from '../collection-page/comments/thread-actions';

/** A thread, by the collection it is in: a copied collection file repeats its thread ids. */
export interface ThreadRef {
  collectionId: string;
  threadId: string;
}

export interface StoryThreadsState {
  /** The story being viewed; undefined on docs and collection pages. */
  storyId?: string;
  status: 'loading' | 'ready' | 'error';
  /** Why the threads could not be loaded (`error`). */
  error?: string;
  /** Collections that contain the story or have threads about it, by name. */
  collections: readonly StoryInCollection[];
  /** The thread whose conversation is shown. Always one of `collections`' once they have loaded. */
  selected: ThreadRef | null;
}

export interface StoryThreads {
  getState: () => StoryThreadsState;
  subscribe: (listener: () => void) => () => void;
  /** The story being viewed changed. Does nothing for the same story. */
  showStory: (storyId: string | undefined) => void;
  /** Asks for the story's threads again. */
  reload: () => void;
  select: (thread: ThreadRef | null) => void;
  /** Saves a reply; rejects when not confirmed. Retry with the same `replyId` (see `saveReply`). */
  reply: (thread: ThreadRef, body: string, replyId: string) => Promise<true>;
  /** Resolves or reopens; rejects with a message to show. */
  setStatus: (thread: ThreadRef, op: 'resolveThread' | 'reopenThread') => Promise<void>;
  dispose: () => void;
}

export function sameThread(a: ThreadRef | null, b: ThreadRef | null): boolean {
  return a === b || (!!a && !!b && a.collectionId === b.collectionId && a.threadId === b.threadId);
}

export function openThreadCount(collections: readonly StoryInCollection[]): number {
  return collections.reduce((sum, { threads }) => sum + threads.filter(({ status }) => status === 'open').length, 0);
}

/** `collections` with one collection's entry replaced (or dropped), in the server's order. */
function withCollection(
  collections: readonly StoryInCollection[],
  id: string,
  entry: StoryInCollection | undefined,
): StoryInCollection[] {
  const others = collections.filter((collection) => collection.id !== id);
  return (entry ? [...others, entry] : others).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

export function createStoryThreads(channel: ChannelLike): StoryThreads {
  let state: StoryThreadsState = { status: 'ready', collections: [], selected: null };
  // Collections that changed while the answer was on its way. What an event carries wins over the answer:
  // if the answer was the newer of the two, the event for that newer change is still to come.
  let changed = new Map<string, StoryInCollection | undefined>();
  let request = 0;
  const listeners = new Set<() => void>();

  const set = (next: Partial<StoryThreadsState>) => {
    state = { ...state, ...next };
    const { selected, collections, status } = state;
    if (
      status === 'ready' &&
      selected &&
      !collections.some(
        ({ id, threads }) => id === selected.collectionId && threads.some((thread) => thread.id === selected.threadId),
      )
    )
      state.selected = null;
    for (const listener of [...listeners]) listener();
  };

  const load = () => {
    const { storyId } = state;
    const current = ++request;
    changed = new Map();
    if (!storyId) return set({ status: 'ready', error: undefined, collections: [], selected: null });
    set({ status: 'loading', error: undefined });
    requestCollection(channel, 'findStory', { storyId }).then(
      ({ collections }) => {
        if (current !== request) return;
        let latest = collections;
        for (const [id, entry] of changed) latest = withCollection(latest, id, entry);
        set({ status: 'ready', collections: latest });
      },
      (error: Error) => {
        if (current === request) set({ status: 'error', error: error.message });
      },
    );
  };

  const unsubscribe = onCollectionChanged(channel, (event) => {
    if (!state.storyId) return;
    const entry = event.type === 'changed' ? storyInCollection(event.collection, state.storyId) : undefined;
    changed.set(event.id, entry);
    if (entry || state.collections.some(({ id }) => id === event.id))
      set({ collections: withCollection(state.collections, event.id, entry) });
  });

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    showStory: (storyId) => {
      if (storyId === state.storyId) return;
      state = { storyId, status: 'loading', collections: [], selected: null };
      load();
    },
    reload: load,
    select: (thread) => {
      if (!sameThread(thread, state.selected)) set({ selected: thread });
    },
    reply: ({ collectionId, threadId }, body, replyId) => saveReply(channel, collectionId, threadId, body, replyId),
    setStatus: ({ collectionId, threadId }, op) => saveThreadStatus(channel, collectionId, threadId, op),
    dispose: () => {
      request++;
      unsubscribe();
      listeners.clear();
    },
  };
}
