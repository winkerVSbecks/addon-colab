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
  OPEN_FROM_COLLECTION,
  type OpenFromCollection,
  frameParam,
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
  /** The current story changed: drops the `frame` parameter on pages that are not collections. */
  storyChanged: () => void;
  dispose: () => void;
}

export function installFrameSelection(api: FrameSelectionApi, channel: ChannelLike): FrameSelectionManager {
  let returnTo: ReturnTarget | null = null;
  // Selected on the next collection page that asks (going Back), if its URL names no frame.
  let pending: ReturnTarget | null = null;
  const listeners = new Set<() => void>();
  const setReturn = (next: ReturnTarget | null) => {
    if (next === returnTo) return;
    returnTo = next;
    for (const listener of listeners) listener();
  };
  const isOpen = (collectionId: string) => api.getUrlState().storyId === collectionStoryId(collectionId);
  const writeFrame = (itemId: string | null) => {
    if (frameParam(api.getQueryParam(FRAME_QUERY_PARAM)) === itemId) return;
    // `null` removes the parameter.
    api.applyQueryParams({ [FRAME_QUERY_PARAM]: itemId } as Record<string, string>, { replace: true });
  };

  const onSelected = ({ collectionId, itemId }: FrameSelection) => {
    if (isOpen(collectionId)) writeFrame(itemId);
  };
  const onRequest = ({ collectionId }: { collectionId: string }) => {
    const fromUrl = isOpen(collectionId) ? frameParam(api.getQueryParam(FRAME_QUERY_PARAM)) : null;
    const fromBack = pending?.collectionId === collectionId ? pending.itemId : null;
    pending = null;
    // Back on a collection page: nothing to go back to.
    setReturn(null);
    const answer: FrameSelection = { collectionId, itemId: fromUrl ?? fromBack };
    channel.emit(FRAME_SELECTION, answer);
  };
  const onOpen = ({ collectionId, itemId, storyId }: OpenFromCollection) => {
    setReturn({ collectionId, itemId });
    api.selectStory(storyId);
  };

  channel.on(FRAME_SELECTED, onSelected);
  channel.on(FRAME_SELECTION_REQUEST, onRequest);
  channel.on(OPEN_FROM_COLLECTION, onOpen);

  return {
    returnTarget: () => returnTo,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    back: () => {
      if (!returnTo) return;
      pending = returnTo;
      api.selectStory(collectionStoryId(returnTo.collectionId));
    },
    storyChanged: () => {
      const { storyId } = api.getUrlState();
      if (storyId && !isCollectionStoryId(storyId) && frameParam(api.getQueryParam(FRAME_QUERY_PARAM))) {
        writeFrame(null);
      }
    },
    dispose: () => {
      channel.off(FRAME_SELECTED, onSelected);
      channel.off(FRAME_SELECTION_REQUEST, onRequest);
      channel.off(OPEN_FROM_COLLECTION, onOpen);
      listeners.clear();
    },
  };
}
