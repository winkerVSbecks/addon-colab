/**
 * Snapping a dragged story to the other stories on the canvas. Pure, so the drag and the tests share
 * one definition. All rects and guides are in world coordinates.
 *
 * Each axis snaps on its own: an edge of the dragged story to an edge of another (left or right on x,
 * top or bottom on y), or its centre to another's centre, when within `SNAP_DISTANCE` screen px. The
 * nearest candidate wins.
 */
import type { Rect } from './canvas-geometry';
import { SNAP_DISTANCE } from './canvas-geometry';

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
 * range on an axis, that axis is unchanged and has no guides.
 */
export function snapRect(dragged: Rect, others: readonly Rect[], { zoom }: { zoom: number }): SnapResult {
  const dx = snapOffset(dragged, others, 'x', zoom);
  const dy = snapOffset(dragged, others, 'y', zoom);
  const snapped = { ...dragged, x: dragged.x + dx, y: dragged.y + dy };
  return { x: snapped.x, y: snapped.y, guides: [...guidesOn(snapped, others, 'x'), ...guidesOn(snapped, others, 'y')] };
}
