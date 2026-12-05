import { describe, expect, it } from 'vitest';

import { dominantAxis, lockToAxis } from './axis-lock';
import { snapRect } from './canvas-snapping';

const start = { x: 100, y: 200 };

describe('dominantAxis', () => {
  it('picks the axis with the larger distance, either direction', () => {
    expect(dominantAxis(30, 10)).toBe('x');
    expect(dominantAxis(-30, 10)).toBe('x');
    expect(dominantAxis(10, 30)).toBe('y');
    expect(dominantAxis(10, -30)).toBe('y');
  });

  it('gives a tie, and no movement, to x', () => {
    expect(dominantAxis(20, -20)).toBe('x');
    expect(dominantAxis(0, 0)).toBe('x');
  });
});

describe('lockToAxis', () => {
  it('moves freely when not locked', () => {
    expect(lockToAxis(start, { x: 30, y: 10 }, false)).toEqual({ x: 130, y: 210 });
  });

  it('keeps y at its start for a mostly horizontal drag, left or right', () => {
    expect(lockToAxis(start, { x: 30, y: 10 }, true)).toEqual({ x: 130, y: 200, axis: 'x' });
    expect(lockToAxis(start, { x: -30, y: -10 }, true)).toEqual({ x: 70, y: 200, axis: 'x' });
  });

  it('keeps x at its start for a mostly vertical drag, up or down', () => {
    expect(lockToAxis(start, { x: 10, y: 30 }, true)).toEqual({ x: 100, y: 230, axis: 'y' });
    expect(lockToAxis(start, { x: -10, y: -30 }, true)).toEqual({ x: 100, y: 170, axis: 'y' });
  });

  it('switches axis when the main direction changes', () => {
    expect(lockToAxis(start, { x: 40, y: 20 }, true).axis).toBe('x');
    expect(lockToAxis(start, { x: 40, y: 60 }, true)).toEqual({ x: 100, y: 260, axis: 'y' });
  });
});

describe('snapRect on one axis', () => {
  const target = { x: 0, y: 0, width: 100, height: 50 };
  // In range of target's right edge on x and its top on y.
  const dragged = { x: 103, y: 3, width: 40, height: 10 };

  it('snaps and guides only x', () => {
    const result = snapRect(dragged, [target], { zoom: 1, axis: 'x' });
    expect(result).toMatchObject({ x: 100, y: 3 });
    expect(result.guides.map((guide) => guide.axis)).toEqual(['x']);
  });

  it('snaps and guides only y', () => {
    const result = snapRect(dragged, [target], { zoom: 1, axis: 'y' });
    expect(result).toMatchObject({ x: 103, y: 0 });
    expect(result.guides.map((guide) => guide.axis)).toEqual(['y']);
  });

  it('does not guide a fixed axis that already lines up', () => {
    const result = snapRect({ ...dragged, y: 0 }, [target], { zoom: 1, axis: 'x' });
    expect(result.guides.map((guide) => guide.axis)).toEqual(['x']);
  });
});
