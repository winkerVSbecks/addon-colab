/**
 * The canvas file format: one JSON file per canvas in `.storybook/canvases/<id>.json`.
 *
 * This module is the contract shared by the canvas page (preview), the storage server (preset),
 * and the MCP tools the coding agent uses. Every reader and writer goes through
 * `validateCanvasFile` / `parseCanvasFile` and `serializeCanvasFile`.
 *
 * Version 2 (this version). A canvas is an ordered collection of stories (`items`), shown as a
 * grid, as full-size rows or as full-size columns side by side (`view`), with discussion `threads`.
 * List order is the order in every view. Story anchor offsets are CSS pixels from the story's
 * top-left corner.
 *
 * Older files are read without error and are only rewritten by their next real change:
 * - version 1 files (0.1.0: `frames`, `comments`) are upgraded on read by `upgradeCanvasFileV1`;
 * - version 2 files saved while the addon had a free canvas view (`view: "canvas"`, item
 *   `placement`, `strokes`, threads anchored to a `position`) are read by `dropRetiredFields`.
 * Positions and drawings are dropped; a thread at a spot becomes a thread on the canvas as a whole.
 */
import { z } from 'zod';

export const CANVAS_SCHEMA_VERSION = 2;

/** Canvas ids double as file names, so they are lowercase slugs: `design-review`, `sprint-12`. */
export const CANVAS_ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

const MAX_CANVAS_NAME_LENGTH = 200;
const MAX_CANVAS_DESCRIPTION_LENGTH = 2000;
const MAX_ITEM_NOTE_LENGTH = 500;
/**
 * The longest message (a thread's first message or a reply), in characters after trimming. About
 * 1,500 words: room for a detailed review, short enough to read in the sidebar. The file, the store,
 * the channel, the agent tools and the page's text boxes all use this one limit.
 */
export const MAX_MESSAGE_LENGTH = 10_000;
/** Custom widths, in CSS px. Storybook's own minimum for a viewport is 40px. */
export const MIN_VIEWPORT_WIDTH = 40;
export const MAX_VIEWPORT_WIDTH = 4000;

const id = z.string().min(1).max(100).regex(ID_PATTERN, 'must contain only letters, digits, "-" and "_"');
const timestamp = z.iso.datetime();

export const authorSchema = z.enum(['user', 'agent']);
export const threadStatusSchema = z.enum(['open', 'resolved']);

/** How the canvas page shows the stories. */
export const canvasViewSchema = z.enum(['grid', 'rows', 'columns']);
const DEFAULT_CANVAS_VIEW = 'grid' satisfies z.infer<typeof canvasViewSchema>;

export const canvasNameSchema = z.string().trim().min(1).max(MAX_CANVAS_NAME_LENGTH);
export const canvasDescriptionSchema = z.string().trim().min(1).max(MAX_CANVAS_DESCRIPTION_LENGTH);
/** Short text from whoever added the story, for example what to look at. */
export const itemNoteSchema = z.string().trim().min(1).max(MAX_ITEM_NOTE_LENGTH);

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

