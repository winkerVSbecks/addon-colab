/**
 * Turns canvas files into what the MCP tools return to a coding agent: compact, self-contained
 * records in the terms of canvas file version 2 (stories in a collection, discussion threads).
 * Every thread carries enough to find the code it is about (story id, story file, selector, HTML
 * snippet, text, role/name) and says who spoke last, and strokes are summarised by the stories they
 * touch instead of raw point arrays. Pure functions; no Node or Storybook imports.
 */
import { isCanvasEntry } from '../../canvas-entry';
import type {
  Anchor,
  Author,
  CanvasFile,
  CanvasView,
  Placement,
  Point,
  Stroke,
  Thread,
  ViewportChoice,
} from '../../canvas-file';

/** What the story index knows about a story id. */
export interface StoryInfo {
  title: string;
  name: string;
  /** Story file as Storybook indexes it, e.g. `./src/stories/Header.stories.ts`. */
  importPath: string;
}

/** The part of a Storybook index entry the tools read. */
export interface IndexEntry {
  type?: string;
  title?: string;
  name?: string;
  importPath?: string;
  tags?: string[];
}

/** The renderable stories of an index, by id: no docs entries and no canvases (a canvas cannot hold a canvas). */
export function storiesFromIndex(entries: Record<string, IndexEntry>): Record<string, StoryInfo> {
  const stories: Record<string, StoryInfo> = {};
  for (const [storyId, entry] of Object.entries(entries)) {
    if (entry.type !== undefined && entry.type !== 'story') continue;
    if (!entry.title || !entry.importPath || isCanvasEntry(entry)) continue;
    stories[storyId] = { title: entry.title, name: entry.name ?? storyId, importPath: entry.importPath };
  }
  return stories;
}

/** Story info by id. `undefined` when the story is not in the index (or the index could not be read). */
export type StoryLookup = (storyId: string) => StoryInfo | undefined;

/**
 * Stories size to their rendered content, which the server cannot measure itself. An open canvas
 * reports the heights it draws stories at (`store.renderedHeights`); those are used when known.
 * Otherwise a story's placement height (the minimum the user resized it to) is used, and failing
 * that it is assumed to be this tall. Results say when a height was assumed.
 */
export const ASSUMED_STORY_HEIGHT = 400;

/** Heights the page last drew stories at, by item id (`CanvasStore.renderedHeights`). */
export type RenderedHeights = ReadonlyMap<string, number>;

const NO_HEIGHTS: RenderedHeights = new Map();

