/**
 * The canvas view (`FreeCanvas`): story frames placed freely on a surface that pans and zooms. Plain positioned
 * elements under one CSS transform (`translate(x, y) scale(zoom)`), with the viewport math from
 * `src/board/viewport.ts`; no HTML-in-Canvas.
 *
 * - Pan: drag the background (or with the middle button anywhere), or scroll.
 * - Zoom (10% to 400%): pinch or ctrl/⌘ + scroll around the pointer, the controls at the bottom
 *   right, or the keys + − 0 (100%) and 1 (fit) while the canvas has focus. Zoom to fit on first visit;
 *   the view is then kept for the tab (sessionStorage), not in the file.
 * - Move a frame by its header (or its grip and the arrow keys); resize it from its left, right and
 *   bottom edges and bottom corners. Each gesture saves the placement once, when it ends, through
 *   the store; `src/board/frame-edits.ts` keeps it on screen until the file catches up.
 * - A story dragged from the sidebar is placed where it is dropped.
 * - Items without a placement are laid out automatically (`layoutItems`); the first edit of the
 *   layout writes their positions, so placing one story never moves the others.
 * - Frames load near the visible area and unload far from it, like the other views: the surface's
 *   root is the story frames' observer root (`data-story-frame-root`).
 */
import React, { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react';

import { Button, Separator, Toolbar } from 'storybook/internal/components';
import { DragIcon, ZoomIcon, ZoomOutIcon, ZoomResetIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { STORY_DRAG_TYPE, withMinimumSize } from '../../board/frame-defaults';
import {
  type FrameEditChanges,
  type FrameEdits,
  applyFrameEdits,
  dropEdit,
  markSaved,
  markSaving,
  settleFrameEdits,
  withLiveEdit,
} from '../../board/frame-edits';
import type { Frame } from '../../board/frames';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  type Point,
  type Size,
  type Viewport,
  fitViewport,
  panBy,
  screenToWorld,
  stepZoom,
  wheelDeltaToPixels,
  wheelZoomFactor,
  zoomAt,
} from '../../board/viewport';
import { isCanvasStoryId } from '../../canvas-entry';
import type { CanvasFile, StoryItem } from '../../canvas-file';
import { type ChannelLike, requestCanvas } from '../../channel';
import type { BoardNoticeContent } from '../board/BoardNotice';
import { StoryFrame, storyFrameTitles } from '../frame/StoryFrame';
import { storyFrameQueue } from '../frame/load-queue';
import {
  type CanvasFrame,
  HEADER_SPACE,
  RESIZE_EDGES,
  type ResizeEdge,
  dropPlacement,
  framesBounds,
  layoutItems,
  nudgeFor,
  parseStoredViewport,
  placementOf,
  resizeFrame,
  viewportStorageKey,
} from './canvas-layout';

/** While the view pans or zooms, stories wait this long after the last move before they boot. */
const MOVE_SETTLE_MS = 150;
/** A press on a header becomes a move once the pointer has gone this far (screen px). */
const DRAG_THRESHOLD = 3;
/** The header's height before it is measured. */
const DEFAULT_HEADER_OFFSET = 28;
/** Size of the resize hit areas, in screen px whatever the zoom. */
const HANDLE = 10;

export interface CanvasItemActions {
  remove: (item: StoryItem) => void;
  setLive: (itemId: string, live: boolean) => void;
  openStory: (storyId: string) => void;
}

export interface FreeCanvasProps {
  canvas: CanvasFile;
  channel: ChannelLike;
  live: Readonly<Record<string, boolean>>;
  actions: { readonly current: CanvasItemActions | null };
  onNotice: (notice: BoardNoticeContent) => void;
  /** Shown over the surface while the canvas has no stories (drops still land). */
  empty?: React.ReactNode;
}

const Root = styled.div(({ theme }) => ({
  position: 'relative',
  flex: '1 1 auto',
  minHeight: 0,
  overflow: 'hidden',
  outline: 'none',
  cursor: 'grab',
  touchAction: 'none',
  background: theme.background.app,
  backgroundImage: `radial-gradient(${theme.appBorderColor} 1px, transparent 1px)`,
  '&[data-panning]': { cursor: 'grabbing' },
  '&:focus-visible': { boxShadow: `inset 0 0 0 2px ${theme.color.secondary}` },
  '&[data-drop-active]': { boxShadow: `inset 0 0 0 2px ${theme.color.secondary}` },
  // Frozen stories take no input: the pointer pans and zooms the canvas and drops land on it. While
  // a frame is moved or resized, or anything is dragged over the canvas, live stories let it through.
  '& [data-story-frame]:not([data-story-frame-live]) iframe': { pointerEvents: 'none' },
  '&[data-interacting] iframe': { pointerEvents: 'none' },
}));

const Surface = styled.div({
  position: 'absolute',
  top: 0,
  left: 0,
  width: 0,
  height: 0,
  transformOrigin: '0 0',
});

const ItemBox = styled.div(({ theme }) => ({
  position: 'absolute',
  cursor: 'default',
  // The header moves the frame; its buttons and title still work.
  '& [data-story-frame] > header': { cursor: 'move', userSelect: 'none' },
  '& [data-story-frame] > header button': { cursor: 'pointer' },
  '& [data-story-frame-title]': { '-webkit-user-drag': 'none', cursor: 'move' },
  '&[data-active] [data-story-frame] > [data-status]': {
    outline: `2px solid ${theme.color.secondary}`,
    outlineOffset: 1,
  },
}));

const Handle = styled.div({
  position: 'absolute',
  zIndex: 1,
  '&[data-resize-edge="left"]': { left: `calc(${-HANDLE / 2}px * var(--colab-unzoom))`, cursor: 'ew-resize' },
  '&[data-resize-edge="right"]': { right: `calc(${-HANDLE / 2}px * var(--colab-unzoom))`, cursor: 'ew-resize' },
  '&[data-resize-edge="left"], &[data-resize-edge="right"]': {
    bottom: 0,
    width: `calc(${HANDLE}px * var(--colab-unzoom))`,
  },
  '&[data-resize-edge="bottom"]': {
    left: 0,
    right: 0,
    bottom: `calc(${-HANDLE / 2}px * var(--colab-unzoom))`,
    height: `calc(${HANDLE}px * var(--colab-unzoom))`,
    cursor: 'ns-resize',
  },
  '&[data-resize-edge^="bottom-"]': {
    bottom: `calc(${-HANDLE}px * var(--colab-unzoom))`,
    width: `calc(${HANDLE * 2}px * var(--colab-unzoom))`,
    height: `calc(${HANDLE * 2}px * var(--colab-unzoom))`,
    zIndex: 2,
  },
  '&[data-resize-edge="bottom-left"]': { left: `calc(${-HANDLE}px * var(--colab-unzoom))`, cursor: 'nesw-resize' },
  '&[data-resize-edge="bottom-right"]': { right: `calc(${-HANDLE}px * var(--colab-unzoom))`, cursor: 'nwse-resize' },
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
  '&&': { cursor: 'move' },
  '&:hover': { color: theme.color.defaultText, background: theme.background.hoverable },
  '&:focus-visible': { outline: `2px solid ${theme.color.secondary}`, outlineOffset: -2 },
}));

