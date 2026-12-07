/**
 * Snapping a dragged story to the other stories on the canvas. Pure, so the drag and the tests share
 * one definition. All rects and guides are in world coordinates.
 *
 * Each axis snaps on its own: an edge of the dragged story to an edge of another (left or right on x,
 * top or bottom on y), or its centre to another's centre, when within `SNAP_DISTANCE` screen px. The
 * nearest candidate wins. A story moved along one axis (Shift held, `axis-lock`) snaps only on that axis.
 *
 * A story resized with its width handle (`snapResize`) snaps its right edge to the left or right edge
 * of another story, or its width to a viewport's (`snapWidth`), whichever is nearer; a viewport wins
 * a tie.
 *
 * A story resized with its height handle (`snapHeight`) snaps its bottom edge to the top or bottom
 * edge of another story, or its height to the story's own rendered height ("fit"), whichever is
 * nearer; fit wins a tie.
 */
import { MAX_STORY_HEIGHT, MAX_VIEWPORT_WIDTH, MIN_STORY_HEIGHT, MIN_VIEWPORT_WIDTH } from '../../collection-file';
import type { ViewportOption } from '../../viewports';
import type { Rect, SnappedWidth } from './canvas-geometry';
import { SNAP_DISTANCE, clampWidth, snapWidth } from './canvas-geometry';

/** A guide line to draw: vertical at x = `position` (axis `x`) or horizontal at y = `position` (axis `y`). */
export interface SnapGuide {
  axis: 'x' | 'y';
  position: number;
  /** Where the line starts and ends along the other axis, covering every story on it. */
  start: number;
  end: number;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapGuide[];
}

interface Line {
  position: number;
  centre: boolean;
}

const EPSILON = 1e-6;

/** A rect seen along one axis: its lines there, and its extent along the other axis. */
function along(rect: Rect, axis: 'x' | 'y'): { lines: Line[]; from: number; to: number } {
  const [start, size, from, length] =
    axis === 'x' ? [rect.x, rect.width, rect.y, rect.height] : [rect.y, rect.height, rect.x, rect.width];
  return {
    lines: [
      { position: start, centre: false },
      { position: start + size / 2, centre: true },
      { position: start + size, centre: false },
    ],
    from,
    to: from + length,
  };
}

/** How far to move `dragged` on `axis` to the nearest line in range, or 0 for none. */
function snapOffset(dragged: Rect, others: readonly Rect[], axis: 'x' | 'y', zoom: number): number {
  const own = along(dragged, axis).lines;
  let best: number | undefined;
  for (const other of others) {
    for (const line of along(other, axis).lines) {
      for (const ownLine of own) {
        if (ownLine.centre !== line.centre) continue;
        const delta = line.position - ownLine.position;
        if (Math.abs(delta) * zoom > SNAP_DISTANCE) continue;
        if (best === undefined || Math.abs(delta) < Math.abs(best)) best = delta;
      }
    }
  }
  return best ?? 0;
}

/** One guide per line of `snapped` on `axis` that another story lines up with, spanning them all. */
function guidesOn(snapped: Rect, others: readonly Rect[], axis: 'x' | 'y'): SnapGuide[] {
  const own = along(snapped, axis);
  const guides = new Map<number, SnapGuide>();
  for (const other of others) {
    const theirs = along(other, axis);
    for (const line of theirs.lines) {
      const match = own.lines.find(
        (ownLine) => ownLine.centre === line.centre && Math.abs(ownLine.position - line.position) < EPSILON,
      );
      if (!match) continue;
      const guide = guides.get(match.position) ?? { axis, position: match.position, start: own.from, end: own.to };
      guide.start = Math.min(guide.start, theirs.from);
      guide.end = Math.max(guide.end, theirs.to);
      guides.set(match.position, guide);
    }
  }
  return [...guides.values()];
}

/**
 * Where `dragged` goes once snapped to `others` at `zoom`, and the guides to draw. With nothing in
 * range on an axis, that axis is unchanged and has no guides. With `axis`, only that axis snaps and
 * has guides.
 */
export function snapRect(
  dragged: Rect,
  others: readonly Rect[],
  { zoom, axis }: { zoom: number; axis?: 'x' | 'y' },
): SnapResult {
  const onX = axis !== 'y';
  const onY = axis !== 'x';
  const dx = onX ? snapOffset(dragged, others, 'x', zoom) : 0;
  const dy = onY ? snapOffset(dragged, others, 'y', zoom) : 0;
  const snapped = { ...dragged, x: dragged.x + dx, y: dragged.y + dy };
  return {
    x: snapped.x,
    y: snapped.y,
    guides: [...(onX ? guidesOn(snapped, others, 'x') : []), ...(onY ? guidesOn(snapped, others, 'y') : [])],
  };
}

