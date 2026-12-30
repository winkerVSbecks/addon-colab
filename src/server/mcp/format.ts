/**
 * Turns collection files into what the MCP tools return to a coding agent: compact, self-contained
 * records in the terms of collection file version 3 (stories in a collection, discussion threads).
 * Every thread carries enough to find the code it is about (story id, story file, selector, HTML
 * snippet, text, role/name) and says who spoke last. Pure functions; no Node or Storybook imports.
 */
import { isCollectionEntry } from '../../collection-entry';
import { isLocalItem } from '../../collection-file';
import type {
  Anchor,
  Author,
  CollectionFile,
  CollectionView,
  Thread,
  ThreadMatch,
  ViewportChoice,
} from '../../collection-file';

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

/** The renderable stories of an index, by id: no docs entries and no collections (a collection cannot hold a collection). */
export function storiesFromIndex(entries: Record<string, IndexEntry>): Record<string, StoryInfo> {
  const stories: Record<string, StoryInfo> = {};
  for (const [storyId, entry] of Object.entries(entries)) {
    if (entry.type !== undefined && entry.type !== 'story') continue;
    if (!entry.title || !entry.importPath || isCollectionEntry(entry)) continue;
    stories[storyId] = { title: entry.title, name: entry.name ?? storyId, importPath: entry.importPath };
  }
  return stories;
}

/** Story info by id. `undefined` when the story is not in the index (or the index could not be read). */
export type StoryLookup = (storyId: string) => StoryInfo | undefined;

/** Formatting context shared by every summary of one collection. */
export interface FormatContext {
  lookup: StoryLookup;
  /** False when the story index could not be read, so a failed lookup says nothing about the story. */
  indexAvailable?: boolean;
  /** The collection page URL for a collection id. */
  collectionUrl: (collectionId: string) => string;
  /** What a collection page last reported an element thread's target matched (`CollectionStore.threadMatch`). */
  matchOf?: MatchLookup;
  imagePath?: ImagePath;
}

export type MatchLookup = (collectionId: string, threadId: string) => ThreadMatch | undefined;

/**
 * Whether an element thread's pin is on its element, as a collection page or story page last saw it:
 * `matched`; `ambiguous` (its selector matches `matches` elements, so it is not pinned to any); `missing`
 * (no element matches, or the one that does has another role, or the element is gone or takes no
 * space); `unchecked` (no page has looked for the element since Storybook started: the story is not
 * open or not loaded yet).
 */
export type PinMatch = ThreadMatch | { state: 'unchecked' };

interface StorySummary {
  refId?: string;
  itemId: string;
  storyId: string;
  /** From the story index; absent when the story is not in it. */
  title?: string;
  storyName?: string;
  storyFile?: string;
  /** True when the story index was read and no longer has this story. */
  missing?: true;
  /** What the story is called on the canvas, when someone renamed it there. */
  canvasName?: string;
  note?: string;
  /** This story's own viewport choice in the collection (set_story_viewport): a viewport name or a width in px. */
  viewport?: string | number;
  /** Where it sits on the canvas (set_story_positions); absent when the page lays it out. */
  position?: { x: number; y: number };
  /** The section it is in (sections[].sectionId); absent when in none. */
  sectionId?: string;
}

/** A named group of stories on the canvas (set_section). */
interface SectionSummary {
  sectionId: string;
  name: string;
  /** The item ids of its stories, in list order. */
  itemIds: string[];
}

export type ThreadLocation =
  | {
      type: 'element';
      itemId: string;
      /** False when the story was removed from the collection; the target still identifies the element. */
      inCollection: boolean;
      /** What the story is called on the canvas, when someone renamed it there. */
      canvasName?: string;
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
      match: PinMatch;
    }
  | {
      type: 'story';
      itemId: string;
      inCollection: boolean;
      /** What the story is called on the canvas, when someone renamed it there. */
      canvasName?: string;
      storyId: string;
      title?: string;
      storyFile?: string;
      /** Pin position relative to the story's top-left corner, when given. */
      offset?: { x: number; y: number };
    }
  /** About the collection as a whole, not one story. */
  | { type: 'collection' };

