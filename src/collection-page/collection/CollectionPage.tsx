/**
 * The collection page as a collection of stories, each in its own story frame (`../frame`), in one of
 * the collection file's views:
 * - Grid: every story laid out at a desktop size and scaled down into equal cards that wrap;
 * - Rows: one story per row, at the page's full width and the story's own height;
 * - Columns: stories side by side at full size (`COLUMN_WIDTH` wide, their own height, tops aligned)
 *   in one row that scrolls sideways; the page also scrolls down when a story is taller than it;
 * - Canvas: stories at full size (as in Columns) placed freely on a surface that pans and zooms
 *   (`../canvas/CanvasSurface`). Each story sits at its `position` from the file; one without a
 *   position is laid out automatically below the placed ones (`autoPositions`), and those made-up
 *   positions are only written once the layout is first edited (a story moved or dropped), all in
 *   the same write, so nothing jumps. Nothing is written by opening, panning or zooming. A story is
 *   moved by dragging its title bar (or its grip), or with the arrow keys on its grip (Shift: larger
 *   steps). Its width handle tries it at another width (`../canvas/WidthHandle`): a temporary width
 *   in this browser tab only (`../canvas/temporary-widths`), never saved, marked in its title bar with
 *   a reset button. Choosing a viewport in a menu is how a width is saved, and clears the temporary
 *   width (the toolbar menu: every story's).
 *
 * Viewports (`src/viewports.ts`): a story renders at, in order, its temporary width (Canvas only),
 * its per-story viewport (frame
 * header menu), its own Storybook viewport, the collection-wide one (toolbar menu), else the view's
 * default size above. In Grid that is the size the story is laid out at before it is scaled into its
 * card (with the viewport's height); in Rows the frame's width, centred when narrower than the page;
 * in Columns and Canvas the story's width. A frame loads with the matching viewport global in its URL, so only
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
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';

import { Button, EmptyTabContent } from 'storybook/internal/components';
import { SELECT_STORY } from 'storybook/internal/core-events';
import { CloseIcon, DragIcon } from '@storybook/icons';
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
import type { StoryMode } from '../../modes';
import {
  type CollectionFile,
  type CollectionView,
  type Position,
  type StoryItem,
  type Thread,
  type ViewportChoice,
  moveStoryItem,
  samePosition,
  removeStoryItem,
  setCollectionView,
  setCollectionViewport,
  clearStoryItemViewports,
  setStoryItemViewport,
} from '../../collection-file';
import { type ChannelLike, emitCanvasView, requestCollection } from '../../channel';
import { type CanvasHandle, CanvasSurface } from '../canvas/CanvasSurface';
import { CanvasZoomControls } from '../canvas/CanvasZoomControls';
import { TemporaryWidth } from '../canvas/TemporaryWidth';
import { WidthHandle } from '../canvas/WidthHandle';
import { clearedByViewportChange, useTemporaryWidths } from '../canvas/temporary-widths';
import {
  type Point,
  type Size,
  autoPositions,
  boundsOf,
  nudgeFor,
  readingOrder,
  roundPosition,
} from '../canvas/canvas-geometry';
import { PageNotice, type PageNoticeContent } from './PageNotice';
import { type FrameCommentActions, FrameComments, ThreadCount } from '../comments/FrameComments';
import { ThreadSidebar } from '../comments/ThreadSidebar';
import { threadFrameMode } from '../comments/comment-pins';
import { scrollIntoScroller } from '../comments/frame-geometry';
import { openThreadOrder, stepThread } from '../comments/thread-list';
import { type Draft, isTyping, useCommentModeKeys, useThreads } from '../comments/use-threads';
import { StoryFrame, storyFrameTitles } from '../frame/StoryFrame';
import type { FrameStatus } from '../frame/frame-status';
import { TitleLink } from '../frame/StoryFrameView';
import { storyManagerUrl } from '../frame/frame-url';
import { storyFrameQueue } from '../frame/load-queue';
import { CollectionToolbar } from './CollectionToolbar';
import { ViewportMenu } from './ViewportMenu';
import { useStoryViewports } from './use-story-viewports';
import { useStoryModes } from './use-story-modes';
import { rememberModesShown, rememberedModesShown, shownModes } from './mode-frames';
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
/** Canvas: a story's height before it is measured (header and an empty body). */
const ESTIMATED_HEIGHT = 200;
/** Canvas: a press on a title bar becomes a move once the pointer has gone this far (screen px). */
const MOVE_THRESHOLD = 3;
/** Canvas: a story dropped from the sidebar has its title bar under the pointer. */
const DROP_OFFSET = { x: 24, y: 16 };
/** Canvas: presses on these parts of a title bar are theirs, not a move. */
/** Canvas: a press here may move the story (a frame's title bar, or a group of mode frames' header). */
const MOVE_HANDLES = '[data-story-frame] > header, [data-colab-group-header]';
const HEADER_CONTROLS =
  'button:not([data-colab-item-grip]), input, select, textarea, [role="switch"], [role="menu"], [data-colab-viewport-trigger]';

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
  // Canvas: placed at its position; the title bar moves it (its buttons and switch keep working).
  '[data-view="canvas"] > &': { position: 'absolute', width: 'max-content', cursor: 'default' },
  '[data-view="canvas"] > &:focus-within': { zIndex: 1 },
  '[data-view="canvas"] > &[data-moving]': { zIndex: 2 },
  '[data-view="canvas"] > & [data-story-frame] > header, [data-view="canvas"] > & [data-colab-group-header]': {
    cursor: 'move',
    userSelect: 'none',
  },
  '[data-view="canvas"] > & [data-colab-group-header] button': { cursor: 'pointer' },
  '[data-view="canvas"] > & [data-story-frame] > header button': { cursor: 'pointer' },
  '[data-view="canvas"] > & [data-story-frame-title]': { cursor: 'move', WebkitUserDrag: 'none' },
  '[data-view="canvas"] > &[data-moving] [data-story-frame]': {
    boxShadow: `0 0 0 2px ${theme.color.secondary}, 0 8px 24px rgba(0, 0, 0, 0.18)`,
  },
}));

