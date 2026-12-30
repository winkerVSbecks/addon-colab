/**
 * Starting a thread from a story page: whether the pointer picks what to comment on (`picking`), the thread
 * being written (the draft), where it will be saved, and saving it. One instance per manager, made in
 * `manager.tsx`; `StoryCommentingHost` draws it over the story, and the toolbar, the `C` key and the Comments
 * panel turn it on.
 *
 * The collection page keeps comment mode on after a comment. Here it goes off: while it is on, the story
 * cannot be used and its marks are hidden, the new thread's among them.
 *
 * Leaving a story ends picking. A draft with text stays with its story until the manager is reloaded, and is
 * offered when the story is back.
 */
import { CollectionRequestError } from '../channel';
import type { StoryInCollection } from '../collection-file';
import type { FrameCommentActions } from '../collection-page/comments/FrameComments';
import type { DraftImage } from '../collection-page/comments/message-images';
import { type Draft, hasContent } from '../collection-page/comments/use-threads';
import {
  type SavedThread,
  type StoryThreads,
  type StoryThreadsState,
  type ThreadRef,
  threadKey,
} from './story-threads';

/** Where a new thread will be saved. */
export type Destination =
  | { status: 'loading' }
  | { status: 'error' }
  /** `chosen` is one of `options`, or null for the Inbox when there are none. */
  | { status: 'ready'; options: readonly StoryInCollection[]; chosen: StoryInCollection | null };

export interface StoryCommentingState {
  /** The story it is all about; undefined on docs and collection pages. */
  storyId?: string;
  picking: boolean;
  draft: Draft | null;
  destination: Destination;
  /**
   * A save is in flight, or timed out and its thread has not shown up yet: Comment is off and the text cannot be
   * changed, since the box closes when the save lands.
   */
  saving: boolean;
  /** Why the last save was not confirmed. */
  error: string | null;
  /** The thread last saved from this story page, while it is worth saying where it went. */
  saved: SavedThread | null;
  /**
   * The thread being re-pinned (`repin`): picking is on, and the element picked becomes its target instead of
   * starting a comment.
   */
  repinning: ThreadRef | null;
  /** Why the last re-pin was not saved. */
  repinError: string | null;
}

export interface StoryCommenting {
  getState: () => StoryCommentingState;
  subscribe: (listener: () => void) => () => void;
  setPicking: (picking: boolean) => void;
  toggle: () => void;
  /** The collection to save to, for this and later threads in this browser tab. */
  choose: (collectionId: string) => void;
  /** Brings the draft's box back. */
  resumeDraft: () => void;
  discardDraft: () => void;
  dismissSaved: () => void;
  /**
   * Re-pins a thread about an element of this story (one whose pin is detached): turns picking on, and the
   * element picked next becomes the thread's target. Picking ending (Escape, the toolbar) gives up.
   */
  repin: (thread: ThreadRef) => void;
  dismissRepinError: () => void;
  /**
   * What the comment layer calls for one story. Calls for a story that was left do nothing. `inContent` says
   * whether a point of the story's document is on its rendered content (see `startDraft`).
   */
  actionsFor: (
    storyId: string,
    inContent?: (point: { x: number; y: number }) => boolean,
  ) => { readonly current: FrameCommentActions };
  dispose: () => void;
}

/** The `itemId` of an anchor until it is saved: the item depends on the collection. */
export const UNPLACED_ITEM = 'story-page';

const CHOICE_KEY = 'addon-colab/comment-collection';

/** The session's storage, which a browser can refuse. */
function storage(): Pick<Storage, 'getItem' | 'setItem'> | null {
  try {
    return globalThis.sessionStorage ?? null;
  } catch {
    return null;
  }
}

/** Only collections the story is in: one can have threads about a story that was taken out of it. */
export function destinationOf(
  { status, collections }: Pick<StoryThreadsState, 'status' | 'collections'>,
  choice: string | null,
): Destination {
  if (status !== 'ready') return { status };
  const options = collections.filter(({ itemIds }) => itemIds.length > 0);
  return { status, options, chosen: options.find(({ id }) => id === choice) ?? options[0] ?? null };
}

/** `state` if it is about `storyId`, otherwise nothing going on (see `threadsOf`). */
export function commentingOf(state: StoryCommentingState, storyId: string | undefined): StoryCommentingState {
  if (state.storyId === storyId) return state;
  return {
    storyId,
    picking: false,
    draft: null,
    destination: { status: 'loading' },
    saving: false,
    error: null,
    saved: null,
    repinning: null,
    repinError: null,
  };
}

const identity = (draft: Draft | null | undefined) => draft?.initialAnchor ?? draft?.anchor;

