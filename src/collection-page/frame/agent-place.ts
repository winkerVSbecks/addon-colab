/**
 * Where the agent's icon goes (`AgentPresenceBadge`), in client pixels of the collection page. Pure.
 *
 * - On an element: at its top left corner, above it where there is room under the title bar, else below it, or
 *   inside one too tall for that.
 * - On an element that is out of view: at the edge of the visible story nearest to it, saying which way it is.
 * - On no element: above the frame's top left corner, and when that is out of view, down or along the frame to
 *   the first place that is not. It leaves the screen only with the frame itself.
 * - Where a pin, an open thread or the canvas's control bar is in the way: the nearest place clear of them that is still at the element
 *   (or the frame), without its label if only the icon fits. With no such place it stays where it was.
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
  /** Only the icon fits here, not its label. */
  compact?: boolean;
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
  /** What it must not cover: pins, open threads and the canvas's control bar. */
  obstacles?: readonly Rect[];
}

/** Kept clear at the edges of the screen: the ring reaches 5px past the icon. A canvas zoomed to fit leaves this much. */
const EDGE = 6;
/** Kept clear between the badge and a pin or an open thread. */
const CLEAR = 5;

const right = (rect: Rect) => rect.left + rect.width;
const bottom = (rect: Rect) => rect.top + rect.height;
/** `value` between `low` and `high`; `low` when they cross. */
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

const overlaps = (a: Rect, b: Rect) => a.left < right(b) && right(a) > b.left && a.top < bottom(b) && bottom(a) > b.top;
const grow = (rect: Rect, by: number): Rect => ({
  left: rect.left - by,
  top: rect.top - by,
  width: rect.width + 2 * by,
  height: rect.height + 2 * by,
});

export function placeAgent(input: AgentPlaceInput): AgentPlace {
  const place = idealPlace(input);
  const obstacles = (input.obstacles ?? []).map((rect) => grow(rect, CLEAR));
  const { view, size, icon } = input;
  const half = icon / 2;
  const box = (x: number, y: number, width: number): Rect => ({
    left: x - half,
    top: y - size.height,
    width,
    height: size.height,
  });
  if (!obstacles.some((rect) => overlaps(rect, box(place.x, place.y, size.width)))) return place;

  // Where it still belongs: touching the element (or, at the edge of the screen, along that edge), else the frame.
  const seen = intersectRects(view, input.body);
  const { on, toward } = place;
  const home =
    on === 'frame' || !input.target
      ? input.frame
      : toward === 'up' || toward === 'down'
        ? { left: seen.left, top: place.y - size.height, width: seen.width, height: size.height }
        : toward
          ? { left: place.x - half, top: seen.top, width: icon, height: seen.height }
          : intersectRects(seen, input.target);
  const near = grow(home, half);
  const screen = grow(view, -EDGE);
  for (const width of [size.width, icon]) {
    const xs = [place.x];
    const ys = [place.y];
    if (on === 'element' && !toward) {
      xs.push(home.left - width + half, right(home) + half);
      ys.push(home.top + icon / 4, bottom(home) - icon / 4 + size.height);
    }
    for (const rect of obstacles) {
      xs.push(rect.left - width + half, right(rect) + half);
      ys.push(rect.top, bottom(rect) + size.height);
    }
    let best: { x: number; y: number; far: number } | undefined;
    for (const x of xs) {
      for (const y of ys) {
        const far = Math.hypot(x - place.x, y - place.y);
        const at = box(x, y, width);
        if (best && best.far <= far) continue;
        if (at.left < screen.left || at.top < screen.top || right(at) > right(screen) || bottom(at) > bottom(screen))
          continue;
        if (!overlaps(near, box(x, y, icon)) || obstacles.some((rect) => overlaps(rect, at))) continue;
        best = { x, y, far };
      }
    }
    if (best) return { ...place, x: best.x, y: best.y, ...(width === icon ? { compact: true } : {}) };
  }
  return place;
}

function idealPlace({ view, frame, body, target, size, icon }: AgentPlaceInput): AgentPlace {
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
