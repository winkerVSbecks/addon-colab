import { describe, expect, it } from 'vitest';

import { SNAP_DISTANCE } from './canvas-geometry';
import { snapRect } from './canvas-snapping';

const rect = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

// A target far away on the other axis, so only one axis can snap in each test.
const target = rect(0, 0, 100, 50);

describe('snapRect', () => {
  it('snaps left to left', () => {
    const result = snapRect(rect(5, 500, 40, 40), [target], { zoom: 1 });
    expect(result.x).toBe(0);
    expect(result.y).toBe(500);
    expect(result.guides).toEqual([{ axis: 'x', position: 0, start: 0, end: 540 }]);
  });

  it('snaps left to right', () => {
    expect(snapRect(rect(104, 500, 40, 40), [target], { zoom: 1 }).x).toBe(100);
  });

  it('snaps right to left', () => {
    expect(snapRect(rect(-37, 500, 40, 40), [target], { zoom: 1 }).x).toBe(-40);
  });

  it('snaps right to right', () => {
    expect(snapRect(rect(63, 500, 40, 40), [target], { zoom: 1 }).x).toBe(60);
  });

  it('snaps top to top, top to bottom and bottom to bottom', () => {
    expect(snapRect(rect(500, -2, 40, 40), [target], { zoom: 1 }).y).toBe(0);
    expect(snapRect(rect(500, 47, 40, 40), [target], { zoom: 1 }).y).toBe(50);
    expect(snapRect(rect(500, 13, 40, 40), [target], { zoom: 1 }).y).toBe(10);
  });

  it('snaps centre to centre, with a guide through both centres', () => {
    const result = snapRect(rect(33, 500, 40, 40), [target], { zoom: 1 });
    expect(result.x).toBe(30);
    expect(result.guides).toEqual([{ axis: 'x', position: 50, start: 0, end: 540 }]);
  });

  it('does not snap a centre to an edge', () => {
    // The dragged centre (x 2) is near the target's left edge (0), but no edge is in range.
    const result = snapRect(rect(-18, 500, 40, 40), [target], { zoom: 1 });
    expect(result.x).toBe(-18);
    expect(result.guides).toEqual([]);
  });

  it('snaps each axis on its own', () => {
    const result = snapRect(rect(103, 54, 40, 40), [target], { zoom: 1 });
    expect(result).toMatchObject({ x: 100, y: 50 });
    expect(result.guides).toHaveLength(2);
    expect(result.guides.map((guide) => guide.axis).sort()).toEqual(['x', 'y']);
  });

  it('picks the nearest candidate', () => {
    const near = rect(300, 0, 100, 50);
    // The left edge (297) is 3 px from near's left edge and 5 px from the small story's right edge.
    const result = snapRect(rect(297, 500, 40, 40), [rect(288, 0, 4, 10), near], { zoom: 1 });
    expect(result.x).toBe(300);
  });

  it('returns the rect unchanged with no guides when nothing is in range', () => {
    const dragged = rect(400, 400, 40, 40);
    expect(snapRect(dragged, [target], { zoom: 1 })).toEqual({ x: 400, y: 400, guides: [] });
    expect(snapRect(dragged, [], { zoom: 1 })).toEqual({ x: 400, y: 400, guides: [] });
  });

  it('measures the snap distance in screen px', () => {
    const offset = SNAP_DISTANCE + 2; // world px from the target's left edge
    const dragged = rect(offset, 500, 40, 40);
    expect(snapRect(dragged, [target], { zoom: 1 }).x).toBe(offset);
    // At 50% the same world gap is 5 screen px, inside the snap distance.
    expect(snapRect(dragged, [target], { zoom: 0.5 }).x).toBe(0);
    // At 200% a 5 world px gap is 10 screen px, outside it.
    expect(snapRect(rect(5, 500, 40, 40), [target], { zoom: 2 }).x).toBe(5);
  });

  it('snaps at exactly the snap distance', () => {
    expect(snapRect(rect(SNAP_DISTANCE, 500, 40, 40), [target], { zoom: 1 }).x).toBe(0);
  });

  it('draws one guide per line, spanning every story on it', () => {
    const below = rect(0, 200, 60, 30);
    const result = snapRect(rect(4, 500, 40, 40), [target, below], { zoom: 1 });
    expect(result.x).toBe(0);
    expect(result.guides).toEqual([{ axis: 'x', position: 0, start: 0, end: 540 }]);
  });

  it('draws a guide for every line that lines up after the snap', () => {
    // Same width as the target: left snaps to left, so right lines up with right too.
    const result = snapRect(rect(3, 500, 100, 40), [target], { zoom: 1 });
    expect(result.x).toBe(0);
    expect(result.guides.map((guide) => guide.position).sort((a, b) => a - b)).toEqual([0, 50, 100]);
  });

  it('spans a horizontal guide across both stories', () => {
    const result = snapRect(rect(500, 52, 40, 40), [target], { zoom: 1 });
    expect(result.guides).toEqual([{ axis: 'y', position: 50, start: 0, end: 540 }]);
  });
});
