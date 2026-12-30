/**
 * The collection file format: one JSON file per collection in `.storybook/collections/<id>.json`.
 *
 * This module is the contract shared by the collection page (preview), the storage server (preset),
 * and the MCP tools the coding agent uses. Every reader and writer goes through
 * `validateCollectionFile` / `parseCollectionFile` and `serializeCollectionFile`.
 *
 * Version 3 (this version, the only one read). A collection is an ordered list of stories
 * (`items`), shown as a grid, as full-size rows, as full-size columns side by side, or placed freely
 * on a canvas that pans and zooms (`view`), with discussion `threads`. List order is the order in the
 * grid, rows and columns views; the canvas view places each story at its optional `position`. Story
 * anchor offsets are CSS pixels from the story's top-left corner. Stories can be grouped into named
 * `sections` ("Loading states"): each item names its section (`sectionId`), and the canvas draws a
 * box around the section's stories, wherever they are.
 *
 * Files written by older versions of the addon (versions 1 and 2, when a collection was called a
 * canvas) are not read or upgraded: they are reported as invalid with an error that says so, and
 * are never rewritten. See the 0.2.0 entry in the CHANGELOG.
 */
import { z } from 'zod';

import { commentImagesSchema } from './comment-images';

export const COLLECTION_SCHEMA_VERSION = 3;

/** Collection ids double as file names, so they are lowercase slugs: `design-review`, `sprint-12`. */
export const COLLECTION_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

const MAX_COLLECTION_NAME_LENGTH = 200;
const MAX_COLLECTION_DESCRIPTION_LENGTH = 2000;
const MAX_ITEM_NOTE_LENGTH = 500;
/** A story's own name on the canvas. */
export const MAX_ITEM_NAME_LENGTH = 200;
export const MAX_SECTION_NAME_LENGTH = 100;
/**
 * The longest message (a thread's first message or a reply), in characters after trimming. About
 * 1,500 words: room for a detailed review, short enough to read in the sidebar. The file, the store,
 * the channel, the agent tools and the page's text boxes all use this one limit.
 */
export const MAX_MESSAGE_LENGTH = 10_000;
/** Custom widths, in CSS px. Storybook's own minimum for a viewport is 40px. */
export const MIN_VIEWPORT_WIDTH = 40;
export const MAX_VIEWPORT_WIDTH = 4000;
/** A story's saved height on the canvas (its body, title bar excluded), in CSS px. */
export const MIN_STORY_HEIGHT = 40;
export const MAX_STORY_HEIGHT = 20_000;

const id = z.string().min(1).max(100).regex(ID_PATTERN, 'must contain only letters, digits, "-" and "_"');
const timestamp = z.iso.datetime();

export const authorSchema = z.enum(['user', 'agent']);
export const threadStatusSchema = z.enum(['open', 'resolved']);

/**
 * How the collection page shows the stories: a grid of equal cards, full-size rows, full-size
 * columns side by side, or a canvas where each story sits at its own position and the page pans and
 * zooms.
 */
export const collectionViewSchema = z.enum(['grid', 'rows', 'columns', 'canvas']);
const DEFAULT_COLLECTION_VIEW = 'grid' satisfies z.infer<typeof collectionViewSchema>;

export const collectionNameSchema = z.string().trim().min(1).max(MAX_COLLECTION_NAME_LENGTH);
export const collectionDescriptionSchema = z.string().trim().min(1).max(MAX_COLLECTION_DESCRIPTION_LENGTH);
/** Short text from whoever added the story, for example what to look at. */
export const itemNoteSchema = z.string().trim().min(1).max(MAX_ITEM_NOTE_LENGTH);

/** What a story is called on the canvas, in place of its Storybook label. */
export const itemNameSchema = z.string().trim().min(1).max(MAX_ITEM_NAME_LENGTH);

/** What a section of the canvas is called, for example "Loading states". */
export const sectionNameSchema = z.string().trim().min(1).max(MAX_SECTION_NAME_LENGTH);

/** What a person or an agent is told about a message over `MAX_MESSAGE_LENGTH` characters long. */
export function messageTooLong(length: number): string {
  return `must be at most ${MAX_MESSAGE_LENGTH.toLocaleString('en-US')} characters; this one has ${length.toLocaleString('en-US')}. Split it into a shorter message and replies`;
}

/** A message's text: trimmed, not empty, at most `MAX_MESSAGE_LENGTH` characters. */
export const messageBodySchema = z
  .string()
  .trim()
  .min(1, 'must not be empty')
  .max(MAX_MESSAGE_LENGTH, { error: (issue) => messageTooLong(String(issue.input).length) });

