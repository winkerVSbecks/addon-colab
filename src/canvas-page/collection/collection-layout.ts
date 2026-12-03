/**
 * Geometry for the collection page, kept pure so it can be tested without a browser:
 * - the grid's columns and card size for the width it has;
 * - where a dragged story lands among the cards, rows or columns (the insertion index under the pointer);
 * - the index a reordered item moves to.
 */

/** Grid cards show each story laid out at this desktop size, then scaled down to the card. */
export const DESKTOP_WIDTH = 1280;
export const DESKTOP_HEIGHT = 800;
/** Narrowest grid card (CSS px, border included) before the grid drops a column. */
export const MIN_CARD_WIDTH = 280;
/** Space between cards and rows. */
export const GAP = 24;
/** A story frame's body has a 1px border on each side. */
export const FRAME_BORDER = 2;
/**
 * Width of a story in the columns view (CSS px, border excluded): the canvas view's default width,
 * Storybook's padded layout, so two or three stories fit side by side on a laptop screen.
 */
export const COLUMN_WIDTH = 480;

export interface GridLayout {
  columns: number;
  /** Width of one card, border included. */
  cardWidth: number;
  /** Scale of the story inside a card (desktop width → card width). */
  scale: number;
}

/** How many equal cards fit in `available` CSS px, and how big they are. */
export function gridLayout(available: number, minCard = MIN_CARD_WIDTH, gap = GAP): GridLayout {
  const width = Math.max(0, available);
  const columns = Math.max(1, Math.floor((width + gap) / (minCard + gap)));
  const cardWidth = Math.max(FRAME_BORDER + 1, Math.floor((width - gap * (columns - 1)) / columns));
  return { columns, cardWidth, scale: (cardWidth - FRAME_BORDER) / DESKTOP_WIDTH };
}

/** The views the collection page lays out as a list (the canvas view lays out freely). */
export type ListView = 'grid' | 'rows' | 'columns';

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/**
 * Where a story dropped at `point` goes in a list whose items are drawn at `boxes` (in list order):
 * the number of items before the point in reading order. In rows, an item is before the point when
 * its middle is above it; in columns, when its middle is left of it. In the grid, when its row is
 * above the point, or it is in the point's row and its middle is left of it.
 */
export function dropIndex(view: ListView, boxes: readonly Box[], point: { x: number; y: number }): number {
  let index = 0;
  for (const box of boxes) {
    const before =
      view === 'rows'
        ? (box.top + box.bottom) / 2 < point.y
        : view === 'columns'
          ? (box.left + box.right) / 2 < point.x
          : box.bottom < point.y || (box.top <= point.y && (box.left + box.right) / 2 < point.x);
    if (before) index += 1;
  }
  return index;
}

/**
 * The index to pass to the store's `moveItem` (a position in the list without the item) for an item at
 * `from` dropped at insertion point `insertAt` (a position between items, 0…length). `null` when the
 * drop leaves it where it is.
 */
export function moveTarget(from: number, insertAt: number): number | null {
  const to = insertAt > from ? insertAt - 1 : insertAt;
  return to === from ? null : to;
}

/** The new index for a keyboard move by `step` (−1 earlier, +1 later), or `null` at either end. */
export function stepTarget(from: number, step: -1 | 1, length: number): number | null {
  const to = from + step;
  return to < 0 || to >= length ? null : to;
}
