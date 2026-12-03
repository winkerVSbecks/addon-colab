/**
 * Turns canvas data into what the MCP tools return to a coding agent: compact, self-contained
 * records. Every comment carries enough to find the code it is about (story id, story file,
 * selector, HTML snippet, text, role/name), and strokes are summarised by the story frames they
 * touch instead of raw point arrays. Pure functions; no Node or Storybook imports.
 */
import type { Anchor, CanvasFile, Point, Stroke, Thread } from '../../canvas-file';

type Comment = Thread;

/**
 * A story item placed in the canvas view, flattened the way the 0.1.0 tools describe it. The tools
 * still speak of frames and comments; task V2-5 reworks them around items and threads.
 */
export interface Frame {
  id: string;
  storyId: string;
  x: number;
  y: number;
  width: number;
  height?: number;
}

/** The canvas's story items that have a canvas-view placement, as frames, in list order. */
export function placedFrames(canvas: CanvasFile): Frame[] {
  return canvas.items.flatMap(({ id, storyId, placement }) => (placement ? [{ id, storyId, ...placement }] : []));
}

const onCanvas = (canvas: CanvasFile, itemId: string) => canvas.items.some((item) => item.id === itemId);

/** What the story index knows about a story id. `undefined` when the story no longer exists. */
export interface StoryInfo {
  title: string;
  name: string;
  /** Story file as Storybook indexes it, e.g. `./src/stories/Header.stories.ts`. */
  importPath: string;
}

export type StoryLookup = (storyId: string) => StoryInfo | undefined;

/**
 * Frames size to their rendered content, which the server cannot measure itself. An open board
 * reports the heights it draws frames at (`store.renderedHeights`); those are used when known.
 * Otherwise a frame's stored height (the minimum the user resized it to) is used, and failing
 * that it is assumed to be this tall. Results say when a height was assumed.
 */
export const ASSUMED_FRAME_HEIGHT = 400;

/** Heights the board last drew frames at, by frame id (`CanvasStore.renderedHeights`). */
export type RenderedHeights = ReadonlyMap<string, number>;

const NO_HEIGHTS: RenderedHeights = new Map();

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FrameSummary {
  frameId: string;
  storyId: string;
  /** From the story index; absent when the story no longer exists. */
  title?: string;
  storyName?: string;
  storyFile?: string;
  x: number;
  y: number;
  width: number;
  /** The minimum height the user resized the frame to. Absent: the frame sizes to its content. */
  height?: number;
  /** How tall the board last drew the frame (content or `height`, whichever is taller), when known. */
  renderedHeight?: number;
}

export interface FrameRef {
  frameId: string;
  storyId: string;
  storyFile?: string;
}

export type CommentLocation =
  | {
      type: 'element';
      frameId: string;
      /** False when the frame was removed from the canvas; the target still identifies the element. */
      frameOnCanvas: boolean;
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
      type: 'frame';
      frameId: string;
      frameOnCanvas: boolean;
      storyId: string;
      title?: string;
      storyFile?: string;
      /** Pin position relative to the frame's top-left corner, when given. */
      offset?: { x: number; y: number };
    }
  | {
      type: 'position';
      x: number;
      y: number;
      /** Story frames this point lies in, if any. */
      insideFrames: FrameRef[];
    };

export interface CommentSummary {
  canvasId: string;
  commentId: string;
  status: Comment['status'];
  author: Comment['author'];
  body: string;
  createdAt: string;
  resolvedAt?: string;
  location: CommentLocation;
  replies: { replyId: string; author: Comment['author']; body: string; createdAt: string }[];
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
   * Story frames the stroke relates to: `within` (drawn entirely on the frame), `crosses` (partly on
   * it), `surrounds` (circles or encloses it without touching it), `near` (only their bounding boxes
   * overlap).
   */
  frames: (FrameRef & { relation: StrokeRelation })[];
  /** Only when points were requested. */
  points?: Point[];
}