/**
 * The viewport stories render at: one of the project's Storybook viewports by its key (the key in
 * `parameters.viewport.options`, e.g. `mobile1`), or a custom width in CSS px. Absent means the
 * default (see `src/viewports.ts` for the order of precedence).
 */
export const viewportChoiceSchema = z.union([
  z.strictObject({ name: z.string().min(1).max(100) }),
  z.strictObject({
    width: z.number().int().min(MIN_VIEWPORT_WIDTH).max(MAX_VIEWPORT_WIDTH),
  }),
]);

/** Canvas coordinates are kept within this distance of the origin, in CSS px at 100% zoom. */
export const MAX_POSITION = 1_000_000;
const coordinate = z.number().int().min(-MAX_POSITION).max(MAX_POSITION);

/**
 * Where a story sits on the canvas view: the top-left corner of its frame (header included), in CSS
 * px at 100% zoom. Only the canvas view uses it; the other views ignore it and keep it.
 */
export const positionSchema = z.strictObject({ x: coordinate, y: coordinate });

/**
 * A named group of stories on the canvas. Its stories are the items whose `sectionId` is its id, and its
 * box is drawn around them, so it has no position or size of its own. One without stories is not drawn.
 */
export const storySectionSchema = z.object({ id, name: sectionNameSchema });

/** One story in the collection. */
export const storyItemSchema = z.object({
  id,
  storyId: z.string().min(1),
  name: itemNameSchema.optional(),
  /** Composition key in the host Storybook. Omit for local stories. */
  refId: z.string().trim().min(1).optional(),
  note: itemNoteSchema.optional(),
  /** This story's viewport, overriding its own and the collection's. Absent: the story's default. */
  viewport: viewportChoiceSchema.optional(),
  /** Its place on the canvas view. Absent: the canvas lays it out automatically, below the placed ones. */
  position: positionSchema.optional(),
  /**
   * Its height on the canvas view (the story's body, title bar excluded, in CSS px), set with its
   * bottom or corner resize handle; the story scrolls inside it. Absent: as tall as the story renders.
   */
  height: z.number().int().min(MIN_STORY_HEIGHT).max(MAX_STORY_HEIGHT).optional(),
  /** The section it is in: the id of one of the collection's `sections`. Absent: in none. */
  sectionId: id.optional(),
});

/** Identifies one DOM node inside a rendered story, robustly enough for an agent to find it in source. */
export const elementTargetSchema = z.object({
  storyId: z.string().min(1),
  /** Component title from the story's meta, e.g. `Example/Header`. */
  title: z.string().min(1),
  /** Story file path as Storybook indexes it, e.g. `./src/stories/Header.stories.ts`. */
  importPath: z.string().min(1),
  /** CSS selector relative to the story root that matches exactly this element. */
  selector: z.string().min(1),
  /** Short outer-HTML snippet of the element (truncated by the writer). */
  html: z.string().max(2000),
  /** Visible text content, trimmed; may be empty. */
  text: z.string().max(2000),
  role: z.string().min(1).optional(),
  /** Accessible name, when one can be computed. */
  name: z.string().min(1).optional(),
  /**
   * Text of the element's row (list item, table row, card, or any ancestor that only it had) when
   * other elements in the story look the same, such as each row's "Delete" button; tells them apart.
   * Absent otherwise.
   */
  context: z.string().min(1).max(300).optional(),
  /**
   * How many elements in the story looked the same (same role and name, or same tag and text,
   * this one included) when the thread was started. Present only when there was more than one, so
   * the page can tell "this element was unique" from "it had look-alikes and nothing but its
   * position told them apart". Absent in files written before it existed.
   */
  lookAlikes: z.number().int().min(2).max(100000).optional(),
});

/**
 * A thread about an element inside a story. `itemId` may refer to an item that has since been
 * removed; the target still identifies the story and element.
 */
export const elementAnchorSchema = z.object({
  type: z.literal('element'),
  itemId: id,
  target: elementTargetSchema,
  /** Pointer picks only. u/v are fractions of the target's border box. x/y retain the
   * original story-document point for an unavailable or detached target. */
  point: z
    .object({
      u: z.number().min(0).max(1),
      v: z.number().min(0).max(1),
      x: z.number().nonnegative(),
      y: z.number().nonnegative(),
    })
    .optional(),
});

/**
 * A thread about a whole story rather than one element. `x`/`y` (given together or not at all)
 * place the pin relative to the story's top-left corner; without them the pin sits at the corner.
 * Like element anchors, `itemId` may refer to a removed item; `storyId` still identifies the story.
 */