export interface ThreadSummary {
  collectionId: string;
  threadId: string;
  status: Thread['status'];
  /** Who started the thread. */
  author: Author;
  body: string;
  createdAt: string;
  /** When its first message's text was last changed. */
  editedAt?: string;
  resolvedAt?: string;
  /** Who wrote the last message (the first message when there are no replies). */
  lastAuthor: Author;
  lastMessageAt: string;
  /** For an open thread, who is expected to answer next: the other side from `lastAuthor`. */
  waitingOn?: Author;
  location: ThreadLocation;
  images?: ImageSummary[];
  replies: {
    replyId: string;
    author: Author;
    body: string;
    images?: ImageSummary[];
    createdAt: string;
    editedAt?: string;
  }[];
}

/** An image on a message. `path` is the file on the dev server's machine. */
export interface ImageSummary {
  path: string;
  width: number;
  height: number;
  name?: string;
}

/** Where an image's file is. */
export type ImagePath = (collectionId: string, file: string) => string;

/** What every collection tool returns: the collection, its link and its stories in order. */
interface CollectionOverview {
  collectionId: string;
  name: string;
  description?: string;
  /** How the page lays out stories without a position (update_collection { view }). */
  arrangement: Arrangement;
  /** @deprecated The same value as `arrangement`, kept for readers of 0.2 results. */
  view: Arrangement;
  /** The viewport for stories without their own (update_collection): a viewport name or a width in px. */
  viewport?: string | number;
  /** The collection page in Storybook; give it to the user. */
  url: string;
  updatedAt: string;
  /** Absent when the collection has no sections. */
  sections?: SectionSummary[];
  stories: StorySummary[];
  threadCount: number;
  openThreadCount: number;
}

interface CollectionDetails extends CollectionOverview {
  createdAt: string;
  threads: ThreadSummary[];
}

const inCollection = (collection: CollectionFile, itemId: string) =>
  collection.items.some((item) => item.id === itemId);

function canvasName(collection: CollectionFile, itemId: string): { canvasName?: string } {
  const name = collection.items.find((item) => item.id === itemId)?.name;
  return name ? { canvasName: name } : {};
}

function summarizeStory(item: CollectionFile['items'][number], context: FormatContext): StorySummary {
  const story = isLocalItem(item) ? context.lookup(item.storyId) : undefined;
  return {
    itemId: item.id,
    storyId: item.storyId,
    ...(item.refId ? { refId: item.refId } : {}),
    ...(story ? { title: story.title, storyName: story.name, storyFile: story.importPath } : {}),
    ...(isLocalItem(item) && !story && context.indexAvailable !== false ? { missing: true as const } : {}),
    ...(item.name ? { canvasName: item.name } : {}),
    ...(item.note ? { note: item.note } : {}),
    ...(item.viewport ? { viewport: viewportValue(item.viewport) } : {}),
    ...(item.position ? { position: { x: item.position.x, y: item.position.y } } : {}),
    ...(item.sectionId ? { sectionId: item.sectionId } : {}),
  };
}

export type Arrangement = Exclude<CollectionView, 'canvas'>;

/** The arrangement a stored view stands for: files saved with the old `canvas` view lay out as a grid. */
export function arrangementOf(view: CollectionView): Arrangement {
  return view === 'canvas' ? 'grid' : view;
}

/** A stored viewport choice the way the tools take it: the viewport's name, or a width in px. */
function viewportValue(choice: ViewportChoice): string | number {
  return 'name' in choice ? choice.name : choice.width;
}

