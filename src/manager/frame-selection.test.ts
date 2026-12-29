import { describe, expect, it, vi } from 'vitest';

import { collectionStoryId } from '../collection-entry';
import {
  FRAME_SELECTED,
  FRAME_SELECTION,
  FRAME_SELECTION_REQUEST,
  OPEN_FROM_COLLECTION,
  OPEN_PLACE,
  idParam,
} from '../frame-selection';
import { type FrameSelectionApi, installFrameSelection } from './frame-selection';

/** A manager with a URL (story and custom query parameters) and a channel that delivers to its own listeners. */
function setup(storyId = collectionStoryId('board'), query: Record<string, string> = {}) {
  const url = { storyId, query: { ...query } };
  const api = {
    getUrlState: () => ({ storyId: url.storyId, queryParams: url.query }),
    getQueryParam: (key: string) => url.query[key],
    applyQueryParams: vi.fn((input: Record<string, string | null>) => {
      for (const [key, value] of Object.entries(input)) {
        if (value == null) delete url.query[key];
        else url.query[key] = value;
      }
    }),
    selectStory: vi.fn((id: string) => {
      url.storyId = id;
    }),
  } as unknown as FrameSelectionApi & {
    applyQueryParams: ReturnType<typeof vi.fn>;
    selectStory: ReturnType<typeof vi.fn>;
  };
  const listeners = new Map<string, Set<(payload: unknown) => void>>();
  const emitted: { event: string; payload: unknown }[] = [];
  const channel = {
    on: (event: string, listener: (payload: unknown) => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(listener);
    },
    off: (event: string, listener: (payload: unknown) => void) => listeners.get(event)?.delete(listener),
    emit: (event: string, payload: unknown) => {
      emitted.push({ event, payload });
      for (const listener of listeners.get(event) ?? []) listener(payload);
    },
  };
  const selection = installFrameSelection(api, channel as never);
  const answers = () => emitted.filter((entry) => entry.event === FRAME_SELECTION).map((entry) => entry.payload);
  return { url, api, channel, selection, answers };
}