const storyAnchorSchema = z
  .object({
    type: z.literal('story'),
    itemId: id,
    storyId: z.string().min(1),
    x: z.number().nonnegative().optional(),
    y: z.number().nonnegative().optional(),
  })
  .superRefine((anchor, ctx) => {
    if ((anchor.x === undefined) !== (anchor.y === undefined)) {
      ctx.addIssue({
        code: 'custom',
        path: [anchor.x === undefined ? 'x' : 'y'],
        message: 'x and y must be given together',
      });
    }
  });

/** A thread about the collection as a whole, not one story. */
const collectionAnchorSchema = z.object({ type: z.literal('collection') });

export const anchorSchema = z.discriminatedUnion('type', [
  elementAnchorSchema,
  storyAnchorSchema,
  collectionAnchorSchema,
]);

export const replySchema = z.object({
  id,
  author: authorSchema,
  body: messageBodySchema,
  /** Files in the collection's images folder (`comment-images.ts`). */
  images: commentImagesSchema.optional(),
  createdAt: timestamp,
  /** When its text was last changed. Absent when it never was. */
  editedAt: timestamp.optional(),
});

/**
 * A discussion: the first message (`author`, `body`) and its replies. `resolvedAt` is present
 * exactly when `status` is `resolved`; use `resolveThread` / `reopenThread`.
 */
export const threadSchema = z
  .object({
    id,
    author: authorSchema,
    body: messageBodySchema,
    /** The first message's images (`replySchema`'s are each reply's own). */
    images: commentImagesSchema.optional(),
    status: threadStatusSchema,
    anchor: anchorSchema,
    createdAt: timestamp,
    /** When the first message's text was last changed. Absent when it never was. */
    editedAt: timestamp.optional(),
    resolvedAt: timestamp.optional(),
    replies: z.array(replySchema),
  })
  .superRefine((thread, ctx) => {
    if (thread.status === 'resolved' && thread.resolvedAt === undefined) {
      ctx.addIssue({ code: 'custom', path: ['resolvedAt'], message: 'a resolved thread needs resolvedAt' });
    } else if (thread.status === 'open' && thread.resolvedAt !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['resolvedAt'], message: 'an open thread must not have resolvedAt' });
    }
  });

export const collectionFileSchema = z
  .object({
    schemaVersion: z.literal(COLLECTION_SCHEMA_VERSION),
    id: z.string().regex(COLLECTION_ID_PATTERN, 'must be a lowercase slug such as "design-review"'),
    name: collectionNameSchema,
    description: collectionDescriptionSchema.optional(),
    view: collectionViewSchema.default(DEFAULT_COLLECTION_VIEW),
    /** The viewport for stories that set none of their own. Absent: each view's default ("Auto"). */
    viewport: viewportChoiceSchema.optional(),
    createdAt: timestamp,
    updatedAt: timestamp,
    /** Named groups of stories on the canvas. Absent when there are none. */
    sections: z.array(storySectionSchema).optional(),
    /** The stories, in grid, rows and columns order (and the canvas view's automatic layout order). */
    items: z.array(storyItemSchema),
    threads: z.array(threadSchema),
  })
  .superRefine((collection, ctx) => {
    const seen = new Map<string, string>();
    const check = (itemId: string, path: (string | number)[]) => {
      const first = seen.get(itemId);
      if (first) {
        ctx.addIssue({ code: 'custom', path, message: `duplicate id "${itemId}" (first used at ${first})` });
      } else {
        seen.set(itemId, formatPath(path));
      }
    };
    collection.sections?.forEach((section, i) => check(section.id, ['sections', i, 'id']));
    const sectionIds = new Set(collection.sections?.map((section) => section.id));
    collection.items.forEach((item, i) => {
      check(item.id, ['items', i, 'id']);
      if (item.sectionId !== undefined && !sectionIds.has(item.sectionId)) {
        ctx.addIssue({
          code: 'custom',
          path: ['items', i, 'sectionId'],
          message: `no section "${item.sectionId}" in sections`,
        });
      }
    });
    collection.threads.forEach((thread, i) => {
      check(thread.id, ['threads', i, 'id']);
      thread.replies.forEach((reply, j) => check(reply.id, ['threads', i, 'replies', j, 'id']));
    });
  });

export type Author = z.infer<typeof authorSchema>;
export type CollectionView = z.infer<typeof collectionViewSchema>;
export type ViewportChoice = z.infer<typeof viewportChoiceSchema>;
export type Position = z.infer<typeof positionSchema>;
export type StorySection = z.infer<typeof storySectionSchema>;
export type StoryItem = z.infer<typeof storyItemSchema>;
export type StoryIdentity = Pick<StoryItem, 'storyId' | 'refId'>;
export type ElementTarget = z.infer<typeof elementTargetSchema>;
export type ElementAnchor = z.infer<typeof elementAnchorSchema>;
export type Anchor = z.infer<typeof anchorSchema>;
export type Reply = z.infer<typeof replySchema>;
export type Thread = z.infer<typeof threadSchema>;
export type CollectionFile = z.infer<typeof collectionFileSchema>;

