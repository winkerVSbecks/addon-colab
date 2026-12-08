/**
 * The collection page: every story of the collection in its own story frame (`../frame`), at full
 * size, on a canvas that pans and zooms (`../canvas/CanvasSurface`). Each story sits at its
 * `position` from the file; one without a position is laid out automatically, below the placed ones,
 * in the file's arrangement (`view`: Grid, Rows or Columns; `autoPositions`). Those made-up positions
 * are only written once the layout is first edited (a story moved or dropped), all in the same write,
 * so nothing jumps. Nothing is written by opening, panning or zooming.
 *
 * The toolbar's Arrange menu (`ArrangeMenu`) moves every story into an arrangement once: it saves the
 * arrangement and removes every position in one write (`setView` with `arrange`), and zooms to fit.
 * It is not a mode: any story can be dragged anywhere afterwards, and the first move saves every
 * other story where it is shown.
 *
 * A story is moved by dragging its title bar (or its grip; Shift: along one axis, `../canvas/axis-lock`),
 * or with the arrow keys on its grip (Shift: larger steps). Its width handle tries it at another width (`../canvas/WidthHandle`): a temporary
 * width in this browser tab only (`../canvas/temporary-widths`), never saved, marked in its title bar
 * with a reset button. Choosing a viewport in a menu is how a width is saved, and clears the temporary
 * width ("Apply to all stories": every story's).
 *
 * Its height handle on the bottom edge (`../canvas/HeightHandle`) sets its height, and that is saved
 * (the story item's `height`, as a move saves its `position`); the story scrolls inside it. Without
 * one it is as tall as it renders; double-click the handle (or Home on it) to go back to that. The
 * corner handle (`../canvas/CornerHandle`) does both at once: a temporary width and a saved height.
 *
 * Viewports (`src/viewports.ts`): a story renders at, in order, its temporary width, its per-story
 * viewport (frame header menu), its own Storybook viewport, the collection-wide one ("Apply to all
 * stories" in any frame's menu), else `STORY_WIDTH`. A frame loads with the matching viewport global
 * in its URL, so only frames whose viewport changes reload.
 *
 * Comments (`../comments`): the toolbar's Comments button (or `C`) turns commenting on and off.
 * On, the thread sidebar on the right (`ThreadSidebar`) is shown and a press on any story starts a
 * thread on the element under the pointer, or on the story as a whole; off, both go (the sidebar's
 * close button does the same). Each frame shows its open threads as pins and their count in its
 * header. The sidebar lists every thread, jumps to one (fitting its story in view, which loads it,
 * then its pin) and shows its conversation; a pin opens its thread there too, turning commenting on.
 * J and K open the next and previous open thread; Escape closes the conversation, then leaves
 * commenting. Thread state lives in `useThreads`.
 *
 * Selecting (`../../frame-selection`): a press on a story's title bar selects it, as in design tools
 * (Enter on its title too); a press on the canvas background or Escape clears the selection. The
 * selected story is outlined and its header controls stay shown (otherwise they show only on hover or
 * focus), and Delete or Backspace removes it (with Undo; not on a read-only page). The selection is in the manager's URL
 * (`frame`), so it can be linked and comes back on reload. A double click on a title, or a frame's
 * Open button, opens the story in Storybook; the manager then offers "Back to <collection>".
 *
 * Stories are added by dragging them from Storybook's sidebar onto the canvas (they land where they
 * are dropped) or with "Add to collection" in the manager toolbar, and removed from a frame's header
 * (with Undo). Every change is saved through the collection channel; the page shows it at once and
 * then follows the store's change event, which is also how changes made by an agent or another tab
 * arrive.
 *
 * Cmd/Ctrl+Z undoes and Shift+Cmd/Ctrl+Z (or Ctrl+Y) redoes the changes made on this page: moves,
 * widths tried, viewports chosen ("Apply to all stories" too), Arrange layouts and removed stories
 * (`undo-history`, `layout-undo`). Not while typing in a field, which has its own undo.
 *
 * `readOnly` (a static build, where there is no collection server): the stories can be panned, zoomed,
 * viewed and opened, and threads read, but nothing is saved, so the controls that would save (moving,
 * width handles, viewport menus, Arrange, removing, dropping stories, the collection menu, starting,
 * answering, resolving and reopening threads) are not shown, and nothing is sent to the channel.
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';

import { EmptyTabContent } from 'storybook/internal/components';
import { DragIcon } from '@storybook/icons';
import { styled, useTheme } from 'storybook/theming/emotion';

import { STORY_DRAG_EVENT, STORY_DRAG_TYPE } from '../../constants';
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
  type Position,
  type StoryItem,
  type Thread,
  type ViewportChoice,
  arrangeCollection,
  samePosition,
  removeStoryItem,
  setCollectionViewport,
  clearStoryItemViewports,
  setStoryItemHeight,
  setStoryItemPositions,
  setStoryItemViewport,
} from '../../collection-file';
import { type ChannelLike, requestCollection } from '../../channel';
import {
  FRAME_SELECTED,
  FRAME_SELECTION,
  FRAME_SELECTION_REQUEST,
  type FrameSelection,
  OPEN_FROM_COLLECTION,
  type OpenFromCollection,
} from '../../frame-selection';
import { type CanvasHandle, CanvasSurface } from '../canvas/CanvasSurface';
import { CanvasBackgroundMenu } from '../canvas/CanvasBackgroundMenu';
import { CanvasZoomControls } from '../canvas/CanvasZoomControls';
import { useCanvasBackground } from '../canvas/canvas-background';
import { TemporaryWidth } from '../canvas/TemporaryWidth';
import { SnapGuides } from '../canvas/SnapGuides';
import { WidthHandle } from '../canvas/WidthHandle';
import { HeightHandle } from '../canvas/HeightHandle';
import { CornerHandle } from '../canvas/CornerHandle';
import { lockToAxis } from '../canvas/axis-lock';
import { type SnapGuide, snapRect } from '../canvas/canvas-snapping';
import {
  type TemporaryWidths,
  clearedByViewportChange,
  useTemporaryWidths,
  withTemporaryWidth,
} from '../canvas/temporary-widths';
import {
  type Arrangement,
  type Point,
  type Rect,
  type Size,
  arrangementOf,
  autoPositions,
  boundsOf,
  nudgeFor,
  parseStoredViewport,
  readingOrder,
  roundPosition,
  viewportStorageKey,
} from '../canvas/canvas-geometry';
import { type Reflow, reflowStep } from '../canvas/reflow';
import { PageNotice, type PageNoticeContent } from './PageNotice';
import { type FrameCommentActions, FrameComments, ThreadCount } from '../comments/FrameComments';
import { ThreadSidebar } from '../comments/ThreadSidebar';
import { openThreadOrder, stepThread } from '../comments/thread-list';
import { type Draft, isTyping, useCommentModeKeys, useThreads } from '../comments/use-threads';
import { isCollectionParked, onCollectionShown } from '../parked';
import { StoryFrame, storyBodyHeight, storyFrameTitles } from '../frame/StoryFrame';
import { CollectionNameMenu } from './CollectionNameMenu';
import { CollectionToolbar } from './CollectionToolbar';
import { AUTO, ViewportMenu } from './ViewportMenu';
import { rendersEverywhere, viewportToApply } from './apply-viewport';
import { useStoryViewports } from './use-story-viewports';
import { type CollectionGlobals, frameGlobalsParam, toolbarGlobals } from './globals';
import {
  type LayoutSnapshot,
  applyLayoutChange,
  layoutRequests,
  mergeLayoutChange,
  snapshotLayout,
} from './layout-undo';
import { type UndoEntry, UndoHistory, historyKey, isEditing } from './undo-history';
import { ARRANGEMENT_LABELS } from './ArrangeMenu';
import type { ViewportConfig } from './viewport-config';
import { FRAME_BORDER, STORY_WIDTH } from './collection-layout';

/** A story's height before it is measured (header and an empty body). */
const ESTIMATED_HEIGHT = 200;
/**
 * How long after a viewport is chosen (for one story, or "Apply to all stories") stories are moved out
 * of each other's way as they take their new sizes (they reload, so their heights settle a moment
 * after their widths).
 */