/** One story in the collection. */
export const storyItemSchema = z.object({
  id,
  storyId: z.string().min(1),
  note: itemNoteSchema.optional(),
  /** This story's viewport, overriding its own and the canvas's. Absent: the story's default. */
  viewport: viewportChoiceSchema.optional(),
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

/** A thread about the canvas as a whole, not one story (also what a thread at a spot on the 0.1.0 board became). */
const canvasAnchorSchema = z.object({ type: z.literal('canvas') });

export const anchorSchema = z.discriminatedUnion('type', [elementAnchorSchema, storyAnchorSchema, canvasAnchorSchema]);

export const replySchema = z.object({
  id,
  author: authorSchema,
  body: messageBodySchema,
  createdAt: timestamp,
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
    status: threadStatusSchema,
    anchor: anchorSchema,
    createdAt: timestamp,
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

export const canvasFileSchema = z
  .object({
    schemaVersion: z.literal(CANVAS_SCHEMA_VERSION),
    id: z.string().regex(CANVAS_ID_PATTERN, 'must be a lowercase slug such as "design-review"'),
    name: canvasNameSchema,
    description: canvasDescriptionSchema.optional(),
    view: canvasViewSchema.default(DEFAULT_CANVAS_VIEW),
    /** The viewport for stories that set none of their own. Absent: each view's default ("Auto"). */
    viewport: viewportChoiceSchema.optional(),
    createdAt: timestamp,
    updatedAt: timestamp,
    /** The stories, in grid, rows and columns order. */
    items: z.array(storyItemSchema),
    threads: z.array(threadSchema),
  })
  .superRefine((canvas, ctx) => {
    const seen = new Map<string, string>();
    const check = (itemId: string, path: (string | number)[]) => {
      const first = seen.get(itemId);
      if (first) {
        ctx.addIssue({ code: 'custom', path, message: `duplicate id "${itemId}" (first used at ${first})` });
      } else {
        seen.set(itemId, formatPath(path));
      }
    };
    canvas.items.forEach((item, i) => check(item.id, ['items', i, 'id']));
    canvas.threads.forEach((thread, i) => {
      check(thread.id, ['threads', i, 'id']);
      thread.replies.forEach((reply, j) => check(reply.id, ['threads', i, 'replies', j, 'id']));
    });
  });

export type Author = z.infer<typeof authorSchema>;
export type CanvasView = z.infer<typeof canvasViewSchema>;
export type ViewportChoice = z.infer<typeof viewportChoiceSchema>;
export type StoryItem = z.infer<typeof storyItemSchema>;
export type ElementTarget = z.infer<typeof elementTargetSchema>;
export type ElementAnchor = z.infer<typeof elementAnchorSchema>;
export type Anchor = z.infer<typeof anchorSchema>;
export type Reply = z.infer<typeof replySchema>;
export type Thread = z.infer<typeof threadSchema>;
export type CanvasFile = z.infer<typeof canvasFileSchema>;

// ---------------------------------------------------------------------------------------------
// Version 1 (0.1.0), read only. Kept to upgrade old files; nothing writes version 1.
// ---------------------------------------------------------------------------------------------

/** A 0.1.0 frame. Its position and size (`x`, `y`, `width`, `height`) are not read: they are dropped. */
const v1FrameSchema = z.object({ id, storyId: z.string().min(1) });
/** A 0.1.0 comment at a spot on the board; it becomes a thread on the canvas as a whole. */
const positionAnchorSchema = z.object({ type: z.literal('position'), x: z.number(), y: z.number() });

const v1AnchorSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('element'), frameId: id, target: elementTargetSchema }),
  z.object({
    type: z.literal('frame'),
    frameId: id,
    storyId: z.string().min(1),
    x: z.number().nonnegative().optional(),
    y: z.number().nonnegative().optional(),
  }),
  positionAnchorSchema,
]);

/** The 0.1.0 file. Its comments are checked by the version 2 rules after the upgrade. */
const canvasFileV1Schema = z.object({
  schemaVersion: z.literal(1),
  id: z.string(),
  name: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  /** Stacking order in 0.1.0 (last on top). */
  frames: z.array(v1FrameSchema),
  comments: z.array(
    z.looseObject({
      anchor: v1AnchorSchema,
    }),
  ),
  strokes: z.array(z.unknown()),
});

type CanvasFileV1 = z.infer<typeof canvasFileV1Schema>;

/**
 * Turns a version 1 file into version 2 (unvalidated; pass the result to `validateCanvasFile`).
 * Frames become story items in their existing order (the 0.1.0 stacking order), keeping their ids;
 * their positions and sizes are dropped. Comments become threads with `frameId` renamed to `itemId`,
 * frame anchors becoming story anchors and spot (`position`) anchors becoming canvas anchors.
 * Strokes are dropped. The view is the default (grid).
 */
function upgradeCanvasFileV1(v1: CanvasFileV1): Record<string, unknown> {
  return {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    id: v1.id,
    name: v1.name,
    createdAt: v1.createdAt,
    updatedAt: v1.updatedAt,
    items: v1.frames.map(({ id: itemId, storyId }) => ({ id: itemId, storyId })),
    threads: v1.comments.map((comment) => {
      const { anchor } = comment;
      if (anchor.type === 'position') return { ...comment, anchor: { type: 'canvas' } };
      const { frameId, type, ...rest } = anchor;
      return { ...comment, anchor: { type: type === 'frame' ? 'story' : type, itemId: frameId, ...rest } };
    }),
  };
}

/**
 * Reads a version 2 file saved while the addon had a free canvas view (unvalidated; returns the input
 * itself when there is nothing to drop). View `canvas` becomes the default view (grid); a thread
 * anchored to a `position` becomes a thread on the canvas as a whole, keeping its messages and
 * status. Item `placement` and `strokes` need nothing here: validation leaves out keys the format
 * does not have.
 */
function dropRetiredFields(value: Record<string, unknown>): Record<string, unknown> {
  const retiredView = value.view === 'canvas';
  const threads = Array.isArray(value.threads) ? value.threads : undefined;
  const atSpot = (thread: unknown) => isRecord(thread) && isRecord(thread.anchor) && thread.anchor.type === 'position';
  if (!retiredView && !threads?.some(atSpot)) return value;
  const next: Record<string, unknown> = { ...value };
  if (retiredView) delete next.view;
  if (threads) {
    next.threads = threads.map((thread) =>
      atSpot(thread) ? { ...(thread as Record<string, unknown>), anchor: { type: 'canvas' } } : thread,
    );
  }
  return next;
}