/** Only local items can use the host's story index and source files. */
export function isLocalItem(item: StoryIdentity) {
  return !item.refId;
}

export function localStoryIds(items: readonly StoryIdentity[]) {
  return items.filter(isLocalItem).map((item) => item.storyId);
}

/** Also used in saved size hints. Keep the original bare id for local stories. */
export function itemStoryKey({ storyId, refId }: StoryIdentity) {
  return refId ? JSON.stringify([refId, storyId]) : storyId;
}

// ---------------------------------------------------------------------------------------------
// Reading and writing
// ---------------------------------------------------------------------------------------------

type CollectionValidationResult = { ok: true; collection: CollectionFile } | { ok: false; errors: string[] };

/** Where to read about files from older versions; part of the error such a file gets. */
const OLDER_FILE_HELP =
  'storybook-addon-colab no longer opens it. Recreate it; see "Breaking" under 0.2.0 in the CHANGELOG';

/**
 * Validates an already-parsed value. On success, `collection` is a clean copy: unknown keys are
 * dropped, defaults filled in and keys follow the schema order. A file from an older version of the
 * addon (an older `schemaVersion`, or an old name inside) gets one error that says so.
 */
export function validateCollectionFile(value: unknown): CollectionValidationResult {
  const older = olderFileError(value);
  if (older) return { ok: false, errors: [older] };
  if (isRecord(value) && 'schemaVersion' in value && value.schemaVersion !== COLLECTION_SCHEMA_VERSION) {
    return {
      ok: false,
      errors: [
        `schemaVersion: unsupported version ${JSON.stringify(value.schemaVersion)}; this addon reads version ${COLLECTION_SCHEMA_VERSION} only`,
      ],
    };
  }
  const result = collectionFileSchema.safeParse(value);
  if (result.success) {
    return { ok: true, collection: result.data };
  }
  return { ok: false, errors: formatIssues(result.error.issues) };
}

/**
 * The error for a file written by an older version of the addon, or undefined. Older means an
 * earlier `schemaVersion` (1: 0.1.0; 2: pre-releases of 0.2.0), or a thread anchored to the old
 * `canvas` anchor type, now `collection`. The view `canvas` is current (the canvas view), not a sign
 * of an older file: only the version number and the old anchor type are.
 */
function olderFileError(value: unknown): string | undefined {
  if (!isRecord(value)) return undefined;
  const version = value.schemaVersion;
  if (typeof version === 'number' && Number.isInteger(version) && version >= 1 && version < COLLECTION_SCHEMA_VERSION) {
    return `schemaVersion: this file was written by an older version of the addon (file version ${version}; this version reads ${COLLECTION_SCHEMA_VERSION}), and ${OLDER_FILE_HELP}`;
  }
  if (version !== COLLECTION_SCHEMA_VERSION || !Array.isArray(value.threads)) return undefined;
  const index = value.threads.findIndex(
    (thread) => isRecord(thread) && isRecord(thread.anchor) && thread.anchor.type === 'canvas',
  );
  if (index === -1) return undefined;
  return `threads[${index}].anchor.type: "canvas" is a name from an older version of the addon (now "collection"), and ${OLDER_FILE_HELP}`;
}

/** Parses and validates the text of a collection file. */
export function parseCollectionFile(text: string): CollectionValidationResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [`invalid JSON: ${(error as Error).message}`] };
  }
  return validateCollectionFile(value);
}

/**
 * Serializes a collection for writing to disk: validated, keys in schema order, two-space
 * indent, one line per scalar field, so diffs stay readable. Ends with a newline. Throws if the
 * collection is invalid.
 */
export function serializeCollectionFile(collection: CollectionFile): string {
  const result = validateCollectionFile(collection);
  if (!result.ok) {
    throw new Error(`Invalid collection file:\n${result.errors.join('\n')}`);
  }
  return `${formatJson(result.collection, '')}\n`;
}

/** Creates an empty collection. */
export function createCollectionFile({
  id,
  name,
  description,
  view = DEFAULT_COLLECTION_VIEW,
  viewport,
  now = new Date(),
}: {
  id: string;
  name: string;
  description?: string;
  view?: CollectionView;
  viewport?: ViewportChoice;
  now?: Date;
}): CollectionFile {
  const at = now.toISOString();
  const result = validateCollectionFile({
    schemaVersion: COLLECTION_SCHEMA_VERSION,
    id,
    name,
    description,
    view,
    viewport,
    createdAt: at,
    updatedAt: at,
    items: [],
    threads: [],
  });
  if (!result.ok) {
    throw new Error(`Invalid collection:\n${result.errors.join('\n')}`);
  }
  return result.collection;
}

