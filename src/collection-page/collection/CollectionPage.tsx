/**
 * The collection page as a collection of stories, each in its own story frame (`../frame`), in one of
 * the collection file's views:
 * - Grid: every story laid out at a desktop size and scaled down into equal cards that wrap;
 * - Rows: one story per row, at the page's full width and the story's own height;
 * - Columns: stories side by side at full size (`COLUMN_WIDTH` wide, their own height, tops aligned)
 *   in one row that scrolls sideways; the page also scrolls down when a story is taller than it;
 *
 * Viewports (`src/viewports.ts`): a story renders at, in order, its per-story viewport (frame
 * header menu), its own Storybook viewport, the collection-wide one (toolbar menu), else the view's
 * default size above. In Grid that is the size the story is laid out at before it is scaled into its
 * card (with the viewport's height); in Rows the frame's width, centred when narrower than the page;
 * in Columns the column's width. A frame loads with the matching viewport global in its URL, so only
 * frames whose viewport changes reload.
 *
 * Comments (`../comments`): comment mode (the toolbar's Comment button, or `C`) lets a press on any
 * story start a thread on the element under the pointer, or on the story as a whole; each frame
 * shows its open threads as pins and their count in its header. The thread sidebar on the right
 * (`ThreadSidebar`; hidden and shown from the toolbar's Threads button, remembered in this browser)
 * lists every thread, jumps to one (scrolling its story into view, which loads it, then its pin)
 * and shows its conversation; a pin opens its thread there too. J and K open the next and previous
 * open thread; Escape closes the conversation, then leaves comment mode. Thread state lives in
 * `useThreads`.
 *
 * Stories are added by dragging them from Storybook's sidebar onto the page (they land where they
 * are dropped) or with "Add to collection" in the manager toolbar; removed from a frame's header (with
 * Undo); and reordered by dragging a frame's grip, or with the arrow keys on the grip. Every change
 * is saved through the collection channel; the page shows it at once and then follows the store's change
 * event, which is also how changes made by an agent or another tab arrive.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { EmptyTabContent } from 'storybook/internal/components';
import { SELECT_STORY } from 'storybook/internal/core-events';
import { DragIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { STORY_DRAG_TYPE } from '../../constants';
import {
  DEFAULT_VIEWPORT_OPTIONS,
  type ViewportOption,
  choiceViewport,
  resolveStoryViewport,
  viewportOptions,
} from '../../viewports';
import { isCollectionStoryId } from '../../collection-entry';
import {
  type CollectionFile,
  type CollectionView,
  type StoryItem,
  type Thread,
  type ViewportChoice,
  moveStoryItem,
  removeStoryItem,
  setCollectionView,
  setCollectionViewport,
  setStoryItemViewport,
} from '../../collection-file';
import { type ChannelLike, requestCollection } from '../../channel';
import { PageNotice, type PageNoticeContent } from './PageNotice';
import { type FrameCommentActions, FrameComments, ThreadCount } from '../comments/FrameComments';
import { ThreadSidebar } from '../comments/ThreadSidebar';
import { scrollIntoScroller } from '../comments/frame-geometry';
import { openThreadOrder, stepThread } from '../comments/thread-list';
import { type Draft, isTyping, useCommentModeKeys, useThreads } from '../comments/use-threads';
import { StoryFrame, storyFrameTitles } from '../frame/StoryFrame';
import { storyFrameQueue } from '../frame/load-queue';
import { CollectionToolbar } from './CollectionToolbar';
import { ViewportMenu } from './ViewportMenu';
import { useStoryViewports } from './use-story-viewports';
import type { ViewportConfig } from './viewport-config';
import {
  type Box,
  COLUMN_WIDTH,
  DESKTOP_HEIGHT,
  DESKTOP_WIDTH,
  FRAME_BORDER,
  GAP,
  dropIndex,
  gridLayout,
  moveTarget,
  stepTarget,
} from './collection-layout';

/** While the page scrolls, stories wait this long after the last scroll event before they boot. */
const SCROLL_SETTLE_MS = 150;

