/**
 * Moving a dragged story along one axis (Shift held). Pure, so the drag and the tests share one
 * definition.
 *
 * The story moves only along the axis with the larger distance from where the drag started; the other
 * coordinate stays at its start. The axis is worked out again on every move, so it changes when the
 * pointer's main direction does. A tie goes to x.
 */
import type { Point } from './canvas-geometry';

/** The axis a drag by (`dx`, `dy`) moves along. */
export function dominantAxis(dx: number, dy: number): 'x' | 'y' {
  return Math.abs(dy) > Math.abs(dx) ? 'y' : 'x';
}

/**
 * Where a story that started at `start` goes when dragged by `delta` (world px): anywhere, or with
 * `locked` only along the dominant axis, which is returned as `axis`.
 */
export function lockToAxis(start: Point, delta: Point, locked: boolean): Point & { axis?: 'x' | 'y' } {
  if (!locked) return { x: start.x + delta.x, y: start.y + delta.y };
  const axis = dominantAxis(delta.x, delta.y);
  return axis === 'x' ? { x: start.x + delta.x, y: start.y, axis } : { x: start.x, y: start.y + delta.y, axis };
}