describe('frame selection in the manager', () => {
  it('writes the selected frame to the URL, replacing the history entry, and removes it when cleared', () => {
    const { url, api, channel } = setup();
    channel.emit(FRAME_SELECTED, { collectionId: 'board', itemId: 'item-2' });
    expect(url.query.frame).toBe('item-2');
    expect(api.applyQueryParams).toHaveBeenLastCalledWith({ frame: 'item-2' }, { replace: true });
    channel.emit(FRAME_SELECTED, { collectionId: 'board', itemId: null });
    expect(url.query.frame).toBeUndefined();
  });

  it('does not touch the URL when nothing changes, or for a collection that is not open', () => {
    const { api, channel } = setup(collectionStoryId('board'), { frame: 'item-2' });
    channel.emit(FRAME_SELECTED, { collectionId: 'board', itemId: 'item-2' });
    channel.emit(FRAME_SELECTED, { collectionId: 'other', itemId: 'item-1' });
    expect(api.applyQueryParams).not.toHaveBeenCalled();
  });

  it("answers a collection page with the URL's frame", () => {
    const { channel, answers } = setup(collectionStoryId('board'), { frame: 'item-3' });
    channel.emit(FRAME_SELECTION_REQUEST, { collectionId: 'board' });
    expect(answers()).toEqual([{ collectionId: 'board', itemId: 'item-3' }]);
  });

  it('opens a story from a frame, offers the way back, and selects the frame again on return', () => {
    const { url, api, channel, selection, answers } = setup(collectionStoryId('board'), { frame: 'item-1' });
    const changed = vi.fn();
    selection.subscribe(changed);
    channel.emit(OPEN_FROM_COLLECTION, { collectionId: 'board', itemId: 'item-1', storyId: 'example-button--primary' });
    expect(api.selectStory).toHaveBeenLastCalledWith('example-button--primary');
    expect(selection.returnTarget()).toEqual({ collectionId: 'board', itemId: 'item-1' });
    expect(changed).toHaveBeenCalledTimes(1);

    // The story page does not keep the collection's `frame`.
    selection.storyChanged();
    expect(url.query.frame).toBeUndefined();

    selection.back();
    expect(api.selectStory).toHaveBeenLastCalledWith(collectionStoryId('board'));
    channel.emit(FRAME_SELECTION_REQUEST, { collectionId: 'board' });
    expect(answers()).toEqual([{ collectionId: 'board', itemId: 'item-1' }]);
    expect(selection.returnTarget()).toBeNull();
    // Only once: a later visit starts from the URL.
    channel.emit(FRAME_SELECTION_REQUEST, { collectionId: 'board' });
    expect(answers().at(-1)).toEqual({ collectionId: 'board', itemId: null });
  });

  it('opens a collection on one of its threads, once', () => {
    const { api, channel, selection, answers } = setup('example-button--primary');
    selection.open({ collectionId: 'board', itemId: null, threadId: 'thread-1' });
    expect(api.selectStory).toHaveBeenLastCalledWith(collectionStoryId('board'));
    channel.emit(FRAME_SELECTION_REQUEST, { collectionId: 'board' });
    channel.emit(FRAME_SELECTION_REQUEST, { collectionId: 'board' });
    expect(answers()).toEqual([
      { collectionId: 'board', itemId: null, threadId: 'thread-1' },
      { collectionId: 'board', itemId: null },
    ]);
  });

  it("goes to a link's thread or section once, and takes it out of the URL", () => {
    const { url, channel, answers } = setup(collectionStoryId('board'), { thread: 'thread-1' });
    channel.emit(FRAME_SELECTION_REQUEST, { collectionId: 'board' });
    expect(url.query.thread).toBeUndefined();
    url.query.section = 'section-1';
    channel.emit(FRAME_SELECTION_REQUEST, { collectionId: 'board' });
    channel.emit(FRAME_SELECTION_REQUEST, { collectionId: 'board' });
    expect(answers()).toEqual([
      { collectionId: 'board', itemId: null, threadId: 'thread-1' },
      { collectionId: 'board', itemId: null, sectionId: 'section-1' },
      { collectionId: 'board', itemId: null },
    ]);
  });

  it('tells a collection that is already open where a link goes', () => {
    const { api, channel, answers } = setup();
    channel.emit(OPEN_PLACE, { collectionId: 'board', itemId: null, threadId: 'thread-1' });
    expect(api.selectStory).not.toHaveBeenCalled();
    expect(answers()).toEqual([{ collectionId: 'board', itemId: null, threadId: 'thread-1' }]);
  });

  it('follows a link to another collection, without the frame selected in this one', () => {
    const { api, channel, answers } = setup(collectionStoryId('board'), { frame: 'item-1' });
    channel.emit(OPEN_PLACE, { collectionId: 'other', itemId: null, sectionId: 'section-1' });
    expect(api.selectStory).toHaveBeenLastCalledWith(collectionStoryId('other'));
    channel.emit(FRAME_SELECTION_REQUEST, { collectionId: 'other' });
    expect(answers()).toEqual([{ collectionId: 'other', itemId: null, sectionId: 'section-1' }]);
  });

  it('does not open a thread on another collection than the one asked for', () => {
    const { channel, selection, answers } = setup('example-button--primary');
    selection.open({ collectionId: 'board', itemId: null, threadId: 'thread-1' });
    channel.emit(FRAME_SELECTION_REQUEST, { collectionId: 'other' });
    expect(answers()).toEqual([{ collectionId: 'other', itemId: null }]);
  });

  it('keeps `frame` on collection pages when the story changes', () => {
    const { url, selection } = setup(collectionStoryId('board'), { frame: 'item-1' });
    selection.storyChanged();
    expect(url.query.frame).toBe('item-1');
  });

  it('stops listening when disposed', () => {
    const { api, channel, selection } = setup();
    selection.dispose();
    channel.emit(FRAME_SELECTED, { collectionId: 'board', itemId: 'item-2' });
    expect(api.applyQueryParams).not.toHaveBeenCalled();
  });
});

describe('idParam', () => {
  it('reads an item id from a query parameter', () => {
    expect(idParam('item-1')).toBe('item-1');
    expect(idParam(' item-1 ')).toBe('item-1');
    expect(idParam('')).toBeNull();
    expect(idParam(undefined)).toBeNull();
    expect(idParam(['item-1'])).toBeNull();
  });
});
