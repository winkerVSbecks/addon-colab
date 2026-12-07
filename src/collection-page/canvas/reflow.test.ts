import { describe, expect, it } from 'vitest';

import { LAYOUT_GAP, type Size } from './canvas-geometry';
import { type Box, type Reflow, reflowPositions, reflowStep } from './reflow';

const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The boxes after a reflow: each at its new position with its new size. */
function after(before: readonly Box[], sizes: ReadonlyMap<string, Size>): Box[] {
  const positions = reflowPositions(before, sizes);
  return before.map((box) => ({ id: box.id, ...positions.get(box.id)!, ...(sizes.get(box.id) ?? box) }));
}

/** Pairs that overlap. */
function overlapping(boxes: readonly Box[]): string[] {
  return boxes.flatMap((a, i) => boxes.slice(i + 1).flatMap((b) => (overlap(a, b) ? [`${a.id}/${b.id}`] : [])));
}

const allSized = (boxes: readonly Box[], size: Partial<Size>) =>
  new Map(boxes.map((box) => [box.id, { width: size.width ?? box.width, height: size.height ?? box.height }]));

describe('reflowPositions', () => {
  it('keeps every story in place when nothing grows into another', () => {
    const before: Box[] = [
      { id: 'a', x: 0, y: 0, width: 482, height: 300 },
      { id: 'b', x: 2000, y: 0, width: 482, height: 300 },
    ];
    const positions = reflowPositions(before, allSized(before, { width: 836 }));
    expect(positions.get('a')).toEqual({ x: 0, y: 0 });
    expect(positions.get('b')).toEqual({ x: 2000, y: 0 });
  });

  it('never pulls stories closer when they shrink', () => {
    const before: Box[] = [
      { id: 'a', x: 0, y: 0, width: 836, height: 300 },
      { id: 'b', x: 876, y: 0, width: 836, height: 300 },
    ];
    expect(reflowPositions(before, allSized(before, { width: 322 })).get('b')).toEqual({ x: 876, y: 0 });
  });

  it('pushes a row to the right, keeping its gaps', () => {
    const before: Box[] = ['a', 'b', 'c', 'd'].map((id, index) => ({
      id,
      x: index * (482 + LAYOUT_GAP),
      y: 0,
      width: 482,
      height: 300,
    }));
    const positions = reflowPositions(before, allSized(before, { width: 836 }));
    expect([...positions.values()]).toEqual([0, 1, 2, 3].map((index) => ({ x: index * (836 + LAYOUT_GAP), y: 0 })));
  });

  it('keeps a smaller gap than the layout gap, and closes a larger one to it only as needed', () => {
    const before: Box[] = [
      { id: 'a', x: 0, y: 0, width: 482, height: 300 },
      { id: 'b', x: 492, y: 0, width: 482, height: 300 },
      { id: 'c', x: 1500, y: 0, width: 482, height: 300 },
    ];
    const positions = reflowPositions(before, allSized(before, { width: 836 }));
    expect(positions.get('b')).toEqual({ x: 846, y: 0 });
    expect(positions.get('c')).toEqual({ x: 846 + 836 + LAYOUT_GAP, y: 0 });
  });

  it('pushes the stories below down when a story grows taller', () => {
    const before: Box[] = [
      { id: 'a', x: 0, y: 0, width: 482, height: 300 },
      { id: 'b', x: 0, y: 340, width: 482, height: 300 },
      { id: 'c', x: 0, y: 680, width: 482, height: 300 },
    ];
    const positions = reflowPositions(before, new Map([['a', { width: 482, height: 600 }]]));
    expect(positions.get('b')).toEqual({ x: 0, y: 640 });
    expect(positions.get('c')).toEqual({ x: 0, y: 980 });
  });

  it('moves a story in the next row down, not sideways, when one above it grows into it', () => {
    const before: Box[] = [
      { id: 'a', x: 0, y: 0, width: 482, height: 200 },
      { id: 'b', x: 600, y: 240, width: 482, height: 200 },
    ];
    const positions = reflowPositions(before, new Map([['a', { width: 836, height: 400 }]]));
    expect(positions.get('b')).toEqual({ x: 600, y: 440 });
  });

  it('keeps a grid a grid: rows move right, the next row moves down', () => {
    const before: Box[] = [];
    for (let row = 0; row < 3; row++) {
      for (let column = 0; column < 4; column++) {
        before.push({ id: `${row}-${column}`, x: column * 522, y: row * 340, width: 482, height: 300 });
      }
    }
    const positions = reflowPositions(before, allSized(before, { width: 836, height: 500 }));
    for (const box of before) {
      const [row = 0, column = 0] = box.id.split('-').map(Number);
      expect(positions.get(box.id)).toEqual({ x: column * (836 + LAYOUT_GAP), y: row * (500 + LAYOUT_GAP) });
    }
  });

  it('moves stories that already overlapped apart: the lower one goes below', () => {
    const before: Box[] = [
      { id: 'a', x: 0, y: 0, width: 482, height: 300 },
      { id: 'b', x: 100, y: 100, width: 482, height: 300 },
    ];
    expect(reflowPositions(before, allSized(before, { width: 836 })).get('b')).toEqual({ x: 100, y: 340 });
  });

  it('pushes the stories beside a story that grew from one viewport to another, even once it overlaps', () => {
    // One story was given Tablet on its own (overlapping its neighbour), then Tablet was applied to all.
    const before: Box[] = [
      { id: 'a', x: 0, y: 0, width: 836, height: 300 },
      { id: 'b', x: 522, y: 0, width: 482, height: 300 },
    ];
    const positions = reflowPositions(before, allSized(before, { width: 836 }));
    expect(
      after(before, allSized(before, { width: 836 })).every((box, index, all) =>
        all.every((other) => other === box || !overlap(box, other)),
      ),
    ).toBe(true);
    expect(positions.get('a')).toEqual({ x: 0, y: 0 });
  });

  it('takes only the sizes from boxes given as sizes, not their positions', () => {
    const before: Box[] = [
      { id: 'a', x: 0, y: 0, width: 482, height: 98 },
      { id: 'b', x: 522, y: 0, width: 482, height: 98 },
    ];
    const now = new Map(before.map((box) => [box.id, { ...box, width: box.id === 'a' ? 836 : box.width }]));
    expect(reflowPositions(before, now).get('b')).toEqual({ x: 876, y: 0 });
  });

  it('uses the size it had for a story without a new one', () => {
    const before: Box[] = [
      { id: 'a', x: 0, y: 0, width: 482, height: 300 },
      { id: 'b', x: 522, y: 0, width: 482, height: 300 },
    ];
    expect(reflowPositions(before, new Map()).get('b')).toEqual({ x: 522, y: 0 });
  });

  it('never leaves an overlap, for any layout and sizes', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (let round = 0; round < 300; round++) {
      const before: Box[] = [];
      const count = 2 + Math.floor(random() * 10);
      for (let attempt = 0; before.length < count && attempt < 200; attempt++) {
        const box = {
          id: `s${before.length}`,
          x: Math.round(random() * 2000),
          y: Math.round(random() * 1500),
          width: 200 + Math.round(random() * 600),
          height: 100 + Math.round(random() * 500),
        };
        if (random() < 0.2 || !before.some((other) => overlap(other, box))) before.push(box);
      }
      const sizes = new Map(
        before.map((box) => [
          box.id,
          { width: 200 + Math.round(random() * 1200), height: 100 + Math.round(random() * 900) },
        ]),
      );
      expect(overlapping(after(before, sizes))).toEqual([]);
    }
  });
});

