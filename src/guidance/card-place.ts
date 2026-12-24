/**
 * Where a guided tour's card goes on the canvas. It takes the spot along the canvas's edges that covers
 * the least: first of the outlined element and its pin, then of its open thread, then of the frame's
 * header, then of the floating controls, then of the rest of the frame. All boxes are in the canvas's own pixels.
 */
export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Distance from the canvas's edges. */
const INSET = 14;
/** Kept clear around the target and the header (the pin's outline is drawn 8px outside it). */
const CLEARANCE = 10;

function overlap(a: Box, b: Box, clearance = 0) {
  const width = Math.min(a.left + a.width, b.left + b.width + clearance) - Math.max(a.left, b.left - clearance);
  const height = Math.min(a.top + a.height, b.top + b.height + clearance) - Math.max(a.top, b.top - clearance);
  return width > 0 && height > 0 ? width * height : 0;
}

export interface CardSurroundings {
  target: Box;
  /** The discussion open at the pin. */
  thread?: Box;
  header?: Box;
  controls?: Box;
  frame: Box;
}

/** `current` is kept while it covers none of what it must leave clear, so the card doesn't wander as the view moves. */
export function placeCard(
  card: { width: number; height: number },
  area: { width: number; height: number },
  { target, thread, header, controls, frame }: CardSurroundings,
  current?: { left: number; top: number },
): { left: number; top: number } {
  const right = Math.max(INSET, area.width - card.width - INSET);
  const bottom = Math.max(INSET, area.height - card.height - INSET);
  const center = Math.max(INSET, (area.width - card.width) / 2);
  const middle = Math.max(INSET, (area.height - card.height) / 2);
  const cost = (spot: { left: number; top: number }) => {
    const box = { ...spot, ...card };
    return [
      overlap(box, target, CLEARANCE),
      thread ? overlap(box, thread) : 0,
      header ? overlap(box, header, CLEARANCE) : 0,
      controls ? overlap(box, controls) : 0,
      overlap(box, frame),
    ];
  };
  if (current && current.left <= right && current.top <= bottom) {
    // All but the last: the rest of the frame may be covered.
    if (
      cost(current)
        .slice(0, -1)
        .every((covered) => !covered)
    )
      return current;
  }
  // In order of preference, for spots that cover equally little.
  const spots = [
    { left: center, top: INSET },
    { left: center, top: bottom },
    { left: INSET, top: INSET },
    { left: right, top: INSET },
    { left: INSET, top: bottom },
    { left: right, top: bottom },
    { left: INSET, top: middle },
    { left: right, top: middle },
  ].map((spot) => ({ spot, cost: cost(spot) }));
  return spots.reduce((best, next) => {
    const differs = next.cost.findIndex((value, i) => Math.abs(value - best.cost[i]!) > 0.5);
    return differs >= 0 && next.cost[differs]! < best.cost[differs]! ? next : best;
  }).spot;
}
