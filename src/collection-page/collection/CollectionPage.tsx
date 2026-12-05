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
 * Viewports (`src/viewports.ts`): a story renders at, in order, its temporary width, its per-story
 * viewport (frame header menu), its own Storybook viewport, the collection-wide one ("Apply to all
 * stories" in any frame's menu), else `STORY_WIDTH`. A frame loads with the matching viewport global
 * in its URL, so only frames whose viewport changes reload.
 *
 * Modes (`src/modes.ts`): a story with Chromatic modes is one unit on the canvas, a group with the
 * story's title once and a labelled frame per mode side by side, placed at the item's position. Its
 * full size is what Arrange, snapping and the layout use, so a group is never split or overlapped. The
 * toolbar's Modes switch (on by default, remembered per collection in this browser) shows every story
 * once instead; a collection can narrow a story's modes (`item.modes`). Mode frames have no width
 * handle: each is as wide as its mode's viewport (or the story's).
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
 * Stories are added by dragging them from Storybook's sidebar onto the canvas (they land where they
 * are dropped) or with "Add to collection" in the manager toolbar, and removed from a frame's header
 * (with Undo). Every change is saved through the collection channel; the page shows it at once and
 * then follows the store's change event, which is also how changes made by an agent or another tab
 * arrive.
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
  type Position,
  type StoryItem,
  type Thread,
  type ViewportChoice,
  arrangeCollection,
  samePosition,
  removeStoryItem,
  setCollectionViewport,
  clearStoryItemViewports,
  setStoryItemViewport,
} from '../../collection-file';
import { type ChannelLike, requestCollection } from '../../channel';
import { type CanvasHandle, CanvasSurface } from '../canvas/CanvasSurface';
import { CanvasZoomControls } from '../canvas/CanvasZoomControls';
import { TemporaryWidth } from '../canvas/TemporaryWidth';
import { SnapGuides } from '../canvas/SnapGuides';
import { WidthHandle } from '../canvas/WidthHandle';
import { lockToAxis } from '../canvas/axis-lock';
import { type SnapGuide, snapRect } from '../canvas/canvas-snapping';
import { clearedByViewportChange, useTemporaryWidths } from '../canvas/temporary-widths';
import {
  type Arrangement,
  type Point,
  type Rect,
  type Size,
  arrangementOf,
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
import { openThreadOrder, stepThread } from '../comments/thread-list';
import { type Draft, isTyping, useCommentModeKeys, useThreads } from '../comments/use-threads';
import { StoryFrame, storyFrameTitles } from '../frame/StoryFrame';
import type { FrameStatus } from '../frame/frame-status';
import { TitleLink } from '../frame/StoryFrameView';
import { storyManagerUrl } from '../frame/frame-url';
import { CollectionNameMenu } from './CollectionNameMenu';
import { CollectionToolbar } from './CollectionToolbar';
import { AUTO, ViewportMenu } from './ViewportMenu';
import { rendersEverywhere, viewportToApply } from './apply-viewport';
import { useStoryViewports } from './use-story-viewports';
import { useStoryModes } from './use-story-modes';
import { rememberModesShown, rememberedModesShown, shownModes } from './mode-frames';
import type { ViewportConfig } from './viewport-config';
import { FRAME_BORDER, STORY_WIDTH } from './collection-layout';

/** A story's height before it is measured (header and an empty body). */
const ESTIMATED_HEIGHT = 200;
/** A press on a title bar becomes a move once the pointer has gone this far (screen px). */
const MOVE_THRESHOLD = 3;
/** A story dropped from the sidebar has its title bar under the pointer. */
const DROP_OFFSET = { x: 24, y: 16 };
/** A press here may move the story: a frame's title bar, or the header of a story's group of modes. */
const MOVE_HANDLES = '[data-story-frame] > header, [data-colab-group-header]';
/** Presses on these parts of a title bar are theirs, not a move. */
const HEADER_CONTROLS =
  'button:not([data-colab-item-grip]), input, select, textarea, [role="switch"], [role="menu"], [data-colab-viewport-trigger]';

interface CollectionPageProps {
  collection: CollectionFile;
  channel: ChannelLike;
  /** The project's Storybook viewport configuration; Storybook's defaults when absent. */
  viewports?: ViewportConfig;
  /**
   * False: the name is plain text, not the collection menu. For a collection that is not saved (a
   * "View modes" page), which can't be renamed, deleted or added to from the manager.
   */
  collectionMenu?: boolean;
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
  '&:focus-within': { zIndex: 1 },
  '&[data-moving]': { zIndex: 2 },
  '& [data-story-frame] > header, & [data-colab-group-header]': { cursor: 'move', userSelect: 'none' },
  '& [data-colab-group-header] button': { cursor: 'pointer' },
  '& [data-story-frame] > header button': { cursor: 'pointer' },
  '& [data-story-frame-title]': { cursor: 'move', WebkitUserDrag: 'none' },
  '&[data-moving] [data-story-frame], &[data-moving] [data-colab-mode-group]': {
    boxShadow: `0 0 0 2px ${theme.color.secondary}, 0 8px 24px rgba(0, 0, 0, 0.18)`,
  },
}));