export function describeAnchor(
  anchor: Anchor,
  collection: CollectionFile,
  lookup: StoryLookup,
  match: PinMatch = { state: 'unchecked' },
): ThreadLocation {
  switch (anchor.type) {
    case 'element': {
      const { target } = anchor;
      return {
        type: 'element',
        itemId: anchor.itemId,
        inCollection: inCollection(collection, anchor.itemId),
        ...canvasName(collection, anchor.itemId),
        storyId: target.storyId,
        title: target.title,
        storyFile: target.importPath,
        selector: target.selector,
        ...(target.role ? { role: target.role } : {}),
        ...(target.name ? { name: target.name } : {}),
        ...(target.context ? { context: target.context } : {}),
        text: target.text,
        html: target.html,
        match,
      };
    }
    case 'story': {
      const story = lookup(anchor.storyId);
      return {
        type: 'story',
        itemId: anchor.itemId,
        inCollection: inCollection(collection, anchor.itemId),
        ...canvasName(collection, anchor.itemId),
        storyId: anchor.storyId,
        ...(story ? { title: story.title, storyFile: story.importPath } : {}),
        ...(anchor.x !== undefined && anchor.y !== undefined ? { offset: { x: anchor.x, y: anchor.y } } : {}),
      };
    }
    case 'collection':
      return { type: 'collection' };
  }
}

/** Who wrote a thread's last message, and when. */
export function lastMessage(thread: Thread): { author: Author; createdAt: string } {
  const last = thread.replies.at(-1) ?? thread;
  return { author: last.author, createdAt: last.createdAt };
}

export function summarizeThread(
  thread: Thread,
  collection: CollectionFile,
  lookup: StoryLookup,
  matchOf?: MatchLookup,
  imagePath: ImagePath = (_, file) => file,
): ThreadSummary {
  const last = lastMessage(thread);
  const images = (message: Pick<Thread, 'images'>) =>
    message.images
      ? {
          images: message.images.map(({ file, ...facts }) => ({ path: imagePath(collection.id, file), ...facts })),
        }
      : {};
  return {
    collectionId: collection.id,
    threadId: thread.id,
    status: thread.status,
    author: thread.author,
    body: thread.body,
    ...images(thread),
    createdAt: thread.createdAt,
    ...(thread.editedAt ? { editedAt: thread.editedAt } : {}),
    ...(thread.resolvedAt ? { resolvedAt: thread.resolvedAt } : {}),
    lastAuthor: last.author,
    lastMessageAt: last.createdAt,
    ...(thread.status === 'open' ? { waitingOn: last.author === 'user' ? ('agent' as const) : ('user' as const) } : {}),
    location: describeAnchor(thread.anchor, collection, lookup, matchOf?.(collection.id, thread.id)),
    replies: thread.replies.map((reply) => ({
      replyId: reply.id,
      author: reply.author,
      body: reply.body,
      ...images(reply),
      createdAt: reply.createdAt,
      ...(reply.editedAt ? { editedAt: reply.editedAt } : {}),
    })),
  };
}

export function summarizeOverview(collection: CollectionFile, context: FormatContext): CollectionOverview {
  return {
    collectionId: collection.id,
    name: collection.name,
    ...(collection.description ? { description: collection.description } : {}),
    arrangement: arrangementOf(collection.view),
    view: arrangementOf(collection.view),
    ...(collection.viewport ? { viewport: viewportValue(collection.viewport) } : {}),
    url: context.collectionUrl(collection.id),
    updatedAt: collection.updatedAt,
    ...(collection.sections?.length
      ? {
          sections: collection.sections.map(({ id, name }) => ({
            sectionId: id,
            name,
            itemIds: collection.items.filter((item) => item.sectionId === id).map((item) => item.id),
          })),
        }
      : {}),
    stories: collection.items.map((item) => summarizeStory(item, context)),
    threadCount: collection.threads.length,
    openThreadCount: collection.threads.filter((thread) => thread.status === 'open').length,
  };
}

export function summarizeCollection(collection: CollectionFile, context: FormatContext): CollectionDetails {
  const { updatedAt, ...overview } = summarizeOverview(collection, context);
  return {
    ...overview,
    createdAt: collection.createdAt,
    updatedAt,
    threads: collection.threads.map((thread) =>
      summarizeThread(thread, collection, context.lookup, context.matchOf, context.imagePath),
    ),
  };
}
