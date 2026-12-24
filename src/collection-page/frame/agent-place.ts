/**
 * Where the agent's icon goes (`AgentPresenceBadge`), in client pixels of the collection page. Pure.
 *
 * - On an element: at its top left corner, above it where there is room under the title bar, else below it, or
 *   inside one too tall for that.
 * - On an element that is out of view: at the edge of the visible story nearest to it, saying which way it is.
 * - On no element: above the frame's top left corner, and when that is out of view, down or along the frame to
 *   the first place that is not. It leaves the screen only with the frame itself.
 */
import { type Rect, intersectRects } from '../comments/frame-geometry';

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface AgentPlace {
  /** The point under the middle of the icon: the icon and its label stand on it. */
  x: number;
  y: number;
  on: 'element' | 'frame';
  /** The way to the element, when it is out of view. */
  toward?: Direction;
}

export interface AgentPlaceInput {
  /** The canvas: what is on screen. */
  view: Rect;
  /** The story's frame with its title bar, and the story in it. */
  frame: Rect;
  body: Rect;
  /** The element, if it is known. */
  target?: Rect;
  /** The badge, as drawn. */
  size: { width: number; height: number };
  /** The icon's width, as drawn. */
  icon: number;
}

/** Kept clear at the edges of the screen: the ring reaches 5px past the icon. A canvas zoomed to fit leaves this much. */
const EDGE = 6;

const right = (rect: Rect) => rect.left + rect.width;
const bottom = (rect: Rect) => rect.top + rect.height;
/** `value` between `low` and `high`; `low` when they cross. */
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

export function placeAgent({ view, frame, body, target, size, icon }: AgentPlaceInput): AgentPlace {
  const half = icon / 2;
  const minX = view.left + EDGE + half;
  const minY = view.top + EDGE + size.height;
  const seen = intersectRects(view, body);

  if (!target || seen.width < 1 || seen.height < 1) {
    return {
      on: 'frame',
      x: clamp(minX, frame.left, Math.max(frame.left, right(frame) - half)),
      y: clamp(minY, frame.top, bottom(frame)),
    };
  }

  const maxX = right(view) - EDGE - (size.width - half);
  const at = (x: number, y: number, toward?: Direction): AgentPlace => ({
    on: 'element',
    x: clamp(x, minX, maxX),
    y: clamp(y, minY, bottom(view) - EDGE),
    toward,
  });

  // A few pixels showing at an edge are as good as none.
  const margin = Math.min(4, target.width / 2, target.height / 2);
  const toward: Direction | undefined =
    bottom(target) - margin < seen.top
      ? 'up'
      : target.top + margin > bottom(seen)
        ? 'down'
        : right(target) - margin < seen.left
          ? 'left'
          : target.left + margin > right(seen)
            ? 'right'
            : undefined;
  const x = clamp(target.left, seen.left, right(seen));
  if (toward === 'up') return at(x, seen.top + EDGE + size.height, toward);
  if (toward === 'down') return at(x, bottom(seen) - EDGE, toward);

  // The icon overlaps the element a little, so it is clear which one it is on.
  const overlap = icon / 4;
  const above = target.top + overlap;
  if (above - size.height >= Math.max(seen.top, view.top + EDGE)) return at(x, above, toward);
  const below = bottom(target) - overlap + size.height;
  if (target.height <= 3 * size.height && below <= bottom(view) - EDGE) return at(x, below, toward);
  return at(x, Math.max(target.top, seen.top) + overlap + size.height, toward);
}
