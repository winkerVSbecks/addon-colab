import { describe, expect, it } from 'vitest';

import { DESKTOP_WIDTH, dropIndex, gridLayout, moveTarget, stepTarget } from './collection-layout';

describe('gridLayout', () => {
  it('fits as many minimum-width cards as it can, then shares the width', () => {
    // (1000 + 24) / (280 + 24) = 3.37 → 3 columns; (1000 - 48) / 3 = 317.
    expect(gridLayout(1000)).toEqual({ columns: 3, cardWidth: 317, scale: 315 / DESKTOP_WIDTH });
  });
  it('keeps one column when narrower than a card', () => {
    const layout = gridLayout(200);
    expect(layout.columns).toBe(1);
    expect(layout.cardWidth).toBe(200);
  });
  it('never returns a non-positive scale', () => {
    expect(gridLayout(0).scale).toBeGreaterThan(0);
  });
});

describe('dropIndex', () => {
  // Two rows of two 100×100 cards, 20px apart.
  const grid = [
    { left: 0, top: 0, right: 100, bottom: 100 },
    { left: 120, top: 0, right: 220, bottom: 100 },
    { left: 0, top: 120, right: 100, bottom: 220 },
    { left: 120, top: 120, right: 220, bottom: 220 },
  ];

  it('grid: before the first card', () => {
    expect(dropIndex('grid', grid, { x: 10, y: 50 })).toBe(0);
  });
  it('grid: between cards in a row, by their middles', () => {
    expect(dropIndex('grid', grid, { x: 70, y: 50 })).toBe(1);
    expect(dropIndex('grid', grid, { x: 180, y: 50 })).toBe(2);
  });
  it('grid: the second row counts the whole first row', () => {
    expect(dropIndex('grid', grid, { x: 10, y: 150 })).toBe(2);
    expect(dropIndex('grid', grid, { x: 200, y: 150 })).toBe(4);
  });
  it('grid: in the gap between rows, before the next row', () => {
    expect(dropIndex('grid', grid, { x: 200, y: 110 })).toBe(2);
  });
  it('grid: below everything is the end', () => {
    expect(dropIndex('grid', grid, { x: 0, y: 500 })).toBe(4);
  });

  const rows = [
    { left: 0, top: 0, right: 800, bottom: 100 },
    { left: 0, top: 120, right: 800, bottom: 420 },
  ];
  it('rows: by the middle of each row', () => {
    expect(dropIndex('rows', rows, { x: 400, y: 40 })).toBe(0);
    expect(dropIndex('rows', rows, { x: 400, y: 60 })).toBe(1);
    expect(dropIndex('rows', rows, { x: 400, y: 300 })).toBe(2);
  });

  // Columns of different heights, tops aligned; only x counts.
  const columns = [
    { left: 0, top: 0, right: 480, bottom: 100 },
    { left: 504, top: 0, right: 984, bottom: 900 },
  ];
  it('columns: by the middle of each column, whatever the height', () => {
    expect(dropIndex('columns', columns, { x: 200, y: 50 })).toBe(0);
    expect(dropIndex('columns', columns, { x: 300, y: 600 })).toBe(1);
    expect(dropIndex('columns', columns, { x: 800, y: 600 })).toBe(2);
    expect(dropIndex('columns', columns, { x: 3000, y: 0 })).toBe(2);
  });
  it('an empty list takes the drop at 0', () => {
    expect(dropIndex('rows', [], { x: 0, y: 0 })).toBe(0);
  });
});

describe('moveTarget', () => {
  it('moving later accounts for the item leaving its place', () => {
    expect(moveTarget(0, 3)).toBe(2);
  });
  it('moving earlier keeps the insertion point', () => {
    expect(moveTarget(3, 1)).toBe(1);
  });
  it('dropping on either side of itself is no move', () => {
    expect(moveTarget(2, 2)).toBeNull();
    expect(moveTarget(2, 3)).toBeNull();
  });
});

describe('stepTarget', () => {
  it('moves one place within the list', () => {
    expect(stepTarget(1, -1, 3)).toBe(0);
    expect(stepTarget(1, 1, 3)).toBe(2);
  });
  it('stops at the ends', () => {
    expect(stepTarget(0, -1, 3)).toBeNull();
    expect(stepTarget(2, 1, 3)).toBeNull();
  });
});
