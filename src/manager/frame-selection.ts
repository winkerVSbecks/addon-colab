/**
 * Manager side of frame selection (`src/frame-selection.ts`): writes the selected frame to the URL,
 * answers the collection page with the selection to restore, opens stories from frames, and keeps
 * the "Back to <collection>" target the toolbar shows (`BackToCollectionTool`).
 */
import type { API } from 'storybook/manager-api';

import type { ChannelLike } from '../channel';
import { collectionStoryId, isCollectionStoryId } from '../collection-entry';
import {
  FRAME_QUERY_PARAM,
  FRAME_SELECTED,
  FRAME_SELECTION,
  FRAME_SELECTION_REQUEST,
  type FrameSelection,
  type FrameSelectionAnswer,
  OPEN_FROM_COLLECTION,
  OPEN_PLACE,
  type OpenFromCollection,
  SECTION_QUERY_PARAM,
  THREAD_QUERY_PARAM,
  idParam,
} from '../frame-selection';

export type FrameSelectionApi = Pick<API, 'getUrlState' | 'getQueryParam' | 'applyQueryParams' | 'selectStory'>;

/** Where "Back to <collection>" goes: the collection and the frame the story was opened from. */
export type ReturnTarget = FrameSelection;

export interface FrameSelectionManager {
  /** The collection a story was opened from, while away from it. */
  returnTarget: () => ReturnTarget | null;
  subscribe: (listener: () => void) => () => void;
  /** Goes back to the collection, with the frame selected again. */
  back: () => void;
  /** Opens a collection with a frame selected, or on one of its threads or sections. */
  open: (target: FrameSelectionAnswer) => void;
  /** The current story changed: drops the `frame` parameter on pages that are not collections. */
  storyChanged: () => void;
  dispose: () => void;
}

export function installFrameSelection(api: FrameSelectionApi, channel: ChannelLike): FrameSelectionManager {
  let returnTo: ReturnTarget | null = null;
  // For the next collection page that asks (going Back, or `open`), if its URL names no frame.
  let pending: FrameSelectionAnswer | null = null;
  const listeners = new Set<() => void>();
  const setReturn = (next: ReturnTarget | null) => {
    if (next === returnTo) return;
    returnTo = next;
    for (const listener of listeners) listener();
  };
  const isOpen = (collectionId: string) => api.getUrlState().storyId === collectionStoryId(collectionId);
  const writeFrame = (itemId: string | null) => {
    if (idParam(api.getQueryParam(FRAME_QUERY_PARAM)) === itemId) return;
    // `null` removes the parameter.
    api.applyQueryParams({ [FRAME_QUERY_PARAM]: itemId } as Record<string, string>, { replace: true });
  };

  /** A link's thread or section, which the URL then no longer names: the page goes there once. */
  const takePlace = () => {
    const threadId = idParam(api.getQueryParam(THREAD_QUERY_PARAM));
    const sectionId = idParam(api.getQueryParam(SECTION_QUERY_PARAM));
    if (!threadId && !sectionId) return null;
    const none = { [THREAD_QUERY_PARAM]: null, [SECTION_QUERY_PARAM]: null } as unknown as Record<string, string>;
    api.applyQueryParams(none, { replace: true });
    return threadId ? { threadId } : { sectionId: sectionId! };
  };

  const onSelected = ({ collectionId, itemId }: FrameSelection) => {
    if (isOpen(collectionId)) writeFrame(itemId);
  };
  const onRequest = ({ collectionId }: { collectionId: string }) => {
    const fromUrl = isOpen(collectionId) ? idParam(api.getQueryParam(FRAME_QUERY_PARAM)) : null;
    const asked = pending?.collectionId === collectionId ? pending : null;
    pending = null;
    // Back on a collection page: nothing to go back to.
    setReturn(null);
    const linked = isOpen(collectionId) ? takePlace() : null;
    const answer: FrameSelectionAnswer = linked
      ? { collectionId, itemId: null, ...linked }
      : {
          collectionId,
          itemId: fromUrl ?? asked?.itemId ?? null,
          ...(!fromUrl && asked?.threadId ? { threadId: asked.threadId } : {}),
          ...(!fromUrl && asked?.sectionId ? { sectionId: asked.sectionId } : {}),
        };
    channel.emit(FRAME_SELECTION, answer);
  };
  const onOpen = ({ collectionId, itemId, storyId, refId }: OpenFromCollection) => {
    setReturn({ collectionId, itemId });
    if (refId) api.selectStory(storyId, undefined, { ref: refId });
    else api.selectStory(storyId);
  };

  channel.on(FRAME_SELECTED, onSelected);
  channel.on(FRAME_SELECTION_REQUEST, onRequest);

  const open = (target: FrameSelectionAnswer) => {
    // The page is already there: it asks only when it opens.
    if (isOpen(target.collectionId)) return void channel.emit(FRAME_SELECTION, target);
    // The frame selected in the collection being left says nothing about this one.
    writeFrame(null);
    pending = target;
    api.selectStory(collectionStoryId(target.collectionId));
  };

  channel.on(OPEN_FROM_COLLECTION, onOpen);
  channel.on(OPEN_PLACE, open);

  return {
    returnTarget: () => returnTo,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    back: () => {
      if (returnTo) open(returnTo);
    },
    open,
    storyChanged: () => {
      const { storyId } = api.getUrlState();
      if (storyId && !isCollectionStoryId(storyId) && idParam(api.getQueryParam(FRAME_QUERY_PARAM))) {
        writeFrame(null);
      }
    },
    dispose: () => {
      channel.off(FRAME_SELECTED, onSelected);
      channel.off(FRAME_SELECTION_REQUEST, onRequest);
      channel.off(OPEN_FROM_COLLECTION, onOpen);
      channel.off(OPEN_PLACE, open);
      listeners.clear();
    },
  };
}
