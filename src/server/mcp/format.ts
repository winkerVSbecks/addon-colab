/**
 * Turns canvas files into what the MCP tools return to a coding agent: compact, self-contained
 * records in the terms of canvas file version 2 (stories in a collection, discussion threads).
 * Every thread carries enough to find the code it is about (story id, story file, selector, HTML
 * snippet, text, role/name) and says who spoke last. Pure functions; no Node or Storybook imports.
 */
import { isCanvasEntry } from '../../canvas-entry';
import type { Anchor, Author, CanvasFile, CanvasView, Thread, ViewportChoice } from '../../canvas-file';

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

/** Formatting context shared by every summary of one canvas. */
export interface FormatContext {
  lookup: StoryLookup;
  /** False when the story index could not be read, so a failed lookup says nothing about the story. */
  indexAvailable?: boolean;
  /** The canvas page URL for a canvas id. */
  canvasUrl: (canvasId: string) => string;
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
  /** This story's own viewport choice on the canvas (set_story_viewport): a viewport name or a width in px. */
  viewport?: string | number;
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
  /** About the canvas as a whole, not one story. */
  | { type: 'canvas' };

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
}

const onCanvas = (canvas: CanvasFile, itemId: string) => canvas.items.some((item) => item.id === itemId);

export function summarizeStory(item: CanvasFile['items'][number], context: FormatContext): StorySummary {
  const story = context.lookup(item.storyId);
  return {
    itemId: item.id,
    storyId: item.storyId,
    ...(story ? { title: story.title, storyName: story.name, storyFile: story.importPath } : {}),
    ...(!story && context.indexAvailable !== false ? { missing: true as const } : {}),
    ...(item.note ? { note: item.note } : {}),
    ...(item.viewport ? { viewport: viewportValue(item.viewport) } : {}),
  };
}

/** A stored viewport choice the way the tools take it: the viewport's name, or a width in px. */
export function viewportValue(choice: ViewportChoice): string | number {
  return 'name' in choice ? choice.name : choice.width;
}

export function describeAnchor(anchor: Anchor, canvas: CanvasFile, lookup: StoryLookup): ThreadLocation {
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
    case 'canvas':
      return { type: 'canvas' };
  }
}

/** Who wrote a thread's last message, and when. */
export function lastMessage(thread: Thread): { author: Author; createdAt: string } {
  const last = thread.replies.at(-1) ?? thread;
  return { author: last.author, createdAt: last.createdAt };
}

export function summarizeThread(thread: Thread, canvas: CanvasFile, lookup: StoryLookup): ThreadSummary {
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
    location: describeAnchor(thread.anchor, canvas, lookup),
    replies: thread.replies.map((reply) => ({
      replyId: reply.id,
      author: reply.author,
      body: reply.body,
      createdAt: reply.createdAt,
    })),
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

export function summarizeCanvas(canvas: CanvasFile, context: FormatContext): CanvasDetails {
  const { updatedAt, ...overview } = summarizeOverview(canvas, context);
  return {
    ...overview,
    createdAt: canvas.createdAt,
    updatedAt,
    threads: canvas.threads.map((thread) => summarizeThread(thread, canvas, context.lookup)),
  };
}