describe('reflowStep', () => {
  const before: Box[] = [
    { id: 'a', x: 0, y: 0, width: 482, height: 98 },
    { id: 'b', x: 522, y: 0, width: 482, height: 98 },
  ];
  const pending: Reflow = { before, until: 1000 };
  // 'a' has grown to Tablet: 'b' must move right.
  const boxes: Box[] = [{ ...before[0]!, width: 836 }, before[1]!];
  const shown = new Map(before.map((box) => [box.id, { x: box.x, y: box.y }]));

  it('moves the stories that need to move', () => {
    const step = reflowStep(pending, { boxes, shown, busy: false, now: 500 });
    expect(step).toEqual({ changes: new Map([['b', { x: 876, y: 0 }]]), done: false });
  });

  it('moves nothing while a story is being moved or resized', () => {
    expect(reflowStep(pending, { boxes, shown, busy: true, now: 500 })).toEqual({ changes: new Map(), done: false });
  });

  it('moves nothing once every story is where it should be', () => {
    const moved = new Map([...shown, ['b', { x: 876, y: 0 }]]);
    expect(reflowStep(pending, { boxes, shown: moved, busy: false, now: 500 }).changes.size).toBe(0);
  });

  it('ends once its time is up', () => {
    expect(reflowStep(pending, { boxes, shown, busy: false, now: 1001 })).toEqual({ changes: new Map(), done: true });
  });

  it('ignores stories removed since it started', () => {
    const step = reflowStep(pending, { boxes: [boxes[0]!], shown, busy: false, now: 500 });
    expect(step.changes.size).toBe(0);
  });

  it('does nothing without a pending reflow', () => {
    expect(reflowStep(null, { boxes, shown, busy: false, now: 500 })).toEqual({ changes: new Map(), done: true });
  });
});