/** Space between the frames of one story's modes. */
const MODE_GAP = 16;

/**
 * A story shown in its modes: one group with the story's title once, then a frame per mode. Its
 * background (spread past its edges with a shadow, so it takes no room) marks the frames as one story.
 */
const Group = styled.div(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  borderRadius: theme.appBorderRadius,
  background: theme.background.hoverable,
  boxShadow: `0 0 0 8px ${theme.background.hoverable}`,
}));

const GroupHeader = styled.header({ display: 'flex', alignItems: 'center', gap: 4, minHeight: 28, minWidth: 0 });

const GroupActions = styled.div({ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 2, flex: 'none' });

const ModeCount = styled.span(({ theme }) => ({
  flex: 'none',
  fontSize: theme.typography.size.s1,
  color: theme.textMutedColor,
  whiteSpace: 'nowrap',
}));

const GroupNote = styled.p(({ theme }) => ({
  margin: 0,
  fontSize: theme.typography.size.s2,
  lineHeight: '18px',
  color: theme.textMutedColor,
  whiteSpace: 'pre-wrap',
  overflowWrap: 'anywhere',
}));

/**
 * The frames of one story's modes: cards in the grid's columns (Grid); side by side, wrapping, a
 * full-width one on its own line (Rows); side by side in one row (Columns, Canvas).
 */
const ModeFrames = styled.div({
  '&[data-view="grid"]': { display: 'grid', gap: MODE_GAP, alignItems: 'start' },
  // `safe`: a frame wider than the page starts at its left edge and scrolls right, as a single frame does.
  '&[data-view="rows"]': { display: 'flex', flexWrap: 'wrap', justifyContent: 'safe center', gap: MODE_GAP },
  '&[data-view="columns"], &[data-view="canvas"]': { display: 'flex', alignItems: 'flex-start', gap: MODE_GAP },
  '& > *': { flex: 'none', minWidth: 0 },
});

/** Read by screen readers only (where a moved story now is). */
const Announcer = styled.div({
  position: 'absolute',
  width: 1,
  height: 1,
  margin: -1,
  padding: 0,
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap',
  border: 0,
});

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
  '[data-view="canvas"] > * &': { cursor: 'move' },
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

/** The element's content width, kept up to date (again whenever `mounted` changes). */
function useContentWidth(ref: React.RefObject<HTMLElement | null>, mounted: boolean): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const element = ref.current;
    if (!element || !mounted) return;
    const update = () => setWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref, mounted]);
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
  /** `key`: the item's id, or `liveKey(itemId, mode)` for one of its mode frames. */
  setLive: (key: string, live: boolean) => void;
  setViewport: (itemId: string, viewport: ViewportChoice | null) => void;
  openStory: (storyId: string) => void;
  step: (itemId: string, step: -1 | 1) => void;
  dragStart: (itemId: string, event: React.DragEvent) => void;
  dragEnd: () => void;
  /** Canvas: a press on the title bar, which may become a move. */
  pressHeader: (itemId: string, event: React.PointerEvent<HTMLElement>) => void;
  /** Canvas: an arrow key on the grip. */
  nudge: (itemId: string, by: Point) => void;
  /** Canvas: the story's frame size, whenever it changes. */
  measure: (itemId: string, size: Size) => void;
  /** Canvas: the current zoom. */
  zoom: () => number;
  /** Canvas: a width drag in progress. */
  setResizing: (on: boolean) => void;
  /** Canvas: sets (null: resets) a story's temporary width, in this tab only. */
  setTemporaryWidth: (itemId: string, width: number | null) => void;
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
  /**
   * The header menu's way back from a viewport chosen for this story: "Use collection viewport", or
   * "Use story's viewport" when its story file sets one (that wins over the collection's).
   */
  defaultLabel: string;
  /** What that entry gives the story. */
  defaultHint: string;
  /** Waiting to know the story's own viewport. */
  pending: boolean;
}