/** The drag data type of a frame being reordered; the value is its item id. */
const ITEM_DRAG_TYPE = 'application/x-colab-item';

interface CollectionPageProps {
  collection: CollectionFile;
  channel: ChannelLike;
  /** The project's Storybook viewport configuration; Storybook's defaults when absent. */
  viewports?: ViewportConfig;
}

const Page = styled.div({
  position: 'absolute',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
});

/** The stories and, beside them, the thread sidebar. */
const Main = styled.div({
  position: 'relative',
  flex: '1 1 auto',
  minHeight: 0,
  display: 'flex',
});

const Scroller = styled.div(({ theme }) => ({
  position: 'relative',
  flex: '1 1 auto',
  minWidth: 0,
  minHeight: 0,
  overflow: 'auto',
  overscrollBehavior: 'contain',
  padding: GAP,
  boxSizing: 'border-box',
  outline: 'none',
  // Focusable so the arrow keys and Page Up/Down scroll it (sideways too, in columns).
  '&:focus-visible, &[data-drop-active]': { boxShadow: `inset 0 0 0 2px ${theme.color.secondary}` },
  // Frozen stories take no input: the pointer scrolls the page and drops land on it. While anything
  // is dragged over the page, live stories let the drag through too.
  '& [data-story-frame]:not([data-story-frame-live]) iframe': { pointerEvents: 'none' },
  '&[data-dragging] iframe': { pointerEvents: 'none' },
}));

const List = styled.div({
  '&[data-view="grid"]': { display: 'grid', gap: GAP, alignItems: 'start' },
  '&[data-view="rows"]': { display: 'flex', flexDirection: 'column', gap: GAP },
  // One row as wide as its columns, so the scroller scrolls sideways (and keeps its end padding).
  '&[data-view="columns"]': { display: 'flex', alignItems: 'flex-start', gap: GAP, width: 'max-content' },
  '&[data-view="columns"] > *': { flex: 'none' },
});

const Item = styled.div(({ theme }) => ({
  position: 'relative',
  minWidth: 0,
  // Rows: a frame at a viewport's width sits in the middle of the page (from its left edge when wider).
  '[data-view="rows"] > &[data-colab-item-centred]': { width: 'fit-content', marginInline: 'auto' },
  '&[data-dragged] > *': { opacity: 0.4 },
  // Where a dragged story will land: a bar in the gap before (or after) this item.
  '&[data-drop]::before': {
    content: '""',
    position: 'absolute',
    zIndex: 1,
    borderRadius: 2,
    background: theme.color.secondary,
    pointerEvents: 'none',
  },
  '[data-view="grid"] > &[data-drop]::before, [data-view="columns"] > &[data-drop]::before': {
    top: 0,
    bottom: 0,
    width: 4,
    left: -GAP / 2 - 2,
  },
  '[data-view="grid"] > &[data-drop="after"]::before, [data-view="columns"] > &[data-drop="after"]::before': {
    left: 'auto',
    right: -GAP / 2 - 2,
  },
  '[data-view="rows"] > &[data-drop]::before': { left: 0, right: 0, height: 4, top: -GAP / 2 - 2 },
  '[data-view="rows"] > &[data-drop="after"]::before': { top: 'auto', bottom: -GAP / 2 - 2 },
}));

const Grip = styled.button(({ theme }) => ({
  flex: 'none',
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 24,
  height: 24,
  margin: '0 2px 0 -4px',
  padding: 0,
  border: 0,
  borderRadius: theme.appBorderRadius,
  background: 'transparent',
  color: theme.textMutedColor,
  cursor: 'grab',
  '&:hover': { color: theme.color.defaultText, background: theme.background.hoverable },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -2 },
  '&:active': { cursor: 'grabbing' },
}));

const Message = styled.div({
  minHeight: '100%',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  pointerEvents: 'none',
  '& > div': { background: 'transparent' },
});