export interface SnappedResize extends SnappedWidth {
  /** Vertical guides on the right edge, where it lines up with other stories' edges. */
  guides: SnapGuide[];
}

/** Widths are whole px, so a right edge within this of another story's edge lines up with it. */
const EDGE_TOLERANCE = 0.5;

/**
 * The width a drag of the width handle gives, `raw` (the frame's width), snapped at `zoom` unless
 * `free` (Alt held). `box` is the story's box on the canvas: where it is, its height, and `extra`, how
 * much wider the box is than its frame. Its right edge, at `box.x + width + extra`, snaps to the left
 * and right edges of `others` within `SNAP_DISTANCE` screen px; the width also snaps to `options`.
 */
export function snapResize(
  raw: number,
  {
    zoom,
    options,
    free = false,
    box,
    others,
  }: {
    zoom: number;
    options: readonly ViewportOption[];
    free?: boolean;
    box: { x: number; y: number; height: number; extra: number };
    others: readonly Rect[];
  },
): SnappedResize {
  if (free) return { width: clampWidth(raw), guides: [] };
  let result: SnappedWidth = snapWidth(raw, { zoom, options });
  let best = result.option ? Math.abs(result.option.width - raw) : Infinity;
  for (const other of others) {
    for (const edge of [other.x, other.x + other.width]) {
      const width = Math.round(edge - box.x - box.extra);
      if (width < MIN_VIEWPORT_WIDTH || width > MAX_VIEWPORT_WIDTH) continue;
      const distance = Math.abs(width - raw);
      if (distance * zoom > SNAP_DISTANCE || distance >= best) continue;
      best = distance;
      result = { width };
    }
  }
  const right = box.x + result.width + box.extra;
  const guides = new Map<number, SnapGuide>();
  for (const other of others) {
    for (const edge of [other.x, other.x + other.width]) {
      if (Math.abs(edge - right) > EDGE_TOLERANCE) continue;
      const guide = guides.get(edge) ?? { axis: 'x', position: edge, start: box.y, end: box.y + box.height };
      guide.start = Math.min(guide.start, other.y);
      guide.end = Math.max(guide.end, other.y + other.height);
      guides.set(edge, guide);
    }
  }
  return { ...result, guides: [...guides.values()] };
}

/** A story height in whole px within the allowed range. */
export function clampHeight(height: number): number {
  return Math.min(MAX_STORY_HEIGHT, Math.max(MIN_STORY_HEIGHT, Math.round(height)));
}

export interface SnappedHeight {
  height: number;
  /** It snapped to the story's own rendered height. */
  fit?: boolean;
  /** Horizontal guides on the bottom edge, where it lines up with other stories' edges. */
  guides: SnapGuide[];
}

/**
 * The height a drag of the height handle gives, `raw` (the story's body), snapped at `zoom` unless
 * `free` (Alt held). `box` is the story's box on the canvas: where it is, its width, and `extra`, how
 * much taller the box is than its body (the title bar). Its bottom edge, at `box.y + height + extra`,
 * snaps to the top and bottom edges of `others` within `SNAP_DISTANCE` screen px; the height also
 * snaps to `natural`, the story's own rendered height, when known.
 */
export function snapHeight(
  raw: number,
  {
    zoom,
    free = false,
    natural,
    box,
    others,
  }: {
    zoom: number;
    free?: boolean;
    natural?: number;
    box: { x: number; y: number; width: number; extra: number };
    others: readonly Rect[];
  },
): SnappedHeight {
  if (free) return { height: clampHeight(raw), guides: [] };
  let result: { height: number; fit?: boolean } = { height: clampHeight(raw) };
  let best = Infinity;
  if (natural !== undefined) {
    const fit = clampHeight(natural);
    const distance = Math.abs(fit - raw);
    if (distance * zoom <= SNAP_DISTANCE) {
      best = distance;
      result = { height: fit, fit: true };
    }
  }
  for (const other of others) {
    for (const edge of [other.y, other.y + other.height]) {
      const height = Math.round(edge - box.y - box.extra);
      if (height < MIN_STORY_HEIGHT || height > MAX_STORY_HEIGHT) continue;
      const distance = Math.abs(height - raw);
      if (distance * zoom > SNAP_DISTANCE || distance >= best) continue;
      best = distance;
      result = { height };
    }
  }
  const bottom = box.y + result.height + box.extra;
  const guides = new Map<number, SnapGuide>();
  for (const other of others) {
    for (const edge of [other.y, other.y + other.height]) {
      if (Math.abs(edge - bottom) > EDGE_TOLERANCE) continue;
      const guide = guides.get(edge) ?? { axis: 'y', position: edge, start: box.x, end: box.x + box.width };
      guide.start = Math.min(guide.start, other.x);
      guide.end = Math.max(guide.end, other.x + other.width);
      guides.set(edge, guide);
    }
  }
  return { ...result, guides: [...guides.values()] };
}
