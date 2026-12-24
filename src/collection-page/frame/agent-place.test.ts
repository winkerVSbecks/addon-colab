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
    expect(placeAgent(at(-1500))).toEqual({ on: 'frame', x: 100, y: 42 });
  });

  it('stays on screen sideways', () => {
    const input = at(100);
    expect(placeAgent({ ...input, frame: { ...input.frame, left: -300 } })).toMatchObject({ x: 22, y: 100 });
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
    expect(placeAgent(at(-1500, { top: 100, height: 2800 }))).toMatchObject({ y: 42, toward: undefined });
  });

  it('keeps its label on screen at the right edge', () => {
    const input = at(100, { top: 300, left: 560, width: 40 });
    const { x } = placeAgent({ ...input, view: { ...input.view, width: 700 } });
    // The label ends 8px before the edge.
    expect(x - 14 + 120).toBe(692);
  });

  it('points the way from the edge of the screen to one out of view', () => {
    expect(placeAgent(at(-1500, { top: 100 }))).toEqual({ on: 'element', x: 150, y: 42, toward: 'up' });
    expect(placeAgent(at(-1500, { top: 2900 }))).toEqual({ on: 'element', x: 150, y: 792, toward: 'down' });
  });

  it('points the way inside a frame with a height of its own, not at the edge of the screen', () => {
    const input = at(100, { top: 900 });
    const body = { ...input.body, height: 200 };
    expect(placeAgent({ ...input, body })).toMatchObject({ y: 332, toward: 'down' });
  });

  it('goes with the frame when none of the story is on screen', () => {
    expect(placeAgent(at(900, { top: 100 }))).toEqual({ on: 'frame', x: 100, y: 900 });
  });
});