// ---------------------------------------------------------------------------------------------
// Edits. Pure: each returns a new collection and leaves its input alone. They do not touch `updatedAt`
// (the store stamps it) and do not validate; run the result through `validateCollectionFile` before
// writing. Item edits throw `CollectionEditError` for an unknown item id.
// ---------------------------------------------------------------------------------------------

export class CollectionEditError extends Error {
  readonly code: 'NOT_FOUND' | 'ALREADY_EXISTS';

  constructor(code: 'NOT_FOUND' | 'ALREADY_EXISTS', message: string) {
    super(message);
    this.name = 'CollectionEditError';
    this.code = code;
  }
}

type StoryItemInput = Omit<StoryItem, 'id'> & { id?: string };

/**
 * Inserts story items at `index` (clamped; the end when absent), in the given order. Items without an
 * id get a new one. `sections` are ones the items name that may not be in the collection yet; a section
 * already there keeps its name. Returns the collection and the items as inserted.
 */
export function addStoryItems(
  collection: CollectionFile,
  inputs: readonly StoryItemInput[],
  index?: number,
  sections: readonly StorySection[] = [],
): { collection: CollectionFile; items: StoryItem[] } {
  const items = inputs.map(({ id: itemId, storyId, refId, name, note, viewport, position, sectionId }) =>
    dropUndefined({ id: itemId ?? createId('item'), storyId, refId, name, note, viewport, position, sectionId }),
  );
  const taken = new Set(collection.items.map((item) => item.id));
  for (const item of items) {
    if (taken.has(item.id))
      throw new CollectionEditError('ALREADY_EXISTS', `Story item "${item.id}" is already in the collection`);
    taken.add(item.id);
  }
  const at = clampIndex(index, collection.items.length);
  const known = new Set(collection.sections?.map((section) => section.id));
  const used = new Set(items.map((item) => item.sectionId));
  const added = sections.filter((section) => used.has(section.id) && !known.has(section.id));
  return {
    collection: {
      ...collection,
      ...(added.length ? { sections: [...(collection.sections ?? []), ...added] } : {}),
      items: collection.items.toSpliced(at, 0, ...items),
    },
    items,
  };
}

/**
 * Removes a story item. Threads anchored to it are kept; their anchors still name the story. A section
 * goes with its last story; `section` is the one the item was in, to put it back with (`addStoryItems`).
 */
export function removeStoryItem(
  collection: CollectionFile,
  itemId: string,
): { collection: CollectionFile; item: StoryItem; index: number; section?: StorySection } {
  const index = itemIndex(collection, itemId);
  const item = collection.items[index]!;
  const section = collection.sections?.find((entry) => entry.id === item.sectionId);
  const rest = { ...collection, items: collection.items.toSpliced(index, 1) };
  return {
    collection: section ? pruneSections(rest, [section.id]) : rest,
    item,
    index,
    ...(section ? { section } : {}),
  };
}

/** What `setStorySections` changes: only the sections and items it names. */
export interface SectionChange {
  /** Sections to add, or to rename when the id is in the collection. */
  sections?: readonly StorySection[];
  /** The section each item goes into; `null` takes it out of its section. */
  items?: readonly { itemId: string; sectionId: string | null }[];
}

/**
 * Creates and renames sections and moves stories in and out of them, in one edit. A section left
 * without stories is removed, so ungrouping a section is taking every story out of it. Unknown item
 * and section ids throw.
 */
export function setStorySections(
  collection: CollectionFile,
  { sections = [], items = [] }: SectionChange,
): CollectionFile {
  const byId = new Map(collection.sections?.map((section) => [section.id, section]));
  for (const { id: sectionId, name } of sections) byId.set(sectionId, { id: sectionId, name });
  const wanted = new Map(items.map(({ itemId, sectionId }) => [itemId, sectionId]));
  for (const [itemId, sectionId] of wanted) {
    itemIndex(collection, itemId);
    if (sectionId !== null && !byId.has(sectionId))
      throw new CollectionEditError('NOT_FOUND', `No section "${sectionId}" in collection "${collection.id}"`);
  }
  const left = collection.items.flatMap((item) => (wanted.has(item.id) && item.sectionId ? [item.sectionId] : []));
  return pruneSections(
    {
      ...collection,
      sections: [...byId.values()],
      items: collection.items.map((item) =>
        wanted.has(item.id) ? dropUndefined({ ...item, sectionId: wanted.get(item.id) ?? undefined }) : item,
      ),
    },
    [...left, ...sections.map((section) => section.id)],
  );
}

