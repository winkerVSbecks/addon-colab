/**
 * The 0.1.0 board's view of a canvas: story items that have a canvas-view placement, flattened into
 * frames (`id` is the item id). The board predates canvas file version 2 and is replaced in task V2-9;
 * until then it reads and writes items through these helpers.
 */
import type { CanvasFile, Placement, StoryItem } from '../canvas-file';

export interface Frame {
  id: string;
  storyId: string;
  x: number;
  y: number;
  width: number;
  /** Absent: the frame sizes to its content. */
  height?: number;
}

/** A placed item as a frame; `undefined` for an item without a placement. */
export function itemFrame({ id, storyId, placement }: StoryItem): Frame | undefined {
  return placement ? { id, storyId, ...placement } : undefined;
}

/** The canvas's placed story items as frames, in list order. Items without a placement are not on the board. */
export function boardFrames(canvas: CanvasFile): Frame[] {
  return canvas.items.flatMap((item) => itemFrame(item) ?? []);
}

/** A frame's position and size as an item placement. */
export function framePlacement({ x, y, width, height }: Pick<Frame, 'x' | 'y' | 'width' | 'height'>): Placement {
  return height === undefined ? { x, y, width } : { x, y, width, height };
}