/**
 * Shift+wheel scrolls `element` sideways where the system has not already done so (macOS turns it
 * into a horizontal wheel itself; other systems and synthetic events send a vertical one with Shift).
 */
function useShiftWheelSideways(ref: React.RefObject<HTMLElement | null>, on: boolean) {
  useEffect(() => {
    const element = ref.current;
    if (!element || !on) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.shiftKey || event.ctrlKey || event.metaKey || event.deltaX !== 0 || event.deltaY === 0) return;
      // Lines and pages, as Firefox sends them, in CSS px.
      const unit = event.deltaMode === 1 ? 40 : event.deltaMode === 2 ? element.clientWidth : 1;
      event.preventDefault();
      element.scrollLeft += event.deltaY * unit;
    };
    // Not passive, so the vertical scroll can be cancelled.
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [ref, on]);
}

/** The element's content width, kept up to date. */
function useContentWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () => setWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/**
 * Item ids in a DOM order that only ever appends: a frame whose iframe moves in the DOM reloads, so
 * reordering changes each item's CSS `order` instead of moving its element.
 */
function useStableOrder(ids: readonly string[]): string[] {
  const order = useRef<string[]>([]);
  return useMemo(() => {
    const present = new Set(ids);
    const next = order.current.filter((id) => present.has(id));
    const known = new Set(next);
    for (const id of ids) if (!known.has(id)) next.push(id);
    order.current = next;
    return next;
  }, [ids]);
}

/** Where the thread sidebar's shown or hidden state is remembered (this browser, every collection). */
const THREAD_SIDEBAR_KEY = 'addon-colab/thread-sidebar';

function rememberedSidebar(): boolean | null {
  try {
    const value = globalThis.localStorage?.getItem(THREAD_SIDEBAR_KEY);
    return value === 'open' ? true : value === 'closed' ? false : null;
  } catch {
    return null;
  }
}

/**
 * Whether the thread sidebar is shown: as last left in this browser; until then, shown when the
 * collection has threads.
 */
function useSidebarOpen(hasThreads: boolean) {
  const [open, setOpenState] = useState(() => rememberedSidebar() ?? hasThreads);
  const setOpen = useCallback((next: boolean) => {
    setOpenState(next);
    try {
      globalThis.localStorage?.setItem(THREAD_SIDEBAR_KEY, next ? 'open' : 'closed');
    } catch {
      // Not remembered.
    }
  }, []);
  return [open, setOpen] as const;
}

function carries(event: DragEvent, type: string): boolean {
  return !!event.dataTransfer && [...event.dataTransfer.types].includes(type);
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What items call back with; one stable object, so items only re-render when their own props change. */
interface ItemActions {
  remove: (item: StoryItem) => void;
  setLive: (itemId: string, live: boolean) => void;
  setViewport: (itemId: string, viewport: ViewportChoice | null) => void;
  openStory: (storyId: string) => void;
  step: (itemId: string, step: -1 | 1) => void;
  dragStart: (itemId: string, event: React.DragEvent) => void;
  dragEnd: () => void;
}

/** How one item's frame is sized and what its header's viewport menu says. */
interface ItemViewport {
  /** Width the story is laid out at. */
  width: number;
  /** Height the story is laid out at, for views with fixed heights (grid). */
  height?: number;
  /** Rows: the frame is narrower or wider than the page and is centred. */
  centred: boolean;
  /** The viewport global for the frame's URL. */
  global?: string;
  /** Shown in the header when a viewport applies. */
  label?: string;
  type?: string;
  /** What "Default" means for this story. */
  defaultHint: string;
  /** Waiting to know the story's own viewport. */
  pending: boolean;
}

interface CollectionItemProps {
  item: StoryItem;
  order: number;
  view: CollectionView;
  frame: ItemViewport;
  /** Grid: the card's body box the story is fitted into. */
  fit?: { width: number; height: number };
  options: readonly ViewportOption[];
  /** Some story on the page has a note: grid cards keep a note line so they stay equal. */
  notes: boolean;
  live: boolean;
  drop?: 'before' | 'after';
  dragged: boolean;
  actions: { readonly current: ItemActions | null };
  /** The item's threads, open and resolved. */
  threads: readonly Thread[] | undefined;
  commentMode: boolean;
  /** The thread being written, when it is on this item. */
  draft: Draft | null;
  /** The thread open in the sidebar, when it is on this item. */
  openThread: string | null;
  /** A request to bring the open thread into view, when it is on this item. */
  reveal: number | null;
  commentActions: { readonly current: FrameCommentActions | null };
}

/** Whether two frames have the same values (an `ItemViewport` holds only primitives). */
function sameItemViewport(a: ItemViewport, b: ItemViewport): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof ItemViewport>;
  return [...keys].every((key) => a[key] === b[key]);
}

