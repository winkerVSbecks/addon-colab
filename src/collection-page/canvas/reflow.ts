/**
 * Moving stories out of each other's way once they change size ("Apply to all stories" changes
 * every story's width, and then their heights as they reload). Pure, so the page and the tests share
 * one definition.
 *
 * The arrangement is kept: nothing moves left or up, and a story moves only as far as it must.
 * - Side by side (their tops and bottoms overlapped): a story is pushed right, past the ones on its
 *   left, keeping the gap it had to them (at most `LAYOUT_GAP`).
 * - Then any story a story above it (or beside it) now runs into is pushed down, below it, keeping
 *   the gap it had to one above it (at most `LAYOUT_GAP`). Two that already overlapped are moved
 *   apart the same way (the lower one, or the right one at the same height, goes below), so no story
 *   overlaps another afterwards.
 */
import type { Position } from '../../collection-file';
import { LAYOUT_GAP, type Rect, type Size } from './canvas-geometry';

/** A story on the canvas: its position and size. */
export interface Box extends Rect {
  id: string;
}

const right = (box: Rect) => box.x + box.width;
const bottom = (box: Rect) => box.y + box.height;
const spanOverlap = (start: number, end: number, otherStart: number, otherEnd: number) =>
  start < otherEnd && otherStart < end;

/**
 * Positions for the stories in `before` (where they were, at the size they were) once they are the
 * size in `sizes` (a story missing from it keeps its size), so none overlaps another. `most` is the most
 * space kept between two (`LAYOUT_GAP` above).
 */
export function reflowPositions(
  before: readonly Box[],
  sizes: ReadonlyMap<string, Size>,
  most = LAYOUT_GAP,
): Map<string, Position> {
  // Only the size: the map may hold whole boxes, whose positions must not leak into the result.
  const sizeOf = (box: Box): Size => {
    const { width, height } = sizes.get(box.id) ?? box;
    return { width, height };
  };

  // Right: in order from the left, past every story that was on its left in the same row.
  const x = new Map<string, number>();
  const fromLeft = [...before].sort((a, b) => a.x - b.x || a.y - b.y);
  for (const box of fromLeft) {
    let next = box.x;
    for (const other of fromLeft) {
      if (other === box) break;
      const gap = box.x - right(other);
      if (gap < 0 || !spanOverlap(other.y, bottom(other), box.y, bottom(box))) continue;
      next = Math.max(next, x.get(other.id)! + sizeOf(other).width + Math.min(gap, most));
    }
    x.set(box.id, next);
  }

  // Down: in order from the top, below every story placed so far that it would run into.
  const placed: { box: Box; rect: Rect }[] = [];
  for (const box of [...before].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const rect = { x: x.get(box.id)!, y: box.y, ...sizeOf(box) };
    for (let moved = true; moved; ) {
      moved = false;
      for (const other of placed) {
        const gap = box.y - bottom(other.box);
        // Below one it was under it keeps its gap; one beside (or on) it goes a layout gap below it.
        const clearance = gap >= 0 ? Math.min(gap, most) : 0;
        const tooClose =
          spanOverlap(other.rect.x, right(other.rect), rect.x, right(rect)) &&
          spanOverlap(other.rect.y - clearance, bottom(other.rect) + clearance, rect.y, bottom(rect));
        if (!tooClose) continue;
        rect.y = bottom(other.rect) + (gap >= 0 ? clearance : most);
        moved = true;
      }
    }
    placed.push({ box, rect });
  }

  return new Map(placed.map(({ box, rect }) => [box.id, { x: Math.round(rect.x), y: Math.round(rect.y) }]));
}

/** A reflow in progress: the stories as they were before the change, and when it ends (ms). */
export interface Reflow {
  before: readonly Box[];
  until: number;
}

/**
 * One step of a reflow in progress, each time the page renders: the stories to save at a new position
 * (`changes`), and whether the reflow is over (`done`). Nothing moves while the person is moving or
 * resizing a story (`busy`): their own sizes are not a reason to push the others along.
 */
export function reflowStep(
  pending: Reflow | null,
  {
    boxes,
    shown,
    busy,
    now,
  }: { boxes: readonly Box[]; shown: ReadonlyMap<string, Position>; busy: boolean; now: number },
): { changes: Map<string, Position>; done: boolean } {
  if (!pending || now > pending.until) return { changes: new Map(), done: true };
  if (busy) return { changes: new Map(), done: false };
  const sizes = new Map(boxes.map((box) => [box.id, box]));
  const next = reflowPositions(
    pending.before.filter((box) => sizes.has(box.id)),
    sizes,
  );
  const changes = new Map(
    [...next].filter(([id, position]) => {
      const current = shown.get(id);
      return !current || current.x !== position.x || current.y !== position.y;
    }),
  );
  return { changes, done: false };
}