interface CollectionItemProps {
  item: StoryItem;
  order: number;
  /** Canvas: where the story is drawn (its stored, pending, dragged or made-up position). */
  position?: Position;
  /** Canvas: being moved. */
  moving?: boolean;
  view: CollectionView;
  frame: ItemViewport;
  /** Canvas: the story's temporary width, ahead of every saved viewport. */
  temporaryWidth?: number;
  /** Grid: the card's body box the story is fitted into. */
  fit?: { width: number; height: number };
  /** The story's mode frames, when it is shown in its modes; else it is one frame. */
  modeFrames?: readonly ModeFrame[];
  /** The modes whose frames are live, one name per line. */
  liveModes?: string;
  /** Grid: how many columns the grid has, and a card's width (a group of modes spans several). */
  gridColumns?: number;
  cardWidth?: number;
  options: readonly ViewportOption[];
  /** Some story on the page has a note: grid cards keep a note line so they stay equal. */
  notes: boolean;
  live: boolean;
  drop?: 'before' | 'after';
  dragged: boolean;
  actions: { readonly current: ItemActions | null };
  /** The item's threads, open and resolved; each frame draws those on it (`threadFrameMode`). */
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

/** One frame of a story shown in its modes. */
interface ModeFrame {
  mode: StoryMode;
  frame: ItemViewport;
}

const NO_MODES: readonly string[] = [];

/**
 * An item's threads by the frame they are drawn on (a mode's name, or `undefined` for the story's one
 * frame). Threads whose mode is not shown are on no frame.
 */
function threadsByFrame(threads: readonly Thread[] | undefined, shown: readonly string[]) {
  const map = new Map<string | undefined, Thread[]>();
  for (const thread of threads ?? []) {
    if (thread.anchor.type === 'collection') continue;
    const frame = threadFrameMode(thread.anchor, shown);
    if (frame === false) continue;
    const list = map.get(frame);
    if (list) list.push(thread);
    else map.set(frame, [thread]);
  }
  return map;
}

/** The key a mode frame's Live switch is kept under. */
const liveKey = (itemId: string, mode: string) => `${itemId}\n${mode}`;

/** Whether two lists of mode frames show the same modes at the same sizes. */
function sameModeFrames(a: readonly ModeFrame[], b: readonly ModeFrame[]): boolean {
  return (
    a.length === b.length && a.every((entry, index) => entry.mode === b[index]!.mode && entry.frame === b[index]!.frame)
  );
}

/** Whether two frames have the same values (an `ItemViewport` holds only primitives). */
function sameItemViewport(a: ItemViewport, b: ItemViewport): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof ItemViewport>;
  return [...keys].every((key) => a[key] === b[key]);
}

