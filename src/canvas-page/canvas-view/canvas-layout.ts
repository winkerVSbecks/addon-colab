/**
 * Geometry for the canvas view (free layout), kept pure so it can be tested without a browser.
 *
 * A placement's `x`/`y` is the top-left corner of the story's body in world coordinates; the
 * frame's header (title, note) sits above it, as on the 0.1.0 board. `width` is the story's width,
 * `height` (optional) a fixed body height; without it the body follows the story's height.
 *
 * Items without a placement (added with "Add to canvas", by an agent, or in grid or rows) are laid
 * out automatically in a block of rows to the right of the placed ones. That position is only shown
 * until the layout is first edited, when it is written to the file (see `FreeCanvas`).
 */
import type { Placement, StoryItem } from '../../canvas-file';
import {
  ASSUMED_FRAME_HEIGHT,
  FRAME_GAP,
  FRAME_WIDTHS,
  MIN_FRAME_HEIGHT,
  MIN_FRAME_WIDTH,
  clampFrameSize,
  frameRect,
} from '../../board/frame-defaults';
import type { Frame } from '../../board/frames';
import { type Point, type Rect, type Viewport, boundsOf, isViewport } from '../../board/viewport';

/** Width of a story placed without one (dropped, or laid out automatically). */
export const DEFAULT_ITEM_WIDTH = FRAME_WIDTHS.padded;
/** Columns in the block of automatically placed stories. */
export const AUTO_COLUMNS = 4;
/** Room left above each frame body for its header and a one-line note, in world px. */
export const HEADER_SPACE = 56;
/** How far an arrow key moves a frame (world px); with Shift, `NUDGE_LARGE`. */
export const NUDGE = 10;
export const NUDGE_LARGE = 50;

export interface CanvasFrame extends Frame {
  /** The item has no placement in the file; this position was made up for it. */
  auto: boolean;
}

/** Measured body heights of frames without a fixed height, by item id. */
export type MeasuredHeights = ReadonlyMap<string, number>;

/** The height a frame's body takes on the canvas: its fixed height, else as measured, else assumed. */
export function frameHeight(frame: Pick<Frame, 'id' | 'height'>, measured: MeasuredHeights): number {
  return frame.height ?? measured.get(frame.id) ?? ASSUMED_FRAME_HEIGHT;
}

/**
 * Every item as a frame on the canvas, in list order. Placed items are where the file says.
 * The others fill rows of `AUTO_COLUMNS` to the right of the placed ones (top-aligned with the
 * topmost), or from the origin when nothing is placed; each row starts below the tallest body of
 * the row before. A new item without a placement goes at the end of the block, so the ones before
 * it keep their positions.
 */
export function layoutItems(items: readonly StoryItem[], measured: MeasuredHeights = new Map()): CanvasFrame[] {
  const placed: Rect[] = [];
  for (const item of items) {
    if (item.placement)
      placed.push(frameRect(item.placement, item.placement.height ? undefined : measured.get(item.id)));
  }
  const bounds = boundsOf(placed);
  const origin: Point = bounds ? { x: bounds.x + bounds.width + FRAME_GAP, y: bounds.y } : { x: 0, y: 0 };

  let column = 0;
  let rowTop = origin.y;
  let rowHeight = 0;
  return items.map(({ id, storyId, placement }) => {
    if (placement) return { id, storyId, ...placement, auto: false };
    if (column === AUTO_COLUMNS) {
      column = 0;
      rowTop += rowHeight + FRAME_GAP + HEADER_SPACE;
      rowHeight = 0;
    }
    const frame: CanvasFrame = {
      id,
      storyId,
      x: Math.round(origin.x + column * (DEFAULT_ITEM_WIDTH + FRAME_GAP)),
      y: Math.round(rowTop),
      width: DEFAULT_ITEM_WIDTH,
      auto: true,
    };
    rowHeight = Math.max(rowHeight, frameHeight(frame, measured));
    column += 1;
    return frame;
  });
}

/** What a frame covers on the canvas, its header included: for zoom to fit. */
export function frameBox(frame: Frame, measured: MeasuredHeights): Rect {
  return {
    x: frame.x,
    y: frame.y - HEADER_SPACE,
    width: frame.width,
    height: frameHeight(frame, measured) + HEADER_SPACE,
  };
}

/** The area all frames cover, or `undefined` for an empty canvas. */
export function framesBounds(frames: readonly Frame[], measured: MeasuredHeights): Rect | undefined {
  return boundsOf(frames.map((frame) => frameBox(frame, measured)));
}

/** The edges and corners a frame is resized from. Its top is its header, which moves it. */
export type ResizeEdge = 'left' | 'right' | 'bottom' | 'bottom-left' | 'bottom-right';
export const RESIZE_EDGES: readonly ResizeEdge[] = ['left', 'right', 'bottom', 'bottom-left', 'bottom-right'];

/**
 * A frame's new position and size after dragging `edge` by (`dx`, `dy`) world px from `start`
 * (`start.height` is the body's height as shown). Sizes keep to the board's minimums and maximum;
 * the left edge keeps the right edge in place. Only the values that change are returned. A frame
 * resized from its bottom gets a fixed height.
 */
export function resizeFrame(
  start: { x: number; width: number; height: number },
  edge: ResizeEdge,
  dx: number,
  dy: number,
): { x?: number; width?: number; height?: number } {
  const changes: { x?: number; width?: number; height?: number } = {};
  if (edge === 'right' || edge === 'bottom-right') changes.width = clampFrameSize(start.width + dx, MIN_FRAME_WIDTH);
  if (edge === 'left' || edge === 'bottom-left') {
    const width = clampFrameSize(start.width - dx, MIN_FRAME_WIDTH);
    changes.width = width;
    changes.x = Math.round(start.x + start.width - width);
  }
  if (edge.startsWith('bottom')) changes.height = clampFrameSize(start.height + dy, MIN_FRAME_HEIGHT);
  return changes;
}

/** Where a story dropped at world point `point` is placed: its body's top-left corner at the point. */
export function dropPlacement(point: Point): Placement {
  return { x: Math.round(point.x), y: Math.round(point.y), width: DEFAULT_ITEM_WIDTH };
}

/** The move for an arrow key on a frame's grip, or `null` for any other key. */
export function nudgeFor(key: string, large: boolean): Point | null {
  const step = large ? NUDGE_LARGE : NUDGE;
  const moves: Record<string, Point> = {
    ArrowLeft: { x: -step, y: 0 },
    ArrowRight: { x: step, y: 0 },
    ArrowUp: { x: 0, y: -step },
    ArrowDown: { x: 0, y: step },
  };
  return moves[key] ?? null;
}

/** A frame's position and size as an item placement, rounded to whole CSS px. */
export function placementOf({ x, y, width, height }: Pick<Frame, 'x' | 'y' | 'width' | 'height'>): Placement {
  const placement: Placement = { x: Math.round(x), y: Math.round(y), width: Math.round(width) };
  if (height !== undefined) placement.height = Math.round(height);
  return placement;
}

/** Where the view of a canvas is kept between visits in this tab (pan and zoom are not in the file). */
export function viewportStorageKey(canvasId: string): string {
  return `addon-colab/viewport/${canvasId}`;
}

/** A stored viewport, or `undefined` when there is none or it is not one. */
export function parseStoredViewport(text: string | null | undefined): Viewport | undefined {
  if (!text) return undefined;
  try {
    const value: unknown = JSON.parse(text);
    return isViewport(value) ? { x: value.x, y: value.y, zoom: value.zoom } : undefined;
  } catch {
    return undefined;
  }
}
