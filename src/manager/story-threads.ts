/**
 * The threads about the story being viewed, from every collection that has any, and which one is selected.
 * One instance per manager, made in `manager.tsx`: the Comments panel and its tab title show it, and
 * anything else on the story page can read the selection (`getState().selected`), follow it (`subscribe`)
 * and set it (`select`).
 *
 * It asks once per story (`findStory`) and then follows the collections' change events, so it shows
 * changes made on a canvas or by an agent as they are saved.
 */
import { CURRENT_STORY_WAS_SET, SET_CURRENT_STORY } from 'storybook/internal/core-events';
import type { API } from 'storybook/manager-api';

import { agentInbox } from '../agent-inbox';
import { type ChannelLike, type UnplacedAnchor, onCollectionChanged, requestCollection, saveTimeout } from '../channel';
import { isCollectionStoryId } from '../collection-entry';
import {
  type Anchor,
  type CollectionFile,
  type RepinInput,
  type StoryInCollection,
  storyInCollection,
} from '../collection-file';
import { type DraftImage, imageInputs } from '../collection-page/comments/message-images';
import { removeMessage, saveMessage, saveReply, saveThreadStatus } from '../collection-page/comments/thread-actions';

/** A thread, by the collection it is in: a copied collection file repeats its thread ids. */
export interface ThreadRef {
  collectionId: string;
  threadId: string;
}

/** What a thread on a story page is about. Its item depends on the collection it is saved in. */
export type StoryAnchor = Exclude<Anchor, { type: 'collection' }>;

export interface SavedThread extends ThreadRef {
  collectionName: string;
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
  /**
   * Saves a new thread about the story its anchor names, in a collection (tied to the story's first item
   * there) or, with `null`, in the Inbox. The thread is then listed and, if its story is still the one being
   * viewed, selected. Rejects when the save is not confirmed; it may have been saved all the same, so do not
   * send it again without asking.
   */
  start: (
    collectionId: string | null,
    anchor: StoryAnchor,
    body: string,
    images?: readonly DraftImage[],
  ) => Promise<SavedThread>;
  /** Saves a reply; rejects when not confirmed. Retry with the same `replyId` (see `saveReply`). */
  reply: (thread: ThreadRef, body: string, replyId: string, images?: readonly DraftImage[]) => Promise<true>;
  /** Changes the text of one of the user's messages (the thread's id: its first); rejects with why. */
  editMessage: (thread: ThreadRef, messageId: string, body: string) => Promise<true>;
  /** Deletes one of the user's messages, with its first the whole thread; rejects with why. */
  deleteMessage: (thread: ThreadRef, messageId: string) => Promise<true>;
  /**
   * Pins an element thread to another element of its story (a detached pin put back on its element). Rejects
   * with a message to show.
   */
  repin: (thread: ThreadRef, pin: RepinInput) => Promise<void>;
  /** Resolves or reopens; rejects with a message to show. */
  setStatus: (thread: ThreadRef, op: 'resolveThread' | 'reopenThread') => Promise<void>;
  dispose: () => void;
}

export function sameThread(a: ThreadRef | null, b: ThreadRef | null): boolean {
  return a === b || (!!a && !!b && a.collectionId === b.collectionId && a.threadId === b.threadId);
}

/** A string that names the thread. */
export const threadKey = ({ collectionId, threadId }: ThreadRef): string => JSON.stringify([collectionId, threadId]);

export function openThreadCount(collections: readonly StoryInCollection[]): number {
  return collections.reduce((sum, { threads }) => sum + threads.filter(({ status }) => status === 'open').length, 0);
}

/** The story whose threads to show for the manager's selection; undefined where there are none. */
export function viewedStory({
  storyId,
  viewMode,
  refId,
}: {
  storyId?: string;
  viewMode?: string;
  refId?: string;
}): string | undefined {
  // A story from a composed Storybook can share an id with a local one, and is in no collection here.
  return storyId && viewMode === 'story' && !refId && !isCollectionStoryId(storyId) ? storyId : undefined;
}