const CollectionItem = memo(function CollectionItem({
  item,
  order,
  view,
  frame,
  fit,
  options,
  notes,
  live,
  drop,
  dragged,
  actions,
  threads,
  commentMode,
  draft,
  openThread,
  reveal,
  commentActions,
}: CollectionItemProps) {
  const titles = storyFrameTitles(item.storyId);
  const title = titles.full;
  const openCount = threads?.filter((thread) => thread.status === 'open').length ?? 0;
  const grid = view === 'grid';
  return (
    <Item
      data-colab-item={item.id}
      data-colab-item-story={item.storyId}
      data-drop={drop}
      data-dragged={dragged ? '' : undefined}
      data-colab-item-centred={frame.centred ? '' : undefined}
      style={{ order }}
    >
      <StoryFrame
        storyId={item.storyId}
        width={frame.width}
        height={grid ? frame.height : undefined}
        fit={grid ? fit : undefined}
        viewport={frame.global}
        hold={frame.pending}
        overlay={(frame) => (
          <FrameComments
            itemId={item.id}
            storyId={item.storyId}
            storyName={titles.short}
            iframe={frame.iframe}
            status={frame.status}
            live={live}
            threads={threads}
            mode={commentMode}
            draft={draft}
            openId={openThread}
            reveal={reveal}
            actions={commentActions}
          />
        )}
        headerActions={
          <>
            <ThreadCount count={openCount} />
            <ViewportMenu
              scope="item"
              options={options}
              value={item.viewport}
              onChange={(choice) => actions.current?.setViewport(item.id, choice)}
              defaultLabel="Default"
              defaultHint={frame.defaultHint}
              label={frame.label}
              type={frame.type}
              ariaLabel={`Viewport for ${title}`}
            />
          </>
        }
        note={item.note}
        noteMode={grid && notes ? 'line' : 'full'}
        live={live}
        onLiveChange={(next) => actions.current?.setLive(item.id, next)}
        onRemove={() => actions.current?.remove(item)}
        onOpenStory={(storyId) => actions.current?.openStory(storyId)}
        headerStart={
          <Grip
            type="button"
            draggable
            aria-label={`Move ${title}. Drag, or press the arrow keys`}
            title="Drag to reorder"
            data-colab-item-grip=""
            onDragStart={(event) => actions.current?.dragStart(item.id, event)}
            onDragEnd={() => actions.current?.dragEnd()}
            onKeyDown={(event) => {
              const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key] as -1 | 1 | undefined;
              if (!step) return;
              event.preventDefault();
              actions.current?.step(item.id, step);
            }}
          >
            <DragIcon />
          </Grip>
        }
      />
    </Item>
  );
});

