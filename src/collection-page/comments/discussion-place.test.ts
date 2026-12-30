import { describe, expect, it } from 'vitest';

import {
  type Box,
  clearSide,
  overlapArea,
  placeContent,
  quietPosition,
  sidePosition,
  within,
} from './discussion-place';

const box = (left: number, top: number, width: number, height: number): Box => ({ left, top, width, height });
const bounds = { left: 12, top: 12, right: 1188, bottom: 788 };
const card = { width: 320, height: 300 };
const pinAt = (x: number, y: number) => box(x - 10, y - 24, 20, 24);

/** The card where it would be drawn, or null when no side is clear. */
function placed(pin: Box, target: Box | undefined, size = card) {
  const clear = clearSide(pin, target, size.width, bounds);
  if (!clear) return null;
  const drawn = { width: size.width, height: Math.min(size.height, clear.height) };
  return { side: clear.side, ...drawn, ...sidePosition(clear.side, pin, target, drawn, bounds) };
}

describe('clearSide', () => {
  it('goes to the right of the pin when the thread has no element to keep clear', () => {
    expect(placed(pinAt(400, 300), undefined)).toMatchObject({ side: 'right', left: 434 });
  });

  it.each([
    ['a button', pinAt(400, 300), box(360, 280, 90, 40), 'right'],
    ['a button at the right edge', pinAt(1100, 300), box(1060, 280, 90, 40), 'left'],
    ['a wide header, pinned in its middle', pinAt(600, 80), box(20, 40, 1150, 60), 'below'],
    ['a wide footer', pinAt(600, 760), box(20, 720, 1150, 60), 'above'],
    ['a tall list', pinAt(300, 400), box(100, 0, 400, 800), 'right'],
  ])('keeps clear of %s', (_, pin, target, side) => {
    const at = placed(pin, target)!;
    expect(at.side).toBe(side);
    expect(overlapArea(at, target)).toBe(0);
    expect(overlapArea(at, pin)).toBe(0);
    expect(at.left).toBeGreaterThanOrEqual(bounds.left);
    expect(at.top).toBeGreaterThanOrEqual(bounds.top);
    expect(at.left + at.width).toBeLessThanOrEqual(bounds.right);
    expect(at.top + at.height).toBeLessThanOrEqual(bounds.bottom);
  });

  it('limits the height to the room above or below', () => {
    const clear = clearSide(pinAt(600, 480), box(20, 440, 1150, 100), 320, bounds)!;
    expect(clear).toEqual({ side: 'above', height: 416 });
  });

  it('has no side when the element fills the canvas', () => {
    expect(clearSide(pinAt(600, 400), box(12, 12, 1176, 776), 320, bounds)).toBeNull();
  });
});

describe('quietPosition', () => {
  const target = box(12, 12, 1176, 776);
  // Text in rows on the left two thirds of the page, nothing on the right.
  const rows = Array.from({ length: 30 }, (_, i) => box(30, 20 + i * 25, 760, 18));

  it('covers the empty part of the element', () => {
    const at = quietPosition(pinAt(300, 400), target, card, bounds, rows);
    expect(rows.every((row) => overlapArea({ ...at, ...card }, row) === 0)).toBe(true);
  });

  it('takes a size with getters, as a DOMRect has', () => {
    const rect = {
      get width() {
        return card.width;
      },
      get height() {
        return card.height;
      },
    };
    const measured = Object.create(rect) as typeof card;
    const at = quietPosition(pinAt(300, 400), target, measured, bounds, rows);
    expect(at).toEqual(quietPosition(pinAt(300, 400), target, card, bounds, rows));
  });

  it('stays beside the pin when nothing is known about the story', () => {
    const at = quietPosition(pinAt(300, 400), target, card, bounds, []);
    expect(at.spot).toBe('after level');
  });

  it('never covers the pin while another spot is free', () => {
    const pin = pinAt(1100, 100);
    const at = quietPosition(pin, target, card, bounds, rows);
    expect(overlapArea({ ...at, ...card }, pin)).toBe(0);
  });

  it('keeps its spot while no other is much better', () => {
    const pin = pinAt(500, 400);
    expect(quietPosition(pin, target, card, bounds, [], 'before level').spot).toBe('before level');
    expect(quietPosition(pin, target, card, bounds, rows, 'before level').spot).not.toBe('before level');
  });
});

it('cuts an element to what can be seen of it', () => {
  expect(within(box(-100, 100, 400, 50), bounds)).toEqual(box(12, 100, 288, 50));
  expect(within(box(-100, 100, 50, 50), bounds)).toBeUndefined();
});

it('places measured content on the iframe at any zoom', () => {
  expect(placeContent([box(0.5, 0.25, 0.1, 0.1)], box(100, 200, 400, 800))).toEqual([box(300, 400, 40, 80)]);
});