/** Space between the frames of one story's modes. */
const MODE_GAP = 16;
/** Padding around a group of mode frames (inside its measured box, so snapping and Arrange see it). */
const GROUP_PADDING = 8;
/** A group's header and the gap under it, before it is measured. */
const GROUP_HEADER = 32;

/**
 * A story shown in its modes: one unit with the story's title once, then a frame per mode side by
 * side. Its background marks the frames as one story.
 */
const Group = styled.div(({ theme }) => ({
  display: 'flex',
  flexDirection: 'column',
  gap: 4,
  padding: GROUP_PADDING,
  borderRadius: theme.appBorderRadius + 4,
  background: theme.background.hoverable,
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

/** The frames of one story's modes, side by side in one row, tops aligned. */
const ModeFrames = styled.div({
  display: 'flex',
  alignItems: 'flex-start',
  gap: MODE_GAP,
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

/** What items call back with; one stable object, so items only re-render when their own props change. */
interface ItemActions {
  remove: (item: StoryItem) => void;
  /** `key`: the item's id, or `liveKey(itemId, mode)` for one of its mode frames. */
  setLive: (key: string, live: boolean) => void;
  setViewport: (itemId: string, viewport: ViewportChoice | null) => void;
  openStory: (storyId: string) => void;
  /** A press on the title bar, which may become a move. */
  pressHeader: (itemId: string, event: React.PointerEvent<HTMLElement>) => void;
  /** An arrow key on the grip. */
  nudge: (itemId: string, by: Point) => void;
  /** The story's frame size, whenever it changes. */
  /** `modes`: how many mode frames the story showed when it was measured (0: one frame). */
  measure: (itemId: string, size: Size, modes: number) => void;
  /** The current zoom. */
  zoom: () => number;
  /** A width drag in progress. */
  setResizing: (on: boolean) => void;
  /** A story's box and the other stories' boxes, for the width handle to snap to. */
  boxes: (itemId: string) => { own: Rect; others: readonly Rect[] } | undefined;
  /** The guides of a width drag. */
  setResizeGuides: (guides: readonly SnapGuide[]) => void;
  /** Sets (null: resets) a story's temporary width, in this tab only. */
  setTemporaryWidth: (itemId: string, width: number | null) => void;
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
  frame: ItemViewport;
  /** The story's temporary width, ahead of every saved viewport. */
  temporaryWidth?: number;
  /** The story's mode frames, when it is shown in its modes; else it is one frame. */
  modeFrames?: readonly ModeFrame[];
  /** The modes whose frames are live, one name per line. */
  liveModes?: string;
  /** Stories at a temporary width, in this collection. */
  temporaryCount: number;
  options: readonly ViewportOption[];
  live: boolean;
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
  position,
  moving = false,
  frame,
  temporaryWidth,
  modeFrames,
  liveModes = '',
  temporaryCount,
  options,
  live,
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
  const ref = useRef<HTMLDivElement>(null);
  const shownModeNames = useMemo(() => modeFrames?.map((entry) => entry.mode.name) ?? NO_MODES, [modeFrames]);
  const frameThreads = useMemo(() => threadsByFrame(threads, shownModeNames), [threads, shownModeNames]);
  // The width the width handle is showing while it is dragged or stepped.
  const [previewWidth, setPreviewWidth] = useState<number | null>(null);
  const width = temporaryWidth ?? frame.width;
  const modeCount = useRef(0);
  modeCount.current = modeFrames?.length ?? 0;
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const report = () =>
      actions.current?.measure(
        item.id,
        { width: element.offsetWidth, height: element.offsetHeight },
        modeCount.current,
      );
    report();
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [item.id, actions]);
  const grip = (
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
  );
  const viewportMenu = (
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
    'data-moving': moving ? '' : undefined,
    'data-colab-position': `${position.x},${position.y}`,
    style: { left: position.x, top: position.y },
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      const target = event.target as Element;
      if (!target.closest(MOVE_HANDLES) || target.closest(HEADER_CONTROLS)) return;
      actions.current?.pressHeader(item.id, event);
    },
  };

  if (modeFrames?.length) {
    // One story in its modes: the title once, then a frame per mode, labelled with its name. Each
    // frame has the threads made on its mode (`threadFrameMode`).
    const liveSet = new Set(liveModes ? liveModes.split('\n') : []);
    const anyWithoutViewport = modeFrames.some((entry) => !entry.mode.viewport);
    const count = modeFrames.length === 1 ? '1 mode' : `${modeFrames.length} modes`;
    return (
      <Item {...itemProps} data-colab-item-modes={modeFrames.length}>
        <Group role="group" aria-label={`${title}, ${count}`} data-colab-mode-group="">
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
            <ModeCount data-colab-mode-count="">{count}</ModeCount>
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
          <ModeFrames data-colab-mode-frames="">
            {modeFrames.map(({ mode, frame: modeFrame }) => {
              const isLive = liveSet.has(mode.name);
              return (
                <div key={mode.name} data-colab-mode={mode.name}>
                  <StoryFrame
                    storyId={item.storyId}
                    mode={mode.name}
                    globals={mode.globals}
                    width={modeFrame.width}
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
    <Item {...itemProps}>
      <StoryFrame
        storyId={item.storyId}
        width={previewWidth ?? width}
        viewport={frame.global}
        hold={frame.pending}
        overlay={(overlay) => comments(overlay, live)}
        headerActions={
          <>
            <ThreadCount count={openCount} />
            {temporaryWidth !== undefined && (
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
        live={live}
        onLiveChange={(next) => actions.current?.setLive(item.id, next)}
        onRemove={() => actions.current?.remove(item)}
        onOpenStory={(storyId) => actions.current?.openStory(storyId)}
        headerStart={grip}
      />
      <WidthHandle
        width={width}
        options={options}
        title={title}
        zoom={() => actions.current?.zoom() ?? 1}
        onPreview={setPreviewWidth}
        // Back at its saved width, the story has no temporary width.
        onCommit={(next) => actions.current?.setTemporaryWidth(item.id, next === frame.width ? null : next)}
        onDragging={(on) => actions.current?.setResizing(on)}
        boxes={() => actions.current?.boxes(item.id)}
        onGuides={(guides) => actions.current?.setResizeGuides(guides)}
      />
    </Item>
  );
});

export function CollectionPage({ collection, channel, viewports, collectionMenu = true }: CollectionPageProps) {
  // Changes this page made, shown until the store's change event brings the collection back.
  const [optimistic, setOptimistic] = useState<{ base: CollectionFile; collection: CollectionFile } | null>(null);
  const shown = optimistic && optimistic.base === collection ? optimistic.collection : collection;
  const [live, setLive] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<PageNoticeContent | null>(null);
  const [dropActive, setDropActive] = useState(false);

  const pageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<CanvasHandle>(null);

  const items = shown.items;
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const domOrder = useStableOrder(ids);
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
  // Every story's modes are known (or not shown), so each story's size is: the first fit waits for it.
  const modesKnown =
    !modesShown || items.every((item) => item.modes === false || storyModes.get(item.storyId) !== undefined);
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
  }, [items, own, collectionChoice, options, storyModes, modesShown]);
  // Stories shown in their modes: a frame per mode. A mode's viewport wins over every viewport choice
  // for its frame; a mode without one is sized like the story's single frame.
  const previousModeFrames = useRef(new Map<string, readonly ModeFrame[]>());
  const modeFrames = useMemo(() => {
    const next = new Map<string, readonly ModeFrame[]>();
    for (const item of items) {
      const shownList = shownModes(storyModes.get(item.storyId), item.modes, modesShown);
      if (!shownList.length) continue;
      const list = shownList.map((mode) => {
        const single = frames.get(item.id)!;
        const frame = mode.viewport ? { ...single, ...frameFor(item, mode.viewport) } : single;
        const previous = previousModeFrames.current.get(item.id)?.find((entry) => entry.mode === mode);
        return { mode, frame: previous && sameItemViewport(previous.frame, frame) ? previous.frame : frame };
      });
      const previous = previousModeFrames.current.get(item.id);
      next.set(item.id, previous && sameModeFrames(previous, list) ? previous : list);
    }
    previousModeFrames.current = next;
    return next;
    // frameFor reads these too (through `frames`).
  }, [items, frames, storyModes, modesShown]);
  function frameFor(
    item: StoryItem,
    modeViewport?: ViewportChoice,
  ): Omit<ItemViewport, 'applyLabel' | 'appliedEverywhere' | 'autoEverywhere' | 'fromStoryFile'> {
    const story = own.get(item.storyId);
    const resolved = resolveStoryViewport({
      item: modeViewport ?? item.viewport,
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
      // Until its modes are known too, so a story does not load once and again in its modes.
      pending:
        story === undefined || (modesShown && item.modes !== false && storyModes.get(item.storyId) === undefined),
    };
  }

  // Layout. Each story is drawn at, in order: where it is being dragged, a position saved but
  // not yet back from the store, its position in the file, else a made-up one (`autoPositions`).
  // Each measured size with the number of mode frames it was measured at (see `sizeOf`).
  const [sizes, setSizes] = useState<ReadonlyMap<string, Size & { modes: number }>>(() => new Map());
  const measuredSizes = useRef(new Map<string, Size & { modes: number }>());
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
  const sizeOf = (item: StoryItem): Size => {
    const group = modeFrames.get(item.id);
    // A size measured before the story's modes were shown (or hidden) is not its size any more.
    const measured = sizes.get(item.id);
    if (measured && measured.modes === (group?.length ?? 0)) return { width: measured.width, height: measured.height };
    if (group) {
      const width = group.reduce((sum, entry) => sum + entry.frame.width + FRAME_BORDER, 0);
      return {
        width: width + MODE_GAP * (group.length - 1) + 2 * GROUP_PADDING,
        height: ESTIMATED_HEIGHT + GROUP_HEADER + 2 * GROUP_PADDING,
      };
    }
    return {
      width: (temporary.widths.get(item.id) ?? frames.get(item.id)?.width ?? STORY_WIDTH) + FRAME_BORDER,
      height: ESTIMATED_HEIGHT,
    };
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

  // "Apply to all stories" in a story's menu reaches every story, in one write: it sets the collection
  // viewport and clears each story's own viewport in this collection. Only a viewport set in a story
  // file still wins. It also resets temporary widths, so the choice always visibly takes effect.
  const applyViewportToAll = (choice: ViewportChoice | null) => {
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
    const order = readingOrder(canvasBoxes());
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
      element.setPointerCapture(event.pointerId);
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
        moved = true;
        place();
      };
      const onKey = (key: KeyboardEvent) => {
        if (key.altKey === last.altKey && key.shiftKey === last.shiftKey) return;
        last = { ...last, altKey: key.altKey, shiftKey: key.shiftKey };
        if (moved) place();
      };
      const view = element.ownerDocument.defaultView ?? window;
      const onEnd = (end: PointerEvent) => {
        if (end.pointerId !== event.pointerId) return;
        element.removeEventListener('pointermove', onMove);
        element.removeEventListener('pointerup', onEnd);
        element.removeEventListener('pointercancel', onEnd);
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
        if (end.type === 'pointerup') void savePositions(new Map([[itemId, position]]));
        setDrag(null);
      };
      element.addEventListener('pointermove', onMove);
      element.addEventListener('pointerup', onEnd);
      element.addEventListener('pointercancel', onEnd);
      view.addEventListener('keydown', onKey);
      view.addEventListener('keyup', onKey);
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
    measure: (itemId, size, modes) => {
      const current = measuredSizes.current.get(itemId);
      if (current && current.width === size.width && current.height === size.height && current.modes === modes) return;
      measuredSizes.current.set(itemId, { ...size, modes });
      if (sizeFrame.current !== undefined) return;
      sizeFrame.current = requestAnimationFrame(() => {
        sizeFrame.current = undefined;
        setSizes(new Map(measuredSizes.current));
      });
    },
    zoom: () => canvasRef.current?.zoom() ?? 1,
    setResizing,
    boxes: (itemId) => {
      const boxes = canvasBoxes();
      const own = boxes.find((box) => box.id === itemId);
      return own && { own, others: boxes.filter((box) => box.id !== itemId) };
    },
    setResizeGuides,
    setTemporaryWidth: temporary.set,
    applyViewportToAll: (itemId, auto) => {
      const item = byId.get(itemId)?.item;
      if (auto) applyViewportToAll(null);
      else if (item) applyViewportToAll(viewportToApply(item, { own, collection: collectionChoice, options }));
    },
    resetTemporaryWidths: temporary.clear,
  };

  // Drops: stories from the sidebar, anywhere on the page; they land where they are dropped.
  const latest = useRef({ dropStory });
  latest.current = { dropStory };
  useEffect(() => {
    const page = pageRef.current;
    if (!page) return;
    let leaveTimer: ReturnType<typeof setTimeout> | undefined;

    const reset = () => {
      clearTimeout(leaveTimer);
      setDropActive(false);
    };

    const onDragOver = (event: DragEvent) => {
      if (!carries(event, STORY_DRAG_TYPE)) return;
      // dragleave fires for every child crossed; treat "no dragover for a moment" as having left.
      clearTimeout(leaveTimer);
      leaveTimer = setTimeout(reset, 150);
      setDropActive(true);
      event.preventDefault();
      event.dataTransfer!.dropEffect = 'copy';
    };

    const onDrop = (event: DragEvent) => {
      if (!carries(event, STORY_DRAG_TYPE)) return;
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
  const threadState = useThreads({ collection: shown, channel, onError: showError });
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

  /**
   * Fits a story in the canvas (the area beside the sidebar), or, for a story in its modes, the one
   * mode's frame; false when it is not on the page.
   */
  const focusStory = useCallback((itemId: string | null, mode?: string) => {
    const item = itemId
      ? pageRef.current?.querySelector<HTMLElement>(`[data-colab-item="${CSS.escape(itemId)}"]`)
      : null;
    const story =
      item && mode !== undefined
        ? (item.querySelector<HTMLElement>(`[data-colab-mode="${CSS.escape(mode)}"]`) ?? item)
        : item;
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
      focusStory(openItem, openMode);
      revealed(n);
    },
  };
  useEffect(() => {
    if (!reveal) return;
    if (reveal.id !== openId || !focusStory(openItem, openMode)) revealed(reveal.n);
  }, [reveal, openId, openItem, openMode, revealed, focusStory]);

  // J and K: the next and previous open thread, in the sidebar's order.
  const threadOrder = useMemo(() => openThreadOrder(threadState.threads, items), [threadState.threads, items]);
  const keys = useRef({ threadOrder, openId, jump: threadState.jump });
  keys.current = { threadOrder, openId, jump: threadState.jump };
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
      current.jump(next);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  useCommentModeKeys(
    typeof document === 'undefined' ? null : document,
    () => setCommentMode((on) => !on),
    threadState.escape,
  );

  const renderItem = (id: string) => {
    const entry = byId.get(id);
    if (!entry) return null;
    const { item } = entry;
    const group = modeFrames.get(id);
    const liveModes = group
      ?.filter((frame) => live[liveKey(id, frame.mode.name)])
      .map((frame) => frame.mode.name)
      .join('\n');
    return (
      <CollectionItem
        key={id}
        item={item}
        position={positions.get(id)!}
        moving={drag?.itemId === id}
        frame={frames.get(id)!}
        temporaryWidth={group ? undefined : temporary.widths.get(id)}
        temporaryCount={temporary.widths.size}
        modeFrames={group}
        liveModes={liveModes}
        options={options}
        live={live[id] ?? false}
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
          collectionMenu ? <CollectionNameMenu channel={channel} currentId={shown.id} name={shown.name} /> : undefined
        }
        description={shown.description}
        count={items.length}
        onArrange={arrange}
        commenting={commentMode}
        onCommentingChange={setCommentMode}
        openThreads={threadState.threads.filter((thread) => thread.status === 'open').length}
        modes={anyModes ? { shown: modesShown, onChange: setModesShown } : undefined}
      />
      <Main>
        <CanvasSurface
          ref={canvasRef}
          collectionId={collection.id}
          label={`Stories in ${shown.name}, on a canvas. Arrow keys pan, + and − zoom, 0 for 100%, Shift+1 to fit`}
          bounds={canvasBounds}
          settled={modesKnown}
          readingOrder={canvasOrder}
          interacting={!!drag || resizing || dropActive}
          dropActive={dropActive}
          controls={(zoom) => (
            <>
              {items.length === 0 && (
                <Message data-colab-collection-message="empty">
                  <EmptyTabContent
                    title={`${shown.name} has no stories yet`}
                    description="Drag stories from the sidebar onto this page, or open a story and use Add to collection in the toolbar. You can also ask your coding agent to add stories to this collection."
                  />
                </Message>
              )}
              <CanvasZoomControls
                zoom={zoom}
                onZoomIn={() => canvasRef.current?.zoomIn()}
                onZoomOut={() => canvasRef.current?.zoomOut()}
                onReset={() => canvasRef.current?.resetZoom()}
                onFit={() => canvasRef.current?.fit()}
              />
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
            shownModes={shownModeNames}
            openId={openId}
            onJump={threadState.jump}
            onClose={() => threadState.open(null)}
            onReply={threadState.reply}
            onResolve={threadState.resolve}
            onReopen={threadState.reopen}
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