/** Formatting context shared by every summary of one canvas. */
export interface FormatContext {
  lookup: StoryLookup;
  /** False when the story index could not be read, so a failed lookup says nothing about the story. */
  indexAvailable?: boolean;
  heights?: RenderedHeights;
  /** The canvas page URL for a canvas id. */
  canvasUrl: (canvasId: string) => string;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface StorySummary {
  itemId: string;
  storyId: string;
  /** From the story index; absent when the story is not in it. */
  title?: string;
  storyName?: string;
  storyFile?: string;
  /** True when the story index was read and no longer has this story. */
  missing?: true;
  note?: string;
  /** Where the story sits in the canvas view; absent until it is placed there. */
  placement?: Placement;
  /** How tall the page last drew the story, when known. */
  renderedHeight?: number;
  /** This story's own viewport choice on the canvas (set_story_viewport): a viewport name or a width in px. */
  viewport?: string | number;
}

export interface StoryRef {
  itemId: string;
  storyId: string;
  storyFile?: string;
}

export type ThreadLocation =
  | {
      type: 'element';
      itemId: string;
      /** False when the story was removed from the canvas; the target still identifies the element. */
      onCanvas: boolean;
      storyId: string;
      title: string;
      storyFile: string;
      selector: string;
      role?: string;
      name?: string;
      /** Text of the element's row, when other elements in the story look the same (each row's "Delete"). */
      context?: string;
      text: string;
      html: string;
    }
  | {
      type: 'story';
      itemId: string;
      onCanvas: boolean;
      storyId: string;
      title?: string;
      storyFile?: string;
      /** Pin position relative to the story's top-left corner, when given. */
      offset?: { x: number; y: number };
    }
  | {
      type: 'position';
      x: number;
      y: number;
      /** Placed stories this canvas-view point lies in, if any. */
      insideStories: StoryRef[];
    };

export interface ThreadSummary {
  canvasId: string;
  threadId: string;
  status: Thread['status'];
  /** Who started the thread. */
  author: Author;
  body: string;
  createdAt: string;
  resolvedAt?: string;
  /** Who wrote the last message (the first message when there are no replies). */
  lastAuthor: Author;
  lastMessageAt: string;
  /** For an open thread, who is expected to answer next: the other side from `lastAuthor`. */
  waitingOn?: Author;
  location: ThreadLocation;
  replies: { replyId: string; author: Author; body: string; createdAt: string }[];
}

export type StrokeRelation = 'within' | 'crosses' | 'surrounds' | 'near';

export interface StrokeSummary {
  strokeId: string;
  color: string;
  width: number;
  pointCount: number;
  /** The box around the stroke's points. It leaves out the line width: the drawn line reaches `width / 2` further. */
  bounds: Rect;
  /**
   * Placed stories the stroke relates to: `within` (drawn entirely on the story), `crosses` (partly
   * on it), `surrounds` (circles or encloses it without touching it), `near` (only their bounding
   * boxes overlap).
   */
  stories: (StoryRef & { relation: StrokeRelation })[];
  /** Only when points were requested. */
  points?: Point[];
}

/** What every collection tool returns: the canvas, its link and its stories in order. */
export interface CanvasOverview {
  canvasId: string;
  name: string;
  description?: string;
  view: CanvasView;
  /** The viewport for stories without their own (update_canvas): a viewport name or a width in px. */
  viewport?: string | number;
  /** The canvas page in Storybook; give it to the user. */
  url: string;
  updatedAt: string;
  stories: StorySummary[];
  threadCount: number;
  openThreadCount: number;
}

export interface CanvasDetails extends CanvasOverview {
  createdAt: string;
  threads: ThreadSummary[];
  strokes: StrokeSummary[];
  /** Present when some placed story's height is not known, so overlap results for it are estimates. */
  note?: string;
}

interface PlacedStory {
  id: string;
  storyId: string;
  placement: Placement;
}

/** The canvas's story items that have a canvas-view placement, in list order. */
export function placedStories(canvas: CanvasFile): PlacedStory[] {
  return canvas.items.flatMap(({ id, storyId, placement }) => (placement ? [{ id, storyId, placement }] : []));
}

export function storyRect(
  story: PlacedStory,
  heights: RenderedHeights = NO_HEIGHTS,
): Rect & { heightAssumed: boolean } {
  const rendered = heights.get(story.id);
  const { x, y, width, height } = story.placement;
  return {
    x,
    y,
    width,
    height: rendered ?? height ?? ASSUMED_STORY_HEIGHT,
    heightAssumed: rendered === undefined && height === undefined,
  };
}

function contains(rect: Rect, x: number, y: number, margin = 0): boolean {
  return (
    x >= rect.x - margin &&
    x <= rect.x + rect.width + margin &&
    y >= rect.y - margin &&
    y <= rect.y + rect.height + margin
  );
}

function intersects(a: Rect, b: Rect): boolean {
  return a.x <= b.x + b.width && b.x <= a.x + a.width && a.y <= b.y + b.height && b.y <= a.y + a.height;
}

function boundsOf(points: Point[]): Rect {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of points) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function round(rect: Rect): Rect {
  const r = (n: number) => Math.round(n * 10) / 10;
  return { x: r(rect.x), y: r(rect.y), width: r(rect.width), height: r(rect.height) };
}

function storyRef(story: { id: string; storyId: string }, lookup: StoryLookup): StoryRef {
  const storyFile = lookup(story.storyId)?.importPath;
  return { itemId: story.id, storyId: story.storyId, ...(storyFile ? { storyFile } : {}) };
}

const onCanvas = (canvas: CanvasFile, itemId: string) => canvas.items.some((item) => item.id === itemId);

export function summarizeStory(item: CanvasFile['items'][number], context: FormatContext): StorySummary {
  const story = context.lookup(item.storyId);
  const renderedHeight = (context.heights ?? NO_HEIGHTS).get(item.id);
  return {
    itemId: item.id,
    storyId: item.storyId,
    ...(story ? { title: story.title, storyName: story.name, storyFile: story.importPath } : {}),
    ...(!story && context.indexAvailable !== false ? { missing: true as const } : {}),
    ...(item.note ? { note: item.note } : {}),
    ...(item.placement ? { placement: item.placement } : {}),
    ...(renderedHeight !== undefined ? { renderedHeight } : {}),
    ...(item.viewport ? { viewport: viewportValue(item.viewport) } : {}),
  };
}

/** A stored viewport choice the way the tools take it: the viewport's name, or a width in px. */
export function viewportValue(choice: ViewportChoice): string | number {
  return 'name' in choice ? choice.name : choice.width;
}

export function describeAnchor(
  anchor: Anchor,
  canvas: CanvasFile,
  lookup: StoryLookup,
  heights: RenderedHeights = NO_HEIGHTS,
): ThreadLocation {
  switch (anchor.type) {
    case 'element': {
      const { target } = anchor;
      return {
        type: 'element',
        itemId: anchor.itemId,
        onCanvas: onCanvas(canvas, anchor.itemId),
        storyId: target.storyId,
        title: target.title,
        storyFile: target.importPath,
        selector: target.selector,
        ...(target.role ? { role: target.role } : {}),
        ...(target.name ? { name: target.name } : {}),
        ...(target.context ? { context: target.context } : {}),
        text: target.text,
        html: target.html,
      };
    }
    case 'story': {
      const story = lookup(anchor.storyId);
      return {
        type: 'story',
        itemId: anchor.itemId,
        onCanvas: onCanvas(canvas, anchor.itemId),
        storyId: anchor.storyId,
        ...(story ? { title: story.title, storyFile: story.importPath } : {}),
        ...(anchor.x !== undefined && anchor.y !== undefined ? { offset: { x: anchor.x, y: anchor.y } } : {}),
      };
    }
    case 'position':
      return {
        type: 'position',
        x: anchor.x,
        y: anchor.y,
        insideStories: placedStories(canvas)
          .filter((story) => contains(storyRect(story, heights), anchor.x, anchor.y))
          .map((story) => storyRef(story, lookup)),
      };
  }
}

/** Who wrote a thread's last message, and when. */
export function lastMessage(thread: Thread): { author: Author; createdAt: string } {
  const last = thread.replies.at(-1) ?? thread;
  return { author: last.author, createdAt: last.createdAt };
}

export function summarizeThread(
  thread: Thread,
  canvas: CanvasFile,
  lookup: StoryLookup,
  heights: RenderedHeights = NO_HEIGHTS,
): ThreadSummary {
  const last = lastMessage(thread);
  return {
    canvasId: canvas.id,
    threadId: thread.id,
    status: thread.status,
    author: thread.author,
    body: thread.body,
    createdAt: thread.createdAt,
    ...(thread.resolvedAt ? { resolvedAt: thread.resolvedAt } : {}),
    lastAuthor: last.author,
    lastMessageAt: last.createdAt,
    ...(thread.status === 'open' ? { waitingOn: last.author === 'user' ? ('agent' as const) : ('user' as const) } : {}),
    location: describeAnchor(thread.anchor, canvas, lookup, heights),
    replies: thread.replies.map((reply) => ({
      replyId: reply.id,
      author: reply.author,
      body: reply.body,
      createdAt: reply.createdAt,
    })),
  };
}

export function summarizeStroke(
  stroke: Stroke,
  canvas: CanvasFile,
  lookup: StoryLookup,
  { includePoints = false, heights = NO_HEIGHTS }: { includePoints?: boolean; heights?: RenderedHeights } = {},
): StrokeSummary {
  const bounds = boundsOf(stroke.points);
  const margin = stroke.width / 2;
  const stories: StrokeSummary['stories'] = [];
  for (const story of placedStories(canvas)) {
    const rect = storyRect(story, heights);
    const inside = stroke.points.filter(([x, y]) => contains(rect, x, y, margin)).length;
    let relation: StrokeRelation | undefined;
    if (inside === stroke.points.length) {
      relation = 'within';
    } else if (inside > 0) {
      relation = 'crosses';
    } else if (contains(bounds, rect.x + rect.width / 2, rect.y + rect.height / 2)) {
      relation = 'surrounds';
    } else if (intersects(bounds, rect)) {
      relation = 'near';
    }
    if (relation) {
      stories.push({ ...storyRef(story, lookup), relation });
    }
  }
  return {
    strokeId: stroke.id,
    color: stroke.color,
    width: stroke.width,
    pointCount: stroke.points.length,
    bounds: round(bounds),
    stories,
    ...(includePoints ? { points: stroke.points } : {}),
  };
}

export function summarizeOverview(canvas: CanvasFile, context: FormatContext): CanvasOverview {
  return {
    canvasId: canvas.id,
    name: canvas.name,
    ...(canvas.description ? { description: canvas.description } : {}),
    view: canvas.view,
    ...(canvas.viewport ? { viewport: viewportValue(canvas.viewport) } : {}),
    url: context.canvasUrl(canvas.id),
    updatedAt: canvas.updatedAt,
    stories: canvas.items.map((item) => summarizeStory(item, context)),
    threadCount: canvas.threads.length,
    openThreadCount: canvas.threads.filter((thread) => thread.status === 'open').length,
  };
}

export function summarizeCanvas(
  canvas: CanvasFile,
  context: FormatContext,
  { includeStrokePoints = false }: { includeStrokePoints?: boolean } = {},
): CanvasDetails {
  const heights = context.heights ?? NO_HEIGHTS;
  const anyAssumed =
    canvas.strokes.length > 0 || canvas.threads.some((thread) => thread.anchor.type === 'position')
      ? placedStories(canvas).some((story) => storyRect(story, heights).heightAssumed)
      : false;
  const { updatedAt, ...overview } = summarizeOverview(canvas, context);
  return {
    ...overview,
    createdAt: canvas.createdAt,
    updatedAt,
    threads: canvas.threads.map((thread) => summarizeThread(thread, canvas, context.lookup, heights)),
    strokes: canvas.strokes.map((stroke) =>
      summarizeStroke(stroke, canvas, context.lookup, { includePoints: includeStrokePoints, heights }),
    ),
    ...(anyAssumed
      ? {
          note: `Some placed stories have no known height (open the canvas in Storybook to measure them); stroke and position checks assume they are ${ASSUMED_STORY_HEIGHT}px tall.`,
        }
      : {}),
  };
}