const REFLOW_WINDOW = 30_000;
/** A press on a title bar becomes a move once the pointer has gone this far (screen px). */
const MOVE_THRESHOLD = 3;
/** A story dropped from the sidebar has its title bar under the pointer. */
const DROP_OFFSET = { x: 24, y: 16 };
/** Presses on these parts of a title bar are theirs, not a move. */
const HEADER_CONTROLS =
  'button:not([data-colab-item-grip]), input, select, textarea, [role="switch"], [role="menu"], [data-colab-viewport-trigger]';

interface CollectionPageProps {
  collection: CollectionFile;
  channel: ChannelLike;
  /** The project's Storybook viewport configuration; Storybook's defaults when absent. */
  viewports?: ViewportConfig;
  /** Shows the collection without saving anything (a static build). */
  readOnly?: boolean;
  /** Storybook's globals; the toolbar offers the project's toolbar globals and every frame loads with them. */
  globals?: CollectionGlobals;
  /** Sets one global for the whole Storybook (every frame then reloads with it). */
  onGlobalChange?: (id: string, value: string | undefined) => void;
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

/** A story, placed at its position; the title bar moves it (its buttons and switch keep working). */
const Item = styled.div(({ theme }) => ({
  position: 'absolute',
  width: 'max-content',
  cursor: 'default',
  '&:focus-within, &[data-selected]': { zIndex: 1 },
  '&[data-moving]': { zIndex: 2 },
  '& [data-story-frame] > header': { cursor: 'move', userSelect: 'none' },
  '& [data-story-frame] > header button': { cursor: 'pointer' },
  '& [data-story-frame-title]': { cursor: 'move', WebkitUserDrag: 'none' },
  '&[data-moving] [data-story-frame]': {
    boxShadow: `0 0 0 2px ${theme.color.secondary}, 0 8px 24px rgba(0, 0, 0, 0.18)`,
  },
  '&[data-read-only] [data-story-frame] > header, &[data-read-only] [data-story-frame-title]': { cursor: 'default' },
}));

/** The viewport a story renders at, in its header, where an editable page has the viewport menu. */
const ViewportLabel = styled.span(({ theme }) => ({
  flex: 'none',
  fontSize: theme.typography.size.s1,
  color: theme.textMutedColor,
  whiteSpace: 'nowrap',
}));

/** Holds a header control that shows only on hover, selection or focus (see `StoryFrameView`). */
const HoverOnly = styled.span({ display: 'inline-flex', alignItems: 'center' });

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
  cursor: 'move',
  '&:hover': { color: theme.color.defaultText, background: theme.background.hoverable },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -2 },
}));

/** The empty collection's message, over the canvas (presses and drops go through to it). */
const Message = styled.div({
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  pointerEvents: 'none',
  '& > div': { background: 'transparent' },
});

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

function carries(event: DragEvent, type: string): boolean {
  return !!event.dataTransfer && [...event.dataTransfer.types].includes(type);
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The layout as shown: the collection (positions not yet back from the store included) and the temporary widths. */
interface Layout {
  collection: CollectionFile;
  widths: TemporaryWidths;
}

/** A layout change in the undo history: the layout before and after it. */
interface LayoutEntry extends UndoEntry {
  from: LayoutSnapshot;
  to: LayoutSnapshot;
  /** Changes with the same key in quick succession are one entry (arrow-key steps of one story). */
  merge?: string;
  at: number;
}

/** Arrow-key steps of a story this close together are undone together. */
const MERGE_MS = 1000;

/** Runs one store write; `layoutRequests` gives the operation and its arguments together. */
const send = requestCollection as (channel: ChannelLike, op: string, args: unknown) => Promise<unknown>;

/** What items call back with; one stable object, so items only re-render when their own props change. */
interface ItemActions {
  remove: (item: StoryItem) => void;
  setLive: (itemId: string, live: boolean) => void;
  setViewport: (itemId: string, viewport: ViewportChoice | null) => void;
  /** Opens the item's story in Storybook. */
  openStory: (item: StoryItem) => void;
  /** Selects an item (`null`: none). */
  select: (itemId: string | null) => void;
  /** A press on the title bar, which may become a move. */
  pressHeader: (itemId: string, event: React.PointerEvent<HTMLElement>) => void;
  /** An arrow key on the grip. */
  nudge: (itemId: string, by: Point) => void;
  /** The story's frame size, whenever it changes. */
  measure: (itemId: string, size: Size) => void;
  /** The current zoom. */
  zoom: () => number;
  /** A width drag in progress. */
  setResizing: (on: boolean) => void;
  /** A story's box and the other stories' boxes, for the width handle to snap to. */
  boxes: (itemId: string) => { own: Rect; others: readonly Rect[] } | undefined;
  /** The guides of a width drag. */
  setResizeGuides: (guides: readonly SnapGuide[]) => void;
  /**
   * Sets a story's size by hand, as one undo step: its temporary width (null: reset, in this tab
   * only), its saved height (null: back to fit), or both from one corner drag. `step`: one of a run
   * of width key presses, which are one undo step together; each drag is its own.
   */
  resize: (itemId: string, change: { width?: number | null; height?: number | null }, step?: boolean) => void;
  /** Gives every story the viewport this story renders at, or (`auto`) no collection viewport. */
  applyViewportToAll: (itemId: string, auto?: boolean) => void;
  /** Resets every story's temporary width. */
  resetTemporaryWidths: () => void;
}

/** How one item's frame is sized and what its header's viewport menu says. */
interface ItemViewport {
  /** Width the story is laid out at. */
  width: number;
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
  /** "Apply to all stories": the viewport this story renders at, and whether every story already does. */
  applyLabel: string;
  appliedEverywhere: boolean;
  /** Whether every story already renders at Auto (no collection viewport). */
  autoEverywhere: boolean;
  /** Stories that set a viewport in their story file (they keep it when one is applied to all). */
  fromStoryFile: number;
}

interface CollectionItemProps {
  item: StoryItem;
  /** Where the story is drawn (its stored, pending, dragged or made-up position). */
  position: Position;
  moving?: boolean;
  selected?: boolean;
  frame: ItemViewport;
  /** The story's temporary width, ahead of every saved viewport. */
  temporaryWidth?: number;
  /** Stories at a temporary width, in this collection. */
  temporaryCount: number;
  options: readonly ViewportOption[];
  live: boolean;
  /** The page's globals for the frame's URL (`frameGlobalsParam`). */
  globals: string;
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
  readOnly: boolean;
}

/** Whether two frames have the same values (an `ItemViewport` holds only primitives). */
function sameItemViewport(a: ItemViewport, b: ItemViewport): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof ItemViewport>;
  return [...keys].every((key) => a[key] === b[key]);
}

