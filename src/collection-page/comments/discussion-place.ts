/**
 * Where an open discussion goes: next to its pin, clear of the element it is about, so what the comment is
 * about can be seen while it is read. When no side has room (an element about as large as the canvas), it goes
 * where it covers the least of the story's text and controls. All boxes are in client pixels.
 */
import { storyDocument, storyRoot } from './story-dom';

interface Size {
  width: number;
  height: number;
}
export interface Box extends Size {
  left: number;
  top: number;
}
/** The area a discussion can be in. */
export interface Bounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}
export type Side = 'right' | 'left' | 'below' | 'above';

/** Between the card and what it keeps clear of; the pin's head needs more on its right. */
const GAP = 12;
const PIN_GAP = 24;
/** Above or below, a card shorter than this is not worth reading. */
const MIN_HEIGHT = 160;
/** Above or below, room for less than this makes another side better. */
const GOOD_HEIGHT = 320;
/** Beside the element is preferred to above or below it, and its right to its left, by this many px. */
const VERTICAL_COST = 100;
const LEFT_COST = 60;
/** How far the card's top is above the pin's when it is on the right of it. */
const PIN_LIFT = 14;
/** What 1px further from the pin costs, in px² of covered content. */
const DISTANCE_COST = 20;

const right = (box: Box) => box.left + box.width;
const bottom = (box: Box) => box.top + box.height;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