export function frameRect(frame: Frame, heights: RenderedHeights = NO_HEIGHTS): Rect & { heightAssumed: boolean } {
  const rendered = heights.get(frame.id);
  return {
    x: frame.x,
    y: frame.y,
    width: frame.width,
    height: rendered ?? frame.height ?? ASSUMED_FRAME_HEIGHT,
    heightAssumed: rendered === undefined && frame.height === undefined,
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

function frameRef(frame: Frame, lookup: StoryLookup): FrameRef {
  const storyFile = lookup(frame.storyId)?.importPath;
  return { frameId: frame.id, storyId: frame.storyId, ...(storyFile ? { storyFile } : {}) };
}

export function summarizeFrame(frame: Frame, lookup: StoryLookup, heights: RenderedHeights = NO_HEIGHTS): FrameSummary {
  const story = lookup(frame.storyId);
  const renderedHeight = heights.get(frame.id);
  return {
    frameId: frame.id,
    storyId: frame.storyId,
    ...(story ? { title: story.title, storyName: story.name, storyFile: story.importPath } : {}),
    x: frame.x,
    y: frame.y,
    width: frame.width,
    ...(frame.height !== undefined ? { height: frame.height } : {}),
    ...(renderedHeight !== undefined ? { renderedHeight } : {}),
  };
}

export function describeAnchor(
  anchor: Anchor,
  canvas: CanvasFile,
  lookup: StoryLookup,
  heights: RenderedHeights = NO_HEIGHTS,
): CommentLocation {
  switch (anchor.type) {
    case 'element': {
      const { target } = anchor;
      return {
        type: 'element',
        frameId: anchor.itemId,
        frameOnCanvas: onCanvas(canvas, anchor.itemId),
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
        type: 'frame',
        frameId: anchor.itemId,
        frameOnCanvas: onCanvas(canvas, anchor.itemId),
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
        insideFrames: placedFrames(canvas)
          .filter((frame) => contains(frameRect(frame, heights), anchor.x, anchor.y))
          .map((frame) => frameRef(frame, lookup)),
      };
  }
}

export function summarizeComment(
  comment: Comment,
  canvas: CanvasFile,
  lookup: StoryLookup,
  heights: RenderedHeights = NO_HEIGHTS,
): CommentSummary {
  return {
    canvasId: canvas.id,
    commentId: comment.id,
    status: comment.status,
    author: comment.author,
    body: comment.body,
    createdAt: comment.createdAt,
    ...(comment.resolvedAt ? { resolvedAt: comment.resolvedAt } : {}),
    location: describeAnchor(comment.anchor, canvas, lookup, heights),
    replies: comment.replies.map((reply) => ({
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
  const frames: StrokeSummary['frames'] = [];
  for (const frame of placedFrames(canvas)) {
    const rect = frameRect(frame, heights);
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
      frames.push({ ...frameRef(frame, lookup), relation });
    }
  }
  return {
    strokeId: stroke.id,
    color: stroke.color,
    width: stroke.width,
    pointCount: stroke.points.length,
    bounds: round(bounds),
    frames,
    ...(includePoints ? { points: stroke.points } : {}),
  };
}

export interface CanvasDetails {
  canvasId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  frames: FrameSummary[];
  comments: CommentSummary[];
  strokes: StrokeSummary[];
  /** Present when some frame's height is not known, so overlap results for it are estimates. */
  note?: string;
}

export function summarizeCanvas(
  canvas: CanvasFile,
  lookup: StoryLookup,
  {
    includeStrokePoints = false,
    heights = NO_HEIGHTS,
  }: { includeStrokePoints?: boolean; heights?: RenderedHeights } = {},
): CanvasDetails {
  const frames = placedFrames(canvas);
  const anyAssumed = frames.some((frame) => frameRect(frame, heights).heightAssumed);
  return {
    canvasId: canvas.id,
    name: canvas.name,
    createdAt: canvas.createdAt,
    updatedAt: canvas.updatedAt,
    frames: frames.map((frame) => summarizeFrame(frame, lookup, heights)),
    comments: canvas.threads.map((comment) => summarizeComment(comment, canvas, lookup, heights)),
    strokes: canvas.strokes.map((stroke) =>
      summarizeStroke(stroke, canvas, lookup, { includePoints: includeStrokePoints, heights }),
    ),
    ...(anyAssumed
      ? {
          note: `Some frames have no known height (open the canvas in Storybook to measure them); overlap checks assume they are ${ASSUMED_FRAME_HEIGHT}px tall.`,
        }
      : {}),
  };
}