export function CollectionPage({ collection, channel, viewports }: CollectionPageProps) {
  // Changes this page made, shown until the store's change event brings the collection back.
  const [optimistic, setOptimistic] = useState<{ base: CollectionFile; collection: CollectionFile } | null>(null);
  const shown = optimistic && optimistic.base === collection ? optimistic.collection : collection;
  const [live, setLive] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<PageNoticeContent | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [draggedItem, setDraggedItem] = useState<string | null>(null);

  const pageRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const width = useContentWidth(scrollerRef);
  const contentWidth = Math.max(0, width - 2 * GAP);
  useShiftWheelSideways(scrollerRef, shown.view === 'columns');
  const grid = gridLayout(contentWidth);

  const view = shown.view;
  const items = shown.items;
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const domOrder = useStableOrder(ids);
  const hasNotes = items.some((item) => !!item.note);
  const byId = useMemo(() => new Map(items.map((item, index) => [item.id, { item, index }])), [items]);

  // Viewports: the project's list, each story's own viewport, and the collection-wide choice.
  const viewportMap = viewports?.options;
  const options = useMemo(() => (viewportMap ? viewportOptions(viewportMap) : DEFAULT_VIEWPORT_OPTIONS), [viewportMap]);
  const storyIds = useMemo(() => items.map((item) => item.storyId), [items]);
  const own = useStoryViewports(storyIds, viewports?.initialGlobal);
  // The agent tools check viewport names against the list this page reports.
  useEffect(() => {
    requestCollection(channel, 'reportViewportOptions', { options: [...options] }).catch(() => undefined);
  }, [channel, options]);
  const gridFit = useMemo(
    () => ({ width: grid.cardWidth - FRAME_BORDER, height: Math.round(DESKTOP_HEIGHT * grid.scale) }),
    [grid.cardWidth, grid.scale],
  );
  const typeOf = (key: string | undefined) => options.find((option) => option.key === key)?.type;
  const collectionViewport = choiceViewport(shown.viewport, options);
  const collectionChoice = shown.viewport;
  // One object per item, and the previous one while its values are the same, so a change to one item
  // (or anything else frameFor reads) only re-renders the items whose frame actually changed.
  const previousFrames = useRef(new Map<string, ItemViewport>());
  const frames = useMemo(() => {
    const next = new Map<string, ItemViewport>();
    for (const item of items) {
      const frame = frameFor(item, view);
      const previous = previousFrames.current.get(item.id);
      next.set(item.id, previous && sameItemViewport(previous, frame) ? previous : frame);
    }
    previousFrames.current = next;
    return next;
    // frameFor reads exactly these.
  }, [items, own, collectionChoice, options, contentWidth, view]);
  function frameFor(item: StoryItem, listView: CollectionView): ItemViewport {
    const story = own.get(item.storyId);
    const resolved = resolveStoryViewport({
      item: item.viewport,
      story: story ?? undefined,
      collection: collectionChoice,
      options,
    });
    const fallback = resolveStoryViewport({ story: story ?? undefined, collection: collectionChoice, options });
    const viewDefault =
      listView === 'grid' ? DESKTOP_WIDTH : listView === 'columns' ? COLUMN_WIDTH : contentWidth - FRAME_BORDER;
    const width = resolved.width ?? viewDefault;
    return {
      width,
      height: listView === 'grid' ? (resolved.height ?? DESKTOP_HEIGHT) : undefined,
      centred: listView === 'rows' && resolved.width !== undefined,
      global: resolved.global,
      label: resolved.source === 'view' ? undefined : resolved.label,
      type: resolved.key ? typeOf(resolved.key) : resolved.source === 'view' ? undefined : 'custom',
      defaultHint:
        fallback.source === 'story'
          ? `Its own: ${fallback.label}`
          : fallback.source === 'collection'
            ? `Collection: ${fallback.label}`
            : 'View size',
      pending: story === undefined,
    };
  }

  const apply = useCallback(
    (change: (current: CollectionFile) => CollectionFile) =>
      setOptimistic((current) => ({
        base: collection,
        collection: change(current && current.base === collection ? current.collection : collection),
      })),
    [collection],
  );

  const fail = useCallback((what: string, error: unknown) => {
    setOptimistic(null);
    setNotice({ tone: 'error', message: `${what}: ${errorMessage(error)}` });
  }, []);

  const changeViewport = (choice: ViewportChoice | null) => {
    apply((current) => setCollectionViewport(current, choice));
    requestCollection(channel, 'setViewport', { id: collection.id, viewport: choice }).catch((error) =>
      fail("Couldn't change the viewport", error),
    );
  };

  const changeView = (next: CollectionView) => {
    apply((current) => setCollectionView(current, next));
    requestCollection(channel, 'setView', { id: collection.id, view: next }).catch((error) =>
      fail("Couldn't switch the view", error),
    );
  };

  const move = (itemId: string, index: number) => {
    apply((current) => moveStoryItem(current, itemId, index));
    requestCollection(channel, 'moveItem', { collectionId: collection.id, itemId, index }).catch((error) =>
      fail("Couldn't move the story", error),
    );
  };

  const addStory = async (storyId: string, index: number) => {
    if (isCollectionStoryId(storyId)) {
      setNotice({ tone: 'error', message: "A collection can't be added to a collection. Drag a story instead." });
      return;
    }
    try {
      await requestCollection(channel, 'addItems', { collectionId: collection.id, items: [{ storyId }], index });
    } catch (error) {
      fail("Couldn't add the story", error);
    }
  };

  const actions = useRef<ItemActions | null>(null);
  actions.current = {
    remove: (item) => {
      const title = storyFrameTitles(item.storyId).short;
      apply((current) => removeStoryItem(current, item.id).collection);
      requestCollection(channel, 'removeItem', { collectionId: collection.id, itemId: item.id }).then(
        (removed) =>
          setNotice({
            tone: 'info',
            message: `Removed ${title}`,
            action: {
              label: 'Undo',
              run: () => {
                setNotice(null);
                requestCollection(channel, 'restoreItem', {
                  collectionId: collection.id,
                  item: removed.item,
                  index: removed.index,
                }).catch((error) => fail("Couldn't put the story back", error));
              },
            },
          }),
        (error) => fail("Couldn't remove the story", error),
      );
    },
    setLive: (itemId, next) => setLive((current) => ({ ...current, [itemId]: next })),
    setViewport: (itemId, choice) => {
      apply((current) => setStoryItemViewport(current, itemId, choice));
      requestCollection(channel, 'setItemViewport', { collectionId: collection.id, itemId, viewport: choice }).catch(
        (error) => fail("Couldn't change the story's viewport", error),
      );
    },
    openStory: (storyId) => channel.emit(SELECT_STORY, { storyId }),
    step: (itemId, step) => {
      const from = byId.get(itemId)?.index;
      if (from === undefined) return;
      const to = stepTarget(from, step, items.length);
      if (to !== null) move(itemId, to);
    },
    dragStart: (itemId, event) => {
      event.dataTransfer.setData(ITEM_DRAG_TYPE, itemId);
      event.dataTransfer.effectAllowed = 'move';
      const card = (event.currentTarget as HTMLElement).closest('[data-colab-item]');
      if (card) {
        const rect = card.getBoundingClientRect();
        event.dataTransfer.setDragImage(card, event.clientX - rect.left, event.clientY - rect.top);
      }
      setDraggedItem(itemId);
    },
    dragEnd: () => {
      setDraggedItem(null);
      setDrop(null);
      setDragging(false);
    },
  };

  // Drops: stories from the sidebar (a copy) and frames being reordered (a move), anywhere on the page.
  const latest = useRef({ view, items, draggedItem, addStory, move });
  latest.current = { view, items, draggedItem, addStory, move };
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let leaveTimer: ReturnType<typeof setTimeout> | undefined;

    const indexAt = (event: DragEvent) => {
      const { view: current, items: list } = latest.current;
      const boxes: Box[] = [];
      for (const item of list) {
        const element = page.querySelector(`[data-colab-item="${CSS.escape(item.id)}"]`);
        if (element) boxes.push(element.getBoundingClientRect());
      }
      return dropIndex(current, boxes, { x: event.clientX, y: event.clientY });
    };

    const reset = () => {
      clearTimeout(leaveTimer);
      setDrop(null);
      setDragging(false);
    };

    const onDragOver = (event: DragEvent) => {
      const story = carries(event, STORY_DRAG_TYPE);
      const item = carries(event, ITEM_DRAG_TYPE);
      if (!story && !item) return;
      const index = indexAt(event);
      // dragleave fires for every child crossed; treat "no dragover for a moment" as having left.
      clearTimeout(leaveTimer);
      leaveTimer = setTimeout(reset, 150);
      setDragging(true);
      event.preventDefault();
      event.dataTransfer!.dropEffect = story ? 'copy' : 'move';
      const { draggedItem: itemId, items: list } = latest.current;
      const from = itemId ? list.findIndex((entry) => entry.id === itemId) : -1;
      setDrop(item && from !== -1 && moveTarget(from, index) === null ? null : index);
    };

    const onDrop = (event: DragEvent) => {
      const story = carries(event, STORY_DRAG_TYPE);
      const item = carries(event, ITEM_DRAG_TYPE);
      if (!story && !item) return;
      event.preventDefault();
      const index = indexAt(event);
      reset();
      if (story) {
        const storyId = event.dataTransfer!.getData(STORY_DRAG_TYPE).trim();
        if (storyId) void latest.current.addStory(storyId, index);
        return;
      }
      const itemId = event.dataTransfer!.getData(ITEM_DRAG_TYPE);
      const from = latest.current.items.findIndex((entry) => entry.id === itemId);
      const to = from === -1 ? null : moveTarget(from, index);
      if (to !== null) latest.current.move(itemId, to);
    };

    page.addEventListener('dragover', onDragOver);
    page.addEventListener('drop', onDrop);
    return () => {
      clearTimeout(leaveTimer);
      page.removeEventListener('dragover', onDragOver);
      page.removeEventListener('drop', onDrop);
    };
  }, []);

  const dismissNotice = useCallback(() => setNotice(null), []);

  // Threads: comment mode, the draft, the open thread, and their actions.
  const showError = useCallback((message: string) => setNotice({ tone: 'error', message }), []);
  const threadState = useThreads({ collection: shown, channel, onError: showError });
  const [sidebarOpen, setSidebarOpen] = useSidebarOpen(shown.threads.length > 0);
  const commentActions = useRef<FrameCommentActions | null>(null);
  commentActions.current = {
    ...threadState,
    openThread: (threadId) => {
      if (!sidebarOpen) setSidebarOpen(true);
      threadState.open(threadId);
    },
  };
  const { mode: commentMode, setMode: setCommentMode, draft, openId, byItem, reveal, revealed } = threadState;
  const openAnchor = openId ? threadState.threads.find((thread) => thread.id === openId)?.anchor : undefined;
  const openItem =
    openAnchor && openAnchor.type !== 'collection' && byId.has(openAnchor.itemId) ? openAnchor.itemId : null;

  // Jumping to a thread: its story scrolls into view (and so loads); its frame then brings the pin
  // into view (`FrameComments`). A thread without a story on the page has nothing to show.
  useEffect(() => {
    if (!reveal) return;
    if (reveal.id !== openId) return revealed(reveal.n);
    const scroller = scrollerRef.current;
    const element = openItem
      ? scroller?.querySelector<HTMLElement>(`[data-colab-item="${CSS.escape(openItem)}"]`)
      : null;
    if (!scroller || !element) return revealed(reveal.n);
    scrollIntoScroller(scroller, element.getBoundingClientRect(), GAP);
  }, [reveal, openId, openItem, revealed]);

  // J and K: the next and previous open thread, in the sidebar's order.
  const threadOrder = useMemo(() => openThreadOrder(threadState.threads, items), [threadState.threads, items]);
  const keys = useRef({ threadOrder, openId, jump: threadState.jump, sidebarOpen, setSidebarOpen });
  keys.current = { threadOrder, openId, jump: threadState.jump, sidebarOpen, setSidebarOpen };
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event)) return;
      const key = event.key.toLowerCase();
      if (key !== 'j' && key !== 'k') return;
      const current = keys.current;
      const next = stepThread(current.threadOrder, current.openId, key === 'j' ? 1 : -1);
      if (!next) return;
      event.preventDefault();
      if (!current.sidebarOpen) current.setSidebarOpen(true);
      current.jump(next);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useCommentModeKeys(
    typeof document === 'undefined' ? null : document,
    () => setCommentMode((on) => !on),
    () => {
      // Escape closes the conversation first, then leaves comment mode.
      if (threadState.openId) threadState.open(null);
      else setCommentMode(false);
    },
  );

  let body: React.ReactNode;
  if (items.length === 0) {
    body = (
      <Message data-colab-collection-message="empty">
        <EmptyTabContent
          title={`${shown.name} has no stories yet`}
          description="Drag stories from the sidebar onto this page, or open a story and use Add to collection in the toolbar. You can also ask your coding agent to add stories to this collection."
        />
      </Message>
    );
  } else {
    body = (
      <List
        data-view={view}
        style={view === 'grid' ? { gridTemplateColumns: `repeat(${grid.columns}, ${grid.cardWidth}px)` } : undefined}
      >
        {contentWidth > 0 &&
          domOrder.map((id) => {
            const entry = byId.get(id);
            if (!entry) return null;
            const { item, index } = entry;
            const isLast = index === items.length - 1;
            return (
              <CollectionItem
                key={id}
                item={item}
                order={index}
                view={view}
                frame={frames.get(id)!}
                fit={view === 'grid' ? gridFit : undefined}
                options={options}
                notes={hasNotes}
                live={live[id] ?? false}
                drop={drop === index ? 'before' : isLast && drop === items.length ? 'after' : undefined}
                dragged={draggedItem === id}
                actions={actions}
                threads={byItem.get(id)}
                commentMode={commentMode}
                draft={draft?.anchor.itemId === id ? draft : null}
                openThread={openItem === id ? openId : null}
                reveal={openItem === id && reveal?.id === openId ? reveal.n : null}
                commentActions={commentActions}
              />
            );
          })}
      </List>
    );
  }

  return (
    <Page
      ref={pageRef}
      data-colab-collection={collection.id}
      data-colab-collection-view={view}
      data-colab-comment-mode={commentMode ? '' : undefined}
    >
      <CollectionToolbar
        name={shown.name}
        description={shown.description}
        count={items.length}
        view={view}
        onViewChange={changeView}
        commentMode={commentMode}
        onCommentModeChange={setCommentMode}
        openThreads={threadState.threads.filter((thread) => thread.status === 'open').length}
        threadsShown={sidebarOpen}
        onThreadsShownChange={setSidebarOpen}
        viewportMenu={
          <ViewportMenu
            scope="collection"
            options={options}
            value={shown.viewport}
            onChange={changeViewport}
            defaultLabel="Auto"
            defaultHint="Each view's size"
            label={collectionViewport?.label}
            type={collectionViewport ? (collectionViewport.key ? typeOf(collectionViewport.key) : 'custom') : undefined}
            ariaLabel="Viewport for stories without their own"
          />
        }
      />
      <Main>
        <Scroller
          ref={scrollerRef}
          data-colab-collection-scroller=""
          tabIndex={0}
          role="region"
          aria-label={`Stories in ${shown.name}`}
          data-drop-active={drop !== null ? '' : undefined}
          data-dragging={dragging ? '' : undefined}
          onScroll={() => storyFrameQueue.hold(SCROLL_SETTLE_MS)}
        >
          {body}
        </Scroller>
        {sidebarOpen && (
          <ThreadSidebar
            threads={threadState.threads}
            items={items}
            openId={openId}
            onJump={threadState.jump}
            onClose={() => threadState.open(null)}
            onReply={threadState.reply}
            onResolve={threadState.resolve}
            onReopen={threadState.reopen}
            onCollapse={() => setSidebarOpen(false)}
          />
        )}
      </Main>
      <PageNotice notice={notice} onDismiss={dismissNotice} />
    </Page>
  );
}