const Controls = styled.div(({ theme }) => ({
  position: 'absolute',
  right: 12,
  bottom: 12,
  zIndex: 3,
  cursor: 'default',
  borderRadius: theme.appBorderRadius,
  border: `1px solid ${theme.appBorderColor}`,
  background: theme.barBg,
  boxShadow: '0 2px 8px rgba(0, 0, 0, 0.08)',
  overflow: 'hidden',
  '& [role="toolbar"]': { border: 'none', background: 'transparent' },
}));

const Percent = styled(Button)({ minWidth: 52, justifyContent: 'center', fontVariantNumeric: 'tabular-nums' });

const Empty = styled.div({
  position: 'absolute',
  inset: 0,
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  pointerEvents: 'none',
  '& > div': { background: 'transparent' },
});

/** The element's size, kept up to date. */
function useSize(ref: React.RefObject<HTMLElement | null>): Size {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const update = () =>
      setSize((current) =>
        current.width === element.clientWidth && current.height === element.clientHeight
          ? current
          : { width: element.clientWidth, height: element.clientHeight },
      );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

function readStoredViewport(canvasId: string): Viewport | undefined {
  try {
    return parseStoredViewport(sessionStorage.getItem(viewportStorageKey(canvasId)));
  } catch {
    return undefined;
  }
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A frame's whole geometry as an edit, so an edit never falls back to an older value in the file. */
function geometry({ x, y, width, height }: Frame): FrameEditChanges {
  return { x, y, width, height: height ?? null };
}

/** What items call back with; one stable object, so items only re-render when their own props change. */
interface Gestures {
  pressHeader: (itemId: string, event: React.PointerEvent) => void;
  pressEdge: (itemId: string, edge: ResizeEdge, event: React.PointerEvent) => void;
  raise: (itemId: string) => void;
  nudge: (itemId: string, by: Point) => void;
  measure: (itemId: string, height: number) => void;
}

interface CanvasItemProps {
  frame: Frame;
  item: StoryItem;
  live: boolean;
  z: number;
  active: boolean;
  actions: { readonly current: CanvasItemActions | null };
  gestures: { readonly current: Gestures | null };
}

/** Presses on these parts of a header are theirs, not a move. */
const HEADER_CONTROLS = 'button:not([data-colab-item-grip]), input, select, textarea, [role="switch"]';

const CanvasItem = memo(function CanvasItem({ frame, item, live, z, active, actions, gestures }: CanvasItemProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [headerOffset, setHeaderOffset] = useState(DEFAULT_HEADER_OFFSET);
  // The placement is the body's corner; the header (and note) sit above it.
  useLayoutEffect(() => {
    const body = ref.current?.querySelector<HTMLElement>('[data-story-frame] > [data-status]');
    if (body && body.offsetTop !== headerOffset) setHeaderOffset(body.offsetTop);
  });
  const title = storyFrameTitles(item.storyId).full;

  return (
    <ItemBox
      ref={ref}
      data-colab-item={item.id}
      data-colab-item-story={item.storyId}
      data-active={active ? '' : undefined}
      style={{ left: frame.x, top: frame.y - headerOffset, zIndex: z }}
      onPointerDown={(event) => {
        const target = event.target as Element;
        const header = target.closest('[data-story-frame] > header');
        if (header && !target.closest(HEADER_CONTROLS)) gestures.current?.pressHeader(item.id, event);
        else gestures.current?.raise(item.id);
      }}
    >
      <StoryFrame
        storyId={item.storyId}
        width={frame.width}
        height={frame.height}
        note={item.note}
        noteMode={item.note ? 'line' : 'full'}
        live={live}
        onLiveChange={(next) => actions.current?.setLive(item.id, next)}
        onRemove={() => actions.current?.remove(item)}
        onOpenStory={(storyId) => actions.current?.openStory(storyId)}
        onMeasure={(height) => gestures.current?.measure(item.id, height)}
        headerStart={
          <Grip
            type="button"
            aria-label={`Move ${title}. Drag, or press the arrow keys`}
            title="Drag to move"
            data-colab-item-grip=""
            onKeyDown={(event) => {
              const by = nudgeFor(event.key, event.shiftKey);
              if (!by) return;
              event.preventDefault();
              gestures.current?.nudge(item.id, by);
            }}
          >
            <DragIcon />
          </Grip>
        }
      />
      {RESIZE_EDGES.map((edge) => (
        <Handle
          key={edge}
          data-resize-edge={edge}
          aria-hidden
          style={edge === 'left' || edge === 'right' ? { top: headerOffset } : undefined}
          onPointerDown={(event) => {
            event.stopPropagation();
            gestures.current?.pressEdge(item.id, edge, event);
          }}
        />
      ))}
    </ItemBox>
  );
});

type Gesture =
  | { kind: 'pan'; pointerId: number; last: Point }
  | { kind: 'move'; pointerId: number; itemId: string; origin: Point; start: Frame; moved: boolean }
  | {
      kind: 'resize';
      pointerId: number;
      itemId: string;
      edge: ResizeEdge;
      origin: Point;
      start: Frame;
      /** The body's height as shown when the resize started. */
      height: number;
    };

function carriesStory(event: DragEvent): boolean {
  return !!event.dataTransfer && [...event.dataTransfer.types].includes(STORY_DRAG_TYPE);
}

export function FreeCanvas({ canvas, channel, live, actions, onNotice, empty }: FreeCanvasProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const size = useSize(rootRef);

  // Pan and zoom. Kept for the tab; fitted to the stories the first time.
  const [viewport, setViewport] = useState<Viewport | undefined>(() => readStoredViewport(canvas.id));
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  useEffect(() => {
    if (!viewport) return;
    try {
      sessionStorage.setItem(viewportStorageKey(canvas.id), JSON.stringify(viewport));
    } catch {
      // storage unavailable: the view is simply not kept
    }
  }, [canvas.id, viewport]);

  // Measured story heights (for frames without a fixed height), used to lay out and fit.
  const [measured, setMeasured] = useState<ReadonlyMap<string, number>>(() => new Map());

  // Moves and resizes in progress or being saved, on top of the file.
  const editsRef = useRef<FrameEdits>(new Map());
  const [, rerender] = useReducer((count: number) => count + 1, 0);
  const setEdits = useCallback((next: FrameEdits) => {
    if (next === editsRef.current) return;
    editsRef.current = next;
    rerender();
  }, []);

  const laidOut = useMemo(() => layoutItems(canvas.items, measured), [canvas.items, measured]);
  useEffect(() => {
    setEdits(settleFrameEdits(editsRef.current, laidOut, canvas.updatedAt));
  }, [laidOut, canvas.updatedAt, setEdits]);
  const frames = (applyFrameEdits(laidOut, editsRef.current) as CanvasFrame[]).map(withMinimumSize);
  const framesRef = useRef(frames);
  framesRef.current = frames;
  const byId = useMemo(() => new Map(canvas.items.map((item) => [item.id, item])), [canvas.items]);

  // Stacking: the frame pressed last is on top. Local only; the file's order is the grid's order.
  const [raised, setRaised] = useState<readonly string[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [gesture, setGesture] = useState<Gesture['kind'] | null>(null);
  const [dropActive, setDropActive] = useState(false);

  const fit = useCallback(() => {
    if (size.width === 0 || size.height === 0) return;
    const bounds = framesBounds(framesRef.current, measured);
    setViewport(
      bounds
        ? fitViewport(bounds, size, { padding: 48, maxZoom: 1, topInset: 0 })
        : { x: 48, y: 48 + HEADER_SPACE, zoom: 1 },
    );
  }, [measured, size]);
  useEffect(() => {
    if (!viewportRef.current && size.width > 0 && size.height > 0) fit();
  }, [fit, size]);

  const zoomTo = useCallback(
    (zoom: (current: number) => number) =>
      setViewport((current) =>
        current ? zoomAt(current, { x: size.width / 2, y: size.height / 2 }, zoom(current.zoom)) : current,
      ),
    [size],
  );

  // Placement writes go one at a time, in order, so they never race each other in the store.
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = useCallback(<T,>(write: () => Promise<T>): Promise<T> => {
    const next = writes.current.then(write, write);
    writes.current = next.catch(() => undefined);
    return next;
  }, []);

  const fail = useCallback(
    (what: string, error: unknown) => onNotice({ tone: 'error', message: `${what}: ${errorMessage(error)}` }),
    [onNotice],
  );

  /** Writes the frame's shown position and size to its item, keeping it on screen until the file has it. */
  const save = useCallback(
    (itemId: string) => {
      const frame = framesRef.current.find((entry) => entry.id === itemId);
      if (!frame) return;
      const { edits, revision } = markSaving(withLiveEdit(editsRef.current, itemId, geometry(frame)), itemId);
      setEdits(edits);
      const placement = placementOf(frame);
      enqueue(() => requestCanvas(channel, 'setItemPlacement', { canvasId: canvas.id, itemId, placement })).then(
        (result) => setEdits(markSaved(editsRef.current, itemId, revision!, result.canvas.updatedAt)),
        (error) => {
          setEdits(dropEdit(editsRef.current, itemId, revision));
          fail("Couldn't save where the story is", error);
        },
      );
    },
    [canvas.id, channel, enqueue, fail, setEdits],
  );

  /**
   * Writes the made-up positions of items without a placement, before the layout changes in a way
   * that would move them (a frame moved or resized, a story dropped).
   */
  const settleAutoPlacements = useCallback(
    (except?: string) => {
      for (const frame of framesRef.current) {
        if (frame.auto && frame.id !== except && !editsRef.current.has(frame.id)) {
          save(frame.id);
        }
      }
    },
    [save, setEdits],
  );

  const raise = useCallback((itemId: string) => {
    setActiveId(itemId);
    setRaised((current) => (current.at(-1) === itemId ? current : [...current.filter((id) => id !== itemId), itemId]));
  }, []);

  // Pointer gestures: pan, move, resize. Listeners on the window while one is in progress.
  const gestureRef = useRef<Gesture | null>(null);
  const beginGesture = useCallback((next: Gesture) => {
    gestureRef.current = next;
    setGesture(next.kind);
  }, []);

  useEffect(() => {
    if (!gesture) return;
    const onMove = (event: PointerEvent) => {
      const current = gestureRef.current;
      const view = viewportRef.current;
      if (!current || event.pointerId !== current.pointerId || !view) return;
      if (current.kind === 'pan') {
        const dx = event.clientX - current.last.x;
        const dy = event.clientY - current.last.y;
        current.last = { x: event.clientX, y: event.clientY };
        storyFrameQueue.hold(MOVE_SETTLE_MS);
        setViewport((value) => (value ? panBy(value, dx, dy) : value));
        return;
      }
      const sx = event.clientX - current.origin.x;
      const sy = event.clientY - current.origin.y;
      if (current.kind === 'move') {
        if (!current.moved && Math.hypot(sx, sy) < DRAG_THRESHOLD) return;
        current.moved = true;
        setEdits(
          withLiveEdit(editsRef.current, current.itemId, {
            ...geometry(current.start),
            x: Math.round(current.start.x + sx / view.zoom),
            y: Math.round(current.start.y + sy / view.zoom),
          }),
        );
        return;
      }
      const { start, edge, height } = current;
      setEdits(
        withLiveEdit(editsRef.current, current.itemId, {
          ...geometry(start),
          ...resizeFrame({ x: start.x, width: start.width, height }, edge, sx / view.zoom, sy / view.zoom),
        }),
      );
    };
    const onUp = (event: PointerEvent) => {
      const current = gestureRef.current;
      if (!current || event.pointerId !== current.pointerId) return;
      gestureRef.current = null;
      setGesture(null);
      if (current.kind === 'pan') return;
      if ((current.kind === 'move' && !current.moved) || event.type === 'pointercancel') {
        // Nothing to save; a live edit is dropped (one already being saved stays until it lands).
        if (editsRef.current.get(current.itemId)?.state === 'live')
          setEdits(dropEdit(editsRef.current, current.itemId));
        return;
      }
      settleAutoPlacements(current.itemId);
      save(current.itemId);
      if (current.kind === 'move') {
        // The press may have started on the title link: a move is not a click.
        const swallow = (click: MouseEvent) => {
          click.preventDefault();
          click.stopPropagation();
        };
        window.addEventListener('click', swallow, { capture: true, once: true });
        setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0);
      }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [gesture, save, setEdits, settleAutoPlacements]);

  const gestures = useRef<Gestures | null>(null);
  gestures.current = {
    pressHeader: (itemId, event) => {
      raise(itemId);
      if (event.button !== 0) return;
      const frame = framesRef.current.find((entry) => entry.id === itemId);
      if (!frame) return;
      event.preventDefault();
      beginGesture({
        kind: 'move',
        pointerId: event.pointerId,
        itemId,
        origin: { x: event.clientX, y: event.clientY },
        start: frame,
        moved: false,
      });
    },
    pressEdge: (itemId, edge, event) => {
      raise(itemId);
      if (event.button !== 0) return;
      const frame = framesRef.current.find((entry) => entry.id === itemId);
      const body = (event.currentTarget as Element)
        .closest('[data-colab-item]')
        ?.querySelector<HTMLElement>('[data-story-frame] > [data-status]');
      if (!frame || !body) return;
      event.preventDefault();
      beginGesture({
        kind: 'resize',
        pointerId: event.pointerId,
        itemId,
        edge,
        origin: { x: event.clientX, y: event.clientY },
        start: frame,
        height: frame.height ?? body.clientHeight,
      });
    },
    raise,
    nudge: (itemId, by) => {
      const frame = framesRef.current.find((entry) => entry.id === itemId);
      if (!frame) return;
      raise(itemId);
      setEdits(withLiveEdit(editsRef.current, itemId, { ...geometry(frame), x: frame.x + by.x, y: frame.y + by.y }));
      settleAutoPlacements(itemId);
      save(itemId);
    },
    measure: (itemId, height) =>
      setMeasured((current) => {
        if (current.get(itemId) === height) return current;
        const next = new Map(current);
        next.set(itemId, height);
        return next;
      }),
  };

  // Background presses pan (and clear the highlight); the middle button pans anywhere.
  const onPointerDown = (event: React.PointerEvent) => {
    const onItem = (event.target as Element).closest('[data-colab-item], [data-colab-canvas-controls]');
    if (!(event.button === 1 || (event.button === 0 && !onItem))) return;
    event.preventDefault();
    if (!onItem) setActiveId(null);
    rootRef.current?.focus({ preventScroll: true });
    beginGesture({ kind: 'pan', pointerId: event.pointerId, last: { x: event.clientX, y: event.clientY } });
  };

  // Wheel: pans, or zooms around the pointer with ctrl/⌘ (a trackpad pinch arrives as ctrl+wheel).
  // A non-passive listener, to stop the browser scrolling or zooming the page.
  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if ((event.target as Element).closest?.('[data-colab-canvas-controls]')) return;
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const anchor: Point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const dx = wheelDeltaToPixels(event.deltaX, event.deltaMode, rect.width);
      const dy = wheelDeltaToPixels(event.deltaY, event.deltaMode, rect.height);
      storyFrameQueue.hold(MOVE_SETTLE_MS);
      setViewport((view) => {
        if (!view) return view;
        if (event.ctrlKey || event.metaKey) return zoomAt(view, anchor, view.zoom * wheelZoomFactor(dy));
        if (event.shiftKey && dx === 0) return panBy(view, -dy, 0);
        return panBy(view, -dx, -dy);
      });
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  // Stories dragged from the sidebar: placed where they are dropped.
  const dropRef = useRef({ canvasId: canvas.id, channel, enqueue, fail, onNotice, settleAutoPlacements });
  dropRef.current = { canvasId: canvas.id, channel, enqueue, fail, onNotice, settleAutoPlacements };
  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    let leaveTimer: ReturnType<typeof setTimeout> | undefined;
    const reset = () => {
      clearTimeout(leaveTimer);
      setDropActive(false);
    };
    const onDragOver = (event: DragEvent) => {
      if (!carriesStory(event)) return;
      event.preventDefault();
      event.dataTransfer!.dropEffect = 'copy';
      // dragleave fires for every child crossed; treat "no dragover for a moment" as having left.
      clearTimeout(leaveTimer);
      leaveTimer = setTimeout(reset, 150);
      setDropActive(true);
    };
    const onDrop = (event: DragEvent) => {
      if (!carriesStory(event)) return;
      event.preventDefault();
      reset();
      const storyId = event.dataTransfer!.getData(STORY_DRAG_TYPE).trim();
      const view = viewportRef.current;
      if (!storyId || !view) return;
      const {
        canvasId,
        channel: ch,
        enqueue: queue,
        fail: failed,
        onNotice: notify,
        settleAutoPlacements: settle,
      } = dropRef.current;
      if (isCanvasStoryId(storyId)) {
        notify({ tone: 'error', message: "A canvas can't be added to a canvas. Drag a story instead." });
        return;
      }
      const rect = element.getBoundingClientRect();
      const point = screenToWorld(view, { x: event.clientX - rect.left, y: event.clientY - rect.top });
      settle();
      queue(() =>
        requestCanvas(ch, 'addItems', { canvasId, items: [{ storyId, placement: dropPlacement(point) }] }),
      ).catch((error) => failed("Couldn't add the story", error));
    };
    element.addEventListener('dragover', onDragOver);
    element.addEventListener('drop', onDrop);
    return () => {
      clearTimeout(leaveTimer);
      element.removeEventListener('dragover', onDragOver);
      element.removeEventListener('drop', onDrop);
    };
  }, []);

  // Keys while the canvas itself has focus: + − zoom, 0 is 100%, 1 fits.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.target !== rootRef.current || event.metaKey || event.ctrlKey || event.altKey) return;
    const actions: Record<string, () => void> = {
      '+': () => zoomTo((zoom) => stepZoom(zoom, 1)),
      '=': () => zoomTo((zoom) => stepZoom(zoom, 1)),
      '-': () => zoomTo((zoom) => stepZoom(zoom, -1)),
      '0': () => zoomTo(() => 1),
      '1': fit,
    };
    const action = actions[event.key];
    if (!action) return;
    event.preventDefault();
    action();
  };

  const order = useMemo(() => new Map(raised.map((id, index) => [id, index + 1])), [raised]);
  const zoom = viewport?.zoom ?? 1;
  const percent = `${Math.round(zoom * 100)}%`;
  // DOM order by id: never reordered (moving an iframe in the DOM reloads it); stacking is z-index.
  const domOrder = [...frames].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  return (
    <Root
      ref={rootRef}
      tabIndex={0}
      aria-label="Canvas. Drag the background or scroll to pan; pinch or press + and − to zoom"
      data-colab-canvas-view=""
      data-story-frame-root=""
      data-zoom={zoom}
      data-panning={gesture === 'pan' ? '' : undefined}
      data-interacting={gesture || dropActive ? '' : undefined}
      data-drop-active={dropActive ? '' : undefined}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onAuxClick={(event) => event.button === 1 && event.preventDefault()}
      style={
        viewport
          ? {
              backgroundSize: `${24 * zoom}px ${24 * zoom}px`,
              backgroundPosition: `${viewport.x}px ${viewport.y}px`,
            }
          : undefined
      }
    >
      {viewport && (
        <Surface
          data-colab-canvas-surface=""
          style={
            {
              transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${zoom})`,
              '--colab-unzoom': String(1 / zoom),
            } as React.CSSProperties
          }
        >
          {domOrder.map((frame) => {
            const item = byId.get(frame.id);
            if (!item) return null;
            return (
              <CanvasItem
                key={frame.id}
                frame={frame}
                item={item}
                live={live[frame.id] ?? false}
                z={order.get(frame.id) ?? 0}
                active={activeId === frame.id}
                actions={actions}
                gestures={gestures}
              />
            );
          })}
        </Surface>
      )}
      {canvas.items.length === 0 && empty && <Empty>{empty}</Empty>}
      <Controls data-colab-canvas-controls="" onPointerDown={(event) => event.stopPropagation()}>
        <Toolbar aria-label="Zoom" innerStyle={{ gap: 2, paddingInline: 4 }}>
          <Button
            variant="ghost"
            padding="small"
            ariaLabel="Zoom out"
            data-colab-zoom="out"
            onClick={() => zoomTo((value) => stepZoom(value, -1))}
            disabled={zoom <= MIN_ZOOM + 1e-6}
          >
            <ZoomOutIcon />
          </Button>
          <Percent
            variant="ghost"
            padding="small"
            ariaLabel={`Zoom ${percent}, reset to 100%`}
            data-colab-zoom="reset"
            onClick={() => zoomTo(() => 1)}
          >
            {percent}
          </Percent>
          <Button
            variant="ghost"
            padding="small"
            ariaLabel="Zoom in"
            data-colab-zoom="in"
            onClick={() => zoomTo((value) => stepZoom(value, 1))}
            disabled={zoom >= MAX_ZOOM - 1e-6}
          >
            <ZoomIcon />
          </Button>
          <Separator />
          <Button
            variant="ghost"
            padding="small"
            ariaLabel="Zoom to fit all stories"
            data-colab-zoom="fit"
            onClick={fit}
            disabled={frames.length === 0}
          >
            <ZoomResetIcon />
          </Button>
        </Toolbar>
      </Controls>
    </Root>
  );
}
