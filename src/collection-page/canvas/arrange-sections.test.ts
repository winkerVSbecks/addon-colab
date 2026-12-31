import { describe, expect, it } from 'vitest';

import type { Position } from '../../collection-file';
import { arrangeBlocks, arrangeInSections, canvasBlocks } from './arrange-sections';
import { SECTION_GAP, SECTION_PADDING, intersects, sectionBoxes } from './canvas-geometry';

const story = (id: string, x: number, y: number, width: number, height: number, sectionId?: string) => ({
  id,
  x,
  y,
  width,
  height,
  sectionId,
});
type Story = ReturnType<typeof story>;
const moved = (stories: readonly Story[], to: ReadonlyMap<string, Position>) =>
  stories.map((entry) => ({ ...entry, ...to.get(entry.id)! }));
const offset = (stories: readonly Story[], a: string, b: string) => {
  const [from, to] = [a, b].map((id) => stories.find((entry) => entry.id === id)!);
  return [to!.x - from!.x, to!.y - from!.y];
};

// Three tall sections, one under the other, as the page lays them out; the stories in `one` are uneven.
const stacked = [
  story('a', 24, 24, 1400, 9000, 'one'),
  story('b', 1500, 311, 400, 800, 'one'),
  story('c', 24, 9200, 1400, 8000, 'two'),
  story('d', 24, 17400, 1400, 7000, 'three'),
];

describe('canvasBlocks', () => {
  it('has each section as one block and each story in no section as its own, in reading order', () => {
    const blocks = canvasBlocks([story('z', 0, 5000, 100, 100), story('y', 500, 0, 100, 100, 's'), ...stacked]);
    expect(blocks.map(({ id }) => id)).toEqual(['a', 'y', 'z', 'c', 'd']);
    expect(blocks[0]!.stories.map(({ id }) => id)).toEqual(['a', 'b']);
  });
});

describe('arrangeBlocks', () => {
  it('puts stacked sections side by side, tops aligned, and keeps the stories inside them as they are', () => {
    const next = moved(stacked, arrangeBlocks(stacked, 'columns'));
    const [one, two, three] = [...sectionBoxes(next).values()];
    expect([one!.y, two!.y, three!.y]).toEqual([0, 0, 0]);
    expect(two!.x).toBe(one!.x + one!.width + SECTION_GAP);
    expect(three!.x).toBe(two!.x + two!.width + SECTION_GAP);
    expect(offset(next, 'a', 'b')).toEqual(offset(stacked, 'a', 'b'));
  });

  it('puts them back under each other as rows, left edges aligned', () => {
    const next = moved(stacked, arrangeBlocks(moved(stacked, arrangeBlocks(stacked, 'columns')), 'rows'));
    const [one, two, three] = [...sectionBoxes(next).values()];
    expect([one!.x, two!.x, three!.x]).toEqual([0, 0, 0]);
    expect(two!.y).toBe(one!.y + one!.height + SECTION_GAP);
    expect(three!.y).toBe(two!.y + two!.height + SECTION_GAP);
  });

  it('wraps the grid into rows, with stories in no section as blocks of their own', () => {
    const boxes = Array.from({ length: 6 }, (_, i) =>
      story(`s${i}`, 0, i * 2000, 1400, 900, i < 5 ? `s${i}` : undefined),
    );
    const next = moved(boxes, arrangeBlocks(boxes, 'grid'));
    const rows = new Set([...sectionBoxes(next).values()].map(({ y }) => y));
    expect(rows.size).toBeGreaterThan(1);
    expect(rows.size).toBeLessThan(5);
    const blocks = canvasBlocks(next);
    for (const a of blocks) for (const b of blocks) if (a !== b) expect(intersects(a, b)).toBe(false);
  });

  it('starts at the corner of what is there, and changes nothing the second time', () => {
    const away = stacked.map((entry) => ({ ...entry, x: entry.x + 300, y: entry.y - 700 }));
    for (const arrangement of ['grid', 'rows', 'columns'] as const) {
      const first = arrangeBlocks(away, arrangement);
      expect(first.get('a')).toEqual({ x: 324, y: -676 });
      expect(arrangeBlocks(moved(away, first), arrangement)).toEqual(first);
    }
  });

  it('has nothing to move on an empty canvas', () => {
    expect(arrangeBlocks([], 'grid').size).toBe(0);
  });
});

describe('arrangeInSections', () => {
  const boxes = [
    story('a', 24, 24, 400, 300, 'one'),
    story('b', 24, 364, 400, 300, 'one'),
    story('c', 600, 24, 400, 300, 'two'),
    story('d', 24, 900, 400, 300),
  ];

  it('lays out each section from its own corner and moves a section it grew into out of the way', () => {
    const next = moved(boxes, arrangeInSections(boxes, 'columns'));
    expect(next[0]).toMatchObject({ x: 24, y: 24 });
    expect(next[1]).toMatchObject({ x: 464, y: 24 });
    const { one, two } = Object.fromEntries(sectionBoxes(next));
    expect(two!.x).toBeGreaterThanOrEqual(one!.x + one!.width);
    expect(two!.y).toBe(24 - SECTION_PADDING);
    // Nothing reached the story below.
    expect(next[3]).toEqual(boxes[3]);
  });

  it('leaves sections side by side when their stories are stacked in them', () => {
    const wide = moved(boxes, arrangeInSections(boxes, 'columns'));
    const next = moved(wide, arrangeInSections(wide, 'rows'));
    expect(next[1]!.x).toBe(next[0]!.x);
    expect(next[2]).toEqual(wide[2]);
  });
});