/** Removes those of the sections `ids` that have no stories, and `sections` itself when none is left. */
function pruneSections(collection: CollectionFile, ids: readonly string[]): CollectionFile {
  const used = new Set(collection.items.map((item) => item.sectionId));
  const sections = collection.sections?.filter((section) => used.has(section.id) || !ids.includes(section.id));
  return dropUndefined({ ...collection, sections: sections?.length ? sections : undefined }) as CollectionFile;
}

/** Moves one story item to `index` in the list (clamped), shifting the others. */
export function moveStoryItem(collection: CollectionFile, itemId: string, index: number): CollectionFile {
  const from = itemIndex(collection, itemId);
  const item = collection.items[from]!;
  const rest = collection.items.toSpliced(from, 1);
  return { ...collection, items: rest.toSpliced(clampIndex(index, rest.length), 0, item) };
}

/**
 * Puts the story items in the order of `itemIds`. Items not listed keep their relative order after
 * the listed ones; unknown ids throw.
 */
export function reorderStoryItems(collection: CollectionFile, itemIds: readonly string[]): CollectionFile {
  const byId = new Map(collection.items.map((item) => [item.id, item]));
  const listed: StoryItem[] = [];
  for (const itemId of new Set(itemIds)) {
    const item = byId.get(itemId);
    if (!item) throw new CollectionEditError('NOT_FOUND', `No story item "${itemId}" in collection "${collection.id}"`);
    listed.push(item);
  }
  const listedIds = new Set(listed.map((item) => item.id));
  return { ...collection, items: [...listed, ...collection.items.filter((item) => !listedIds.has(item.id))] };
}

export function setCollectionView(collection: CollectionFile, view: CollectionView): CollectionFile {
  return { ...collection, view };
}

/**
 * Arranges the stories once: sets the view (the arrangement the page uses for stories without a
 * position) and removes every story's position, so the page lays them all out in it. With `order`
 * (the page's reading order), the items are first put in that order, so they keep it in the new
 * layout; ids no longer in the collection are skipped and unlisted items keep their relative order
 * after the listed ones.
 */
export function arrangeCollection(
  collection: CollectionFile,
  view: CollectionView,
  order?: readonly string[],
): CollectionFile {
  const known = new Set(collection.items.map((item) => item.id));
  const ordered = order
    ? reorderStoryItems(
        collection,
        order.filter((id) => known.has(id)),
      )
    : collection;
  return {
    ...ordered,
    view,
    items: ordered.items.map((item) => (item.position ? dropUndefined({ ...item, position: undefined }) : item)),
  };
}

/** Sets or (with `null` or blank text) removes the collection description. */
export function setCollectionDescription(collection: CollectionFile, description: string | null): CollectionFile {
  const next = { ...collection, description: description?.trim() || undefined };
  return dropUndefined(next) as CollectionFile;
}

/** Sets or (with `null` or blank text) removes a story item's note. */
export function setStoryItemNote(collection: CollectionFile, itemId: string, note: string | null): CollectionFile {
  return updateItem(collection, itemId, (item) => ({ ...item, note: note?.trim() || undefined }));
}

/** A display name for this placement only. Blank restores the Storybook label. */
export function setStoryItemName(collection: CollectionFile, itemId: string, name: string | null): CollectionFile {
  return updateItem(collection, itemId, (item) => ({ ...item, name: name?.trim() || undefined }));
}

/** Sets or (with `null`) removes the collection-wide viewport ("Auto"). */
export function setCollectionViewport(collection: CollectionFile, viewport: ViewportChoice | null): CollectionFile {
  return dropUndefined({ ...collection, viewport: viewport ?? undefined }) as CollectionFile;
}

/**
 * Removes every story item's own viewport, so each one falls back to its default (the story's own
 * viewport from its story file, else the collection-wide one). Returns the same object when no item
 * has one.
 */
export function clearStoryItemViewports(collection: CollectionFile): CollectionFile {
  if (!collection.items.some((item) => item.viewport)) return collection;
  return {
    ...collection,
    items: collection.items.map((item) => (item.viewport ? dropUndefined({ ...item, viewport: undefined }) : item)),
  };
}

/** Sets or (with `null`) removes a story item's own viewport, so it falls back to its default. */
export function setStoryItemViewport(
  collection: CollectionFile,
  itemId: string,
  viewport: ViewportChoice | null,
): CollectionFile {
  return updateItem(collection, itemId, (item) => ({ ...item, viewport: viewport ?? undefined }));
}

