/**
 * The canvas page as a collection of stories, each in its own story frame (`../frame`), in one of
 * the canvas file's views:
 * - Grid: every story laid out at a desktop size and scaled down into equal cards that wrap;
 * - Rows: one story per row, at the page's full width and the story's own height;
 * - Columns: stories side by side at full size (`COLUMN_WIDTH` wide, their own height, tops aligned)
 *   in one row that scrolls sideways; the page also scrolls down when a story is taller than it;
 * - Canvas: free layout on a surface that pans and zooms (`../canvas-view`).
 *
 * Stories are added by dragging them from Storybook's sidebar onto the page (they land where they
 * are dropped) or with "Add to canvas" in the manager toolbar; removed from a frame's header (with
 * Undo); and reordered by dragging a frame's grip, or with the arrow keys on the grip. Every change
 * is saved through the canvas channel; the page shows it at once and then follows the store's change
 * event, which is also how changes made by an agent or another tab arrive.
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { EmptyTabContent } from 'storybook/internal/components';
import { SELECT_STORY } from 'storybook/internal/core-events';
import { DragIcon } from '@storybook/icons';
import { styled } from 'storybook/theming/emotion';

import { STORY_DRAG_TYPE } from '../../board/frame-defaults';
import { isCanvasStoryId } from '../../canvas-entry';
import {
  type CanvasFile,
  type CanvasView,
  type StoryItem,
  moveStoryItem,
  removeStoryItem,
  setCanvasView,
} from '../../canvas-file';
import { type ChannelLike, requestCanvas } from '../../channel';
import { BoardNotice, type BoardNoticeContent } from '../board/BoardNotice';
import { FreeCanvas } from '../canvas-view/FreeCanvas';
import { StoryFrame, storyFrameTitles } from '../frame/StoryFrame';
import { storyFrameQueue } from '../frame/load-queue';
import { CollectionToolbar } from './CollectionToolbar';
import {
  type Box,
  COLUMN_WIDTH,
  DESKTOP_HEIGHT,
  DESKTOP_WIDTH,
  FRAME_BORDER,
  GAP,
  type ListView,
  dropIndex,
  gridLayout,
  moveTarget,
  stepTarget,
} from './collection-layout';

/** While the page scrolls, stories wait this long after the last scroll event before they boot. */
export const SCROLL_SETTLE_MS = 150;

/** The drag data type of a frame being reordered; the value is its item id. */
export const ITEM_DRAG_TYPE = 'application/x-colab-item';

export interface CollectionPageProps {
  canvas: CanvasFile;
  channel: ChannelLike;
}

const Page = styled.div({
  position: 'absolute',
  inset: 0,
  display: 'flex',
  flexDirection: 'column',
});

