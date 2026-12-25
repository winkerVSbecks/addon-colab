import { describe, expect, it } from 'vitest';

import { type AgentPlaceInput, placeAgent } from './agent-place';

/** A 1000×800 canvas and a landing page 600 wide and 3000 tall, its title bar 40, at `top` on it. */
const at = (
  top: number,
  target?: { top: number; left?: number; width?: number; height?: number },
): AgentPlaceInput => ({
  view: { left: 0, top: 0, width: 1000, height: 800 },
  frame: { left: 100, top, width: 600, height: 3040 },
  body: { left: 100, top: top + 40, width: 600, height: 3000 },
  // In the story's own pixels, as an edit is.
  target: target && {
    left: 100 + (target.left ?? 50),
    top: top + 40 + target.top,
    width: target.width ?? 200,
    height: target.height ?? 60,
  },
  size: { width: 120, height: 34 },
  icon: 28,
});

describe('on no element', () => {
  it('stands on the top left corner of the frame', () => {
    expect(placeAgent(at(100))).toEqual({ on: 'frame', x: 100, y: 100 });
  });

  it('stays at the top of the screen while the frame is scrolled under it', () => {
    expect(placeAgent(at(-1500))).toEqual({ on: 'frame', x: 100, y: 40 });
  });

  it('stays on screen sideways', () => {
    const input = at(100);
    expect(placeAgent({ ...input, frame: { ...input.frame, left: -300 } })).toMatchObject({ x: 20, y: 100 });
  });

  it('leaves the screen with the frame', () => {
    expect(placeAgent(at(-3100))).toMatchObject({ y: -60 });
    expect(placeAgent(at(900))).toMatchObject({ y: 900 });
  });
});

describe('on an element', () => {
  it('stands on its top left corner, overlapping it a little', () => {
    expect(placeAgent(at(-1500, { top: 1800 }))).toEqual({ on: 'element', x: 150, y: 347, toward: undefined });
  });

  it('goes below one at the top of the story, clear of the title bar', () => {
    // The element is at 150 to 210; above it would be over the title bar (100 to 140).
    expect(placeAgent(at(100, { top: 10 }))).toMatchObject({ on: 'element', y: 237 });
  });

  it('stays in the part on screen of one taller than the screen', () => {
    expect(placeAgent(at(-1500, { top: 100, height: 2800 }))).toMatchObject({ y: 41, toward: undefined });
  });

  it('keeps its label on screen at the right edge', () => {
    const input = at(100, { top: 300, left: 560, width: 40 });
    const { x } = placeAgent({ ...input, view: { ...input.view, width: 700 } });
    // The label ends 6px before the edge.
    expect(x - 14 + 120).toBe(694);
  });

  it('points the way from the edge of the screen to one out of view', () => {
    expect(placeAgent(at(-1500, { top: 100 }))).toEqual({ on: 'element', x: 150, y: 40, toward: 'up' });
    expect(placeAgent(at(-1500, { top: 2900 }))).toEqual({ on: 'element', x: 150, y: 794, toward: 'down' });
  });

  it('points the way inside a frame with a height of its own, not at the edge of the screen', () => {
    const input = at(100, { top: 900 });
    const body = { ...input.body, height: 200 };
    expect(placeAgent({ ...input, body })).toMatchObject({ y: 334, toward: 'down' });
  });

  it('goes with the frame when none of the story is on screen', () => {
    expect(placeAgent(at(900, { top: 100 }))).toEqual({ on: 'frame', x: 100, y: 900 });
  });
});

describe('around pins and open threads', () => {
  const badge = ({ x, y, compact }: { x: number; y: number; compact?: boolean }) => ({
    left: x - 14,
    top: y - 34,
    right: x - 14 + (compact ? 28 : 120),
    bottom: y,
  });
  const clear = (
    place: Parameters<typeof badge>[0],
    rect: { left: number; top: number; width: number; height: number },
  ) => {
    const box = badge(place);
    return (
      box.right <= rect.left ||
      box.left >= rect.left + rect.width ||
      box.bottom <= rect.top ||
      box.top >= rect.top + rect.height
    );
  };
  // The quote: 200 by 60 at 150, 340. The icon stands on it at 150, 347.
  const quote = at(-1500, { top: 1800 });
  const pin = { left: 140, top: 325, width: 20, height: 24 };

  it('stays where it was with none in the way', () => {
    const away = { left: 600, top: 100, width: 20, height: 24 };
    expect(placeAgent({ ...quote, obstacles: [away] })).toEqual(placeAgent(quote));
  });

  it("moves along the element's edge, clear of a pin on its corner", () => {
    const place = placeAgent({ ...quote, obstacles: [pin] });
    expect(place).toMatchObject({ on: 'element', y: 347 });
    expect(place.compact).toBeUndefined();
    expect(place.x).toBe(179);
    expect(clear(place, pin)).toBe(true);
  });

  it('goes to the other side of the element from a thread open over it', () => {
    const thread = { left: 100, top: 100, width: 320, height: 260 };
    const place = placeAgent({ ...quote, obstacles: [thread, pin] });
    expect(place.on).toBe('element');
    expect(clear(place, thread) && clear(place, pin)).toBe(true);
    // Still touching it.
    expect(badge(place).top).toBeLessThan(400);
    expect(badge(place).bottom).toBeGreaterThan(340);
  });

  it('drops its label where only the icon fits', () => {
    const left = { left: 0, top: 0, width: 200, height: 800 };
    const right = { left: 260, top: 0, width: 740, height: 800 };
    const place = placeAgent({ ...quote, obstacles: [left, right] });
    expect(place.compact).toBe(true);
    expect(clear(place, left) && clear(place, right)).toBe(true);
  });

  it('stays at the edge it points from', () => {
    const input = at(-1500, { top: 2900 });
    const thread = { left: 120, top: 500, width: 320, height: 290 };
    const place = placeAgent({ ...input, obstacles: [thread] });
    expect(place).toMatchObject({ y: 794, toward: 'down' });
    expect(clear(place, thread)).toBe(true);
  });

  it('moves along the frame when it is on no element', () => {
    const thread = { left: 90, top: 60, width: 100, height: 200 };
    const place = placeAgent({ ...at(100), obstacles: [thread] });
    expect(place).toMatchObject({ on: 'frame', y: 100 });
    expect(clear(place, thread)).toBe(true);
  });

  it('stays where it was when everything is covered', () => {
    const all = { left: 0, top: 0, width: 1000, height: 800 };
    expect(placeAgent({ ...quote, obstacles: [all] })).toEqual(placeAgent(quote));
  });
});
