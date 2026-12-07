import { describe, expect, it } from 'vitest';

import { SNAP_DISTANCE } from './canvas-geometry';
import { DEFAULT_VIEWPORT_OPTIONS } from '../../viewports';
import { snapHeight, snapRect, snapResize } from './canvas-snapping';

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

describe('snapResize', () => {
  const options = DEFAULT_VIEWPORT_OPTIONS; // 320, 414, 834, 1280
  // A story at (0, 300), 2px wider than its frame; the other story spans x 500 to 700, y 0 to 100.
  const box = { x: 0, y: 300, height: 80, extra: 2 };
  const other = rect(500, 0, 200, 100);
  const at = (raw: number, zoom = 1, more: { free?: boolean; others?: ReturnType<typeof rect>[] } = {}) =>
    snapResize(raw, { zoom, options, box, others: more.others ?? [other], free: more.free });

  it("snaps the right edge to another story's left edge, with a guide spanning both", () => {
    expect(at(503)).toEqual({ width: 498, guides: [{ axis: 'x', position: 500, start: 0, end: 380 }] });
  });

  it("snaps the right edge to another story's right edge (the same width when left edges line up)", () => {
    expect(at(693).width).toBe(698);
    const above = rect(0, 0, 602, 100);
    expect(at(595, 1, { others: [above] }).width).toBe(600);
  });

  it('measures the distance in screen px at the zoom', () => {
    // 6 world px: 1.5 screen px at 25% and 12 at 200%.
    expect(at(504, 0.25).width).toBe(498);
    expect(at(504, 2)).toEqual({ width: 504, guides: [] });
    expect(at(501, 2).width).toBe(498);
  });

  it('still snaps to a viewport, and names it', () => {
    expect(at(323)).toEqual({ width: 320, option: options[0], guides: [] });
  });

  it('takes the nearer of a viewport and an edge; a viewport wins a tie', () => {
    const near = (edge: number) => [rect(edge, 0, 100, 100)];
    // Viewport 320 is 5 away; edge at 324 + 2 is 1 away.
    expect(at(325, 1, { others: near(326) })).toEqual({
      width: 324,
      guides: [{ axis: 'x', position: 326, start: 0, end: 380 }],
    });
    // Viewport 320 is 3 away; edge at 330 + 2 is 7 away.
    expect(at(323, 1, { others: near(332) }).option?.width).toBe(320);
    // Both 3 away.
    expect(at(323, 1, { others: near(328) })).toMatchObject({ width: 320, option: options[0] });
  });

  it('shows a guide when a viewport snap lines up with an edge', () => {
    expect(at(321, 1, { others: [rect(322, 0, 10, 10)] }).guides).toEqual([
      { axis: 'x', position: 322, start: 0, end: 380 },
    ]);
  });

  it('does not snap with Alt held', () => {
    expect(at(503, 1, { free: true })).toEqual({ width: 503, guides: [] });
    expect(at(321, 1, { free: true })).toEqual({ width: 321, guides: [] });
  });

  it('ignores an edge that would make the width out of range', () => {
    expect(at(40, 1, { others: [rect(38, 0, 100, 10)] })).toEqual({ width: 40, guides: [] });
  });

  it('joins stories that share the edge into one guide', () => {
    const below = rect(300, 600, 200, 50);
    expect(at(502, 1, { others: [other, below] }).guides).toEqual([{ axis: 'x', position: 500, start: 0, end: 650 }]);
  });
});

describe('snapHeight', () => {
  // A story at (0, 0) whose title bar is 30px tall, below and beside a neighbour from y 0 to 400.
  const box = { x: 0, y: 0, width: 300, extra: 30 };
  const neighbour = rect(400, 0, 200, 400);

  it('snaps its bottom edge to another story’s bottom edge, with a guide across both', () => {
    const result = snapHeight(366, { zoom: 1, box, others: [neighbour] });
    expect(result.height).toBe(370);
    expect(result.guides).toEqual([{ axis: 'y', position: 400, start: 0, end: 600 }]);
  });

  it('snaps within SNAP_DISTANCE screen px at any zoom', () => {
    // 10 world px off is 5 screen px at 50% zoom: in range.
    expect(snapHeight(360, { zoom: 0.5, box, others: [neighbour] }).height).toBe(370);
    // The same distance at 200% zoom is 20 screen px: out of range.
    expect(snapHeight(360, { zoom: 2, box, others: [neighbour] })).toEqual({ height: 360, guides: [] });
    expect(SNAP_DISTANCE).toBeLessThan(20);
  });

  it('snaps to the story’s own height (fit), which wins a tie', () => {
    expect(snapHeight(503, { zoom: 1, box, others: [], natural: 500 })).toEqual({ height: 500, fit: true, guides: [] });
    const tie = snapHeight(373, { zoom: 1, box, others: [neighbour], natural: 376 });
    expect(tie.fit).toBe(true);
    expect(tie.height).toBe(376);
  });

  it('does not snap with Alt (free) and stays within the allowed range', () => {
    expect(snapHeight(366.4, { zoom: 1, free: true, box, others: [neighbour], natural: 368 })).toEqual({
      height: 366,
      guides: [],
    });
    expect(snapHeight(-50, { zoom: 1, box, others: [] }).height).toBe(40);
    expect(snapHeight(1e9, { zoom: 1, box, others: [] }).height).toBe(20_000);
  });
});