const Scroller = styled.div(({ theme }) => ({
  position: 'relative',
  flex: '1 1 auto',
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

/** The element's content width, kept up to date. `mounted` changes when the element comes and goes. */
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

function carries(event: DragEvent, type: string): boolean {
  return !!event.dataTransfer && [...event.dataTransfer.types].includes(type);
}

const errorMessage = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** What items call back with; one stable object, so items only re-render when their own props change. */
interface ItemActions {
  remove: (item: StoryItem) => void;
  setLive: (itemId: string, live: boolean) => void;
  openStory: (storyId: string) => void;
  step: (itemId: string, step: -1 | 1) => void;
  dragStart: (itemId: string, event: React.DragEvent) => void;
  dragEnd: () => void;
}

interface CollectionItemProps {
  item: StoryItem;
  order: number;
  view: ListView;
  width: number;
  scale: number;
  /** Some story on the page has a note: grid cards keep a note line so they stay equal. */
  notes: boolean;
  live: boolean;
  drop?: 'before' | 'after';
  dragged: boolean;
  actions: { readonly current: ItemActions | null };
}

const CollectionItem = memo(function CollectionItem({
  item,
  order,
  view,
  width,
  scale,
  notes,
  live,
  drop,
  dragged,
  actions,
}: CollectionItemProps) {
  const title = storyFrameTitles(item.storyId).full;
  const grid = view === 'grid';
  return (
    <Item
      data-colab-item={item.id}
      data-colab-item-story={item.storyId}
      data-drop={drop}
      data-dragged={dragged ? '' : undefined}
      style={{ order }}
    >
      <StoryFrame
        storyId={item.storyId}
        width={grid ? DESKTOP_WIDTH : width}
        height={grid ? DESKTOP_HEIGHT : undefined}
        scale={grid ? scale : 1}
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

export function CollectionPage({ canvas, channel }: CollectionPageProps) {
  // Changes this page made, shown until the store's change event brings the canvas back.
  const [optimistic, setOptimistic] = useState<{ base: CanvasFile; canvas: CanvasFile } | null>(null);
  const shown = optimistic && optimistic.base === canvas ? optimistic.canvas : canvas;
  const [live, setLive] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<BoardNoticeContent | null>(null);
  const [drop, setDrop] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [draggedItem, setDraggedItem] = useState<string | null>(null);

  const pageRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const width = useContentWidth(scrollerRef, shown.view !== 'canvas');
  const contentWidth = Math.max(0, width - 2 * GAP);
  useShiftWheelSideways(scrollerRef, shown.view === 'columns');
  const grid = gridLayout(contentWidth);

  const view = shown.view;
  const items = shown.items;
  const ids = useMemo(() => items.map((item) => item.id), [items]);
  const domOrder = useStableOrder(ids);
  const hasNotes = items.some((item) => !!item.note);
  const byId = useMemo(() => new Map(items.map((item, index) => [item.id, { item, index }])), [items]);

  const apply = useCallback(
    (change: (current: CanvasFile) => CanvasFile) =>
      setOptimistic((current) => ({
        base: canvas,
        canvas: change(current && current.base === canvas ? current.canvas : canvas),
      })),
    [canvas],
  );

  const fail = useCallback((what: string, error: unknown) => {
    setOptimistic(null);
    setNotice({ tone: 'error', message: `${what}: ${errorMessage(error)}` });
  }, []);

  const changeView = (next: CanvasView) => {
    apply((current) => setCanvasView(current, next));
    requestCanvas(channel, 'setView', { id: canvas.id, view: next }).catch((error) =>
      fail("Couldn't switch the view", error),
    );
  };

  const move = (itemId: string, index: number) => {
    apply((current) => moveStoryItem(current, itemId, index));
    requestCanvas(channel, 'moveItem', { canvasId: canvas.id, itemId, index }).catch((error) =>
      fail("Couldn't move the story", error),
    );
  };

  const addStory = async (storyId: string, index: number) => {
    if (isCanvasStoryId(storyId)) {
      setNotice({ tone: 'error', message: "A canvas can't be added to a canvas. Drag a story instead." });
      return;
    }
    try {
      await requestCanvas(channel, 'addItems', { canvasId: canvas.id, items: [{ storyId }], index });
    } catch (error) {
      fail("Couldn't add the story", error);
    }
  };

  const actions = useRef<ItemActions | null>(null);
  actions.current = {
    remove: (item) => {
      const title = storyFrameTitles(item.storyId).short;
      apply((current) => removeStoryItem(current, item.id).canvas);
      requestCanvas(channel, 'removeItem', { canvasId: canvas.id, itemId: item.id }).then(
        (removed) =>
          setNotice({
            tone: 'info',
            message: `Removed ${title}`,
            action: {
              label: 'Undo',
              run: () => {
                setNotice(null);
                requestCanvas(channel, 'restoreItem', {
                  canvasId: canvas.id,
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
      if (current === 'canvas') return null;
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
      if (index === null) {
        setDrop(null);
        return;
      }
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
      if (index === null) return;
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

  const emptyMessage = (
    <Message data-colab-collection-message="empty">
      <EmptyTabContent
        title={`${shown.name} has no stories yet`}
        description="Drag stories from the sidebar onto this page, or open a story and use Add to canvas in the toolbar. You can also ask your coding agent to add stories to this canvas."
      />
    </Message>
  );

  let body: React.ReactNode;
  if (view === 'canvas') {
    body = null;
  } else if (items.length === 0) {
    body = emptyMessage;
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
                width={view === 'columns' ? COLUMN_WIDTH : contentWidth - FRAME_BORDER}
                scale={grid.scale}
                notes={hasNotes}
                live={live[id] ?? false}
                drop={drop === index ? 'before' : isLast && drop === items.length ? 'after' : undefined}
                dragged={draggedItem === id}
                actions={actions}
              />
            );
          })}
      </List>
    );
  }

  return (
    <Page ref={pageRef} data-colab-collection={canvas.id} data-colab-collection-view={view}>
      <CollectionToolbar
        name={shown.name}
        description={shown.description}
        count={items.length}
        view={view}
        onViewChange={changeView}
      />
      {view === 'canvas' ? (
        <FreeCanvas
          key={canvas.id}
          canvas={shown}
          channel={channel}
          live={live}
          actions={actions}
          onNotice={setNotice}
          empty={emptyMessage}
        />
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
      <BoardNotice notice={notice} onDismiss={dismissNotice} />
    </Page>
  );
}
