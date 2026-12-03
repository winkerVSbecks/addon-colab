import { describe, expect, it } from 'vitest';

import type { StoryItem } from '../../canvas-file';
import { ASSUMED_FRAME_HEIGHT, FRAME_GAP, MIN_FRAME_HEIGHT, MIN_FRAME_WIDTH } from '../../board/frame-defaults';
import {
  AUTO_COLUMNS,
  DEFAULT_ITEM_WIDTH,
  HEADER_SPACE,
  dropPlacement,
  framesBounds,
  layoutItems,
  nudgeFor,
  parseStoredViewport,
  placementOf,
  resizeFrame,
} from './canvas-layout';

const item = (id: string, placement?: StoryItem['placement']): StoryItem =>
  placement ? { id, storyId: `story--${id}`, placement } : { id, storyId: `story--${id}` };

describe('layoutItems', () => {
  it('keeps placed items where the file says', () => {
    const frames = layoutItems([item('a', { x: 10, y: 20, width: 300, height: 200 })]);
    expect(frames).toEqual([{ id: 'a', storyId: 'story--a', x: 10, y: 20, width: 300, height: 200, auto: false }]);
  });

  it('lays out items without a placement in rows from the origin when nothing is placed', () => {
    const items = Array.from({ length: AUTO_COLUMNS + 1 }, (_, index) => item(`i${index}`));
    const frames = layoutItems(items);
    expect(frames.every((frame) => frame.auto && frame.width === DEFAULT_ITEM_WIDTH)).toBe(true);
    expect(frames.slice(0, AUTO_COLUMNS).map((frame) => [frame.x, frame.y])).toEqual(
      Array.from({ length: AUTO_COLUMNS }, (_, column) => [column * (DEFAULT_ITEM_WIDTH + FRAME_GAP), 0]),
    );
    expect(frames.at(-1)).toMatchObject({ x: 0, y: ASSUMED_FRAME_HEIGHT + FRAME_GAP + HEADER_SPACE });
  });

  it('starts the next row below the tallest measured story of the row', () => {
    const items = Array.from({ length: AUTO_COLUMNS + 1 }, (_, index) => item(`i${index}`));
    const frames = layoutItems(items, new Map([['i1', 900]]));
    expect(frames.at(-1)!.y).toBe(900 + FRAME_GAP + HEADER_SPACE);
  });

  it('puts unplaced items to the right of the placed ones, top-aligned with the topmost', () => {
    const frames = layoutItems([
      item('a', { x: 0, y: 100, width: 300 }),
      item('new'),
      item('b', { x: 400, y: -50, width: 200, height: 100 }),
    ]);
    expect(frames.map((frame) => frame.id)).toEqual(['a', 'new', 'b']);
    expect(frames[1]).toMatchObject({ x: 600 + FRAME_GAP, y: -50, auto: true });
  });

  it('a new unplaced item does not move the ones before it', () => {
    const before = layoutItems([item('a'), item('b')]);
    const after = layoutItems([item('a'), item('b'), item('c')]);
    expect(after.slice(0, 2)).toEqual(before);
  });
});

describe('framesBounds', () => {
  it('covers every frame with room for its header', () => {
    const frames = layoutItems([
      item('a', { x: 0, y: 0, width: 100, height: 50 }),
      item('b', { x: 200, y: 100, width: 100 }),
    ]);
    expect(framesBounds(frames, new Map([['b', 80]]))).toEqual({
      x: 0,
      y: -HEADER_SPACE,
      width: 300,
      height: 180 + HEADER_SPACE,
    });
  });
  it('is undefined for no frames', () => expect(framesBounds([], new Map())).toBeUndefined());
});

describe('resizeFrame', () => {
  const start = { x: 100, width: 400, height: 300 };
  it('right edge changes the width only', () => expect(resizeFrame(start, 'right', 50, 80)).toEqual({ width: 450 }));
  it('left edge keeps the right edge in place', () =>
    expect(resizeFrame(start, 'left', 50, 0)).toEqual({ width: 350, x: 150 }));
  it('bottom edge sets a fixed height', () => expect(resizeFrame(start, 'bottom', 30, -100)).toEqual({ height: 200 }));
  it('corners change both', () => {
    expect(resizeFrame(start, 'bottom-right', 10, 10)).toEqual({ width: 410, height: 310 });
    expect(resizeFrame(start, 'bottom-left', 10, 10)).toEqual({ width: 390, x: 110, height: 310 });
  });
  it('keeps to the minimum size, and the left edge stops when it does', () => {
    expect(resizeFrame(start, 'bottom-right', -1000, -1000)).toEqual({
      width: MIN_FRAME_WIDTH,
      height: MIN_FRAME_HEIGHT,
    });
    expect(resizeFrame(start, 'left', 1000, 0)).toEqual({ width: MIN_FRAME_WIDTH, x: 500 - MIN_FRAME_WIDTH });
  });
});

describe('small helpers', () => {
  it('drops a story with its top-left at the point', () =>
    expect(dropPlacement({ x: 10.4, y: -3.6 })).toEqual({ x: 10, y: -4, width: DEFAULT_ITEM_WIDTH }));
  it('nudges with the arrow keys only', () => {
    expect(nudgeFor('ArrowLeft', false)).toEqual({ x: -10, y: 0 });
    expect(nudgeFor('ArrowDown', true)).toEqual({ x: 0, y: 50 });
    expect(nudgeFor('Enter', false)).toBeNull();
  });
  it('rounds placements and leaves out an absent height', () => {
    expect(placementOf({ x: 1.6, y: 2.2, width: 300.5 })).toEqual({ x: 2, y: 2, width: 301 });
    expect(placementOf({ x: 0, y: 0, width: 300, height: 99.4 })).toEqual({ x: 0, y: 0, width: 300, height: 99 });
  });
  it('reads back a stored viewport and ignores anything else', () => {
    expect(parseStoredViewport('{"x":1,"y":2,"zoom":0.5}')).toEqual({ x: 1, y: 2, zoom: 0.5 });
    expect(parseStoredViewport('{"x":1,"y":2,"zoom":9}')).toBeUndefined();
    expect(parseStoredViewport('nope')).toBeUndefined();
    expect(parseStoredViewport(null)).toBeUndefined();
  });
});