/** `state` if it is about `storyId`, otherwise that story's state before anything has loaded. */
export function threadsOf(state: StoryThreadsState, storyId: string | undefined): StoryThreadsState {
  if (state.storyId === storyId) return state;
  return { storyId, status: storyId ? 'loading' : 'ready', collections: [], selected: null };
}

/**
 * Keeps `threads` on the story selected in the manager. The manager announces a selection
 * (`SET_CURRENT_STORY`) without waiting for the preview; the preview's `CURRENT_STORY_WAS_SET` covers the
 * first load. Both read the manager's selection: the preview can report a story already left.
 */
export function followStory(
  threads: Pick<StoryThreads, 'showStory'>,
  api: Pick<API, 'getUrlState' | 'getCurrentStoryData'>,
  channel: ChannelLike,
): void {
  const follow = () => {
    const { storyId, viewMode } = api.getUrlState();
    threads.showStory(viewedStory({ storyId, viewMode, refId: api.getCurrentStoryData()?.refId }));
  };
  channel.on(SET_CURRENT_STORY, follow);
  channel.on(CURRENT_STORY_WAS_SET, follow);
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

  const start: StoryThreads['start'] = async (collectionId, anchor, body, images) => {
    const storyId = anchor.type === 'element' ? anchor.target.storyId : anchor.storyId;
    const message = { author: 'user' as const, body: body.trim(), ...imageInputs(images) };
    let saved: { collection: CollectionFile; thread: { id: string } };
    if (collectionId === null) {
      const unplaced: Omit<StoryAnchor, 'itemId'> & { itemId?: string } = { ...anchor };
      delete unplaced.itemId;
      saved = await requestCollection(
        channel,
        'addInboxThread',
        { thread: { ...message, anchor: unplaced as UnplacedAnchor } },
        saveTimeout(images),
      );
    } else {
      const itemId = state.collections.find(({ id }) => id === collectionId)?.itemIds[0];
      if (!itemId) throw new Error('The story is no longer in this collection');
      saved = await requestCollection(
        channel,
        'addThread',
        { collectionId, thread: { ...message, anchor: { ...anchor, itemId } } },
        saveTimeout(images),
      );
    }
    const { collection, thread } = saved;
    const ref = { collectionId: collection.id, threadId: thread.id };
    agentInbox(channel).send(ref.collectionId, ref.threadId);
    if (state.storyId === storyId) {
      // The change event normally comes first, and may by now be followed by newer ones.
      const listed = state.collections.some(
        ({ id, threads }) => id === collection.id && threads.some(({ id: threadId }) => threadId === thread.id),
      );
      const entry = listed ? undefined : storyInCollection(collection, storyId);
      if (entry) changed.set(collection.id, entry);
      set({
        ...(entry ? { collections: withCollection(state.collections, collection.id, entry) } : {}),
        selected: ref,
      });
    }
    return { ...ref, collectionName: collection.name };
  };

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
    start,
    reply: ({ collectionId, threadId }, body, replyId, images) =>
      saveReply(channel, collectionId, threadId, body, replyId, images),
    editMessage: ({ collectionId, threadId }, messageId, body) =>
      saveMessage(channel, collectionId, threadId, messageId, body),
    deleteMessage: ({ collectionId, threadId }, messageId) => removeMessage(channel, collectionId, threadId, messageId),
    repin: async ({ collectionId, threadId }, pin) => {
      try {
        await requestCollection(channel, 'repinThread', { collectionId, threadId, pin });
      } catch (error) {
        throw new Error(`Couldn’t re-pin the comment: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    setStatus: ({ collectionId, threadId }, op) => saveThreadStatus(channel, collectionId, threadId, op),
    dispose: () => {
      request++;
      unsubscribe();
      listeners.clear();
    },
  };
}
