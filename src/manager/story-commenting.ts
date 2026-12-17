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
import type { Draft } from '../collection-page/comments/use-threads';
import type { SavedThread, StoryThreads, StoryThreadsState } from './story-threads';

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
  saving: boolean;
  /** Why the last save was not confirmed. */
  error: string | null;
  /** The thread last saved from this story page, while it is worth saying where it went. */
  saved: SavedThread | null;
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
  /** What the comment layer calls for one story. Calls for a story that was left do nothing. */
  actionsFor: (storyId: string) => { readonly current: FrameCommentActions };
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
  };
}

const hasText = (draft: Draft | null | undefined): draft is Draft => !!draft?.text.trim();

const identity = (draft: Draft | null | undefined) => draft?.initialAnchor ?? draft?.anchor;

export function createStoryCommenting({
  threads,
  openPanel,
}: {
  threads: Pick<StoryThreads, 'getState' | 'subscribe' | 'start'>;
  /** Shows the Comments panel. */
  openPanel: () => void;
}): StoryCommenting {
  let choice = storage()?.getItem(CHOICE_KEY) ?? null;
  /** Unsent drafts of the other stories. In memory only, like unsent replies. */
  const kept = new Map<string, Draft>();
  /** The anchors of the drafts being saved. */
  const inFlight = new Set<Draft['anchor']>();
  let state: StoryCommentingState = commentingOf({} as StoryCommentingState, undefined);
  const listeners = new Set<() => void>();
  const set = (next: Partial<StoryCommentingState>) => {
    state = { ...state, ...next };
    state.saving = !!state.draft && inFlight.has(identity(state.draft)!);
    for (const listener of [...listeners]) listener();
  };

  const onThreads = () => {
    const viewed = threads.getState();
    const destination = destinationOf(viewed, choice);
    if (viewed.storyId === state.storyId) {
      // Also told of every selection.
      if (JSON.stringify(destination) !== JSON.stringify(state.destination)) set({ destination });
      return;
    }
    if (state.storyId && hasText(state.draft)) kept.set(state.storyId, state.draft);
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
      saved: picking ? null : state.saved,
      // As on the canvas: an empty draft goes with the mode, one with text stays.
      draft: picking || hasText(state.draft) ? state.draft : null,
    });
    if (picking) openPanel();
  };

  /** Saves the draft; false, with the text kept, when that is not confirmed. */
  const submit = async (storyId: string, body: string): Promise<boolean> => {
    const { draft, destination } = state;
    if (state.storyId !== storyId || !draft || !body.trim() || destination.status !== 'ready') return false;
    const anchor = identity(draft)!;
    if (inFlight.has(anchor)) return false;
    inFlight.add(anchor);
    set({ error: null });
    try {
      const saved = await threads.start(destination.chosen?.id ?? null, draft.anchor, body);
      inFlight.delete(anchor);
      if (identity(kept.get(storyId)) === anchor) kept.delete(storyId);
      if (state.storyId === storyId) {
        const current = !state.draft || identity(state.draft) === anchor;
        set({ saved, ...(current ? { draft: null, picking: false } : {}) });
      }
      return true;
    } catch (reason) {
      inFlight.delete(anchor);
      const message = reason instanceof Error ? reason.message : String(reason);
      const unsure = reason instanceof CollectionRequestError && reason.code === 'TIMEOUT';
      if (state.storyId === storyId)
        set({
          error: unsure
            ? 'The dev server did not confirm the comment. It may have been saved: check the list before you send it again.'
            : `Couldn’t save the comment: ${message}`,
        });
      return false;
    }
  };

  const actionsFor: StoryCommenting['actionsFor'] = (storyId) => {
    const here = () => state.storyId === storyId;
    return {
      current: {
        get draft() {
          return here() ? state.draft : null;
        },
        startDraft: (anchor, label, _caption, imagePoint) => {
          if (!here()) return false;
          if (hasText(state.draft)) {
            nudge();
            return false;
          }
          set({ draft: { anchor, initialAnchor: anchor, imagePoint, label, text: '' }, error: null });
          return true;
        },
        nudgeDraft: () => here() && nudge(),
        setDraftText: (text) => {
          if (here() && state.draft && state.draft.text !== text) set({ draft: { ...state.draft, text } });
        },
        updateDraftAnchor: (from, to) => {
          if (here() && state.draft?.anchor === from) set({ draft: { ...state.draft, anchor: to } });
        },
        cancelDraft: () => {
          if (here()) set({ draft: null, error: null });
        },
        submitDraft: (body) => submit(storyId, body),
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
    actionsFor,
    dispose: () => {
      unsubscribe();
      listeners.clear();
    },
  };
}