// ---------------------------------------------------------------------------------------------
// Reading and writing
// ---------------------------------------------------------------------------------------------

type CanvasValidationResult =
  | {
      ok: true;
      canvas: CanvasFile;
      /** Set when the input was an older version and `canvas` is its upgrade. */
      upgradedFrom?: 1;
    }
  | { ok: false; errors: string[] };

/**
 * Validates an already-parsed value, upgrading a version 1 file. On success, `canvas` is a clean
 * version 2 copy: unknown keys are dropped, defaults filled in and keys follow the schema order.
 */
export function validateCanvasFile(value: unknown): CanvasValidationResult {
  if (isRecord(value) && value.schemaVersion === 1) {
    const v1 = canvasFileV1Schema.safeParse(value);
    if (!v1.success) return { ok: false, errors: formatIssues(v1.error.issues, 'version 1 file: ') };
    const result = validateCanvasFile(upgradeCanvasFileV1(v1.data));
    return result.ok
      ? { ...result, upgradedFrom: 1 }
      : { ok: false, errors: result.errors.map((error) => `version 1 file, after upgrade: ${error}`) };
  }
  if (isRecord(value) && 'schemaVersion' in value && value.schemaVersion !== CANVAS_SCHEMA_VERSION) {
    return {
      ok: false,
      errors: [
        `schemaVersion: unsupported version ${JSON.stringify(value.schemaVersion)}; this addon reads versions 1 and ${CANVAS_SCHEMA_VERSION}`,
      ],
    };
  }
  const result = canvasFileSchema.safeParse(isRecord(value) ? dropRetiredFields(value) : value);
  if (result.success) {
    return { ok: true, canvas: result.data };
  }
  return { ok: false, errors: formatIssues(result.error.issues) };
}

/** Parses and validates the text of a canvas file (version 1 files are upgraded). */
export function parseCanvasFile(text: string): CanvasValidationResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { ok: false, errors: [`invalid JSON: ${(error as Error).message}`] };
  }
  return validateCanvasFile(value);
}

/**
 * Serializes a canvas for writing to disk as version 2: validated, keys in schema order, two-space
 * indent, one line per scalar field, so diffs stay readable. Ends with a newline. Throws if the
 * canvas is invalid.
 */
export function serializeCanvasFile(canvas: CanvasFile): string {
  const result = validateCanvasFile(canvas);
  if (!result.ok) {
    throw new Error(`Invalid canvas file:\n${result.errors.join('\n')}`);
  }
  return `${formatJson(result.canvas, '')}\n`;
}