const CollectionItem = memo(function CollectionItem({
  item,
  order,
  position,
  moving = false,
  view,
  frame,
  temporaryWidth,
  fit,
  modeFrames,
  liveModes = '',
  gridColumns = 1,
  cardWidth = 0,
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
  const canvas = view === 'canvas';
  const ref = useRef<HTMLDivElement>(null);
  const shownModeNames = useMemo(() => modeFrames?.map((entry) => entry.mode.name) ?? NO_MODES, [modeFrames]);
  const frameThreads = useMemo(() => threadsByFrame(threads, shownModeNames), [threads, shownModeNames]);
  // Canvas: the width the width handle is showing while it is dragged or stepped.
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const width = canvas ? (temporaryWidth ?? frame.width) : frame.width;
  useLayoutEffect(() => {
    const element = ref.current;
    if (!canvas || !element) return;
    const report = () =>
      actions.current?.measure(item.id, { width: element.offsetWidth, height: element.offsetHeight });
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [canvas, item.id, actions]);
  const grip = canvas ? (
    <Grip
      type="button"
      aria-label={`Move ${title}. Drag its title bar, or press the arrow keys (Shift for larger steps)`}
      aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
      title="Drag to move, or press the arrow keys"
      data-colab-item-grip=""
      onKeyDown={(event) => {
        const by = nudgeFor(event.key, event.shiftKey);
        if (!by || event.altKey || event.ctrlKey || event.metaKey) return;
        event.preventDefault();
        event.stopPropagation();
        actions.current?.nudge(item.id, by);
      }}
    >
      <DragIcon />
    </Grip>
  ) : (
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
  );
  const viewportMenu = (
    <ViewportMenu
      scope="item"
      options={options}
      value={item.viewport}
      onChange={(choice) => actions.current?.setViewport(item.id, choice)}
      defaultLabel={frame.defaultLabel}
      defaultHint={frame.defaultHint}
      own={item.viewport ? frame.label : undefined}
      label={frame.label}
      type={frame.type}
      ariaLabel={`Viewport for ${title}`}
    />
  );
  // Comments on one frame: the story's one frame (`frameMode` undefined) or one mode's.
  const comments = (
    overlay: { iframe: HTMLIFrameElement | null; status: FrameStatus },
    isLive: boolean,
    frameMode?: string,
  ) => {
    const onFrame = frameThreads.get(frameMode);
    const isOpenHere = !!openThread && !!onFrame?.some((thread) => thread.id === openThread);
    return (
      <FrameComments
        itemId={item.id}
        storyId={item.storyId}
        frameMode={frameMode}
        storyName={titles.short}
        iframe={overlay.iframe}
        status={overlay.status}
        live={isLive}
        threads={onFrame}
        mode={commentMode}
        draft={draft && threadFrameMode(draft.anchor, shownModeNames) === frameMode ? draft : null}
        openId={isOpenHere ? openThread : null}
        reveal={isOpenHere ? reveal : null}
        actions={commentActions}
      />
    );
  };
  const itemProps = {
    ref,
    'data-colab-item': item.id,
    'data-colab-item-story': item.storyId,
    'data-drop': drop,
    'data-dragged': dragged ? '' : undefined,
    'data-moving': moving ? '' : undefined,
    'data-colab-position': canvas && position ? `${position.x},${position.y}` : undefined,
    onPointerDown: canvas
      ? (event: React.PointerEvent<HTMLDivElement>) => {
          if (event.button !== 0) return;
          const target = event.target as Element;
          if (!target.closest(MOVE_HANDLES) || target.closest(HEADER_CONTROLS)) return;
          actions.current?.pressHeader(item.id, event);
        }
      : undefined,
  };

  if (modeFrames?.length) {
    // One story in its modes: the title once, then a frame per mode, labelled with its name. Each
    // frame has the threads made on its mode (`threadFrameMode`).
    const live = new Set(liveModes ? liveModes.split('\n') : []);
    const span = Math.min(modeFrames.length, gridColumns);
    const anyWithoutViewport = modeFrames.some((entry) => !entry.mode.viewport);
    return (
      <Item
        {...itemProps}
        data-colab-item-modes={modeFrames.length}
        style={
          canvas && position
            ? { left: position.x, top: position.y }
            : grid
              ? { order, gridColumn: `span ${span}` }
              : { order }
        }
      >
        <Group
          role="group"
          aria-label={`${title}, ${modeFrames.length === 1 ? '1 mode' : `${modeFrames.length} modes`}`}
        >
          <GroupHeader data-colab-group-header="">
            {grip}
            <TitleLink
              href={storyManagerUrl(item.storyId, document.baseURI)}
              target="_top"
              title={`${title}. Open in Storybook`}
              data-story-frame-title=""
              onClick={(event) => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                event.preventDefault();
                actions.current?.openStory(item.storyId);
              }}
            >
              {titles.short}
            </TitleLink>
            <ModeCount data-colab-mode-count="">
              {modeFrames.length === 1 ? '1 mode' : `${modeFrames.length} modes`}
            </ModeCount>
            <GroupActions>
              <ThreadCount count={openCount} />
              {/* The story's viewport only reaches modes that set none of their own. */}
              {anyWithoutViewport && viewportMenu}
              <Button
                variant="ghost"
                padding="small"
                size="small"
                ariaLabel="Remove"
                onClick={() => actions.current?.remove(item)}
              >
                <CloseIcon />
              </Button>
            </GroupActions>
          </GroupHeader>
          {item.note && <GroupNote data-story-frame-note="">{item.note}</GroupNote>}
          <ModeFrames
            data-view={view}
            data-colab-mode-frames=""
            style={grid ? { gridTemplateColumns: `repeat(${span}, ${cardWidth}px)` } : undefined}
          >
            {modeFrames.map(({ mode, frame: modeFrame }) => {
              const isLive = live.has(mode.name);
              return (
                <div key={mode.name} data-colab-mode={mode.name}>
                  <StoryFrame
                    storyId={item.storyId}
                    mode={mode.name}
                    globals={mode.globals}
                    width={modeFrame.width}
                    height={grid ? modeFrame.height : undefined}
                    fit={grid ? fit : undefined}
                    viewport={modeFrame.global}
                    hold={modeFrame.pending}
                    live={isLive}
                    onLiveChange={(next) => actions.current?.setLive(liveKey(item.id, mode.name), next)}
                    onOpenStory={(storyId) => actions.current?.openStory(storyId)}
                    overlay={(overlay) => comments(overlay, isLive, mode.name)}
                  />
                </div>
              );
            })}
          </ModeFrames>
        </Group>
      </Item>
    );
  }

  return (
    <Item
      {...itemProps}
      data-colab-item-centred={frame.centred ? '' : undefined}
      style={canvas && position ? { left: position.x, top: position.y } : { order }}
    >
      <StoryFrame
        storyId={item.storyId}
        width={previewWidth ?? width}
        height={grid ? frame.height : undefined}
        fit={grid ? fit : undefined}
        viewport={frame.global}
        hold={frame.pending}
        overlay={(overlay) => comments(overlay, live)}
        headerActions={
          <>
            <ThreadCount count={openCount} />
            {canvas && temporaryWidth !== undefined && (
              <TemporaryWidth
                width={temporaryWidth}
                options={options}
                title={title}
                onReset={() => actions.current?.setTemporaryWidth(item.id, null)}
              />
            )}
            {viewportMenu}
          </>
        }
        note={item.note}
        noteMode={grid && notes ? 'line' : 'full'}
        live={live}
        onLiveChange={(next) => actions.current?.setLive(item.id, next)}
        onRemove={() => actions.current?.remove(item)}
        onOpenStory={(storyId) => actions.current?.openStory(storyId)}
        headerStart={grip}
      />
      {canvas && (
        <WidthHandle
          width={width}
          options={options}
          title={title}
          zoom={() => actions.current?.zoom() ?? 1}
          onPreview={setPreviewWidth}
          // Back at its saved width, the story has no temporary width.
          onCommit={(next) => actions.current?.setTemporaryWidth(item.id, next === frame.width ? null : next)}
          onDragging={(on) => actions.current?.setResizing(on)}
        />
      )}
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
  const canvasRef = useRef<CanvasHandle>(null);
  const onCanvas = shown.view === 'canvas' && shown.items.length > 0;
  const width = useContentWidth(scrollerRef, !onCanvas);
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
  // Modes (`src/modes.ts`): each story's, and whether this browser shows them for this collection.
  const storyModes = useStoryModes(storyIds);
  const [modesShownFor, setModesShownFor] = useState(() => ({
    id: collection.id,
    shown: rememberedModesShown(collection.id),
  }));
  const modesShown = modesShownFor.id === collection.id ? modesShownFor.shown : rememberedModesShown(collection.id);
  const setModesShown = (shown: boolean) => {
    setModesShownFor({ id: collection.id, shown });
    rememberModesShown(collection.id, shown);
  };
  const anyModes = items.some((item) => (storyModes.get(item.storyId)?.length ?? 0) > 0);
  // Canvas: widths tried with the width handle, in this tab only.
  const temporary = useTemporaryWidths(collection.id, ids);
  // A saved viewport always visibly takes effect, whoever saved it (a menu here, another tab, an
  // agent): when the saved collection's viewport or a story's changes, the matching temporary widths
  // go. Before paint, so a story never shows its old temporary width under the new choice.
  const savedBefore = useRef(collection);
  const { set: setTemporary, clear: clearTemporary } = temporary;
  useLayoutEffect(() => {
    const before = savedBefore.current;
    savedBefore.current = collection;
    if (before === collection) return;
    const cleared = clearedByViewportChange(before, collection);
    if (cleared === 'all') clearTemporary();
    else for (const itemId of cleared) setTemporary(itemId, null);
  }, [collection, setTemporary, clearTemporary]);
  // The agent tools check viewport names against the list this page reports.
  useEffect(() => {
    requestCollection(channel, 'reportViewportOptions', { options: [...options] }).catch(() => undefined);
  }, [channel, options]);
  // The agent tools list and check mode names against what this page reports (the server cannot read
  // story parameters). Each story's modes are reported once they are read.
  useEffect(() => {
    if (storyModes.size === 0) return;
    const modes = Object.fromEntries([...storyModes].map(([storyId, list]) => [storyId, list.map((m) => m.name)]));
    requestCollection(channel, 'reportStoryModes', { modes }).catch(() => undefined);
  }, [channel, storyModes]);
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
  }, [items, own, collectionChoice, options, contentWidth, view, storyModes, modesShown]);
  // Stories shown in their modes: a frame per mode. A mode's viewport wins over every viewport choice
  // for its frame; a mode without one is sized like the story's single frame.
  const previousModeFrames = useRef(new Map<string, readonly ModeFrame[]>());
  const modeFrames = useMemo(() => {
    const next = new Map<string, readonly ModeFrame[]>();
    for (const item of items) {
      const shownList = shownModes(storyModes.get(item.storyId), item.modes, modesShown);
      if (!shownList.length) continue;
      const list = shownList.map((mode) => {
        const frame = mode.viewport ? frameFor(item, view, mode.viewport) : frames.get(item.id)!;
        const previous = previousModeFrames.current.get(item.id)?.find((entry) => entry.mode === mode);
        return { mode, frame: previous && sameItemViewport(previous.frame, frame) ? previous.frame : frame };
      });
      const previous = previousModeFrames.current.get(item.id);
      next.set(item.id, previous && sameModeFrames(previous, list) ? previous : list);
    }
    previousModeFrames.current = next;
    return next;
    // frameFor reads these too (through `frames`).
  }, [items, frames, storyModes, modesShown, view]);
  function frameFor(item: StoryItem, listView: CollectionView, modeViewport?: ViewportChoice): ItemViewport {
    const story = own.get(item.storyId);
    const resolved = resolveStoryViewport({
      item: modeViewport ?? item.viewport,
      story: story ?? undefined,
      collection: collectionChoice,
      options,
    });
    const fallback = resolveStoryViewport({ story: story ?? undefined, collection: collectionChoice, options });
    // Grid lays stories out at a desktop size; Columns and Canvas show them at full size at the
    // column width; Rows at the page's width.
    const viewDefault =
      listView === 'grid'
        ? DESKTOP_WIDTH
        : listView === 'columns' || listView === 'canvas'
          ? COLUMN_WIDTH
          : contentWidth - FRAME_BORDER;
    const width = resolved.width ?? viewDefault;
    return {
      width,
      height: listView === 'grid' ? (resolved.height ?? DESKTOP_HEIGHT) : undefined,
      centred: listView === 'rows' && resolved.width !== undefined,
      global: resolved.global,
      label: resolved.source === 'view' ? undefined : resolved.label,
      type: resolved.key ? typeOf(resolved.key) : resolved.source === 'view' ? undefined : 'custom',
      defaultLabel: fallback.source === 'story' ? "Use story's viewport" : 'Use collection viewport',
      defaultHint:
        fallback.source === 'story'
          ? `Story file: ${fallback.label}`
          : fallback.source === 'collection'
            ? (fallback.label ?? 'Collection')
            : 'Auto: view size',
      // Until its modes are known too, so a story does not load once and again in its modes.
      pending:
        story === undefined || (modesShown && item.modes !== false && storyModes.get(item.storyId) === undefined),
    };
  }

  // Canvas layout. Each story is drawn at, in order: where it is being dragged, a position saved but
  // not yet back from the store, its position in the file, else a made-up one (`autoPositions`).
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(() => new Map());
  const measuredSizes = useRef(new Map<string, Size>());
  const sizeFrame = useRef<number | undefined>(undefined);
  const [drag, setDrag] = useState<{ itemId: string; position: Position } | null>(null);
  const [resizing, setResizing] = useState(false);
  const pendingPositions = useRef(new Map<string, Position>());
  const [, bumpPending] = useReducer((count: number) => count + 1, 0);
  const [announcement, setAnnouncement] = useState('');
  // A saved position stops being pending once the file has it (or the story is gone).
  useEffect(() => {
    const pending = pendingPositions.current;
    let changed = false;
    for (const [itemId, position] of pending) {
      const item = collection.items.find((entry) => entry.id === itemId);
      if (!item || samePosition(item.position, position)) {
        pending.delete(itemId);
        changed = true;
      }
    }
    if (changed) bumpPending();
  }, [collection]);
  useEffect(() => () => cancelAnimationFrame(sizeFrame.current ?? 0), []);
  const sizeOf = (item: StoryItem): Size => {
    const measured = sizes.get(item.id);
    if (measured) return measured;
    const group = modeFrames.get(item.id);
    if (group) {
      const width = group.reduce((sum, entry) => sum + entry.frame.width + FRAME_BORDER, 0);
      return { width: width + MODE_GAP * (group.length - 1), height: ESTIMATED_HEIGHT + 28 };
    }
    return {
      width: (temporary.widths.get(item.id) ?? frames.get(item.id)?.width ?? COLUMN_WIDTH) + FRAME_BORDER,
      height: ESTIMATED_HEIGHT,
    };
  };
  const settledOf = (item: StoryItem): Position | undefined => pendingPositions.current.get(item.id) ?? item.position;
  const made = autoPositions(items.map((item) => ({ id: item.id, position: settledOf(item), size: sizeOf(item) })));
  const previousPositions = useRef(new Map<string, Position>());
  const positions = new Map<string, Position>();
  for (const item of items) {
    const next = (drag?.itemId === item.id ? drag.position : undefined) ??
      settledOf(item) ??
      made.get(item.id) ?? { x: 0, y: 0 };
    const previous = previousPositions.current.get(item.id);
    positions.set(item.id, previous && samePosition(previous, next) ? previous : next);
  }
  previousPositions.current = positions;
  const canvasBoxes = () => items.map((item) => ({ id: item.id, ...positions.get(item.id)!, ...sizeOf(item) }));
  const canvasLayout = useRef({ boxes: canvasBoxes });
  canvasLayout.current = { boxes: canvasBoxes };
  const canvasBounds = useCallback(() => boundsOf(canvasLayout.current.boxes()), []);
  const canvasOrder = useCallback(() => readingOrder(canvasLayout.current.boxes()), []);

  // The manager hides Storybook's own zoom while the canvas view (with its own zoom) is shown.
  useEffect(() => {
    emitCanvasView(channel, { collectionId: collection.id, active: onCanvas });
    return () => emitCanvasView(channel, { collectionId: collection.id, active: false });
  }, [channel, collection.id, onCanvas]);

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

  // A toolbar choice (even the checked one) reaches every story, in one write: it sets the collection
  // viewport and clears each story's own viewport in this collection. Only a viewport set in a story
  // file still wins. It also resets temporary widths, so the choice always visibly takes effect.
  const changeViewport = (choice: ViewportChoice | null) => {
    temporary.clear();
    apply((current) => clearStoryItemViewports(setCollectionViewport(current, choice)));
    requestCollection(channel, 'setViewport', { id: collection.id, viewport: choice, applyToAll: true }).catch(
      (error) => fail("Couldn't change the viewport", error),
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

  /**
   * Saves canvas positions: the ones given and, the first time the layout is edited, every made-up
   * position as it is shown, all in one write, so placing one story never moves the others.
   */
  const savePositions = (changes: ReadonlyMap<string, Position>) => {
    const all = new Map<string, Position>();
    for (const item of items) {
      if (!settledOf(item)) all.set(item.id, made.get(item.id)!);
    }
    for (const [itemId, position] of changes) all.set(itemId, roundPosition(position));
    if (all.size === 0) return Promise.resolve();
    for (const [itemId, position] of all) pendingPositions.current.set(itemId, position);
    bumpPending();
    return requestCollection(channel, 'setItemPositions', {
      collectionId: collection.id,
      positions: [...all].map(([itemId, position]) => ({ itemId, position })),
    }).catch((error) => {
      for (const itemId of all.keys()) pendingPositions.current.delete(itemId);
      bumpPending();
      fail("Couldn't move the story", error);
    });
  };

  const dropOnCanvas = async (storyId: string, client: Point) => {
    if (isCollectionStoryId(storyId)) {
      setNotice({ tone: 'error', message: "A collection can't be added to a collection. Drag a story instead." });
      return;
    }
    const world = canvasRef.current?.worldAt(client) ?? { x: 0, y: 0 };
    const position = roundPosition({ x: world.x - DROP_OFFSET.x, y: world.y - DROP_OFFSET.y });
    await savePositions(new Map());
    try {
      await requestCollection(channel, 'addItems', { collectionId: collection.id, items: [{ storyId, position }] });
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
    setLive: (key, next) => setLive((current) => ({ ...current, [key]: next })),
    setViewport: (itemId, choice) => {
      temporary.set(itemId, null);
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
    pressHeader: (itemId, event) => {
      const start = positions.get(itemId);
      if (!start) return;
      const element = event.currentTarget;
      const scale = canvasRef.current?.zoom() ?? 1;
      const origin = { x: event.clientX, y: event.clientY };
      let moved = false;
      let position = start;
      element.setPointerCapture(event.pointerId);
      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== event.pointerId) return;
        const dx = move.clientX - origin.x;
        const dy = move.clientY - origin.y;
        if (!moved && Math.hypot(dx, dy) < MOVE_THRESHOLD) return;
        moved = true;
        position = { x: start.x + dx / scale, y: start.y + dy / scale };
        setDrag({ itemId, position });
      };
      const onEnd = (end: PointerEvent) => {
        if (end.pointerId !== event.pointerId) return;
        element.removeEventListener('pointermove', onMove);
        element.removeEventListener('pointerup', onEnd);
        element.removeEventListener('pointercancel', onEnd);
        if (!moved) return;
        // A move is not a click: the title (a link) must not open the story.
        const swallow = (click: MouseEvent) => {
          click.preventDefault();
          click.stopPropagation();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
        if (end.type === 'pointerup') void savePositions(new Map([[itemId, position]]));
        setDrag(null);
      };
      element.addEventListener('pointermove', onMove);
      element.addEventListener('pointerup', onEnd);
      element.addEventListener('pointercancel', onEnd);
    },
    nudge: (itemId, by) => {
      const start = positions.get(itemId);
      const item = byId.get(itemId)?.item;
      if (!start || !item) return;
      const next = roundPosition({ x: start.x + by.x, y: start.y + by.y });
      void savePositions(new Map([[itemId, next]]));
      setAnnouncement(`${storyFrameTitles(item.storyId).short} moved to x ${next.x}, y ${next.y}`);
      // Keep it in view (the canvas pans; the page never scrolls), once it has been drawn there.
      requestAnimationFrame(() => {
        const element = pageRef.current?.querySelector(`[data-colab-item="${CSS.escape(itemId)}"]`);
        if (element) canvasRef.current?.reveal(element.getBoundingClientRect());
      });
    },
    measure: (itemId, size) => {
      const current = measuredSizes.current.get(itemId);
      if (current && current.width === size.width && current.height === size.height) return;
      measuredSizes.current.set(itemId, size);
      if (sizeFrame.current !== undefined) return;
      sizeFrame.current = requestAnimationFrame(() => {
        sizeFrame.current = undefined;
        setSizes(new Map(measuredSizes.current));
      });
    },
    zoom: () => canvasRef.current?.zoom() ?? 1,
    setResizing,
    setTemporaryWidth: temporary.set,
  };

  // Drops: stories from the sidebar (a copy) and frames being reordered (a move), anywhere on the page.
  const latest = useRef({ view, items, draggedItem, addStory, move, dropOnCanvas });
  latest.current = { view, items, draggedItem, addStory, move, dropOnCanvas };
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
        if (!storyId) return;
        // On the canvas a story lands where it is dropped, at the end of the list.
        if (latest.current.view === 'canvas' && latest.current.items.length > 0) {
          void latest.current.dropOnCanvas(storyId, { x: event.clientX, y: event.clientY });
        } else {
          void latest.current.addStory(storyId, index);
        }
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
  // Each item's shown modes, by name (empty: the story is one frame); threads go on their mode's frame.
  const shownModeNames = useMemo(
    () => new Map(items.map((item) => [item.id, modeFrames.get(item.id)?.map((entry) => entry.mode.name) ?? []])),
    [items, modeFrames],
  );
  const openAnchor = openId ? threadState.threads.find((thread) => thread.id === openId)?.anchor : undefined;
  // The open thread's frame: its item and, for a story in its modes, the mode. None when the thread
  // is not on the page (its story was removed, or its mode is not shown).
  const openFrame =
    openAnchor && openAnchor.type !== 'collection' && byId.has(openAnchor.itemId)
      ? threadFrameMode(openAnchor, shownModeNames.get(openAnchor.itemId) ?? [])
      : false;
  const openItem = openAnchor && openAnchor.type !== 'collection' && openFrame !== false ? openAnchor.itemId : null;
  const openMode = openFrame === false ? undefined : openFrame;

  // Jumping to a thread: its story (its mode's frame, for a story in its modes) scrolls into view (and
  // so loads); its frame then brings the pin into view (`FrameComments`). A thread without a frame on
  // the page has nothing to show.
  useEffect(() => {
    if (!reveal) return;
    if (reveal.id !== openId) return revealed(reveal.n);
    const frameOf = (root: ParentNode | null | undefined) => {
      const item = openItem ? root?.querySelector<HTMLElement>(`[data-colab-item="${CSS.escape(openItem)}"]`) : null;
      if (!item || openMode === undefined) return item;
      return item.querySelector<HTMLElement>(`[data-colab-mode="${CSS.escape(openMode)}"]`) ?? item;
    };
    if (onCanvas) {
      const story = frameOf(pageRef.current);
      if (!story || !canvasRef.current) return revealed(reveal.n);
      canvasRef.current.reveal(story.getBoundingClientRect());
      return;
    }
    const scroller = scrollerRef.current;
    const element = frameOf(scroller);
    if (!scroller || !element) return revealed(reveal.n);
    scrollIntoScroller(scroller, element.getBoundingClientRect(), GAP);
  }, [reveal, openId, openItem, openMode, revealed, onCanvas]);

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

  const renderItem = (id: string) => {
    const entry = byId.get(id);
    if (!entry) return null;
    const { item, index } = entry;
    const isLast = index === items.length - 1;
    const canvas = view === 'canvas';
    const group = modeFrames.get(id);
    const liveModes = group
      ?.filter((entry) => live[liveKey(id, entry.mode.name)])
      .map((entry) => entry.mode.name)
      .join('\n');
    return (
      <CollectionItem
        key={id}
        item={item}
        order={index}
        position={canvas ? positions.get(id) : undefined}
        moving={canvas && drag?.itemId === id}
        view={view}
        frame={frames.get(id)!}
        temporaryWidth={canvas && !group ? temporary.widths.get(id) : undefined}
        fit={view === 'grid' ? gridFit : undefined}
        modeFrames={group}
        liveModes={liveModes}
        gridColumns={view === 'grid' ? grid.columns : undefined}
        cardWidth={view === 'grid' ? grid.cardWidth : undefined}
        options={options}
        notes={hasNotes}
        live={live[id] ?? false}
        drop={canvas ? undefined : drop === index ? 'before' : isLast && drop === items.length ? 'after' : undefined}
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
  };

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
  } else if (onCanvas) {
    body = null;
  } else {
    body = (
      <List
        data-view={view}
        style={view === 'grid' ? { gridTemplateColumns: `repeat(${grid.columns}, ${grid.cardWidth}px)` } : undefined}
      >
        {contentWidth > 0 && domOrder.map(renderItem)}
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
        modes={anyModes ? { shown: modesShown, onChange: setModesShown } : undefined}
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
            ariaLabel="Viewport for every story"
            fromStoryFile={items.filter((item) => own.get(item.storyId)).length}
            temporary={{ count: temporary.widths.size, onReset: temporary.clear }}
          />
        }
      />
      <Main>
        {onCanvas ? (
          <CanvasSurface
            ref={canvasRef}
            collectionId={collection.id}
            label={`Stories in ${shown.name}, on a canvas. Arrow keys pan, + and − zoom, 0 for 100%, Shift+1 to fit`}
            bounds={canvasBounds}
            readingOrder={canvasOrder}
            interacting={!!drag || resizing || dragging}
            dropActive={drop !== null}
            controls={(zoom) => (
              <CanvasZoomControls
                zoom={zoom}
                onZoomIn={() => canvasRef.current?.zoomIn()}
                onZoomOut={() => canvasRef.current?.zoomOut()}
                onReset={() => canvasRef.current?.resetZoom()}
                onFit={() => canvasRef.current?.fit()}
              />
            )}
          >
            {domOrder.map(renderItem)}
          </CanvasSurface>
        ) : (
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
        )}
        {sidebarOpen && (
          <ThreadSidebar
            threads={threadState.threads}
            items={items}
            shownModes={shownModeNames}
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
      <Announcer aria-live="polite" data-colab-announcer="">
        {announcement}
      </Announcer>
    </Page>
  );
}