const CollectionItem = memo(function CollectionItem({
  item,
  position,
  moving = false,
  selected = false,
  frame,
  temporaryWidth,
  temporaryCount,
  options,
  live,
  globals,
  actions,
  threads,
  commentMode,
  draft,
  openThread,
  reveal,
  commentActions,
  readOnly,
}: CollectionItemProps) {
  const titles = storyFrameTitles(item.storyId);
  const title = titles.full;
  const openCount = threads?.filter((thread) => thread.status === 'open').length ?? 0;
  const ref = useRef<HTMLDivElement>(null);
  // The width the width handle is showing while it is dragged or stepped.
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const width = temporaryWidth ?? frame.width;
  // The height the height or corner handle is showing, and the story's own rendered height.
  const [previewHeight, setPreviewHeight] = useState<number | null>(null);
  const [natural, setNatural] = useState<number | undefined>(undefined);
  const height = storyBodyHeight(item.height, natural);
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const report = () =>
      actions.current?.measure(item.id, { width: element.offsetWidth, height: element.offsetHeight });
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [item.id, actions]);
  return (
    <Item
      ref={ref}
      data-colab-item={item.id}
      data-colab-item-story={item.storyId}
      data-moving={moving ? '' : undefined}
      data-read-only={readOnly ? '' : undefined}
      data-selected={selected ? '' : undefined}
      data-colab-position={`${position.x},${position.y}`}
      style={{ left: position.x, top: position.y }}
      onPointerDown={(event) => {
        if (readOnly || event.button !== 0) return;
        const target = event.target as Element;
        if (!target.closest('[data-story-frame] > header') || target.closest(HEADER_CONTROLS)) return;
        actions.current?.select(item.id);
        actions.current?.pressHeader(item.id, event);
      }}
    >
      <StoryFrame
        storyId={item.storyId}
        width={previewWidth ?? width}
        height={previewHeight ?? item.height}
        onMeasure={setNatural}
        viewport={frame.global}
        globals={globals}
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
            mode={commentMode && !readOnly}
            draft={draft}
            openId={openThread}
            reveal={reveal}
            actions={commentActions}
          />
        )}
        headerActions={
          <>
            <ThreadCount count={openCount} />
            {temporaryWidth !== undefined && (
              <TemporaryWidth
                width={temporaryWidth}
                options={options}
                title={title}
                onReset={() => actions.current?.resize(item.id, { width: null })}
              />
            )}
            {readOnly ? (
              frame.label && (
                <ViewportLabel data-colab-viewport-label="" title={`Viewport: ${frame.label}`}>
                  {frame.label}
                </ViewportLabel>
              )
            ) : (
              <HoverOnly data-story-frame-hover-only="">
                <ViewportMenu
                  options={options}
                  value={item.viewport}
                  onChange={(choice) => actions.current?.setViewport(item.id, choice)}
                  defaultLabel={frame.defaultLabel}
                  defaultHint={frame.defaultHint}
                  own={item.viewport ? frame.label : undefined}
                  label={frame.label}
                  type={frame.type}
                  ariaLabel={`Viewport for ${title}`}
                  applyToAll={{
                    label: frame.applyLabel,
                    done: frame.appliedEverywhere && temporaryCount === 0,
                    fromStoryFile: frame.fromStoryFile,
                    onApply: () => actions.current?.applyViewportToAll(item.id),
                    auto: {
                      hint: `${STORY_WIDTH} wide`,
                      done: frame.autoEverywhere && temporaryCount === 0,
                      onApply: () => actions.current?.applyViewportToAll(item.id, true),
                    },
                  }}
                  temporary={{ count: temporaryCount, onReset: () => actions.current?.resetTemporaryWidths() }}
                />
              </HoverOnly>
            )}
          </>
        }
        note={item.note}
        live={live}
        onLiveChange={(next) => actions.current?.setLive(item.id, next)}
        onRemove={readOnly ? undefined : () => actions.current?.remove(item)}
        onOpenStory={() => actions.current?.openStory(item)}
        onSelect={() => actions.current?.select(item.id)}
        selected={selected}
        controls="hover"
        headerStart={
          !readOnly && (
            <Grip
              type="button"
              aria-label={`Move ${title}. Drag its title bar, or press the arrow keys (Shift for larger steps)`}
              aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown"
              title="Drag to move, or press the arrow keys"
              data-colab-item-grip=""
              data-story-frame-hover-only=""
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
          )
        }
      />
      {!readOnly && (
        <>
          <WidthHandle
            width={width}
            options={options}
            title={title}
            zoom={() => actions.current?.zoom() ?? 1}
            onPreview={setPreviewWidth}
            // Back at its saved width, the story has no temporary width.
            onCommit={(next, step) =>
              actions.current?.resize(item.id, { width: next === frame.width ? null : next }, step)
            }
            onDragging={(on) => actions.current?.setResizing(on)}
            boxes={() => actions.current?.boxes(item.id)}
            onGuides={(guides) => actions.current?.setResizeGuides(guides)}
          />
          <HeightHandle
            height={height}
            natural={natural}
            saved={item.height !== undefined}
            title={title}
            zoom={() => actions.current?.zoom() ?? 1}
            onPreview={setPreviewHeight}
            onCommit={(next) => actions.current?.resize(item.id, { height: next })}
            onDragging={(on) => actions.current?.setResizing(on)}
            boxes={() => actions.current?.boxes(item.id)}
            onGuides={(guides) => actions.current?.setResizeGuides(guides)}
          />
          <CornerHandle
            width={width}
            height={height}
            natural={natural}
            options={options}
            zoom={() => actions.current?.zoom() ?? 1}
            onPreview={(size) => {
              setPreviewWidth(size?.width ?? null);
              setPreviewHeight(size?.height ?? null);
            }}
            // One drag, one undo step: the width and the height together.
            onCommit={(next) =>
              actions.current?.resize(item.id, {
                ...('width' in next ? { width: next.width === frame.width ? null : next.width } : {}),
                ...('height' in next ? { height: next.height } : {}),
              })
            }
            onDragging={(on) => actions.current?.setResizing(on)}
            boxes={() => actions.current?.boxes(item.id)}
            onGuides={(guides) => actions.current?.setResizeGuides(guides)}
          />
        </>
      )}
    </Item>
  );
});

