/**
 * Arranging a canvas that has sections. Pure, so the page and the tests share one definition.
 *
 * The blocks on such a canvas are its sections, each with its stories, and the stories in no section.
 * `arrangeBlocks` moves the blocks and leaves the stories inside each section as they are to each
 * other. `arrangeInSections` does the opposite: it lays out each section's own stories, and then moves
 * blocks only as far as they must to stay clear of a section that grew.
 */
import type { Position } from '../../collection-file';
import {
  type Arrangement,
  LAYOUT_MAX_ROW_WIDTH,
  type Point,
  type Rect,
  SECTION_GAP,
  type Size,
  arrangePositions,
  boundsOf,
  readingOrder,
  sectionBox,
} from './canvas-geometry';
import { type Box, reflowPositions } from './reflow';

type StoryBox = Box & { sectionId?: string };

/** A section with its stories, or a story in no section. `id` is its first story's. */
interface Block extends Box {
  sectionId?: string;
  stories: StoryBox[];
}

/** The canvas's blocks, in reading order. */
export function canvasBlocks(boxes: readonly StoryBox[]): Block[] {
  const groups = new Map<string, StoryBox[]>();
  for (const box of boxes) {
    const key = box.sectionId === undefined ? `story:${box.id}` : `section:${box.sectionId}`;
    const group = groups.get(key);
    if (group) group.push(box);
    else groups.set(key, [box]);
  }
  const blocks = [...groups.values()].map((stories): Block => {
    const { id, sectionId, x, y, width, height } = stories[0]!;
    const rect = sectionId === undefined ? { x, y, width, height } : sectionBox(stories)!;
    return { ...rect, id, sectionId, stories };
  });
  const byId = new Map(blocks.map((block) => [block.id, block]));
  return readingOrder(blocks).map((id) => byId.get(id)!);
}

/** Every story's position with its block's corner at `to`. By whole px, so the stories keep their exact offsets. */
function moveBlocks(blocks: readonly Block[], to: ReadonlyMap<string, Point>): Map<string, Position> {
  return new Map(
    blocks.flatMap((block) => {
      const corner = to.get(block.id)!;
      const dx = Math.round(corner.x - block.x);
      const dy = Math.round(corner.y - block.y);
      return block.stories.map(({ id, x, y }) => [id, { x: x + dx, y: y + dy }] as const);
    }),
  );
}

/**
 * Every story's position with the blocks in `arrangement`, in reading order and `SECTION_GAP` apart,
 * from the top-left corner of what is there now. The grid's rows wrap at a width that makes the whole
 * roughly square: sections differ too much in size for a number per row.
 */
export function arrangeBlocks(boxes: readonly StoryBox[], arrangement: Arrangement): Map<string, Position> {
  const blocks = canvasBlocks(boxes);
  const start = boundsOf(blocks);
  if (!start) return new Map();
  const area = blocks.reduce((sum, { width, height }) => sum + (width + SECTION_GAP) * (height + SECTION_GAP), 0);
  const rowWidth =
    arrangement === 'rows' ? 0 : arrangement === 'columns' ? Infinity : Math.max(LAYOUT_MAX_ROW_WIDTH, Math.sqrt(area));
  const corners = new Map<string, Point>();
  let x = 0;
  let y = 0;
  let rowHeight = 0;
  for (const block of blocks) {
    if (x > 0 && x + block.width > rowWidth) {
      x = 0;
      y += rowHeight + SECTION_GAP;
      rowHeight = 0;
    }
    corners.set(block.id, { x: start.x + x, y: start.y + y });
    x += block.width + SECTION_GAP;
    rowHeight = Math.max(rowHeight, block.height);
  }
  return moveBlocks(blocks, corners);
}

/**
 * Every story's position with each section's stories in `arrangement`, in their reading order, from the
 * section's corner. The sections stay where they are, except those (and the stories in no section)
 * that a section which grew would now cover: they move right or down, clear of it.
 */
export function arrangeInSections(boxes: readonly StoryBox[], arrangement: Arrangement): Map<string, Position> {
  const before = canvasBlocks(boxes);
  const after = before.map((block): Block => {
    if (block.sectionId === undefined) return block;
    const byId = new Map(block.stories.map((story) => [story.id, story]));
    const ordered = readingOrder(block.stories).map((id) => ({ id, size: byId.get(id)! as Size }));
    const { x, y } = boundsOf(block.stories)!;
    const places = arrangePositions(ordered, arrangement, { origin: { x, y } });
    const stories = block.stories.map((story) => ({ ...story, ...places.get(story.id)! }));
    return { ...block, ...(sectionBox(stories) as Rect), stories };
  });
  const sizes = new Map(after.map((block) => [block.id, block]));
  return moveBlocks(after, reflowPositions(before, sizes, SECTION_GAP));
}