/** Creates an empty canvas. */
export function createCanvasFile({
  id,
  name,
  description,
  view = DEFAULT_CANVAS_VIEW,
  viewport,
  now = new Date(),
}: {
  id: string;
  name: string;
  description?: string;
  view?: CanvasView;
  viewport?: ViewportChoice;
  now?: Date;
}): CanvasFile {
  const at = now.toISOString();
  const result = validateCanvasFile({
    schemaVersion: CANVAS_SCHEMA_VERSION,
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
    throw new Error(`Invalid canvas:\n${result.errors.join('\n')}`);
  }
  return result.canvas;
}

// ---------------------------------------------------------------------------------------------
// Edits. Pure: each returns a new canvas and leaves its input alone. They do not touch `updatedAt`
// (the store stamps it) and do not validate; run the result through `validateCanvasFile` before
// writing. Item edits throw `CanvasEditError` for an unknown item id.
// ---------------------------------------------------------------------------------------------

export class CanvasEditError extends Error {
  readonly code: 'NOT_FOUND' | 'ALREADY_EXISTS';

  constructor(code: 'NOT_FOUND' | 'ALREADY_EXISTS', message: string) {
    super(message);
    this.name = 'CanvasEditError';
    this.code = code;
  }
}

type StoryItemInput = Omit<StoryItem, 'id'> & { id?: string };

/**
 * Inserts story items at `index` (clamped; the end when absent), in the given order. Items without an
 * id get a new one. Returns the canvas and the items as inserted.
 */
export function addStoryItems(
  canvas: CanvasFile,
  inputs: readonly StoryItemInput[],
  index?: number,
): { canvas: CanvasFile; items: StoryItem[] } {
  const items = inputs.map(({ id: itemId, storyId, note, viewport }) =>
    dropUndefined({ id: itemId ?? createId('item'), storyId, note, viewport }),
  );
  const taken = new Set(canvas.items.map((item) => item.id));
  for (const item of items) {
    if (taken.has(item.id))
      throw new CanvasEditError('ALREADY_EXISTS', `Story item "${item.id}" is already on the canvas`);
    taken.add(item.id);
  }
  const at = clampIndex(index, canvas.items.length);
  return { canvas: { ...canvas, items: canvas.items.toSpliced(at, 0, ...items) }, items };
}

/** Removes a story item. Threads anchored to it are kept; their anchors still name the story. */
export function removeStoryItem(
  canvas: CanvasFile,
  itemId: string,
): { canvas: CanvasFile; item: StoryItem; index: number } {
  const index = itemIndex(canvas, itemId);
  return { canvas: { ...canvas, items: canvas.items.toSpliced(index, 1) }, item: canvas.items[index]!, index };
}

/** Moves one story item to `index` in the list (clamped), shifting the others. */
export function moveStoryItem(canvas: CanvasFile, itemId: string, index: number): CanvasFile {
  const from = itemIndex(canvas, itemId);
  const item = canvas.items[from]!;
  const rest = canvas.items.toSpliced(from, 1);
  return { ...canvas, items: rest.toSpliced(clampIndex(index, rest.length), 0, item) };
}

/**
 * Puts the story items in the order of `itemIds`. Items not listed keep their relative order after
 * the listed ones; unknown ids throw.
 */
export function reorderStoryItems(canvas: CanvasFile, itemIds: readonly string[]): CanvasFile {
  const byId = new Map(canvas.items.map((item) => [item.id, item]));
  const listed: StoryItem[] = [];
  for (const itemId of new Set(itemIds)) {
    const item = byId.get(itemId);
    if (!item) throw new CanvasEditError('NOT_FOUND', `No story item "${itemId}" on canvas "${canvas.id}"`);
    listed.push(item);
  }
  const listedIds = new Set(listed.map((item) => item.id));
  return { ...canvas, items: [...listed, ...canvas.items.filter((item) => !listedIds.has(item.id))] };
}

export function setCanvasView(canvas: CanvasFile, view: CanvasView): CanvasFile {
  return { ...canvas, view };
}

/** Sets or (with `null` or blank text) removes the canvas description. */
export function setCanvasDescription(canvas: CanvasFile, description: string | null): CanvasFile {
  const next = { ...canvas, description: description?.trim() || undefined };
  return dropUndefined(next) as CanvasFile;
}

/** Sets or (with `null` or blank text) removes a story item's note. */
export function setStoryItemNote(canvas: CanvasFile, itemId: string, note: string | null): CanvasFile {
  return updateItem(canvas, itemId, (item) => ({ ...item, note: note?.trim() || undefined }));
}

/** Sets or (with `null`) removes the canvas-wide viewport ("Auto"). */
export function setCanvasViewport(canvas: CanvasFile, viewport: ViewportChoice | null): CanvasFile {
  return dropUndefined({ ...canvas, viewport: viewport ?? undefined }) as CanvasFile;
}

/** Sets or (with `null`) removes a story item's own viewport, so it falls back to its default. */
export function setStoryItemViewport(canvas: CanvasFile, itemId: string, viewport: ViewportChoice | null): CanvasFile {
  return updateItem(canvas, itemId, (item) => ({ ...item, viewport: viewport ?? undefined }));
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
 * What a canvas page found for an element thread's target when it placed the pin, as it reports it
 * (`reportThreadMatch`). It is not stored in the file (the server cannot see the DOM, and the answer
 * can change with the story), only kept in the dev server's memory for the agent tools.
 * - `matched`: the pin is on its element.
 * - `ambiguous`: a selector-only target (see `isBareTarget`) whose selector matches `matches`
 *   elements. The pin is never put on one of them; it shows on its story.
 * - `missing`: no element can be confirmed as the target (nothing matches the selector, its role
 *   differs, or the element is gone). The pin shows on its story.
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

/** The story item a thread's anchor refers to, if it is still on the canvas. */
export function anchoredItem(canvas: CanvasFile, anchor: Anchor): StoryItem | undefined {
  return anchor.type === 'canvas' ? undefined : canvas.items.find((item) => item.id === anchor.itemId);
}

export function isCanvasId(value: string): boolean {
  return CANVAS_ID_PATTERN.test(value);
}

/** Turns a display name into a canvas id: "Sprint 12 review!" → "sprint-12-review". Empty if nothing usable remains. */
export function canvasIdFromName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/, '');
}

/** Creates an id for a story item, thread or reply, e.g. `thread-1f3a9c0b2e4d`. */
export function createId(prefix: 'item' | 'thread' | 'reply'): string {
  return `${prefix}-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
}

function itemIndex(canvas: CanvasFile, itemId: string): number {
  const index = canvas.items.findIndex((item) => item.id === itemId);
  if (index === -1) throw new CanvasEditError('NOT_FOUND', `No story item "${itemId}" on canvas "${canvas.id}"`);
  return index;
}

function updateItem(canvas: CanvasFile, itemId: string, change: (item: StoryItem) => StoryItem): CanvasFile {
  const index = itemIndex(canvas, itemId);
  return { ...canvas, items: canvas.items.with(index, dropUndefined(change(canvas.items[index]!))) };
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