export function createStoryCommenting({
  threads,
  openPanel,
}: {
  threads: Pick<StoryThreads, 'getState' | 'subscribe' | 'start' | 'select' | 'repin'>;
  /** Shows the Comments panel. */
  openPanel: () => void;
}): StoryCommenting {
  let choice = storage()?.getItem(CHOICE_KEY) ?? null;
  /** Unsent drafts of the other stories. In memory only, like unsent replies. */
  const kept = new Map<string, Draft>();
  /** The anchors of the drafts being saved. */
  const inFlight = new Set<Draft['anchor']>();
  /**
   * Saves that timed out, by their draft's anchor: the dev server may still save them. Until their thread shows
   * up in a change event (a new thread by the user with the same text, on the same story), the draft cannot be
   * sent again; once it does, it is as if the save had been confirmed.
   */
  const unconfirmed = new Map<Draft['anchor'], { storyId: string; body: string; known: Set<string> }>();
  let state: StoryCommentingState = commentingOf({} as StoryCommentingState, undefined);
  const listeners = new Set<() => void>();
  const set = (next: Partial<StoryCommentingState>) => {
    state = { ...state, ...next };
    const anchor = identity(state.draft);
    state.saving = !!anchor && (inFlight.has(anchor) || unconfirmed.has(anchor));
    for (const listener of [...listeners]) listener();
  };

  const threadKeys = ({ collections }: Pick<StoryThreadsState, 'collections'>) =>
    new Set(
      collections.flatMap(({ id, threads }) =>
        threads.map((thread) => threadKey({ collectionId: id, threadId: thread.id })),
      ),
    );

  /** A timed-out save's thread showed up: finish that save. True when that changed the state. */
  const arrived = (viewed: StoryThreadsState): boolean => {
    for (const [anchor, { storyId, body, known }] of unconfirmed) {
      if (storyId !== viewed.storyId) continue;
      for (const collection of viewed.collections) {
        const thread = collection.threads.find(
          (thread) =>
            thread.author === 'user' &&
            thread.body === body &&
            !known.has(threadKey({ collectionId: collection.id, threadId: thread.id })),
        );
        if (!thread) continue;
        unconfirmed.delete(anchor);
        if (identity(kept.get(storyId)) === anchor) kept.delete(storyId);
        const saved = { collectionId: collection.id, threadId: thread.id, collectionName: collection.name };
        threads.select(saved);
        const current = !state.draft || identity(state.draft) === anchor;
        set({ saved, error: null, ...(current ? { draft: null, picking: false } : {}) });
        return true;
      }
    }
    return false;
  };

  const onThreads = () => {
    const viewed = threads.getState();
    const destination = destinationOf(viewed, choice);
    if (viewed.storyId === state.storyId) {
      if (arrived(viewed)) return;
      // Also told of every selection.
      if (JSON.stringify(destination) !== JSON.stringify(state.destination)) set({ destination });
      return;
    }
    if (state.storyId && hasContent(state.draft)) kept.set(state.storyId, state.draft);
    const draft = (viewed.storyId && kept.get(viewed.storyId)) || null;
    if (viewed.storyId) kept.delete(viewed.storyId);
    set({
      ...commentingOf(state, viewed.storyId),
      draft: draft && { ...draft, tucked: true, nudges: undefined },
      destination,
    });
  };
  onThreads();
  const unsubscribe = threads.subscribe(onThreads);

  const nudge = () => {
    if (state.draft) set({ draft: { ...state.draft, nudges: (state.draft.nudges ?? 0) + 1 } });
  };

  const setPicking = (picking: boolean) => {
    if (picking === state.picking || (picking && !state.storyId)) return;
    set({
      picking,
      repinning: picking ? state.repinning : null,
      saved: picking ? null : state.saved,
      // As on the canvas: an empty draft goes with the mode, one with text stays.
      draft: picking || hasContent(state.draft) ? state.draft : null,
    });
    if (picking) openPanel();
  };

  /** Picking ends with the pick: the comment's new place is the element it is about now. */
  const savePin = async (storyId: string, ref: ThreadRef, picked: Draft['anchor']): Promise<void> => {
    if (picked.type !== 'element') return;
    set({ picking: false, repinning: null, repinError: null });
    try {
      await threads.repin(
        ref,
        picked.point ? { target: picked.target, point: picked.point } : { target: picked.target },
      );
      if (state.storyId === storyId) threads.select(ref);
    } catch (reason) {
      if (state.storyId === storyId) set({ repinError: reason instanceof Error ? reason.message : String(reason) });
    }
  };

  /** Saves the draft; false, with the text kept, when that is not confirmed. */
  const submit = async (storyId: string, body: string, images?: readonly DraftImage[]): Promise<boolean> => {
    const { draft, destination } = state;
    if (state.storyId !== storyId || !draft || !body.trim() || destination.status !== 'ready') return false;
    const anchor = identity(draft)!;
    if (inFlight.has(anchor) || unconfirmed.has(anchor)) return false;
    const known = threadKeys(threads.getState());
    inFlight.add(anchor);
    set({ error: null });
    try {
      const saved = await threads.start(destination.chosen?.id ?? null, draft.anchor, body, images);
      inFlight.delete(anchor);
      if (identity(kept.get(storyId)) === anchor) kept.delete(storyId);
      if (state.storyId === storyId) {
        const current = !state.draft || identity(state.draft) === anchor;
        set({ saved, ...(current ? { draft: null, picking: false } : {}) });
      }
      return true;
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason);
      const unsure = reason instanceof CollectionRequestError && reason.code === 'TIMEOUT';
      if (unsure) unconfirmed.set(anchor, { storyId, body: body.trim(), known });
      inFlight.delete(anchor);
      if (state.storyId === storyId)
        set({
          error: unsure
            ? 'The dev server has not confirmed the comment yet. It may still be saved: this box closes when it is, and its text cannot be changed until then. To give up, cancel the comment.'
            : `Couldn’t save the comment: ${message}`,
        });
      // Its change event can come before the timeout.
      if (unsure && state.storyId === storyId) arrived(threads.getState());
      return false;
    }
  };

  const actionsFor: StoryCommenting['actionsFor'] = (storyId, inContent) => {
    const here = () => state.storyId === storyId;
    return {
      current: {
        get draft() {
          return here() ? state.draft : null;
        },
        startDraft: (picked, label, _caption, imagePoint) => {
          if (!here()) return false;
          // Re-pinning: only an element can be what the comment is about; a press elsewhere changes nothing.
          if (state.repinning) {
            void savePin(storyId, state.repinning, picked);
            return false;
          }
          // A story page is mostly empty space below the story, which a canvas frame (the story's height) does
          // not have. A whole-story comment there gets no point, as one started from the keyboard on the canvas:
          // its pin is at the frame's corner, not outside the frame.
          const anchor =
            picked.type === 'story' &&
            picked.x !== undefined &&
            picked.y !== undefined &&
            inContent &&
            !inContent({ x: picked.x, y: picked.y })
              ? { type: picked.type, itemId: picked.itemId, storyId: picked.storyId }
              : picked;
          if (hasContent(state.draft)) {
            nudge();
            return false;
          }
          set({ draft: { anchor, initialAnchor: anchor, imagePoint, label, text: '' }, error: null });
          return true;
        },
        nudgeDraft: () => here() && nudge(),
        setDraftText: (text) => {
          // While it is being saved, the text is what was sent (the box is read-only then).
          if (here() && state.draft && !state.saving && state.draft.text !== text)
            set({ draft: { ...state.draft, text } });
        },
        setDraftImages: (images) => {
          if (here() && state.draft && !state.saving) set({ draft: { ...state.draft, images } });
        },
        updateDraftAnchor: (from, to) => {
          if (here() && state.draft?.anchor === from) set({ draft: { ...state.draft, anchor: to } });
        },
        cancelDraft: () => {
          if (here()) set({ draft: null, error: null });
        },
        submitDraft: (body, images) => submit(storyId, body, images),
        // The layer's `C` in the story asks to toggle (a function). Storybook's shortcut already does that.
        setMode: (next) => {
          if (here() && typeof next === 'boolean') setPicking(next);
        },
        // The rest is about threads' pins, and the layer is given none.
        fillTarget: () => {},
        reportMatch: () => {},
        revealed: () => {},
        openThread: () => {},
      },
    };
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setPicking,
    toggle: () => setPicking(!state.picking),
    choose: (collectionId) => {
      choice = collectionId;
      try {
        storage()?.setItem(CHOICE_KEY, collectionId);
      } catch {
        // Full or refused: remembered until the next reload.
      }
      set({ destination: destinationOf(threads.getState(), choice) });
    },
    resumeDraft: nudge,
    discardDraft: () => set({ draft: null, error: null }),
    dismissSaved: () => set({ saved: null }),
    repin: (ref) => {
      if (!state.storyId) return;
      set({ repinning: ref, repinError: null });
      setPicking(true);
    },
    dismissRepinError: () => set({ repinError: null }),
    actionsFor,
    dispose: () => {
      unsubscribe();
      listeners.clear();
    },
  };
}