/** Sets or (with `null`) removes a story item's canvas height, so it follows the story's own height again. */
export function setStoryItemHeight(collection: CollectionFile, itemId: string, height: number | null): CollectionFile {
  return updateItem(collection, itemId, (item) => ({ ...item, height: height ?? undefined }));
}

/**
 * Sets story items' canvas positions, in one edit: `positions` maps item ids to a position, or to
 * `null` to remove it (the canvas then lays the story out automatically). Unknown ids throw.
 */
export function setStoryItemPositions(
  collection: CollectionFile,
  positions: ReadonlyMap<string, Position | null>,
): CollectionFile {
  for (const itemId of positions.keys()) itemIndex(collection, itemId);
  return {
    ...collection,
    items: collection.items.map((item) => {
      if (!positions.has(item.id)) return item;
      const position = positions.get(item.id);
      return dropUndefined({ ...item, position: position ? { x: position.x, y: position.y } : undefined });
    }),
  };
}

/** Whether two positions are the same (both absent counts). */
export function samePosition(a: Position | undefined, b: Position | undefined): boolean {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y;
}

/** Whether two viewport choices are the same (both absent counts). */
export function sameViewport(a: ViewportChoice | undefined, b: ViewportChoice | undefined): boolean {
  if (!a || !b) return a === b;
  return 'name' in a ? 'name' in b && a.name === b.name : 'width' in b && a.width === b.width;
}

/** Returns a resolved copy of the thread, stamped with `now`. */
export function resolveThread(thread: Thread, now: Date = new Date()): Thread {
  return { ...thread, status: 'resolved', resolvedAt: now.toISOString() };
}

/** Returns an open copy of the thread with `resolvedAt` removed. */
export function reopenThread(thread: Thread): Thread {
  const reopened: Thread = { ...thread, status: 'open' };
  delete reopened.resolvedAt;
  return reopened;
}

/**
 * What a target can say about its element besides its selector and story: what the page fills in
 * (`fillThreadTarget`) for a target that came with a selector only.
 */
export const targetIdentitySchema = elementTargetSchema.pick({
  html: true,
  text: true,
  role: true,
  name: true,
  context: true,
  lookAlikes: true,
});
export type TargetIdentityFacts = z.infer<typeof targetIdentitySchema>;

/**
 * Whether a target names its element by selector only: no HTML, text, accessible name or context
 * to confirm the element against (an agent's `start_thread` with just a selector, and maybe a
 * role). Such a target attaches to the one element its selector matches, and the page then fills
 * in what it sees there.
 */
export function isBareTarget(
  target: Pick<ElementTarget, 'html' | 'text' | 'role' | 'name' | 'context' | 'lookAlikes'>,
): boolean {
  return (
    !target.html && !target.text && !target.name && target.context === undefined && target.lookAlikes === undefined
  );
}

/**
 * What a collection page found for an element thread's target when it placed the pin, as it reports it
 * (`reportThreadMatch`). It is not stored in the file (the server cannot see the DOM, and the answer
 * can change with the story), only kept in the dev server's memory for the agent tools.
 * - `matched`: the pin is on its element.
 * - `ambiguous`: a selector-only target (see `isBareTarget`) whose selector matches `matches`
 *   elements. The pin is never put on one of them; it shows on its story.
 * - `missing`: no element can be confirmed as the target (nothing matches the selector, its role
 *   differs, or the element is gone), or the element takes no space (`display: none`). The pin shows
 *   on its story.
 */
export const threadMatchSchema = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('matched') }),
  z.strictObject({ state: z.literal('ambiguous'), matches: z.number().int().min(2).max(1_000_000) }),
  z.strictObject({ state: z.literal('missing') }),
]);
export type ThreadMatch = z.infer<typeof threadMatchSchema>;

/**
 * A copy of an element thread with its bare target filled in from `facts` (the selector, story and
 * role it came with are kept), or the thread itself when it is not an element thread with a bare
 * target, so a fill never overwrites what someone wrote.
 */
export function fillThreadTarget(thread: Thread, facts: TargetIdentityFacts): Thread {
  if (thread.anchor.type !== 'element' || !isBareTarget(thread.anchor.target)) return thread;
  const { target } = thread.anchor;
  const filled: ElementTarget = { ...target, html: facts.html, text: facts.text };
  const role = target.role ?? facts.role;
  if (role) filled.role = role;
  if (facts.name) filled.name = facts.name;
  if (facts.context !== undefined) filled.context = facts.context;
  if (facts.lookAlikes !== undefined) filled.lookAlikes = facts.lookAlikes;
  return { ...thread, anchor: { ...thread.anchor, target: filled } };
}

/**
 * Where a re-pinned element thread now points (`repinThread`): a new target in the same story, and
 * the point picked on it. Its item, author, text, replies and status are kept.
 */