export function CollectionPage({
  collection,
  channel,
  viewports,
  readOnly = false,
  globals,
  onGlobalChange,
}: CollectionPageProps) {
  // Changes this page made, shown until the store's change event brings the collection back.
  const [optimistic, setOptimistic] = useState<{ base: CollectionFile; collection: CollectionFile } | null>(null);
  const shown = optimistic && optimistic.base === collection ? optimistic.collection : collection;
  const [live, setLive] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<PageNoticeContent | null>(null);
  const [dropActive, setDropActive] = useState(false);
  // A story drag from the sidebar is under way (the manager says so as it starts, before it reaches
  // the page): every story iframe lets the pointer through until it ends.
  const [storyDrag, setStoryDrag] = useState(false);
  useEffect(() => {
    const follow = (dragging: unknown) => setStoryDrag(dragging === true);
    channel.on(STORY_DRAG_EVENT, follow);
    return () => channel.off(STORY_DRAG_EVENT, follow);
  }, [channel]);

  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<CanvasHandle>(null);
  const [canvasBackground, setCanvasBackground] = useCanvasBackground();
  const theme = useTheme();

  const items = shown.items;
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const domOrder = useStableOrder(ids);
  const byId = useMemo(() => new Map(items.map((item, index) => [item.id, { item, index }])), [items]);

  // Selection: one story, or none. Reported to the manager, which keeps it in the URL.
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId && byId.has(selectedId) ? selectedId : null;
  const select = useCallback(
    (itemId: string | null) => {
      setSelectedId(itemId);
      const selection: FrameSelection = { collectionId: collection.id, itemId };
      channel.emit(FRAME_SELECTED, selection);
    },
    [channel, collection.id],
  );
  // A selected story that leaves the collection (removed here, elsewhere, or by an agent) is no longer selected.
  useEffect(() => {
    if (selectedId && !byId.has(selectedId)) select(null);
  }, [selectedId, byId, select]);
  // The selection to restore (the URL's `frame`, or Back from a story). It is fitted in view once it is
  // drawn, unless this tab already has a view of the canvas (a reload, or Back): that view is kept.
  const revealSelection = useRef<string | null>(null);
  const [keepView] = useState(() => {
    try {
      return !!parseStoredViewport(sessionStorage.getItem(viewportStorageKey(collection.id)));
    } catch {
      return false;
    }
  });
  const selectedNow = useRef(selected);
  selectedNow.current = selected;
  useEffect(() => {
    const onSelection = ({ collectionId, itemId }: FrameSelection) => {
      if (collectionId !== collection.id) return;
      if (!itemId) {
        // Nothing to restore. A page shown again (below) still has its own selection: put it back
        // in the URL, which lost it when the story was opened.
        if (selectedNow.current) select(selectedNow.current);
        return;
      }
      if (!keepView) revealSelection.current = itemId;
      // Reported back, so a selection restored by Back is in the URL too (the manager skips no-ops).
      select(itemId);
    };
    const request = () => channel.emit(FRAME_SELECTION_REQUEST, { collectionId: collection.id });
    channel.on(FRAME_SELECTION, onSelection);
    request();
    // A page kept while a story was shown (`keep-alive.tsx`) is not mounted again when it is shown
    // again, so it asks again: that restores the selection Back brings, and clears the Back target.
    const offShown = onCollectionShown(request);
    return () => {
      channel.off(FRAME_SELECTION, onSelection);
      offShown();
    };
    // `select` changes only with these: asked once per collection, and each time it is shown again.
  }, [channel, collection.id, select, keepView]);

  // Viewports: the project's list, each story's own viewport, and the collection-wide choice.
  // Globals: the toolbar's menus, and the frames' URL parameter (a string, so frames only reload when it changes).
  const toolbar = useMemo(() => toolbarGlobals(globals?.types), [globals?.types]);
  const frameGlobals = useMemo(() => frameGlobalsParam(globals), [globals]);
  const viewportMap = viewports?.options;
  const options = useMemo(() => (viewportMap ? viewportOptions(viewportMap) : DEFAULT_VIEWPORT_OPTIONS), [viewportMap]);
  const storyIds = useMemo(() => items.map((item) => item.storyId), [items]);
  const own = useStoryViewports(storyIds, viewports?.initialGlobal);
  // Canvas: widths tried with the width handle, in this tab only.
  const temporary = useTemporaryWidths(collection.id, ids);
  // A saved viewport always visibly takes effect, whoever saved it (a menu here, another tab, an
  // agent): when the saved collection's viewport or a story's changes, the matching temporary widths
  // go. Before paint, so a story never shows its old temporary width under the new choice.
  // Except an undo that puts back a viewport and the temporary widths it had cleared: those widths
  // are put back again as each of its writes arrives (`keepWidths`), until the last has.
  const savedBefore = useRef(collection);
  const keepWidths = useRef<{ widths: TemporaryWidths; target: CollectionFile } | null>(null);
  const { set: setTemporary, clear: clearTemporary } = temporary;
  useLayoutEffect(() => {
    const before = savedBefore.current;
    savedBefore.current = collection;
    if (before === collection) return;
    const cleared = clearedByViewportChange(before, collection);
    if (cleared === 'all') clearTemporary();
    else for (const itemId of cleared) setTemporary(itemId, null);
    const keep = keepWidths.current;
    if (!keep) return;
    for (const [itemId, width] of keep.widths) {
      if (cleared === 'all' || cleared.includes(itemId)) setTemporary(itemId, width);
    }
    if (layoutRequests(collection, keep.target).length === 0) keepWidths.current = null;
  }, [collection, setTemporary, clearTemporary]);
  // The agent tools check viewport names against the list this page reports.
  useEffect(() => {
    if (readOnly) return;
    requestCollection(channel, 'reportViewportOptions', { options: [...options] }).catch(() => undefined);
  }, [channel, options, readOnly]);
  const typeOf = (key: string | undefined) => options.find((option) => option.key === key)?.type;
  const collectionChoice = shown.viewport;
  // One object per item, and the previous one while its values are the same, so a change to one item
  // (or anything else frameFor reads) only re-renders the items whose frame actually changed.
  const previousFrames = useRef(new Map<string, ItemViewport>());
  const frames = useMemo(() => {
    const next = new Map<string, ItemViewport>();
    const context = { own, collection: collectionChoice, options };
    const fromStoryFile = items.filter((item) => own.get(item.storyId)).length;
    // Stories at the same viewport share the answer.
    const everywhere = new Map<string, boolean>();
    const autoEverywhere = rendersEverywhere(null, items, context);
    everywhere.set('null', autoEverywhere);
    for (const item of items) {
      const choice = viewportToApply(item, context);
      const key = JSON.stringify(choice);
      if (!everywhere.has(key)) everywhere.set(key, rendersEverywhere(choice, items, context));
      const frame = {
        ...frameFor(item),
        applyLabel: choiceViewport(choice ?? undefined, options)?.label ?? AUTO,
        appliedEverywhere: everywhere.get(key)!,
        autoEverywhere,
        fromStoryFile,
      };
      const previous = previousFrames.current.get(item.id);
      next.set(item.id, previous && sameItemViewport(previous, frame) ? previous : frame);
    }
    previousFrames.current = next;
    return next;
    // frameFor reads exactly these.
  }, [items, own, collectionChoice, options]);
  function frameFor(
    item: StoryItem,
  ): Omit<ItemViewport, 'applyLabel' | 'appliedEverywhere' | 'autoEverywhere' | 'fromStoryFile'> {
    const story = own.get(item.storyId);
    const resolved = resolveStoryViewport({
      item: item.viewport,
      story: story ?? undefined,
      collection: collectionChoice,
      options,
    });
    const fallback = resolveStoryViewport({ story: story ?? undefined, collection: collectionChoice, options });
    return {
      width: resolved.width ?? STORY_WIDTH,
      global: resolved.global,
      label: resolved.source === 'view' ? undefined : resolved.label,
      type: resolved.key ? typeOf(resolved.key) : resolved.source === 'view' ? undefined : 'custom',
      defaultLabel: fallback.source === 'story' ? "Use story's viewport" : 'Use collection viewport',
      defaultHint:
        fallback.source === 'story'
          ? `Story file: ${fallback.label}`
          : fallback.source === 'collection'
            ? (fallback.label ?? 'Collection')
            : `Auto: ${STORY_WIDTH}px`,
      pending: story === undefined,
    };
  }

  // Layout. Each story is drawn at, in order: where it is being dragged, a position saved but
  // not yet back from the store, its position in the file, else a made-up one (`autoPositions`).
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size>>(() => new Map());
  const measuredSizes = useRef(new Map<string, Size>());
  const sizeFrame = useRef<number | undefined>(undefined);
  const [drag, setDrag] = useState<{ itemId: string; position: Position; guides: readonly SnapGuide[] } | null>(null);
  const [resizing, setResizing] = useState(false);
  const [resizeGuides, setResizeGuides] = useState<readonly SnapGuide[]>([]);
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
  const sizeOf = (item: StoryItem): Size =>
    sizes.get(item.id) ?? {
      width: (temporary.widths.get(item.id) ?? frames.get(item.id)?.width ?? STORY_WIDTH) + FRAME_BORDER,
      height: ESTIMATED_HEIGHT,
    };
  const settledOf = (item: StoryItem): Position | undefined => pendingPositions.current.get(item.id) ?? item.position;
  const made = autoPositions(
    items.map((item) => ({ id: item.id, position: settledOf(item), size: sizeOf(item) })),
    arrangementOf(shown.view),
  );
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
  // Stories as they were before a viewport change, while they are still being moved apart (`reflow`).
  const reflow = useRef<Reflow | null>(null);
  // Before a saved viewport changes a story's width: remember where every story is now. Not needed
  // while no story is placed: the automatic layout already makes room.
  const startReflow = () => {
    // Read-only pages save nothing (and show no viewport menus to start one from).
    reflow.current =
      !readOnly && items.some((item) => settledOf(item))
        ? { before: canvasBoxes(), until: Date.now() + REFLOW_WINDOW }
        : null;
  };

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

  // Undo and redo (`undo-history`). A layout change is kept as the layout before and after it
  // (`layout-undo`); undoing it sets back only what it changed, and redoing it sets that again.
  const history = useRef(new UndoHistory());
  useEffect(() => history.current.clear(), [collection.id]);
  const titleOf = (itemId: string) => {
    const item = byId.get(itemId)?.item;
    return item ? storyFrameTitles(item.storyId).short : 'story';
  };
  const layoutNow = (): Layout => ({
    collection: {
      ...shown,
      items: shown.items.map((item) => {
        const pending = pendingPositions.current.get(item.id);
        return pending && !samePosition(pending, item.position) ? { ...item, position: pending } : item;
      }),
    },
    widths: temporary.widths,
  });
  const restoreLayout = (from: LayoutSnapshot, to: LayoutSnapshot) => {
    // An undo or redo puts the stories exactly where the entry has them: a reflow still running
    // (after a viewport change) must not move them again.
    reflow.current = null;
    const current = layoutNow();
    const next = applyLayoutChange(current, from, to);
    const was = new Map(current.collection.items.map((item) => [item.id, item.position]));
    for (const item of next.collection.items) {
      if (samePosition(was.get(item.id), item.position)) continue;
      if (item.position) pendingPositions.current.set(item.id, item.position);
      else pendingPositions.current.delete(item.id);
    }
    bumpPending();
    for (const itemId of new Set([...current.widths.keys(), ...next.widths.keys()])) {
      const width = next.widths.get(itemId);
      if (current.widths.get(itemId) !== width) temporary.set(itemId, width ?? null);
    }
    apply(() => next.collection);
    const requests = layoutRequests(current.collection, next.collection);
    keepWidths.current = next.widths.size && requests.length ? { widths: next.widths, target: next.collection } : null;
    (async () => {
      for (const request of requests) await send(channel, request.op, request.args);
    })().catch((error) => {
      keepWidths.current = null;
      fail("Couldn't undo the change", error);
    });
  };
  const restore = useRef(restoreLayout);
  restore.current = restoreLayout;
  /** Folds a later change into an entry, so one undo sets back both (`mergeLayoutChange`). */
  const foldInto = (entry: LayoutEntry, before: Layout, after: Layout) => {
    entry.to = mergeLayoutChange(
      entry.to,
      snapshotLayout(before.collection, before.widths),
      snapshotLayout(after.collection, after.widths),
    );
  };
  /**
   * Records a layout change made on this page, from the layout before it to the one after, and returns
   * its entry. With `merge`, a change with the same key right after the last one (arrow-key steps of
   * one story, the width and height of one corner drag) is folded into it.
   */
  const recordLayout = (label: string, before: Layout, after: Layout, merge?: string): LayoutEntry => {
    keepWidths.current = null;
    const last = history.current.last as LayoutEntry | undefined;
    const now = Date.now();
    if (merge && last?.merge === merge && now - last.at < MERGE_MS) {
      foldInto(last, before, after);
      last.at = now;
      return last;
    }
    const entry: LayoutEntry = {
      label,
      from: snapshotLayout(before.collection, before.widths),
      to: snapshotLayout(after.collection, after.widths),
      merge,
      at: now,
      undo: () => restore.current(entry.to, entry.from),
      redo: () => restore.current(entry.from, entry.to),
    };
    history.current.push(entry);
    return entry;
  };
  // The entry of the viewport change a running reflow belongs to: the moves it makes are folded into
  // it, so undoing the viewport change also puts back the stories it moved.
  const reflowEntry = useRef<{ reflow: Reflow; entry: LayoutEntry } | null>(null);
  const startReflowFor = (entry: LayoutEntry) => {
    reflowEntry.current = reflow.current ? { reflow: reflow.current, entry } : null;
  };

  // "Apply to all stories" in a story's menu reaches every story, in one write: it sets the collection
  // viewport and clears each story's own viewport in this collection. Only a viewport set in a story
  // file still wins. It also resets temporary widths, so the choice always visibly takes effect.
  const applyViewportToAll = (choice: ViewportChoice | null) => {
    startReflow();
    const before = layoutNow();
    startReflowFor(
      recordLayout('Apply to all stories', before, {
        collection: clearStoryItemViewports(setCollectionViewport(before.collection, choice)),
        widths: new Map(),
      }),
    );
    temporary.clear();
    apply((current) => clearStoryItemViewports(setCollectionViewport(current, choice)));
    requestCollection(channel, 'setViewport', { id: collection.id, viewport: choice, applyToAll: true }).catch(
      (error) => fail("Couldn't change the viewport", error),
    );
  };

  // Arrange: every story into the arrangement in its current reading order (the positions as shown,
  // made-up ones included), in one write (the list reordered, the arrangement saved, every position
  // removed), then zoom to fit once it is laid out (`fitPending`).
  const fitPending = useRef(false);
  const arrange = (arrangement: Arrangement) => {
    reflow.current = null;
    const order = readingOrder(canvasBoxes());
    const before = layoutNow();
    recordLayout(`Arrange as ${ARRANGEMENT_LABELS[arrangement]}`, before, {
      collection: arrangeCollection(before.collection, arrangement, order),
      widths: before.widths,
    });
    pendingPositions.current.clear();
    bumpPending();
    fitPending.current = true;
    apply((current) => arrangeCollection(current, arrangement, order));
    requestCollection(channel, 'setView', { id: collection.id, view: arrangement, arrange: true, order }).catch(
      (error) => fail("Couldn't arrange the stories", error),
    );
  };
  useLayoutEffect(() => {
    if (!fitPending.current) return;
    fitPending.current = false;
    canvasRef.current?.fit();
  });

  /**
   * Saves canvas positions: the ones given and, the first time the layout is edited, every made-up
   * position as it is shown, all in one write, so placing one story never moves the others. A move by
   * the person (not `fromReflow`) ends any reflow: from then on, where they put the stories wins. With
   * `undo`, the change can be undone (its label, and a key that merges quick repeats into one).
   */
  const savePositions = (
    changes: ReadonlyMap<string, Position>,
    { fromReflow = false, undo }: { fromReflow?: boolean; undo?: { label: string; merge?: string } } = {},
  ) => {
    if (!fromReflow) reflow.current = null;
    const all = new Map<string, Position>();
    for (const item of items) {
      if (!settledOf(item)) all.set(item.id, made.get(item.id)!);
    }
    for (const [itemId, position] of changes) all.set(itemId, roundPosition(position));
    if (all.size === 0) return Promise.resolve();
    const folding = fromReflow && reflowEntry.current?.reflow === reflow.current ? reflowEntry.current : null;
    if (undo || folding) {
      const before = layoutNow();
      const after = { ...before, collection: setStoryItemPositions(before.collection, all) };
      if (folding) foldInto(folding.entry, before, after);
      else if (undo) recordLayout(undo.label, before, after, undo.merge);
    }
    for (const [itemId, position] of all) pendingPositions.current.set(itemId, position);
    bumpPending();
    return requestCollection(channel, 'setItemPositions', {
      collectionId: collection.id,
      positions: [...all].map(([itemId, position]) => ({ itemId, position })),
    }).catch((error) => {
      reflow.current = null;
      for (const itemId of all.keys()) pendingPositions.current.delete(itemId);
      bumpPending();
      fail("Couldn't move the story", error);
    });
  };

  // After a viewport is chosen (one story's, or "Apply to all stories"), each time the stories' sizes
  // change (widths at once, heights as they reload), move them so none overlaps another, from where
  // they were before the change (`reflowPositions`), and save the stories that move. Recomputing from
  // the same starting point each time means a story pushed for a size it had only while loading goes
  // back once it settles.
  // Nothing moves while a story is being moved or resized; a resize ends the reflow (`setResizing`).
  useEffect(() => {
    if (!reflow.current) return;
    const { changes, done } = reflowStep(reflow.current, {
      boxes: canvasBoxes(),
      shown: positions,
      busy: drag !== null || resizing,
      now: Date.now(),
    });
    if (done) reflow.current = null;
    else if (changes.size > 0) void savePositions(changes, { fromReflow: true });
  });

  const dropStory = async (storyId: string, client: Point) => {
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

  /**
   * A size set by hand: a temporary width (null: reset), a saved height (null: back to fit), or both
   * from one corner drag. One undo entry per drag; a run of width key presses on the same story (`step`,
   * each commits at once) is one too. The height keys already commit once per run (`HeightHandle`).
   * It ends any reflow, as a move does: the other stories stay where they are.
   */
  const resize = (itemId: string, change: { width?: number | null; height?: number | null }, step = false) => {
    reflow.current = null;
    const before = layoutNow();
    const { width, height } = change;
    const widths = width === undefined ? before.widths : withTemporaryWidth(before.widths, itemId, width);
    const savedHeight = before.collection.items.find((item) => item.id === itemId)?.height;
    const heightChanges = height !== undefined && savedHeight !== (height ?? undefined);
    if (widths === before.widths && !heightChanges) return;
    const after = {
      collection: heightChanges ? setStoryItemHeight(before.collection, itemId, height) : before.collection,
      widths,
    };
    recordLayout(`Resize ${titleOf(itemId)}`, before, after, step ? `resize-key:${itemId}` : undefined);
    if (width !== undefined && widths !== before.widths) temporary.set(itemId, width);
    if (heightChanges) {
      apply((current) => setStoryItemHeight(current, itemId, height));
      requestCollection(channel, 'setItemHeight', { collectionId: collection.id, itemId, height }).catch((error) =>
        fail("Couldn't change the story's height", error),
      );
    }
  };

  const actions = useRef<ItemActions | null>(null);
  actions.current = {
    remove: (item) => {
      const title = storyFrameTitles(item.storyId).short;
      apply((current) => removeStoryItem(current, item.id).collection);
      const collectionId = collection.id;
      requestCollection(channel, 'removeItem', { collectionId, itemId: item.id }).then(
        (removed) => {
          let last = removed;
          const entry: UndoEntry = {
            label: `Remove ${title}`,
            undo: () =>
              requestCollection(channel, 'restoreItem', { collectionId, item: last.item, index: last.index }).catch(
                (error) => fail("Couldn't put the story back", error),
              ),
            redo: () => {
              apply((current) => removeStoryItem(current, item.id).collection);
              requestCollection(channel, 'removeItem', { collectionId, itemId: item.id }).then(
                (again) => (last = again),
                (error) => fail("Couldn't remove the story", error),
              );
            },
          };
          history.current.push(entry);
          setNotice({
            tone: 'info',
            message: `Removed ${title}`,
            action: {
              label: 'Undo',
              run: () => {
                setNotice(null);
                history.current.undoEntry(entry);
              },
            },
          });
        },
        (error) => fail("Couldn't remove the story", error),
      );
    },
    setLive: (itemId, next) => setLive((current) => ({ ...current, [itemId]: next })),
    setViewport: (itemId, choice) => {
      startReflow();
      const before = layoutNow();
      startReflowFor(
        recordLayout(`Change the viewport of ${titleOf(itemId)}`, before, {
          collection: setStoryItemViewport(before.collection, itemId, choice),
          widths: withTemporaryWidth(before.widths, itemId, null),
        }),
      );
      temporary.set(itemId, null);
      apply((current) => setStoryItemViewport(current, itemId, choice));
      requestCollection(channel, 'setItemViewport', { collectionId: collection.id, itemId, viewport: choice }).catch(
        (error) => fail("Couldn't change the story's viewport", error),
      );
    },
    openStory: (item) => {
      const open: OpenFromCollection = { collectionId: collection.id, itemId: item.id, storyId: item.storyId };
      channel.emit(OPEN_FROM_COLLECTION, open);
    },
    select: (itemId) => {
      if (itemId === selected) return;
      select(itemId);
      const item = itemId ? byId.get(itemId)?.item : undefined;
      if (item) {
        const keys = readOnly ? 'Escape deselects' : 'Delete removes it, Escape deselects';
        setAnnouncement(`${storyFrameTitles(item.storyId).short} selected. ${keys}`);
      }
    },
    pressHeader: (itemId, event) => {
      const start = positions.get(itemId);
      if (!start) return;
      const element = event.currentTarget;
      const scale = canvasRef.current?.zoom() ?? 1;
      const origin = { x: event.clientX, y: event.clientY };
      // The other stories as they are shown when the drag starts: what the dragged one snaps to.
      const boxes = canvasBoxes();
      const size = boxes.find((box) => box.id === itemId)!;
      const others = boxes.filter((box) => box.id !== itemId);
      let moved = false;
      let position = start;
      let last = { clientX: event.clientX, clientY: event.clientY, altKey: event.altKey, shiftKey: event.shiftKey };
      const view = element.ownerDocument.defaultView ?? window;
      // The pointer is captured only once the press becomes a move: captured, the click would go to
      // this element rather than the title, so a plain click on the title would do nothing.
      // Alt held: no snapping (as on the width handle). Shift held: along one axis only.
      const place = () => {
        const delta = { x: (last.clientX - origin.x) / scale, y: (last.clientY - origin.y) / scale };
        const free = lockToAxis(start, delta, last.shiftKey);
        const snapped = last.altKey
          ? { ...free, guides: [] }
          : snapRect({ x: free.x, y: free.y, width: size.width, height: size.height }, others, {
              zoom: scale,
              axis: free.axis,
            });
        position = { x: snapped.x, y: snapped.y };
        setDrag({ itemId, position, guides: snapped.guides });
      };
      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== event.pointerId) return;
        last = { clientX: move.clientX, clientY: move.clientY, altKey: move.altKey, shiftKey: move.shiftKey };
        if (!moved && Math.hypot(move.clientX - origin.x, move.clientY - origin.y) < MOVE_THRESHOLD) return;
        if (!moved && element.isConnected) element.setPointerCapture(event.pointerId);
        moved = true;
        place();
      };
      const onKey = (key: KeyboardEvent) => {
        if (key.altKey === last.altKey && key.shiftKey === last.shiftKey) return;
        last = { ...last, altKey: key.altKey, shiftKey: key.shiftKey };
        if (moved) place();
      };
      const onEnd = (end: PointerEvent) => {
        if (end.pointerId !== event.pointerId) return;
        view.removeEventListener('pointermove', onMove);
        view.removeEventListener('pointerup', onEnd);
        view.removeEventListener('pointercancel', onEnd);
        view.removeEventListener('keydown', onKey);
        view.removeEventListener('keyup', onKey);
        if (!moved) return;
        // A move is not a click: the title (a link) must not open the story.
        const swallow = (click: MouseEvent) => {
          click.preventDefault();
          click.stopPropagation();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
        if (end.type === 'pointerup')
          void savePositions(new Map([[itemId, position]]), { undo: { label: `Move ${titleOf(itemId)}` } });
        setDrag(null);
      };
      view.addEventListener('pointermove', onMove);
      view.addEventListener('pointerup', onEnd);
      view.addEventListener('pointercancel', onEnd);
      view.addEventListener('keydown', onKey);
      view.addEventListener('keyup', onKey);
    },
    nudge: (itemId, by) => {
      const start = positions.get(itemId);
      const item = byId.get(itemId)?.item;
      if (!start || !item) return;
      const next = roundPosition({ x: start.x + by.x, y: start.y + by.y });
      void savePositions(new Map([[itemId, next]]), {
        undo: { label: `Move ${titleOf(itemId)}`, merge: `nudge:${itemId}` },
      });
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
    // A width the person sets by hand (a drag of the width handle, or its keys) ends any reflow: the
    // other stories stay where they are, as for a move.
    setResizing: (on) => {
      if (on) reflow.current = null;
      setResizing(on);
    },
    boxes: (itemId) => {
      const boxes = canvasBoxes();
      const own = boxes.find((box) => box.id === itemId);
      return own && { own, others: boxes.filter((box) => box.id !== itemId) };
    },
    setResizeGuides,
    resize,
    applyViewportToAll: (itemId, auto) => {
      const item = byId.get(itemId)?.item;
      if (auto) applyViewportToAll(null);
      else if (item) applyViewportToAll(viewportToApply(item, { own, collection: collectionChoice, options }));
    },
    resetTemporaryWidths: () => {
      const before = layoutNow();
      if (!before.widths.size) return;
      recordLayout('Reset widths', before, { ...before, widths: new Map() });
      temporary.clear();
    },
  };

  // Cmd/Ctrl+Z and Shift+Cmd/Ctrl+Z (or Ctrl+Y), unless typing in a field (its own undo).
  // Read-only: nothing can change, so the keys are left to the browser.
  useEffect(() => {
    if (readOnly || typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isEditing(event.target)) return;
      const which = historyKey(event);
      if (!which) return;
      event.preventDefault();
      const entry = which === 'undo' ? history.current.undo() : history.current.redo();
      if (entry) setNotice({ tone: 'info', message: `${which === 'undo' ? 'Undid' : 'Redid'}: ${entry.label}` });
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [readOnly]);

  // Drops: stories from the sidebar, anywhere on the page; they land where they are dropped.
  const latest = useRef({ dropStory, readOnly });
  latest.current = { dropStory, readOnly };
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let leaveTimer: ReturnType<typeof setTimeout> | undefined;

    const reset = () => {
      clearTimeout(leaveTimer);
      setDropActive(false);
    };

    const onDragOver = (event: DragEvent) => {
      if (latest.current.readOnly || !carries(event, STORY_DRAG_TYPE)) return;
      // dragleave fires for every child crossed; treat "no dragover for a moment" as having left.
      clearTimeout(leaveTimer);
      leaveTimer = setTimeout(reset, 150);
      setDropActive(true);
      event.preventDefault();
      event.dataTransfer!.dropEffect = 'copy';
    };

    const onDrop = (event: DragEvent) => {
      if (latest.current.readOnly || !carries(event, STORY_DRAG_TYPE)) return;
      event.preventDefault();
      reset();
      const storyId = event.dataTransfer!.getData(STORY_DRAG_TYPE).trim();
      if (storyId) void latest.current.dropStory(storyId, { x: event.clientX, y: event.clientY });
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
  const threadState = useThreads({ collection: shown, channel, onError: showError, readOnly });
  const { mode: commentMode, setMode: setCommentMode, draft, openId, byItem, reveal, revealed } = threadState;
  const openAnchor = openId ? threadState.threads.find((thread) => thread.id === openId)?.anchor : undefined;
  const openItem =
    openAnchor && openAnchor.type !== 'collection' && byId.has(openAnchor.itemId) ? openAnchor.itemId : null;

  /** Fits a story in the canvas (the area beside the sidebar); false when it is not on the page. */
  const focusStory = useCallback((itemId: string | null) => {
    const story = itemId
      ? pageRef.current?.querySelector<HTMLElement>(`[data-colab-item="${CSS.escape(itemId)}"]`)
      : null;
    if (!story || !canvasRef.current) return false;
    canvasRef.current.focus(story.getBoundingClientRect());
    return true;
  }, []);

  // Jumping to a thread: its story is fitted in view (and so loads); its frame then scrolls the pin's
  // element into view inside the story and marks the pin (`FrameComments`), and calls `revealed`,
  // which fits the story again in case it grew as it loaded. A thread on the collection, or on a
  // story no longer on the page, does not move the canvas.
  const commentActions = useRef<FrameCommentActions | null>(null);
  commentActions.current = {
    ...threadState,
    openThread: threadState.open,
    revealed: (n) => {
      focusStory(openItem);
      revealed(n);
    },
  };
  useEffect(() => {
    if (!reveal) return;
    if (reveal.id !== openId || !focusStory(openItem)) revealed(reveal.n);
  }, [reveal, openId, openItem, revealed, focusStory]);

  // J and K: the next and previous open thread, in the sidebar's order.
  const threadOrder = useMemo(() => openThreadOrder(threadState.threads, items), [threadState.threads, items]);
  const keys = useRef({ threadOrder, openId, jump: threadState.jump });
  keys.current = { threadOrder, openId, jump: threadState.jump };
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTyping(event) || isCollectionParked()) return;
      const key = event.key.toLowerCase();
      if (key !== 'j' && key !== 'k') return;
      const current = keys.current;
      const next = stepThread(current.threadOrder, current.openId, key === 'j' ? 1 : -1);
      if (!next) return;
      event.preventDefault();
      current.jump(next);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // The selected story: Escape deselects it, Delete or Backspace removes it (with Undo). Registered
  // before the comment keys, so Escape clears the selection before it leaves commenting.
  const selectionKeys = useRef({
    selected,
    select,
    remove: (item: StoryItem) => actions.current?.remove(item),
    byId,
    readOnly,
  });
  selectionKeys.current = { selected, select, remove: (item) => actions.current?.remove(item), byId, readOnly };
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onKeyDown = (event: KeyboardEvent) => {
      const current = selectionKeys.current;
      // A parked page (kept while a story is shown) must not take the story's Escape or Backspace.
      if (!current.selected || event.defaultPrevented || isTyping(event) || isCollectionParked()) return;
      // Only for this page (stories may show more than one).
      const target = event.target as Node | null;
      if (target && target !== document.body && !pageRef.current?.contains(target)) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        current.select(null);
      } else if (!current.readOnly && (event.key === 'Delete' || event.key === 'Backspace')) {
        const item = current.byId.get(current.selected)?.item;
        if (!item) return;
        event.preventDefault();
        // Focus was probably in the story's header; keep it on the canvas once the story is gone.
        const hadFocus = !!pageRef.current
          ?.querySelector(`[data-colab-item="${CSS.escape(item.id)}"]`)
          ?.contains(document.activeElement);
        current.select(null);
        current.remove(item);
        if (hadFocus)
          pageRef.current?.querySelector<HTMLElement>('[data-colab-canvas]')?.focus({ preventScroll: true });
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // A selection restored from the URL (or Back from a story) is fitted in view once it is drawn.
  useEffect(() => {
    const itemId = revealSelection.current;
    if (!itemId || itemId !== selected) return;
    revealSelection.current = null;
    requestAnimationFrame(() => focusStory(itemId));
  }, [selected, focusStory]);

  useCommentModeKeys(
    typeof document === 'undefined' ? null : document,
    () => setCommentMode((on) => !on),
    threadState.escape,
  );

  const renderItem = (id: string) => {
    const entry = byId.get(id);
    if (!entry) return null;
    const { item } = entry;
    return (
      <CollectionItem
        key={id}
        item={item}
        position={positions.get(id)!}
        moving={drag?.itemId === id}
        selected={selected === id}
        frame={frames.get(id)!}
        temporaryWidth={temporary.widths.get(id)}
        temporaryCount={temporary.widths.size}
        options={options}
        live={live[id] ?? false}
        globals={frameGlobals}
        actions={actions}
        threads={byItem.get(id)}
        commentMode={commentMode}
        draft={draft?.anchor.itemId === id ? draft : null}
        openThread={openItem === id ? openId : null}
        reveal={openItem === id && reveal?.id === openId ? reveal.n : null}
        commentActions={commentActions}
        readOnly={readOnly}
      />
    );
  };

  return (
    <Page
      ref={pageRef}
      data-colab-collection={collection.id}
      data-colab-collection-arrangement={arrangementOf(shown.view)}
      data-colab-comment-mode={commentMode ? '' : undefined}
    >
      <CollectionToolbar
        name={shown.name}
        nameMenu={
          readOnly ? undefined : <CollectionNameMenu channel={channel} currentId={shown.id} name={shown.name} />
        }
        description={shown.description}
        count={items.length}
        onArrange={readOnly ? undefined : arrange}
        readOnly={readOnly}
        commenting={commentMode}
        onCommentingChange={setCommentMode}
        openThreads={threadState.threads.filter((thread) => thread.status === 'open').length}
        globals={onGlobalChange ? toolbar : undefined}
        globalValues={globals?.values}
        onGlobalChange={onGlobalChange}
      />
      <Main
        // A press on the canvas background clears the selection (it then pans, as before).
        onPointerDownCapture={(event) => {
          if (event.button !== 0 || !selected) return;
          const target = event.target as Element;
          const canvas = target.closest('[data-colab-canvas]');
          if (!canvas || target.closest('[data-colab-item], [data-colab-canvas-controls]')) return;
          actions.current?.select(null);
        }}
      >
        <CanvasSurface
          ref={canvasRef}
          collectionId={collection.id}
          label={`Stories in ${shown.name}, on a canvas. Arrow keys pan, + and − zoom, 0 for 100%, Shift+1 to fit`}
          bounds={canvasBounds}
          readingOrder={canvasOrder}
          interacting={!!drag || resizing || dropActive || storyDrag}
          dropActive={dropActive}
          background={canvasBackground}
          controls={(zoom) => (
            <>
              {items.length === 0 && (
                <Message data-colab-collection-message="empty">
                  <EmptyTabContent
                    title={`${shown.name} has no stories yet`}
                    description={
                      readOnly
                        ? 'Stories are added to a collection in the Storybook dev server (storybook dev).'
                        : 'Drag stories from the sidebar onto this page, or open a story and use Add to collection in the toolbar. You can also ask your coding agent to add stories to this collection.'
                    }
                  />
                </Message>
              )}
              <CanvasZoomControls
                zoom={zoom}
                onZoomIn={() => canvasRef.current?.zoomIn()}
                onZoomOut={() => canvasRef.current?.zoomOut()}
                onReset={() => canvasRef.current?.resetZoom()}
                onFit={() => canvasRef.current?.fit()}
              >
                <CanvasBackgroundMenu
                  value={canvasBackground}
                  onChange={setCanvasBackground}
                  themeColor={theme.background.app}
                />
              </CanvasZoomControls>
            </>
          )}
        >
          {domOrder.map(renderItem)}
          <SnapGuides guides={drag ? drag.guides : resizeGuides} />
        </CanvasSurface>
        {commentMode && (
          <ThreadSidebar
            threads={threadState.threads}
            items={items}
            openId={openId}
            onJump={threadState.jump}
            onClose={() => threadState.open(null)}
            onReply={threadState.reply}
            onResolve={threadState.resolve}
            onReopen={threadState.reopen}
            readOnly={readOnly}
            onCollapse={() => setCommentMode(false)}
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