export function overlapArea(a: Box, b: Box): number {
  const width = Math.min(right(a), right(b)) - Math.max(a.left, b.left);
  const height = Math.min(bottom(a), bottom(b)) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

/** The part of `box` in `bounds`; undefined when none of it is. */
export function within(box: Box, bounds: Bounds): Box | undefined {
  const left = Math.max(box.left, bounds.left);
  const top = Math.max(box.top, bounds.top);
  const width = Math.min(right(box), bounds.right) - left;
  const height = Math.min(bottom(box), bounds.bottom) - top;
  return width > 0 && height > 0 ? { left, top, width, height } : undefined;
}

/** What the card keeps clear on each side: the pin, and the visible part of the element it is on. */
function edges(pin: Box, target: Box | undefined) {
  return {
    left: Math.min(pin.left, target?.left ?? Infinity) - GAP,
    right: Math.max(right(pin) + PIN_GAP, target ? right(target) + GAP : -Infinity),
    top: Math.min(pin.top, target?.top ?? Infinity) - GAP,
    bottom: Math.max(bottom(pin), target ? bottom(target) : -Infinity) + GAP,
  };
}

/**
 * The side nearest the pin with room for a card `width` wide, and the height it can have there; null when the
 * card would cover the element on every side. `target` is the part of the element that can be seen.
 */
export function clearSide(
  pin: Box,
  target: Box | undefined,
  width: number,
  bounds: Bounds,
): { side: Side; height: number } | null {
  const edge = edges(pin, target);
  const full = bounds.bottom - bounds.top;
  // Sideways the card starts level with the pin; above and below, at its left edge.
  const sides: { side: Side; height: number; distance: number }[] = [];
  if (edge.right + width <= bounds.right)
    sides.push({ side: 'right', height: full, distance: edge.right - right(pin) });
  if (edge.left - width >= bounds.left)
    sides.push({ side: 'left', height: full, distance: pin.left - edge.left + LEFT_COST });
  const below = bounds.bottom - edge.bottom;
  const above = edge.top - bounds.top;
  const short = (room: number) => Math.max(0, GOOD_HEIGHT - room);
  if (below >= MIN_HEIGHT)
    sides.push({ side: 'below', height: below, distance: edge.bottom - bottom(pin) + VERTICAL_COST + short(below) });
  if (above >= MIN_HEIGHT)
    sides.push({ side: 'above', height: above, distance: pin.top - edge.top + VERTICAL_COST + short(above) });
  if (!sides.length) return null;
  const { side, height } = sides.reduce((best, next) => (next.distance < best.distance ? next : best));
  return { side, height };
}

/** The top-left corner of a card of `size` on that side. */
export function sidePosition(
  side: Side,
  pin: Box,
  target: Box | undefined,
  size: Size,
  bounds: Bounds,
): { left: number; top: number } {
  const edge = edges(pin, target);
  const x = clamp(pin.left, bounds.left, Math.max(bounds.left, bounds.right - size.width));
  const y = clamp(pin.top, bounds.top, Math.max(bounds.top, bounds.bottom - size.height));
  if (side === 'right') return { left: edge.right, top: Math.max(bounds.top, y - PIN_LIFT) };
  if (side === 'left') return { left: edge.left - size.width, top: y };
  if (side === 'below') return { left: x, top: edge.bottom };
  return { left: x, top: edge.top - size.height };
}

/**
 * Without a clear side: the spot in `bounds` that covers the least `content`, what is in the element counting
 * twice, and then the nearest to the pin. The pin itself stays clear when it can. `current` is kept while no
 * spot is much better, so the card doesn't jump about as the canvas moves.
 */
export function quietPosition(
  pin: Box,
  target: Box | undefined,
  size: Size,
  bounds: Bounds,
  content: readonly Box[],
  current?: string,
): { left: number; top: number; spot: string } {
  const maxLeft = Math.max(bounds.left, bounds.right - size.width);
  const maxTop = Math.max(bounds.top, bounds.bottom - size.height);
  const columns = {
    after: clamp(right(pin) + PIN_GAP, bounds.left, maxLeft),
    before: clamp(pin.left - GAP - size.width, bounds.left, maxLeft),
    start: bounds.left,
    end: maxLeft,
  };
  const rows = { level: clamp(pin.top, bounds.top, maxTop), top: bounds.top, bottom: maxTop };
  const inTarget = target ? content.map((box) => overlapArea(box, target) > 0) : [];
  const spots = Object.entries(columns).flatMap(([column, left]) =>
    Object.entries(rows).map(([row, top]) => {
      // Not a spread: a DOMRect's sizes are getters, which a spread leaves out.
      const box = { left, top, width: size.width, height: size.height };
      const covered = content.reduce((sum, item, i) => sum + overlapArea(box, item) * (inTarget[i] ? 2 : 1), 0);
      const dx = Math.max(0, left - right(pin), pin.left - right(box));
      const dy = Math.max(0, top - bottom(pin), pin.top - bottom(box));
      const cost = covered + Math.hypot(dx, dy) * DISTANCE_COST + (overlapArea(box, pin) ? 1e7 : 0);
      return { left, top, spot: `${column} ${row}`, cost };
    }),
  );
  const best = spots.reduce((least, next) => (next.cost < least.cost ? next : least));
  const kept = spots.find(({ spot }) => spot === current);
  const { left, top, spot } = kept && kept.cost <= best.cost * 1.25 + 2000 ? kept : best;
  return { left, top, spot };
}

const CONTROLS = 'img, svg, video, canvas, input, textarea, select, button';
/** Enough to tell where a story is busy; the rest of a very long one is not measured. */
const MAX_CONTENT = 600;

/**
 * Where the story under a pin has text, images and controls, as fractions of its iframe's box, so they can be
 * placed again at any pan and zoom without reading the story.
 */
export function storyContent(iframe: HTMLIFrameElement | null): Box[] {
  const doc = storyDocument(iframe);
  const root = doc && storyRoot(doc);
  const view = doc?.defaultView;
  if (!root || !view?.innerWidth || !view.innerHeight) return [];
  const boxes: Box[] = [];
  const add = (rects: Iterable<DOMRect>) => {
    for (const rect of rects) {
      if (rect.width < 1 || rect.height < 1) continue;
      if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= view.innerWidth || rect.top >= view.innerHeight) continue;
      boxes.push({
        left: rect.left / view.innerWidth,
        top: rect.top / view.innerHeight,
        width: rect.width / view.innerWidth,
        height: rect.height / view.innerHeight,
      });
    }
  };
  for (const element of root.querySelectorAll(CONTROLS)) {
    if (boxes.length >= MAX_CONTENT) return boxes;
    add([element.getBoundingClientRect()]);
  }
  const texts = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const range = doc.createRange();
  while (boxes.length < MAX_CONTENT && texts.nextNode()) {
    if (!texts.currentNode.nodeValue?.trim()) continue;
    range.selectNodeContents(texts.currentNode);
    add(range.getClientRects());
  }
  return boxes;
}

/** `storyContent` where the iframe is drawn now. */
export function placeContent(content: readonly Box[], iframe: Box): Box[] {
  return content.map((box) => ({
    left: iframe.left + box.left * iframe.width,
    top: iframe.top + box.top * iframe.height,
    width: box.width * iframe.width,
    height: box.height * iframe.height,
  }));
}