export const repinSchema = elementAnchorSchema.pick({ target: true, point: true });
export type RepinInput = z.infer<typeof repinSchema>;

/**
 * A copy of an element thread pinned to another element of its story (a detached pin put back on
 * the element it is about now), or `null` when the thread is not an element thread or `pin` is in
 * another story. The old point goes with the old target.
 */
export function repinThread(thread: Thread, pin: RepinInput): Thread | null {
  const { anchor } = thread;
  if (anchor.type !== 'element' || anchor.target.storyId !== pin.target.storyId) return null;
  const repinned: ElementAnchor = { type: 'element', itemId: anchor.itemId, target: pin.target };
  if (pin.point) repinned.point = pin.point;
  return { ...thread, anchor: repinned };
}

/** The story item a thread's anchor refers to, if it is still in the collection. */
export function anchoredItem(collection: CollectionFile, anchor: Anchor): StoryItem | undefined {
  return anchor.type === 'collection' ? undefined : collection.items.find((item) => item.id === anchor.itemId);
}

/** The story a thread is about, or `undefined` for a thread about the whole collection. */
export function anchoredStoryId(anchor: Anchor): string | undefined {
  if (anchor.type === 'element') return anchor.target.storyId;
  return anchor.type === 'story' ? anchor.storyId : undefined;
}

/**
 * The collection that takes comments on stories in no collection (`addInboxThread`). An ordinary
 * collection, known by its id: it can be renamed, and is created again when needed if deleted.
 */
export const INBOX_COLLECTION_ID = 'inbox';
export const INBOX_COLLECTION_NAME = 'Inbox';

/** What one collection holds about one story. */
export interface StoryInCollection {
  /** The collection's id and name. */
  id: string;
  name: string;
  /** The story's items, in list order. Empty when the story was removed and only its threads remain. */
  itemIds: string[];
  /** Threads about the story or an element in it, in file order; never collection-wide ones. */
  threads: Thread[];
}

/**
 * What the collection holds about a story, or `undefined` when it neither contains the story nor has
 * threads about it. Threads match by the story id in their anchor, so those whose item was removed count.
 */
export function storyInCollection(collection: CollectionFile, storyId: string): StoryInCollection | undefined {
  const itemIds = collection.items
    .filter((item) => isLocalItem(item) && item.storyId === storyId)
    .map((item) => item.id);
  const threads = collection.threads.filter((thread) => anchoredStoryId(thread.anchor) === storyId);
  if (!itemIds.length && !threads.length) return undefined;
  return { id: collection.id, name: collection.name, itemIds, threads };
}

export function isCollectionId(value: string): boolean {
  return COLLECTION_ID_PATTERN.test(value);
}

/** Turns a display name into a collection id: "Sprint 12 review!" → "sprint-12-review". Empty if nothing usable remains. */
export function collectionIdFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
}

/** Creates an id for a story item, section, thread or reply, e.g. `thread-1f3a9c0b2e4d`. */
export function createId(prefix: 'item' | 'section' | 'thread' | 'reply'): string {
  return `${prefix}-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function itemIndex(collection: CollectionFile, itemId: string): number {
  const index = collection.items.findIndex((item) => item.id === itemId);
  if (index === -1)
    throw new CollectionEditError('NOT_FOUND', `No story item "${itemId}" in collection "${collection.id}"`);
  return index;
}

function updateItem(
  collection: CollectionFile,
  itemId: string,
  change: (item: StoryItem) => StoryItem,
): CollectionFile {
  const index = itemIndex(collection, itemId);
  return { ...collection, items: collection.items.with(index, dropUndefined(change(collection.items[index]!))) };
}

function clampIndex(index: number | undefined, length: number): number {
  if (index === undefined || !Number.isFinite(index)) return length;
  return Math.max(0, Math.min(Math.trunc(index), length));
}

function dropUndefined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined)) as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatPath(path: readonly PropertyKey[]): string {
  return path.map((key, i) => (typeof key === 'number' ? `[${key}]` : `${i === 0 ? '' : '.'}${String(key)}`)).join('');
}

function formatIssues(issues: readonly { path: readonly PropertyKey[]; message: string }[], prefix = ''): string[] {
  return issues.map((issue) => `${prefix}${formatPath(issue.path) || '(root)'}: ${issue.message}`);
}

function formatJson(value: unknown, indent: string): string {
  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    const inner = indent + '  ';
    return `[\n${value.map((item) => inner + formatJson(item, inner)).join(',\n')}\n${indent}]`;
  }
  if (isRecord(value)) {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    const inner = indent + '  ';
    return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${formatJson(v, inner)}`).join(',\n')}\n${indent}}`;
  }
  return JSON.stringify(value);
}
